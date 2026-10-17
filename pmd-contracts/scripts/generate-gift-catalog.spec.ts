import assert from 'node:assert/strict';
import { it } from 'node:test';
import { dirname, join, resolve } from 'node:path';
import { execFileSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { evaluateCatalog, generateGiftCatalog, main } from './generate-gift-catalog';
import { sameGeneratedCatalog, type GitReader, type PackageLoader } from './pmd-source';

const adapterPath = 'src/app/shared/lib/pokemon-data/pmd-species-adapter.ts';
const generationsPath = 'src/app/shared/lib/pokemon-data/pmd-generations.ts';
const coveragePath = 'src/app/shared/config/sprite-coverage.ts';
const registryPath = 'src/app/shared/config/item-registry.ts';
const balancePath = 'src/app/shared/config/balance.config.ts';

const inputs: Record<string, string> = {
    [adapterPath]: `
        import { pmdGenerations as gens } from './pmd-generations';
        import { hasSprite } from '../../config/sprite-coverage';
        export function getPMDSpriteInfo(name: string) {
            const species = gens.get(9).species.get(name);
            const spriteId = species && hasSprite(species.num) ? String(species.num).padStart(4, '0') : '0000';
            return { spriteId, name: species ? species.name : name };
        }`,
    [generationsPath]: `
        import { Dex } from '@pkmn/dex';
        import { Generations } from '@pkmn/data';
        export const pmdGenerations = new Generations(Dex);`,
    [coveragePath]: `export function hasSprite(dexNo: number): boolean { return dexNo !== 999; }`,
    [registryPath]: `
        import { BALANCE } from './balance.config';
        export const POKE_MONEY_ITEM_ID = 'poke_money';
        const ids = ['poke_money', 'oran_berry', ...Array.from({ length: BALANCE.fillerItems }, (_, i) => 'item_' + i)];
        export const ITEM_REGISTRY = Object.fromEntries(ids.map(id => [id, { id, name: id }]));`,
    [balancePath]: `export const BALANCE = { fillerItems: 200 };`,
};

interface FixtureSpecies {
    name: string;
    num: number;
    forme?: string;
    battleOnly?: string;
    gender?: string;
    genderRatio?: { M: number };
}
interface FixtureMove {
    id: string;
    name: string;
    isZ?: string;
    isMax?: boolean;
}

const named: FixtureSpecies[] = [
    { name: 'Charizard', num: 6, genderRatio: { M: 0.875 } },
    { name: 'Charizard-Mega-X', num: 6, forme: 'Mega-X', battleOnly: 'Charizard' },
    { name: 'Charizard-Gmax', num: 6, forme: 'Gmax' },
    { name: 'Rotom-Wash', num: 479, forme: 'Wash', gender: 'N' },
    { name: 'Magnemite', num: 81, gender: 'N' },
    { name: 'Chansey', num: 113, gender: 'F', genderRatio: { M: 0 } },
    { name: 'Missingno', num: 999 },
];
const filler = (count: number): FixtureSpecies[] =>
    Array.from({ length: count }, (_, i) => ({ name: `Filler${i}`, num: (i % 900) + 1 }));
const fillerMoves = (count: number): FixtureMove[] =>
    Array.from({ length: count }, (_, i) => ({ id: `filler${i}`, name: `Filler ${i}` }));

const species = [...named, ...filler(1000)];
const moves: Record<number, FixtureMove[]> = {
    9: [
        { id: 'tackle', name: 'Tackle' },
        { id: 'breakneckblitz', name: 'Breakneck Blitz', isZ: 'Normalium Z' },
        { id: 'maxflare', name: 'Max Flare', isMax: true },
        ...fillerMoves(700),
    ],
    8: [
        { id: 'tackle', name: 'Old Tackle' },
        { id: 'cut', name: 'Cut' },
    ],
    3: [{ id: 'hiddenpower', name: 'Hidden Power' }],
    2: [{ id: 'ancientmove', name: 'Ancient Move' }],
};

function packagesFor(
    table: FixtureSpecies[] = species,
    moveTable: Record<number, FixtureMove[]> = moves,
    pins: Record<string, string> = {},
): PackageLoader {
    const exports: Record<string, unknown> = {
        '@pkmn/dex': { Dex: { species: table, moves: moveTable } },
        '@pkmn/data': {
            Generations: class {
                constructor(
                    private readonly dex: {
                        species: FixtureSpecies[];
                        moves: Record<number, FixtureMove[]>;
                    },
                ) {}
                get(gen: number) {
                    const list = this.dex.species;
                    return {
                        species: {
                            get: (name: string) => list.find(s => s.name === name),
                            [Symbol.iterator]: () => list[Symbol.iterator](),
                        },
                        moves: {
                            [Symbol.iterator]: () => (this.dex.moves[gen] ?? [])[Symbol.iterator](),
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
    /GIFT_CATALOG_VERSION = '([a-f0-9]{64})'/.exec(output)![1];

void it('emits renderable species with dex and gender, known moves and holdable items', () => {
    const output = generate();
    assert.equal(generate(), output, 'regenerating gives byte-identical output');
    assert.match(output, /\n {8}"Charizard": \{ dexNo: 6, gender: \{ male: 0\.875 \} \},\n/);
    assert.match(output, /\n {8}"Chansey": \{ dexNo: 113, gender: "F" \},\n/);
    assert.match(output, /\n {8}"Magnemite": \{ dexNo: 81, gender: "N" \},\n/);
    assert.match(output, /\n {8}"Rotom-Wash": \{ dexNo: 479, gender: "N" \},\n/);
    // Battle-only and Gigantamax formes and sprite-less species are not giftable.
    assert.doesNotMatch(output, /Mega-X|Gmax|Missingno/);
    // The newest generation names a move; Z, Max and pre-gen-3 moves are absent.
    assert.match(output, /\n {8}"Cut",\n/);
    assert.match(output, /\n {8}"Hidden Power",\n/);
    assert.match(output, /\n {8}"Tackle",\n/);
    assert.doesNotMatch(output, /Old Tackle|Breakneck Blitz|Max Flare|Ancient Move/);
    assert.match(output, /\n {8}"oran_berry",\n/);
    assert.doesNotMatch(output, /poke_money/);
    for (const path of Object.keys(inputs))
        assert.match(output, new RegExp(`// ${path}: [a-f0-9]{64}\n`));
    assert.match(output, /\/\/ @pkmn\/dex: 0\.10\.10 sha512-9fixture==\n/);
    assert.match(output, /\/\/ @pkmn\/data: 0\.10\.10 sha512-10fixture==\n/);
});

void it('emits sorted keys and lists', () => {
    const output = generate();
    const block = (open: string): string[] => {
        const start = output.indexOf(`\n    ${open}\n`);
        const end = output.indexOf('\n    ]', start);
        return output
            .slice(start, end)
            .split('\n')
            .slice(2)
            .map(line => JSON.parse(line.trim().replace(/,$/, '')) as string);
    };
    for (const list of [block('moves: ['), block('items: [')]) {
        assert.ok(list.length > 0);
        assert.deepEqual(
            [...list].sort((a, b) => (a < b ? -1 : a > b ? 1 : 0)),
            list,
        );
    }
    const names = [...output.matchAll(/^ {8}"([^"]+)": \{ dexNo/gm)].map(match => match[1]);
    assert.deepEqual(
        [...names].sort((a, b) => (a < b ? -1 : a > b ? 1 : 0)),
        names,
    );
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
            generate(undefined, packagesFor(species, moves, { '@pkmn/dex': '0.10.11 sha512-x==' })),
        ),
        version,
    );
    assert.notEqual(
        versionOf(
            generate(
                undefined,
                packagesFor(species.map(s => (s.name === 'Chansey' ? { ...s, gender: 'N' } : s))),
            ),
        ),
        version,
    );
    assert.notEqual(
        versionOf(
            generate(
                undefined,
                packagesFor(species, { ...moves, 7: [{ id: 'new', name: 'New' }] }),
            ),
        ),
        version,
    );
});

void it('refuses truncated, missing or invalid input instead of a partial catalogue', () => {
    const replace = (path: string, from: string, to: string) => (p: string) =>
        p === path ? inputs[p].replace(from, to) : inputs[p];
    const refusals: [(path: string) => string, RegExp][] = [
        [p => (p === registryPath ? '' : inputs[p]), /Empty catalog input/],
        [
            p => (p === registryPath ? 'export const ITEM_REGISTRY = {' : inputs[p]),
            /Invalid or truncated/,
        ],
        [
            replace(balancePath, 'fillerItems: 200', 'fillerItems: 150'),
            /Item registry is missing or truncated/,
        ],
        [replace(registryPath, "'item_' + i", "'Item ' + i"), /Invalid registry entry/],
        [replace(registryPath, '{ id, name: id }', '{ name: id }'), /Invalid registry entry/],
        [
            replace(registryPath, "ids = ['poke_money', ", 'ids = ['),
            /Item registry is missing or truncated/,
        ],
        [
            replace(registryPath, "POKE_MONEY_ITEM_ID = 'poke_money'", 'POKE_MONEY_ITEM_ID = 0'),
            /POKE_MONEY_ITEM_ID/,
        ],
        [replace(generationsPath, "'@pkmn/data'", "'@pkmn/sim'"), /Unsupported import: @pkmn\/sim/],
        [
            replace(adapterPath, "'./pmd-generations'", "'../../../../../outside'"),
            /Unsupported catalog dependency/,
        ],
        [replace(adapterPath, '.padStart(4, ', '.padStart(5, '), /Invalid sprite id/],
        [replace(adapterPath, 'species ? species.name : name', "'Pikachu'"), /does not resolve/],
    ];
    for (const [read, error] of refusals) assert.throws(() => generate(read), error);
    const withSpecies = (table: FixtureSpecies[]) => () => generate(undefined, packagesFor(table));
    const swap = (name: string, change: Partial<FixtureSpecies>): FixtureSpecies[] =>
        species.map(s => (s.name === name ? { ...s, ...change } : s));
    assert.throws(withSpecies([...named, ...filler(900)]), /Species data is missing or truncated/);
    assert.throws(withSpecies(swap('Charizard', { name: '__proto__' })), /Invalid species/);
    assert.throws(withSpecies(swap('Charizard', { name: 'C'.repeat(41) })), /Invalid species/);
    assert.throws(
        withSpecies(swap('Charizard', { genderRatio: { M: 1.5 } })),
        /Invalid gender ratio/,
    );
    assert.throws(withSpecies([...species, named[0]]), /Duplicate species/);
    assert.throws(
        () => generate(undefined, packagesFor(species, { ...moves, 9: moves[9].slice(0, 500) })),
        /Move data is missing/,
    );
    assert.throws(
        () =>
            generate(
                undefined,
                packagesFor(species, { ...moves, 8: [{ id: 'cutter', name: 'Tackle' }] }),
            ),
        /ambiguous/,
    );
    assert.throws(
        () =>
            generate(undefined, packagesFor(species, { ...moves, 8: [{ id: 'x', name: ' Cut' }] })),
        /Invalid move/,
    );
    assert.throws(
        () => generate(undefined, packagesFor(species, moves, { '@pkmn/dex': '0.10.10' })),
        /Unpinned package/,
    );
});

void it('requires an explicit verified PMD source and rejects the root repository', () => {
    assert.throws(() => main([]), /Usage/);
    assert.throws(() => main(['--source', 'x', '--write']), /Usage/);
    assert.throws(
        () => generateGiftCatalog(resolve(__dirname, '../../../..'), ''),
        /canonical PMD repository/,
    );
});

function gitFixture() {
    const root = mkdtempSync(join(tmpdir(), 'gift-catalog-provenance-'));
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
    const first = commit('initial catalogue');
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
    const generateFrom = () => generateGiftCatalog(source, '', read, packagesFor());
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
        writeFileSync(join(f.source, balancePath), inputs[balancePath].replace('200', '300'));
        assert.throws(() => f.generateFrom(), /must be clean/);
        f.command(f.source, 'checkout', '--', balancePath);
        writeFileSync(join(f.source, 'untracked.txt'), 'stray');
        assert.throws(() => f.generateFrom(), /must be clean/);
        writeFileSync(join(f.source, 'untracked.txt'), 'no catalogue input changed');
        const advanced = f.commit('unrelated advance');
        f.command(f.source, 'update-ref', 'refs/remotes/origin/main', f.first);
        assert.throws(() => f.generateFrom(), /Local origin\/main is stale/);
        f.command(f.source, 'update-ref', 'refs/remotes/origin/main', advanced);
        // An advance with no input change keeps every byte but the recorded commit.
        const current = f.generateFrom();
        assert.equal(sameGeneratedCatalog(recorded, current), true);
        assert.equal(versionOf(current), versionOf(recorded));
        // A committed input change is read at origin/main and moves the catalogue.
        writeFileSync(join(f.source, balancePath), inputs[balancePath].replace('200', '201'));
        f.commit('more items');
        const grown = f.generateFrom();
        assert.equal(sameGeneratedCatalog(recorded, grown), false);
        assert.match(grown, /\n {8}"item_200",\n/);
    } finally {
        f.dispose();
    }
});
