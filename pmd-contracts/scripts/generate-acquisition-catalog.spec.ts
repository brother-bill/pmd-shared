import assert from 'node:assert/strict';
import { it } from 'node:test';
import { dirname, join, resolve } from 'node:path';
import { execFileSync } from 'node:child_process';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import {
    evaluateCatalog,
    generateAcquisitionCatalog,
    lockedPackage,
    main,
    parseAcquisitionArgs,
    pmdLockfile,
    readGeneratedCatalog,
    releasedCatalogVersion,
    renderPreviousCatalog,
    writeAcquisitionCatalog,
    type LiveLookup,
    type LiveVersion,
    type PackageLoader,
} from './generate-acquisition-catalog';
import { sameCatalogContent, sameGeneratedCatalog, type GitReader } from './pmd-source';

const registryPath = 'src/app/shared/config/dungeon-registry.ts';
const tablesPath = 'src/app/features/dungeon/config/dungeon-spawn-tables.generated.ts';
const balancePath = 'src/app/shared/config/balance.config.ts';
const adapterPath = 'src/app/shared/lib/pokemon-data/pmd-species-adapter.ts';
const generationsPath = 'src/app/shared/lib/pokemon-data/pmd-generations.ts';
const coveragePath = 'src/app/shared/config/sprite-coverage.ts';
const pitPath = 'src/app/shared/config/pit-config.ts';
const legendaryPath = 'src/app/shared/lib/pokemon-data/legendary.ts';
const descentsPath = 'src/app/features/story/config/story-descents.config.ts';

