import assert from 'node:assert/strict';
import { it } from 'node:test';
import { dirname, join, resolve } from 'node:path';
import { execFileSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import {
    evaluateCatalog,
    generateAcquisitionCatalog,
    lockedPackage,
    main,
    type PackageLoader,
} from './generate-acquisition-catalog';
import { sameGeneratedCatalog, type GitReader } from './pmd-source';

const registryPath = 'src/app/shared/config/dungeon-registry.ts';
const tablesPath = 'src/app/features/dungeon/config/dungeon-spawn-tables.generated.ts';
const balancePath = 'src/app/shared/config/balance.config.ts';
const adapterPath = 'src/app/shared/lib/pokemon-data/pmd-species-adapter.ts';
const generationsPath = 'src/app/shared/lib/pokemon-data/pmd-generations.ts';
const coveragePath = 'src/app/shared/config/sprite-coverage.ts';

const inputs: Record<string, string> = {
    [registryPath]: `
        import { BALANCE } from './balance.config';
        export const DUNGEON_REGISTRY = Array.from({ length: 100 }, (_, i) => ({
            id: 'dungeon-' + (i + 1), floors: BALANCE.floors,
        }));`,
    [tablesPath]: `
        import type { SpawnEntry } from './dungeon-registry';
        export const DUNGEON_SPAWN_TABLES: Record<string, SpawnEntry[]> = {
            'dungeon-1': [
                { species: 'Pidgey', weight: 10 },
                { species: 'Missingno', weight: 1 },
                { species: 'Onix', weight: 2, floors: [3, 4] },
                { species: 'Pidgey', weight: 5 },
            ],
            'dungeon-2': [{ species: 'Missingno', weight: 1 }],
            'dungeon-3': [{ species: 'Magnemite', weight: 1 }, { species: 'Chansey', weight: 1, floors: [2, 2] }],
            'unlisted': [{ species: 'Pidgey', weight: 1 }],
        };`,
    [balancePath]: `export const BALANCE = { floors: 5, shinySpawnChance: 1 / 256 };`,
    [adapterPath]: `
        import { pmdGenerations as gens } from './pmd-generations';
        import { hasSprite } from '../../config/sprite-coverage';
        export function getPMDSpriteInfo(name: string) {
            const species = gens.get(9).species.get(name);
            return { spriteId: species && hasSprite(species.num) ? String(species.num).padStart(4, '0') : '0000' };
        }`,
    [generationsPath]: `
        import { Dex } from '@pkmn/dex';
        import { Generations } from '@pkmn/data';
        export const pmdGenerations = new Generations(Dex);`,
    [coveragePath]: `export function hasSprite(dexNo: number): boolean { return dexNo !== 999; }`,
};

const species: Record<
    string,
    { name: string; num: number; gender?: string; genderRatio?: { M: number } }
> = {
    Pidgey: { name: 'Pidgey', num: 16, genderRatio: { M: 0.5 } },
    Onix: { name: 'Onix', num: 95 },
    Magnemite: { name: 'Magnemite', num: 81, gender: 'N' },
    Chansey: { name: 'Chansey', num: 113, gender: 'F', genderRatio: { M: 0 } },
    Missingno: { name: 'Missingno', num: 999 },
};

function packagesFor(table = species, pins: Record<string, string> = {}): PackageLoader {
    const exports: Record<string, unknown> = {
        '@pkmn/dex': { Dex: { species: table } },
        '@pkmn/data': {
            Generations: class {
                constructor(private readonly dex: { species: typeof table }) {}
                get() {
                    return {
                        species: {
                            get: (name: string) =>
                                Object.hasOwn(this.dex.species, name)
                                    ? this.dex.species[name]
                                    : undefined,
                        },
                    };
                }
            },
        },
    };
    return name => ({
        pin: pins[name] ?? `0.10.10 sha512-${name.length}fixture==`,
        exports: exports[name],
    });
}

const generate = (
    read: (path: string) => string = path => inputs[path],
    packages = packagesFor(),
): string => evaluateCatalog('a'.repeat(40), read, packages);

const versionOf = (output: string): string =>
    /ACQUISITION_CATALOG_VERSION = '([a-f0-9]{64})'/.exec(output)![1];

void it('emits pools exactly as buildEnemyPool filters them, with dex, gender and the shiny rate', () => {
    const output = generate();
    assert.equal(generate(), output, 'regenerating gives byte-identical output');
    assert.match(
        output,
        /"dungeon-1": \{ floors: 5, pool: \[\n {12}\{ species: "Onix", floors: \[3, 4\] \},\n {12}\{ species: "Pidgey", floors: null \},\n {8}\] \},/,
    );
    assert.match(
        output,
        /"dungeon-3": \{ floors: 5, pool: \[\n {12}\{ species: "Chansey", floors: \[2, 2\] \},\n {12}\{ species: "Magnemite", floors: null \},/,
    );
    // A sprite-less species is dropped, and a dungeon left with no pool is not supported.
    assert.doesNotMatch(output, /Missingno|"dungeon-2"|"unlisted"|"dungeon-4"/);
    assert.match(output, /"Pidgey": \{ dexNo: 16, gender: \{ male: 0\.5 \} \},/);
    assert.match(output, /"Onix": \{ dexNo: 95, gender: \{ male: 0\.5 \} \},/);
    assert.match(output, /"Magnemite": \{ dexNo: 81, gender: "N" \},/);
    assert.match(output, /"Chansey": \{ dexNo: 113, gender: "F" \},/);
    assert.match(output, /rareCoatChance: 0\.00390625,/);
    for (const path of Object.keys(inputs))
        assert.match(output, new RegExp(`// ${path}: [a-f0-9]{64}\n`));
    assert.match(output, /\/\/ @pkmn\/dex: 0\.10\.10 sha512-9fixture==\n/);
    assert.match(output, /\/\/ @pkmn\/data: 0\.10\.10 sha512-10fixture==\n/);
});

void it('moves the version when any evaluated input or package pin changes, and only then', () => {
    const base = generate();
    const version = versionOf(base);
    assert.equal(
        versionOf(evaluateCatalog('b'.repeat(40), path => inputs[path], packagesFor())),
        version,
    );
    for (const path of Object.keys(inputs)) {
        const changed = generate(p =>
            p === path ? inputs[p] + '\n// unrelated comment\n' : inputs[p],
        );
        assert.notEqual(versionOf(changed), version, path);
        assert.equal(sameGeneratedCatalog(base, changed), false);
    }
    assert.notEqual(
        versionOf(
            generate(undefined, packagesFor(species, { '@pkmn/dex': '0.10.11 sha512-other==' })),
        ),
        version,
    );
    assert.notEqual(
        versionOf(
            generate(undefined, packagesFor({ ...species, Onix: { ...species.Onix, num: 96 } })),
        ),
        version,
    );
    assert.notEqual(versionOf(generate(p => inputs[p].replace('1 / 256', '1 / 128'))), version);
});

void it('refuses truncated, missing or invalid input instead of a partial catalog', () => {
    const replace = (path: string, from: string, to: string) => (p: string) =>
        p === path ? inputs[p].replace(from, to) : inputs[p];
    const refusals: [(path: string) => string, RegExp][] = [
        [p => (p === tablesPath ? '' : inputs[p]), /Empty catalog input/],
        [
            p => (p === tablesPath ? 'export const DUNGEON_SPAWN_TABLES = {' : inputs[p]),
            /Invalid or truncated/,
        ],
        [replace(registryPath, 'length: 100', 'length: 99'), /missing or truncated/],
        [
            replace(registryPath, "'dungeon-' + (i + 1)", "'dungeon-' + Math.min(i + 1, 50)"),
            /duplicate dungeon id/,
        ],
        [
            replace(registryPath, "'dungeon-' + (i + 1)", "i ? 'dungeon-' + (i + 1) : '__proto__'"),
            /Invalid dungeon id/,
        ],
        [replace(balancePath, 'floors: 5', 'floors: 0'), /Invalid floors/],
        [
            replace(balancePath, 'shinySpawnChance: 1 / 256', 'shinySpawnChance: 2'),
            /shinySpawnChance/,
        ],
        [replace(tablesPath, 'floors: [3, 4]', 'floors: [4, 3]'), /Inverted floor band/],
        [replace(tablesPath, 'floors: [3, 4]', 'floors: [0, 4]'), /Invalid floor band/],
        [replace(tablesPath, 'floors: [3, 4]', 'floors: [3]'), /Invalid floor band/],
        [replace(tablesPath, "species: 'Onix'", "species: '__proto__'"), /Invalid species/],
        [replace(generationsPath, "'@pkmn/data'", "'@pkmn/sim'"), /Unsupported import: @pkmn\/sim/],
        [
            replace(adapterPath, "'./pmd-generations'", "'../../../../../outside'"),
            /Unsupported catalog dependency/,
        ],
        [
            p =>
                p === coveragePath
                    ? (() => {
                          throw new Error('Missing coverage');
                      })()
                    : inputs[p],
            /Missing coverage/,
        ],
    ];
    for (const [read, error] of refusals) assert.throws(() => generate(read), error);
    assert.throws(
        () =>
            generate(
                undefined,
                packagesFor({ ...species, Onix: { ...species.Onix, name: 'Steelix' } }),
            ),
        /does not resolve/,
    );
    assert.throws(
        () =>
            generate(
                undefined,
                packagesFor({ ...species, Pidgey: { ...species.Pidgey, genderRatio: { M: 1.5 } } }),
            ),
        /Invalid gender ratio/,
    );
    assert.throws(
        () => generate(undefined, packagesFor(species, { '@pkmn/dex': '0.10.10' })),
        /Unpinned package/,
    );
    assert.throws(
        () =>
            generate(p =>
                p === tablesPath
                    ? "export const DUNGEON_SPAWN_TABLES = { 'dungeon-1': [{ species: 'Missingno', weight: 1 }] };"
                    : inputs[p],
            ),
        /No dungeon has a recruit pool/,
    );
});

void it('reads pmd-online pins from the root lockfile and refuses an unpinned or malformed one', () => {
    const lockfile = [
        "lockfileVersion: '9.0'",
        '',
        'importers:',
        '',
        '  apps/other:',
        '    dependencies:',
        "      '@pkmn/dex':",
        '        specifier: ^0.9.0',
        '        version: 0.9.0',
        '',
        '  apps/pmd-online:',
        '    dependencies:',
        "      '@pkmn/dex':",
        '        specifier: ^0.10.6',
        '        version: 0.10.10',
        '',
        'packages:',
        '',
        "  '@pkmn/dex@0.9.0':",
        '    resolution: {integrity: sha512-old==}',
        '',
        "  '@pkmn/dex@0.10.10':",
        '    resolution: {integrity: sha512-Hlw+HH/a8A==}',
        '',
    ].join('\n');
    assert.deepEqual(lockedPackage(lockfile, '@pkmn/dex'), {
        version: '0.10.10',
        integrity: 'sha512-Hlw+HH/a8A==',
    });
    assert.throws(() => lockedPackage(lockfile, '@pkmn/data'), /does not pin @pkmn\/data/);
    assert.throws(
        () => lockedPackage(lockfile.replace('  apps/pmd-online:', '  apps/pmd:'), '@pkmn/dex'),
        /no apps\/pmd-online importer/,
    );
    assert.throws(
        () => lockedPackage(lockfile.replace('sha512-Hlw+HH/a8A==', 'sha1-x'), '@pkmn/dex'),
        /no integrity/,
    );
    assert.throws(
        () =>
            lockedPackage(lockfile.replace('version: 0.10.10', 'version: link:../x'), '@pkmn/dex'),
        /Malformed lockfile pin/,
    );
});

void it('requires an explicit verified PMD source and rejects the root repository', () => {
    assert.throws(() => main([]), /Usage/);
    assert.throws(() => main(['--source', 'x', '--write']), /Usage/);
    assert.throws(
        () => generateAcquisitionCatalog(resolve(__dirname, '../../../../..'), ''),
        /canonical PMD repository/,
    );
});

function gitFixture() {
    const root = mkdtempSync(join(tmpdir(), 'acquisition-catalog-provenance-'));
    const source = join(root, 'source');
    const remote = join(root, 'remote.git');
    const command = (cwd: string, ...args: string[]): string =>
        execFileSync('git', ['-C', cwd, ...args], {
            encoding: 'utf8',
            stdio: ['ignore', 'pipe', 'pipe'],
        }).trim();
    execFileSync('git', ['init', '--bare', '--initial-branch=main', remote], { stdio: 'pipe' });
    execFileSync('git', ['init', '--initial-branch=main', source], { stdio: 'pipe' });
    command(source, 'config', 'user.name', 'Fixture');
    command(source, 'config', 'user.email', 'fixture@example.invalid');
    command(source, 'remote', 'add', 'origin', remote);
    for (const [path, text] of Object.entries(inputs)) {
        mkdirSync(dirname(join(source, path)), { recursive: true });
        writeFileSync(join(source, path), text);
    }
    const commit = (name: string): string => {
        command(source, 'add', '.');
        command(source, 'commit', '-m', name);
        // This fixture remote is private local storage, never a public repository.
        assert.equal(command(source, 'remote', 'get-url', 'origin'), remote);
        command(source, 'push', 'origin', 'main');
        return command(source, 'rev-parse', 'HEAD');
    };
    const first = commit('initial catalog');
    const read: GitReader = (cwd, args, timeout) => {
        // Substitute only public origin identity; discovery and object reads use actual fixture Git.
        if (args.join(' ') === 'remote get-url origin')
            return 'https://github.com/brother-bill/pmd-online.git';
        return execFileSync('git', ['-C', cwd, ...args], {
            encoding: 'utf8',
            timeout,
            stdio: ['ignore', 'pipe', 'pipe'],
        }).trim();
    };
    const generateFrom = () => generateAcquisitionCatalog(source, '', read, packagesFor());
    return {
        source,
        first,
        commit,
        command,
        generateFrom,
        dispose: () => rmSync(root, { recursive: true, force: true }),
    };
}

void it('reads committed origin/main only, refusing a stale tracking ref or a dirty checkout', () => {
    const f = gitFixture();
    try {
        const recorded = f.generateFrom();
        assert.match(recorded, new RegExp(`origin/main commit: ${f.first}\n`));
        writeFileSync(
            join(f.source, tablesPath),
            inputs[tablesPath].replace("'Pidgey', weight: 10", "'Onix', weight: 10"),
        );
        assert.throws(() => f.generateFrom(), /must be clean/);
        f.command(f.source, 'checkout', '--', tablesPath);
        writeFileSync(join(f.source, 'untracked.txt'), 'stray');
        assert.throws(() => f.generateFrom(), /must be clean/);
        writeFileSync(join(f.source, 'untracked.txt'), 'no catalog input changed');
        const advanced = f.commit('unrelated advance');
        f.command(f.source, 'update-ref', 'refs/remotes/origin/main', f.first);
        assert.throws(() => f.generateFrom(), /Local origin\/main is stale/);
        f.command(f.source, 'update-ref', 'refs/remotes/origin/main', advanced);
        // An advance with no input change keeps every byte but the recorded commit.
        const current = f.generateFrom();
        assert.equal(sameGeneratedCatalog(recorded, current), true);
        assert.equal(versionOf(current), versionOf(recorded));
    } finally {
        f.dispose();
    }
});

void it('reads inputs at the origin/main commit, not the working tree, and detects their changes', () => {
    const f = gitFixture();
    try {
        const recorded = f.generateFrom();
        writeFileSync(
            join(f.source, balancePath),
            inputs[balancePath].replace('1 / 256', '1 / 512'),
        );
        f.commit('balance change');
        const current = f.generateFrom();
        assert.equal(sameGeneratedCatalog(recorded, current), false);
        assert.notEqual(versionOf(current), versionOf(recorded));
        assert.match(current, /rareCoatChance: 0\.001953125,/);
    } finally {
        f.dispose();
    }
});