const inputs: Record<string, string> = {
    [registryPath]: `
        import { BALANCE } from './balance.config';
        export const DUNGEON_REGISTRY = Array.from({ length: 100 }, (_, i) => ({
            id: 'dungeon-' + (i + 1), floors: BALANCE.floors,
            boss: [
                { species: 'Missingno', dexNo: 999 },
                { species: 'Magnemite', dexNo: 81, count: 2 },
                { species: 'Mewtwo', dexNo: 150 },
            ][i] ?? { species: 'Chansey', dexNo: 113 },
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
    [balancePath]: `export const BALANCE = {
        floors: 5, shinySpawnChance: 1 / 256, shinyBossChance: 1 / 64, legendaryShinyChance: 1 / 512,
    };`,
    [pitPath]: `
        import { PIT_BOSS_INTERVAL } from '@singularity/pmd-contracts';
        import { DUNGEON_REGISTRY } from './dungeon-registry';
        export { PIT_BOSS_INTERVAL };
        export const PIT_SEGMENT_FLOORS = 5;
        export function pitSegmentDef(floor: number) {
            return DUNGEON_REGISTRY[Math.floor((floor - 1) / PIT_SEGMENT_FLOORS) % DUNGEON_REGISTRY.length];
        }`,
    [legendaryPath]: `
        import { pmdGenerations } from './pmd-generations';
        export function isLegendarySpecies(name: string): boolean {
            return (pmdGenerations.get(9).species.get(name)?.tags ?? []).includes('Restricted Legendary');
        }`,
    [descentsPath]: `
        import { DUNGEON_REGISTRY } from '../../../shared/config/dungeon-registry';
        export const STORY_DESCENTS = [
            { dungeonId: 'dungeon-3', floors: 3 },
            { dungeonId: 'dungeon-4', floors: 5, crew: [{ species: 'Chansey' }, { species: 'Onix' }] },
            { dungeonId: 'dungeon-5', floors: 9 },
        ];
        export function storyDescentDungeon(def: (typeof DUNGEON_REGISTRY)[number], descent: (typeof STORY_DESCENTS)[number]) {
            const floors = Math.min(def.floors, descent.floors - 1);
            return { ...def, floors, boss: descent.crew ? { ...def.boss, count: 2 } : def.boss };
        }`,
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
    { name: string; num: number; gender?: string; genderRatio?: { M: number }; tags?: string[] }
> = {
    Pidgey: { name: 'Pidgey', num: 16, genderRatio: { M: 0.5 } },
    Onix: { name: 'Onix', num: 95 },
    Magnemite: { name: 'Magnemite', num: 81, gender: 'N' },
    Chansey: { name: 'Chansey', num: 113, gender: 'F', genderRatio: { M: 0 } },
    Mewtwo: { name: 'Mewtwo', num: 150, gender: 'N', tags: ['Restricted Legendary'] },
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
    const { catalog } = readGeneratedCatalog(output);
    assert.deepEqual(Object.keys(catalog.dungeons), ['dungeon-1', 'dungeon-3']);
    assert.deepEqual(Object.keys(catalog.species), ['Chansey', 'Magnemite', 'Onix', 'Pidgey']);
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

void it('keeps a form the Substitute doll stands in for, under its own dex number (pmd-online doc 109)', () => {
    // `canLiveWild` is the game's own word that it spawns; without one, the doll is dropped.
    const doll = `${inputs[adapterPath]}
        export function canLiveWild(name: string) { return name === 'Missingno'; }`;
    const { catalog } = readGeneratedCatalog(generate(path => (path === adapterPath ? doll : inputs[path])));
    assert.deepEqual(catalog.species['Missingno'], { dexNo: 999, gender: { male: 0.5 } });
    assert.deepEqual(catalog.dungeons['dungeon-2'].pool, [{ species: 'Missingno', floors: null }]);
});

void it('lists every dungeon\'s boss in the registry\'s order, the Pit\'s segments, the odds and the legendaries', () => {
    const { catalog } = readGeneratedCatalog(generate());
    assert.deepEqual(catalog.coatOdds, { wild: 1 / 256, boss: 1 / 64, legendary: 1 / 512 });
    assert.equal(catalog.pitSegmentFloors, 5);
    // A dungeon with no pool (dungeon-2) still has its boss.
    assert.equal(catalog.bosses?.length, 100);
    assert.deepEqual(catalog.bosses.slice(0, 3), [
        // No sprite of its own: never in a pool, still a boss.
        { dungeonId: 'dungeon-1', floors: 5, species: 'Missingno', count: 1, dexNo: 999, gender: { male: 0.5 } },
        { dungeonId: 'dungeon-2', floors: 5, species: 'Magnemite', count: 2, dexNo: 81, gender: 'N' },
        { dungeonId: 'dungeon-3', floors: 5, species: 'Mewtwo', count: 1, dexNo: 150, gender: 'N' },
    ]);
    assert.deepEqual(catalog.legendaries, ['Mewtwo']);
    // A boss no pool holds is not a pool species.
    assert.equal(Object.hasOwn(catalog.species, 'Mewtwo'), false);
});

void it('lists the story descents, each as deep as the game makes it', () => {
    const { catalog } = readGeneratedCatalog(generate());
    assert.deepEqual(catalog.storyDescents, [
        { dungeonId: 'dungeon-3', floors: 2 },
        { dungeonId: 'dungeon-4', floors: 4, crew: true },
        // Never deeper than the dungeon.
        { dungeonId: 'dungeon-5', floors: 5 },
    ]);
});

void it('carries a catalog from before the bosses over without inventing them', () => {
    const old = generate()
        .replace(/^ {4}coatOdds: .*\n/m, '')
        .replace(/^ {4}bosses: \[\n(?: {8}.*\n)* {4}\],\n/m, '')
        .replace(/^ {4}pitSegmentFloors: .*\n/m, '')
        .replace(/^ {4}legendaries: \[\n(?: {8}.*\n)* {4}\],\n/m, '')
        .replace(/^ {4}storyDescents: \[\n(?: {8}.*\n)* {4}\],\n/m, '');
    const { catalog } = readGeneratedCatalog(old);
    assert.deepEqual(Object.keys(catalog), ['rareCoatChance', 'dungeons', 'species']);
    assert.doesNotMatch(renderPreviousCatalog(old), /coatOdds|bosses|pitSegmentFloors|legendaries|storyDescents/);
    assert.match(renderPreviousCatalog(generate()), /bosses: \[/);
    assert.match(renderPreviousCatalog(generate()), /storyDescents: \[/);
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
        [replace(balancePath, 'shinyBossChance: 1 / 64', 'shinyBossChance: 0'), /shinyBossChance/],
        [replace(balancePath, 'legendaryShinyChance', 'renamed'), /legendaryShinyChance/],
        [replace(registryPath, "'Mewtwo'", "'Mew'"), /Species Mew does not resolve/],
        [replace(registryPath, 'dexNo: 150', 'dexNo: 151'), /Boss of dungeon-3, Mewtwo, is not dex 151/],
        [replace(registryPath, 'count: 2', 'count: 9'), /Invalid boss count/],
        [replace(registryPath, 'boss: [', 'guardian: ['), /Missing boss of dungeon-1/],
        [replace(descentsPath, 'STORY_DESCENTS =', 'RENAMED ='), /Missing STORY_DESCENTS/],
        [replace(descentsPath, 'function storyDescentDungeon', 'function renamed'), /Missing storyDescentDungeon/],
        [replace(descentsPath, "'dungeon-3'", "'dungeon-999'"), /unknown dungeon: dungeon-999/],
        [replace(descentsPath, "'dungeon-5'", "'dungeon-3'"), /Two story descents of dungeon-3/],
        [replace(descentsPath, 'floors: 3', 'floors: 1'), /Invalid floors for the story descent of dungeon-3/],
        [replace(descentsPath, ': def.boss }', ": { species: 'Onix' } }"), /dungeon-3 has another boss/],
        [replace(pitPath, '(floor - 1)', 'floor'), /pitSegmentDef\(5\) is not dungeon-1/],
        [replace(pitPath, 'SEGMENT_FLOORS = 5', 'SEGMENT_FLOORS = 0'), /PIT_SEGMENT_FLOORS/],
        [
            replace(pitPath, 'SEGMENT_FLOORS = 5', 'SEGMENT_FLOORS = PIT_BOSS_INTERVAL'),
            /read @singularity\/pmd-contracts\.PIT_BOSS_INTERVAL while loading/,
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

/** pmd-online's own lockfile: its install root is the `.` importer. */
const ownLockfile = [
    "lockfileVersion: '9.0'",
    '',
    'importers:',
    '',
    '  .:',
    '    dependencies:',
    "      '@pkmn/dex':",
    '        specifier: ^0.10.6',
    '        version: 0.10.10',
    '',
    '  libs/kit/http-contract:',
    '    dependencies:',
    "      '@pkmn/data':",
    '        specifier: ^0.9.0',
    '        version: 0.9.0',
    '',
    'packages:',
    '',
    "  '@pkmn/data@0.9.0':",
    '    resolution: {integrity: sha512-old==}',
    '',
    "  '@pkmn/dex@0.10.10':",
    '    resolution: {integrity: sha512-Hlw+HH/a8A==}',
    '',
].join('\n');

/** singularity's root lockfile before 2026-11-25, pmd-online one importer among others. */
const rootLockfile = [
    "lockfileVersion: '9.0'",
    '',
    'importers:',
    '',
    '  .:',
    '    devDependencies:',
    "      '@pkmn/dex':",
    '        specifier: ^0.9.0',
    '        version: 0.9.0',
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

const own = (text: string) => ({ text, importer: '.' });
const root = (text: string) => ({ text, importer: 'apps/pmd-online' });
const dex = { version: '0.10.10', integrity: 'sha512-Hlw+HH/a8A==' };

void it("reads pmd-online pins from its own lockfile's `.` importer, not another importer's", () => {
    assert.deepEqual(lockedPackage(own(ownLockfile), '@pkmn/dex'), dex);
    // @pkmn/data is pinned only by a nested library, never pmd-online's own pin.
    assert.throws(
        () => lockedPackage(own(ownLockfile), '@pkmn/data'),
        /importer \. does not pin @pkmn\/data/,
    );
    assert.throws(
        () => lockedPackage(root(ownLockfile), '@pkmn/dex'),
        /Lockfile has no apps\/pmd-online importer/,
    );
    // An importer key outside `importers:` is not an importer.
    assert.throws(
        () => lockedPackage(own(ownLockfile.replace('importers:', 'other:')), '@pkmn/dex'),
        /Lockfile has no \. importer/,
    );
});

void it("reads a root lockfile's apps/pmd-online importer and refuses an unpinned or malformed one", () => {
    assert.deepEqual(lockedPackage(root(rootLockfile), '@pkmn/dex'), dex);
    assert.throws(
        () => lockedPackage(root(rootLockfile), '@pkmn/data'),
        /does not pin @pkmn\/data/,
    );
    assert.throws(
        () =>
            lockedPackage(
                root(rootLockfile.replace('  apps/pmd-online:', '  apps/pmd:')),
                '@pkmn/dex',
            ),
        /no apps\/pmd-online importer/,
    );
    assert.throws(
        () =>
            lockedPackage(root(rootLockfile.replace('sha512-Hlw+HH/a8A==', 'sha1-x')), '@pkmn/dex'),
        /no integrity/,
    );
    assert.throws(
        () =>
            lockedPackage(
                root(rootLockfile.replace('version: 0.10.10', 'version: link:../x')),
                '@pkmn/dex',
            ),
        /Malformed lockfile pin/,
    );
});

void it('requires an explicit verified PMD source and rejects the root repository', () => {
    assert.throws(() => main([]), /Usage/);
    assert.throws(() => main(['--source', 'x', '--write']), /Usage/);
    assert.throws(
        () => generateAcquisitionCatalog(resolve(__dirname, '../../../../..'), () => ''),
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
    const generateFrom = () => generateAcquisitionCatalog(source, () => '', read, packagesFor());
    return {
        source,
        first,
        commit,
        command,
        read,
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

void it("reads pmd-online's lockfile committed at the generated commit, a root lockfile only before it had one", () => {
    const f = gitFixture();
    try {
        let rootReads = 0;
        const fallback = () => {
            rootReads++;
            return rootLockfile;
        };
        // A commit without a lockfile of its own: the root lockfile, read only then.
        assert.deepEqual(pmdLockfile(f.source, f.first, f.read, fallback), root(rootLockfile));
        assert.equal(rootReads, 1);
        // A working-tree lockfile is not committed and is never read.
        writeFileSync(join(f.source, 'pnpm-lock.yaml'), ownLockfile);
        assert.deepEqual(pmdLockfile(f.source, f.first, f.read, fallback), root(rootLockfile));
        assert.equal(rootReads, 2);
        const locked = f.commit('own install root');
        const read = pmdLockfile(f.source, locked, f.read, fallback);
        assert.deepEqual(read, own(ownLockfile.trim()));
        assert.equal(rootReads, 2, 'a commit with its own lockfile never reads the root one');
        assert.deepEqual(lockedPackage(read, '@pkmn/dex'), dex);
        // Each commit is read at its own state: the earlier commit still has none.
        assert.deepEqual(pmdLockfile(f.source, f.first, f.read, fallback), root(rootLockfile));
        // A nested pnpm-lock.yaml is not pmd-online's.
        f.command(f.source, 'rm', '-q', 'pnpm-lock.yaml');
        mkdirSync(join(f.source, 'nested'), { recursive: true });
        writeFileSync(join(f.source, 'nested/pnpm-lock.yaml'), ownLockfile);
        const nested = f.commit('lockfile moved');
        assert.deepEqual(pmdLockfile(f.source, nested, f.read, fallback), root(rootLockfile));
    } finally {
        f.dispose();
    }
});

/** A lockfile pinning both species packages for `importer`, each with its own integrity. */
function pinningLockfile(importer: string, dexVersion: string, tag: string): string {
    return [
        "lockfileVersion: '9.0'",
        '',
        'importers:',
        '',
        `  ${importer}:`,
        '    dependencies:',
        "      '@pkmn/data':",
        '        specifier: ^0.10.6',
        '        version: 0.10.10',
        "      '@pkmn/dex':",
        '        specifier: ^0.10.6',
        `        version: ${dexVersion}`,
        '',
        'packages:',
        '',
        "  '@pkmn/data@0.10.10':",
        `    resolution: {integrity: sha512-${tag}data==}`,
        '',
        `  '@pkmn/dex@${dexVersion}':`,
        `    resolution: {integrity: sha512-${tag}dex==}`,
        '',
    ].join('\n');
}

void it('pins the installed species data by the lockfile committed at the generated commit, in either layout', () => {
    const f = gitFixture();
    try {
        // The checkout's installed packages, as pmd-online's own install puts them.
        writeFileSync(join(f.source, '.gitignore'), 'node_modules/\n');
        const install = (name: string, body: string): void => {
            const dir = join(f.source, 'node_modules/@pkmn', name);
            mkdirSync(dir, { recursive: true });
            writeFileSync(
                join(dir, 'package.json'),
                JSON.stringify({ name: `@pkmn/${name}`, version: '0.10.10', main: 'index.js' }),
            );
            writeFileSync(join(dir, 'index.js'), body);
        };
        install('dex', `exports.Dex = { species: ${JSON.stringify(species)} };`);
        install(
            'data',
            `exports.Generations = class {
                constructor(dex) { this.dex = dex; }
                get() {
                    const all = this.dex.species;
                    return { species: { get: name => (Object.hasOwn(all, name) ? all[name] : undefined) } };
                }
            };`,
        );
        f.commit('ignore installed packages');
        const generate = (rootLockfile: () => string): string =>
            generateAcquisitionCatalog(f.source, rootLockfile, f.read);

        // No lockfile of its own yet: the root lockfile's apps/pmd-online importer.
        const before = generate(() => pinningLockfile('apps/pmd-online', '0.10.10', 'root'));
        assert.match(before, /^\/\/ @pkmn\/dex: 0\.10\.10 sha512-rootdex==$/m);
        assert.match(before, /^\/\/ @pkmn\/data: 0\.10\.10 sha512-rootdata==$/m);

        writeFileSync(join(f.source, 'pnpm-lock.yaml'), pinningLockfile('.', '0.10.10', 'own'));
        f.commit('own install root');
        const after = generate(() => {
            throw new Error('the root lockfile was read');
        });
        assert.match(after, /^\/\/ @pkmn\/dex: 0\.10\.10 sha512-owndex==$/m);
        assert.match(after, /^\/\/ @pkmn\/data: 0\.10\.10 sha512-owndata==$/m);
        // The pins moved the version, not what the catalogue lists.
        assert.notEqual(versionOf(after), versionOf(before));
        assert.equal(sameCatalogContent(before, after), true);

        // The committed pin, not the working tree's, decides; an install it does not match is refused.
        writeFileSync(join(f.source, 'pnpm-lock.yaml'), pinningLockfile('.', '0.10.11', 'own'));
        f.commit('dex bump not installed');
        assert.throws(
            () => generate(() => ''),
            /Installed @pkmn\/dex@0\.10\.10 is not the locked 0\.10\.11; run pnpm install/,
        );
    } finally {
        f.dispose();
    }
});

// ── the previous catalog (owner 2026-12-20, #7062) ─────────────────────────

/** A scratch src/ holding a current catalog (and, optionally, a previous one). */
function catalogFiles(current: string, previous?: string) {
    const dir = mkdtempSync(join(tmpdir(), 'acquisition-catalog-rotation-'));
    const files = {
        current: join(dir, 'acquisition-catalog.generated.ts'),
        previous: join(dir, 'acquisition-catalog-previous.generated.ts'),
    };
    writeFileSync(files.current, current);
    if (previous !== undefined) writeFileSync(files.previous, previous);
    return {
        files,
        read: (file: keyof typeof files): string => readFileSync(files[file], 'utf8'),
        dispose: () => rmSync(dir, { recursive: true, force: true }),
    };
}

const previousVersionOf = (text: string): string =>
    /^export const ACQUISITION_CATALOG_PREVIOUS_VERSION = '([a-f0-9]{64})';$/m.exec(text)![1];

/** The fixture catalog with the shiny rate halved: other content, another version. */
const moved = (): string => generate(p => inputs[p].replace('1 / 256', '1 / 512'));

void it('renders the committed catalog as the previous one, entry for entry', () => {
    const committed = readFileSync(resolve(__dirname, '../../src/acquisition-catalog.generated.ts'), 'utf8');
    const previous = renderPreviousCatalog(committed);
    const literal = (text: string, name: string): string =>
        text.slice(text.indexOf(`export const ${name}: AcquisitionCatalog`), text.indexOf('\n});\n') + 4);
    assert.equal(
        literal(previous, 'ACQUISITION_CATALOG_PREVIOUS').replace('ACQUISITION_CATALOG_PREVIOUS', 'ACQUISITION_CATALOG'),
        literal(committed, 'ACQUISITION_CATALOG'),
    );
    assert.equal(previousVersionOf(previous), versionOf(committed));
    // Types only from the current catalog: the emitted module requires nothing.
    assert.deepEqual(
        previous.split('\n').filter(line => line.startsWith('import')),
        ["import type { AcquisitionCatalog } from './acquisition-catalog.generated';"],
    );
    // The committed previous file is a rendering of its own: this one's frame around
    // another catalog once a write rotated it, or this rendering exactly while it is
    // still the seed (the same version on both sides).
    const file = readFileSync(resolve(__dirname, '../../src/acquisition-catalog-previous.generated.ts'), 'utf8');
    if (previousVersionOf(file) === versionOf(committed)) assert.equal(file, previous);
    const frame = (text: string): string =>
        text
            .slice(0, text.indexOf('export const ACQUISITION_CATALOG_PREVIOUS: AcquisitionCatalog'))
            .replace(/commit: [a-f0-9]{40}/, 'commit: <sha>')
            .replace(/PREVIOUS_VERSION = '[a-f0-9]{64}'/, "PREVIOUS_VERSION = '<version>'");
    assert.equal(frame(file), frame(previous));
    assert.match(literal(file, 'ACQUISITION_CATALOG_PREVIOUS'), /^export const [^]+\n\}\);\n?$/);
});

void it('reads a generated catalog back exactly, and refuses text that is not one', () => {
    const output = generate();
    const read = readGeneratedCatalog(output);
    assert.equal(read.version, versionOf(output));
    assert.equal(read.commit, 'a'.repeat(40));
    assert.deepEqual(Object.keys(read.catalog.dungeons), ['dungeon-1', 'dungeon-3']);
    assert.deepEqual(read.catalog.species.Chansey, { dexNo: 113, gender: 'F' });
    assert.equal(read.catalog.rareCoatChance, 1 / 256);
    assert.throws(() => readGeneratedCatalog('// header\nexport const X = 1;\n'), /no ACQUISITION_CATALOG_VERSION/);
    assert.throws(
        () => readGeneratedCatalog(output.replace(/export const ACQUISITION_CATALOG: [^]*$/, '')),
        /has no ACQUISITION_CATALOG/,
    );
    assert.throws(
        () => readGeneratedCatalog(`import './x';\n${output}`),
        /imports \.\/x/,
    );
});

/** The live version, as `--live` or the release tag would give it. */
const liveIs =
    (version: string, from = 'spec') =>
    (): LiveVersion => ({ version, from });
/** A lookup a write must not reach: no version moves. */
const noLive = (): never => {
    throw new Error('the live version was asked for, but no version moves');
};

void it('rotates the outgoing catalog into the previous file when a write moves the version from the live one', () => {
    for (const contentOnly of [false, true]) {
        const outgoing = generate();
        const f = catalogFiles(outgoing, renderPreviousCatalog(moved()));
        try {
            const next = generate(p => inputs[p].replace('1 / 256', '1 / 1024'));
            assert.notEqual(versionOf(next), versionOf(outgoing));
            const report = writeAcquisitionCatalog(next, { check: false, contentOnly, live: liveIs(versionOf(outgoing)) }, f.files);
            assert.equal(f.read('current'), next);
            assert.equal(f.read('previous'), renderPreviousCatalog(outgoing));
            assert.equal(previousVersionOf(f.read('previous')), versionOf(outgoing));
            assert.match(report!, new RegExp(`previous file now holds ${versionOf(outgoing).slice(0, 8)}`));
        } finally {
            f.dispose();
        }
    }
});

void it('rotates nothing, and writes nothing, when only the provenance moved', () => {
    const output = generate();
    const kept = renderPreviousCatalog(moved());
    const f = catalogFiles(output, kept);
    try {
        for (const contentOnly of [false, true]) {
            assert.match(writeAcquisitionCatalog(output, { check: false, contentOnly, live: noLive }, f.files)!, /unchanged/);
            assert.equal(f.read('current'), output);
            assert.equal(f.read('previous'), kept);
        }
        // The 2026-12-20 case: a comment in balance.config.ts moves the version (it hashes
        // the raw input text) and lists the same catalog. With or without --content-only.
        const commented = generate(p => (p === balancePath ? `${inputs[p]}\n// a comment\n` : inputs[p]));
        // Only the pins moved: the same.
        const repinned = generate(undefined, packagesFor(species, { '@pkmn/dex': '0.10.11 sha512-other==' }));
        // A newer PMD commit that changed no input: the header alone, the version kept.
        const advanced = evaluateCatalog('b'.repeat(40), path => inputs[path], packagesFor());
        assert.notEqual(versionOf(commented), versionOf(output));
        assert.notEqual(versionOf(repinned), versionOf(output));
        assert.equal(versionOf(advanced), versionOf(output));
        for (const same of [commented, repinned, advanced]) {
            assert.equal(sameCatalogContent(output, same), true);
            for (const contentOnly of [false, true]) {
                const report = writeAcquisitionCatalog(same, { check: false, contentOnly, live: noLive }, f.files);
                assert.match(report!, /content unchanged: not rewritten/);
                assert.equal(f.read('current'), output);
                assert.equal(f.read('previous'), kept);
            }
        }
        // --provenance asks for it: the header alone keeps the version and rotates nothing...
        writeAcquisitionCatalog(advanced, { check: false, contentOnly: false, provenance: true, live: noLive }, f.files);
        assert.equal(f.read('current'), advanced);
        assert.equal(f.read('previous'), kept);
        // ...and a moved version goes by the live one like any other move.
        writeAcquisitionCatalog(
            commented,
            { check: false, contentOnly: false, provenance: true, live: liveIs(versionOf(advanced)) },
            f.files,
        );
        assert.equal(f.read('current'), commented);
        assert.equal(f.read('previous'), renderPreviousCatalog(advanced));
    } finally {
        f.dispose();
    }
});

void it('keeps the live version as previous across two moves without a deploy', () => {
    const live = generate();
    const f = catalogFiles(live, renderPreviousCatalog(moved()));
    try {
        const second = generate(p => inputs[p].replace('1 / 256', '1 / 1024'));
        const third = generate(p => inputs[p].replace('1 / 256', '1 / 2048'));
        // Production runs `live` throughout: nothing was deployed between the two moves.
        const options = { check: false, contentOnly: true, live: liveIs(versionOf(live).slice(0, 8), '--live') };
        writeAcquisitionCatalog(second, options, f.files);
        assert.equal(f.read('current'), second);
        assert.equal(f.read('previous'), renderPreviousCatalog(live));
        const report = writeAcquisitionCatalog(third, options, f.files);
        assert.equal(f.read('current'), third);
        assert.equal(f.read('previous'), renderPreviousCatalog(live));
        assert.equal(previousVersionOf(f.read('previous')), versionOf(live));
        const [l, s] = [versionOf(live), versionOf(second)].map(v => v.slice(0, 8));
        assert.match(report!, new RegExp(`NOT rotated: ${s} was never deployed, so the previous file keeps ${l} \\(live ${l}, from --live\\)`));
        // A deploy of `third` later: the next move rotates it in.
        const fourth = generate(p => inputs[p].replace('1 / 256', '1 / 4096'));
        writeAcquisitionCatalog(fourth, { ...options, live: liveIs(versionOf(third)) }, f.files);
        assert.equal(f.read('previous'), renderPreviousCatalog(third));
    } finally {
        f.dispose();
    }
});

void it('refuses a move when the live version is unknown or in neither file, writing nothing', () => {
    const output = generate();
    const kept = renderPreviousCatalog(moved());
    const f = catalogFiles(output, kept);
    try {
        const next = generate(p => inputs[p].replace('1 / 256', '1 / 1024'));
        const write = (live?: LiveLookup) => () => writeAcquisitionCatalog(next, { check: false, contentOnly: true, live }, f.files);
        assert.throws(write(() => ({ missing: 'no release tag' })), /production runs is not known \(no release tag\)\. Nothing was written[^]*--live/);
        assert.throws(write(), /production runs is not known/);
        assert.throws(write(liveIs('f'.repeat(64))), /live version ffffffff \(spec\) is in neither file[^]*Nothing was written/);
        assert.throws(write(liveIs('0123456')), /not 8 to 64 hex digits/);
        assert.equal(f.read('current'), output);
        assert.equal(f.read('previous'), kept);
    } finally {
        f.dispose();
    }
});

void it('checks the current file alone: a previous file present never fails --check or --content-only', () => {
    const output = generate();
    const kept = renderPreviousCatalog(moved());
    const f = catalogFiles(output, kept);
    try {
        writeAcquisitionCatalog(output, { check: true, contentOnly: false }, f.files);
        writeAcquisitionCatalog(output, { check: true, contentOnly: true }, f.files);
        const repinned = generate(undefined, packagesFor(species, { '@pkmn/dex': '0.10.11 sha512-other==' }));
        writeAcquisitionCatalog(repinned, { check: true, contentOnly: true }, f.files);
        assert.throws(
            () => writeAcquisitionCatalog(repinned, { check: true, contentOnly: false }, f.files),
            /Acquisition catalog is stale/,
        );
        assert.throws(
            () => writeAcquisitionCatalog(moved(), { check: true, contentOnly: true }, f.files),
            /Acquisition catalog is stale/,
        );
        // A check writes nothing.
        assert.equal(f.read('current'), output);
        assert.equal(f.read('previous'), kept);
    } finally {
        f.dispose();
    }
});

void it('seeds a missing previous file from the catalog on disk, and never on --check', () => {
    const output = generate();
    const f = catalogFiles(output);
    try {
        writeAcquisitionCatalog(output, { check: true, contentOnly: false }, f.files);
        assert.equal(existsSync(f.files.previous), false);
        assert.match(writeAcquisitionCatalog(output, { check: false, contentOnly: true }, f.files)!, /seeded/);
        assert.equal(f.read('previous'), renderPreviousCatalog(output));
        assert.equal(previousVersionOf(f.read('previous')), versionOf(output));
    } finally {
        f.dispose();
    }
});

void it("reads the live version from pmd-online's newest release tag and the library it pins", () => {
    const root = mkdtempSync(join(tmpdir(), 'acquisition-catalog-released-'));
    const library = join(root, 'pmd-shared');
    const source = join(root, 'pmd-online');
    let clock = 1_766_000_000;
    const git = (cwd: string, ...args: string[]): string => {
        const date = `${clock++} +0000`;
        return execFileSync('git', ['-C', cwd, '-c', 'user.name=Fixture', '-c', 'user.email=fixture@example.invalid', '-c', 'commit.gpgsign=false', ...args], {
            encoding: 'utf8',
            stdio: ['ignore', 'pipe', 'pipe'],
            env: { ...process.env, GIT_AUTHOR_DATE: date, GIT_COMMITTER_DATE: date },
        }).trim();
    };
    try {
        for (const repo of [library, source]) execFileSync('git', ['init', '--initial-branch=main', repo], { stdio: 'pipe' });
        const released = generate();
        const later = moved();
        const libraryCommit = (text: string): string => {
            mkdirSync(join(library, 'pmd-contracts/src'), { recursive: true });
            writeFileSync(join(library, 'pmd-contracts/src/acquisition-catalog.generated.ts'), text);
            git(library, 'add', '.');
            git(library, 'commit', '-m', 'catalog');
            return git(library, 'rev-parse', 'HEAD');
        };
        const pinCommit = (pin: string | null, tag?: string): void => {
            writeFileSync(join(source, 'README.md'), `${clock}\n`);
            git(source, 'add', 'README.md');
            if (pin) git(source, 'update-index', '--add', '--cacheinfo', `160000,${pin},libs/pmd-shared`);
            git(source, 'commit', '-m', 'pin');
            if (tag) git(source, 'tag', tag);
        };
        const lookup = () => releasedCatalogVersion(source, library);

        pinCommit(null);
        assert.match(JSON.stringify(lookup()), /no release tag/);
        pinCommit(null, '2026.12.10+0000000');
        assert.match(JSON.stringify(lookup()), /release tag 2026\.12\.10\+0000000 pins no libs\/pmd-shared/);

        const releasedPin = libraryCommit(released);
        pinCommit(releasedPin, '2026.12.19+579d11c');
        // An untagged commit after the release, pinning a newer catalog: not live.
        pinCommit(libraryCommit(later));
        const found = lookup();
        assert.deepEqual(found, {
            version: versionOf(released),
            from: `release tag 2026.12.19+579d11c, libs/pmd-shared at ${releasedPin.slice(0, 12)}`,
        });
        // A tag that is not a release's is not read.
        git(source, 'tag', 'v9');
        assert.deepEqual(lookup(), found);
        // The newest release wins; a pin the library cannot read is said, not guessed.
        pinCommit('e'.repeat(40), '2026.12.20+0123456');
        assert.match(JSON.stringify(lookup()), /pins libs\/pmd-shared at eeeeeeeeeeee, which this library's checkout cannot read/);
    } finally {
        rmSync(root, { recursive: true, force: true });
    }
});

void it('takes --live and --provenance beside the shared arguments, never with a check', () => {
    const live = 'ab'.repeat(32);
    assert.deepEqual(parseAcquisitionArgs(['--source', 's', '--live', live, '--content-only']), {
        source: 's',
        at: undefined,
        candidate: undefined,
        check: false,
        contentOnly: true,
        live,
        provenance: false,
    });
    assert.equal(parseAcquisitionArgs(['--provenance', '--source', 's', '--live', '69daa4c0']).provenance, true);
    for (const bad of [
        ['--source', 's', '--live'],
        ['--source', 's', '--live', '69daa4c'],
        ['--source', 's', '--live', 'XYZXYZXY'],
        ['--source', 's', '--live', live, '--live', live],
        ['--source', 's', '--provenance', '--provenance'],
        ['--source', 's', '--provenance', '--content-only'],
        ['--source', 's', '--check', '--provenance'],
        ['--source', 's', '--check', '--live', live],
        ['--live', live],
    ]) {
        assert.throws(() => parseAcquisitionArgs(bad), /Usage/, bad.join(' '));
    }
});
