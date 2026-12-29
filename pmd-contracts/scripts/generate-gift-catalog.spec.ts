import assert from 'node:assert/strict';
import { it } from 'node:test';
import { dirname, join, resolve } from 'node:path';
import { execFileSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import ts from 'typescript';
import {
    evaluateCatalog,
    generateGiftCatalog,
    main,
    type GiftCatalogOutput,
} from './generate-gift-catalog';
import { sameGeneratedCatalog, type GitReader, type PackageLoader } from './pmd-source';

const adapterPath = 'src/app/shared/lib/pokemon-data/pmd-species-adapter.ts';
const generationsPath = 'src/app/shared/lib/pokemon-data/pmd-generations.ts';
const coveragePath = 'src/app/shared/config/sprite-coverage.ts';
const registryPath = 'src/app/shared/config/item-registry.ts';
const balancePath = 'src/app/shared/config/balance.config.ts';
const FIXTURE_DATE = '2026-11-22T10:17:12.000Z';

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
        const special: Record<string, string> = {
            key: 'key', link_box: 'key', joy_ribbon: 'held', sun_ribbon: 'held',
            wreath_ribbon: 'furniture', home_deed: 'tool', story_letter: 'material', box_nifty: 'box',
        };
        export const ITEM_REGISTRY = Object.fromEntries([
            ...ids.map(id => [id, { id, name: id, category: 'food' }]),
            ...Object.entries(special).map(([id, category]) => [id, { id, name: id, category }]),
            ['old_bed', { id: 'old_bed', name: 'old_bed', category: 'furniture', retired: true }],
            ['old_chair', { id: 'old_chair', name: 'old_chair', category: 'furniture', replaced: true }],
            ['red_orb', { id: 'red_orb', name: 'Red Orb', category: 'held', formeFor: 'Groudon' }],
        ]);`,
    [balancePath]: `export const BALANCE = { fillerItems: 200 };`,
};

interface FixtureSpecies {
    name: string;
    num: number;
    forme?: string;
    battleOnly?: string;
    gender?: string;
    genderRatio?: { M: number };
    prevo?: string;
}
interface FixtureMove {
    id: string;
    name: string;
    isZ?: string;
    isMax?: boolean;
}

const named: FixtureSpecies[] = [
    { name: 'Charmander', num: 4, genderRatio: { M: 0.875 } },
    { name: 'Charmeleon', num: 5, genderRatio: { M: 0.875 }, prevo: 'Charmander' },
    { name: 'Charizard', num: 6, genderRatio: { M: 0.875 }, prevo: 'Charmeleon' },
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

/** By generation, species, then move id: the sources @pkmn lists. */
type LearnTable = Record<number, Record<string, Record<string, unknown>>>;
const learnsets: LearnTable = {
    9: {
        Charizard: { tackle: ['9L1', '9S0'], cut: ['9M'] },
        Charmeleon: { filler1: ['8T'] },
        // Egg moves are the base form's; Z, pre-gen-3 and unknown moves are not catalogue moves.
        Charmander: {
            filler2: ['9E'],
            breakneckblitz: ['9L1'],
            ancientmove: ['9L1'],
            mystery: ['9L1'],
        },
        Magnemite: { tackle: ['9L1'] },
    },
    8: { Charizard: { filler3: ['8V'], filler4: ['5D'], filler5: ['8R'] } },
    3: { Charizard: { hiddenpower: ['3T'] } },
    // Generation 2 is older than any generation a move is looked up in.
    2: { Charizard: { filler6: ['2L1'] } },
};
/** Every other gen-9 species learns Cut. */
const defaultLearnset = { cut: ['9M'] };

function packagesFor(
    table: FixtureSpecies[] = species,
    moveTable: Record<number, FixtureMove[]> = moves,
    pins: Record<string, string> = {},
    learnTable: LearnTable = learnsets,
    fallback: Record<string, unknown> | null = defaultLearnset,
): PackageLoader {
    const exports: Record<string, unknown> = {
        '@pkmn/dex': { Dex: { species: table, moves: moveTable, learnsets: learnTable } },
        '@pkmn/data': {
            Generations: class {
                constructor(
                    private readonly dex: {
                        species: FixtureSpecies[];
                        moves: Record<number, FixtureMove[]>;
                        learnsets: LearnTable;
                    },
                ) {}
                get(gen: number) {
                    const list = this.dex.species;
                    const find = (name: string) => list.find(s => s.name === name);
                    const learnsetOf = (name: string): unknown => {
                        const table = this.dex.learnsets[gen] ?? {};
                        if (Object.hasOwn(table, name)) return table[name];
                        return gen === 9 && fallback ? fallback : undefined;
                    };
                    return {
                        species: { get: find, [Symbol.iterator]: () => list[Symbol.iterator]() },
                        moves: {
                            [Symbol.iterator]: () => (this.dex.moves[gen] ?? [])[Symbol.iterator](),
                        },
                        learnsets: {
                            // @pkmn's walk: the species, then each pre-evolution, while each has one.
                            async *all(specie: FixtureSpecies) {
                                for (let s: FixtureSpecies | undefined = specie; s; ) {
                                    const learnset = learnsetOf(s.name);
                                    if (learnset === undefined) return;
                                    yield await Promise.resolve({ learnset });
                                    s = s.prevo ? find(s.prevo) : undefined;
                                }
                            },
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

const generateBoth = (
    read: (path: string) => string = path => inputs[path],
    packages = packagesFor(),
): Promise<GiftCatalogOutput> => evaluateCatalog('a'.repeat(40), read, packages, FIXTURE_DATE);
const generate = async (
    read?: (path: string) => string,
    packages?: PackageLoader,
): Promise<string> => (await generateBoth(read, packages)).catalog;

const versionOf = (output: string): string =>
    /GIFT_CATALOG_VERSION = '([a-f0-9]{64})'/.exec(output)![1];

/** Evaluate both generated modules, as the lib compiles them, for `giftLearnset`. */
function learnsetsOf(output: GiftCatalogOutput) {
    const evaluate = (text: string, require?: (specifier: string) => unknown) => {
        const exports: Record<string, unknown> = {};
        const js = ts.transpileModule(text, {
            compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 },
        }).outputText;
        // This realm, so the decoded arrays compare strictly against literals.
        new Function('exports', 'require', js)(exports, require);
        return exports;
    };
    const catalog = evaluate(output.catalog);
    const { giftLearnset } = evaluate(output.learnsets, specifier => {
        assert.equal(specifier, './gift-catalog.generated');
        return catalog;
    });
    return giftLearnset as (species: string) => Record<string, string[]> | undefined;
}

void it('gives a form the Substitute doll stands in for, under its own dex number (pmd-online doc 109)', async () => {
    const doll = `${inputs[adapterPath]}
        export function canLiveWild(name: string) { return name === 'Missingno'; }`;
    const output = await generate(path => (path === adapterPath ? doll : inputs[path]));
    assert.match(output, /"Missingno": \{ dexNo: 999, /);
});

void it('emits renderable species with dex and gender, known moves and holdable items', async () => {
    const output = await generate();
    assert.equal(await generate(), output, 'regenerating gives byte-identical output');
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

void it('emits sorted keys and lists', async () => {
    const output = await generate();
    const block = (open: string): string[] => {
        const start = output.indexOf(`\n    ${open}\n`);
        const end = output.indexOf('\n    ]', start);
        return output
            .slice(start, end)
            .split('\n')
            .slice(2)
            .map(line => JSON.parse(line.trim().replace(/,$/, '')) as string);
    };
    for (const list of [block('moves: ['), block('items: ['), block('plainItems: [')]) {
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

void it('emits plain items: the items minus key items, deeds, story items, held ribbons and withdrawn items', async () => {
    const output = await generate();
    const block = (open: string): string[] => {
        const start = output.indexOf(`\n    ${open}\n`);
        const end = output.indexOf('\n    ]', start);
        return output
            .slice(start, end)
            .split('\n')
            .slice(2)
            .map(line => JSON.parse(line.trim().replace(/,$/, '')) as string);
    };
    const items = block('items: [');
    const plain = block('plainItems: [');
    assert.deepEqual(
        items.filter(item => !plain.includes(item)),
        [
            'home_deed',
            'joy_ribbon',
            'key',
            'link_box',
            'old_bed',
            'old_chair',
            'red_orb',
            'story_letter',
            'sun_ribbon',
        ],
    );
    assert.ok(plain.every(item => items.includes(item)));
    // A furniture piece named for a ribbon is not a ribbon; a deposit box is loot.
    assert.ok(plain.includes('wreath_ribbon') && plain.includes('box_nifty'));
    assert.ok(!plain.includes('poke_money'));
    assert.match(output, /\nexport function isGiftPlainItem\(itemId: string\): boolean \{\n/);
});

void it('moves the version when any evaluated input or package pin changes, and only then', async () => {
    const base = await generate();
    const version = versionOf(base);
    assert.equal(
        versionOf(
            (
                await evaluateCatalog(
                    'b'.repeat(40),
                    path => inputs[path],
                    packagesFor(),
                    FIXTURE_DATE,
                )
            ).catalog,
        ),
        version,
    );
    for (const path of Object.keys(inputs)) {
        const changed = await generate(p =>
            p === path ? inputs[p] + '\n// unrelated comment\n' : inputs[p],
        );
        assert.notEqual(versionOf(changed), version, path);
        assert.equal(sameGeneratedCatalog(base, changed), false);
    }
    assert.notEqual(
        versionOf(
            await generate(
                undefined,
                packagesFor(species, moves, { '@pkmn/dex': '0.10.11 sha512-x==' }),
            ),
        ),
        version,
    );
    assert.notEqual(
        versionOf(
            await generate(
                undefined,
                packagesFor(species.map(s => (s.name === 'Chansey' ? { ...s, gender: 'N' } : s))),
            ),
        ),
        version,
    );
    assert.notEqual(
        versionOf(
            await generate(
                undefined,
                packagesFor(species, { ...moves, 7: [{ id: 'new', name: 'New' }] }),
            ),
        ),
        version,
    );
});

void it('moves the version when only a learnset changes', async () => {
    const base = await generateBoth();
    const changes: LearnTable[] = [
        // A move changes category, joins a learnset or is learned in one more generation.
        { ...learnsets, 9: { ...learnsets[9], Charizard: { tackle: ['9L1'], cut: ['9T'] } } },
        { ...learnsets, 9: { ...learnsets[9], Magnemite: { tackle: ['9L1'], cut: ['9M'] } } },
        { ...learnsets, 7: { Charizard: { filler7: ['7M'] } } },
    ];
    for (const table of changes) {
        const changed = await generateBoth(undefined, packagesFor(species, moves, {}, table));
        assert.notEqual(versionOf(changed.catalog), versionOf(base.catalog));
        assert.equal(sameGeneratedCatalog(base.learnsets, changed.learnsets), false);
        // The catalogue proper is unchanged: only its version line moved.
        assert.equal(
            changed.catalog.replace(versionOf(changed.catalog), versionOf(base.catalog)),
            base.catalog,
        );
    }
    // A pre-gen-3 source is not read, so it changes nothing.
    const ancient = await generateBoth(
        undefined,
        packagesFor(species, moves, {}, { ...learnsets, 2: { Charizard: { cut: ['2T'] } } }),
    );
    assert.deepEqual(ancient, base);
});

void it('emits learnsets by source category, across pre-evolutions and generations', async () => {
    const output = await generateBoth();
    assert.equal((await generateBoth()).learnsets, output.learnsets, 'byte-identical');
    assert.match(output.learnsets, /^\/\/ Canonical PMD origin\/main commit: a{40}$/m);
    assert.match(output.learnsets, /const ROWS = \/\* @__PURE__ \*\/ table\(\{\n/);
    const giftLearnset = learnsetsOf(output);
    assert.deepEqual(
        { ...giftLearnset('Charizard') },
        {
            levelUp: ['Tackle'],
            // Charmander's egg move; Charmeleon's tutor move.
            egg: ['Filler 2'],
            machine: ['Cut'],
            tutor: ['Filler 1', 'Hidden Power'],
            // An event (S), Virtual Console (V), Dream World (D) and restricted (R) source, from
            // generation 8's data as well as 9's.
            event: ['Filler 3', 'Filler 4', 'Filler 5', 'Tackle'],
        },
    );
    // A base form never learns its evolutions' moves; Z, pre-gen-3 and unknown moves are dropped.
    assert.deepEqual(
        { ...giftLearnset('Charmander') },
        {
            levelUp: [],
            egg: ['Filler 2'],
            machine: [],
            tutor: [],
            event: [],
        },
    );
    assert.doesNotMatch(output.learnsets, /Breakneck|Ancient|mystery|Filler 6/);
    assert.deepEqual(giftLearnset('Magnemite')!.levelUp, ['Tackle']);
    // Identical rows name the first species holding them.
    assert.match(output.learnsets, /\n {4}"Chansey": \[\[\], \[\], \[\d+\], \[\], \[\]\],\n/);
    assert.match(output.learnsets, /\n {4}"Filler0": "Chansey",\n/);
    assert.deepEqual({ ...giftLearnset('Filler0') }, { ...giftLearnset('Chansey') });
    assert.deepEqual(giftLearnset('Filler0')!.machine, ['Cut']);
    for (const absent of ['Charizard-Mega-X', 'Missingno', '__proto__', 'constructor']) {
        assert.equal(giftLearnset(absent), undefined, absent);
    }
});

void it('refuses truncated, missing or invalid input instead of a partial catalogue', async () => {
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
        [
            replace(
                registryPath,
                "{ id, name: id, category: 'food' }",
                "{ name: id, category: 'food' }",
            ),
            /Invalid registry entry/,
        ],
        [
            replace(registryPath, "{ id, name: id, category: 'food' }", '{ id, name: id }'),
            /Invalid registry entry: poke_money/,
        ],
        [
            replace(registryPath, "category: 'food' }", "category: 'gadget' }"),
            /Unclassified item category gadget \(oran_berry\)/,
        ],
        [
            replace(registryPath, "home_deed: 'tool'", "home_deed: 'deed'"),
            /Unclassified item category deed/,
        ],
        [
            replace(registryPath, "category: 'food' }", "category: 'key' }"),
            /Plain items are missing or truncated/,
        ],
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
    for (const [read, error] of refusals) await assert.rejects(generate(read), error);
    const withSpecies = (table: FixtureSpecies[]) => generate(undefined, packagesFor(table));
    const swap = (name: string, change: Partial<FixtureSpecies>): FixtureSpecies[] =>
        species.map(s => (s.name === name ? { ...s, ...change } : s));
    await assert.rejects(
        withSpecies([...named, ...filler(900)]),
        /Species data is missing or truncated/,
    );
    await assert.rejects(withSpecies(swap('Charizard', { name: '__proto__' })), /Invalid species/);
    await assert.rejects(
        withSpecies(swap('Charizard', { name: 'C'.repeat(41) })),
        /Invalid species/,
    );
    await assert.rejects(
        withSpecies(swap('Charizard', { genderRatio: { M: 1.5 } })),
        /Invalid gender ratio/,
    );
    await assert.rejects(withSpecies([...species, named[0]]), /Duplicate species/);
    await assert.rejects(
        generate(undefined, packagesFor(species, { ...moves, 9: moves[9].slice(0, 500) })),
        /Move data is missing/,
    );
    await assert.rejects(
        generate(
            undefined,
            packagesFor(species, { ...moves, 8: [{ id: 'cutter', name: 'Tackle' }] }),
        ),
        /ambiguous/,
    );
    await assert.rejects(
        generate(undefined, packagesFor(species, { ...moves, 8: [{ id: 'x', name: ' Cut' }] })),
        /Invalid move/,
    );
    await assert.rejects(
        generate(undefined, packagesFor(species, moves, { '@pkmn/dex': '0.10.10' })),
        /Unpinned package/,
    );
    // Learnsets: too few species learning anything, or a source or shape @pkmn never emits.
    const withLearnsets = (
        table: LearnTable,
        fallback: Record<string, unknown> | null = defaultLearnset,
    ) => generate(undefined, packagesFor(species, moves, {}, table, fallback));
    await assert.rejects(withLearnsets(learnsets, null), /Learnset data is missing or truncated/);
    await assert.rejects(withLearnsets(learnsets, {}), /Learnset data is missing or truncated/);
    await assert.rejects(
        withLearnsets(learnsets, { cut: ['9M'], tackle: ['9X'] }),
        /Unknown learnset source/,
    );
    await assert.rejects(withLearnsets(learnsets, { cut: ['M'] }), /Unknown learnset source/);
    await assert.rejects(withLearnsets(learnsets, { cut: [] }), /Invalid learnset sources/);
    await assert.rejects(withLearnsets(learnsets, { cut: '9M' }), /Invalid learnset sources/);
    await assert.rejects(
        withLearnsets({ ...learnsets, 9: { ...learnsets[9], Magnemite: null as never } }),
        /Invalid learnset for Magnemite/,
    );
});

void it('requires an explicit verified PMD source and rejects the root repository', async () => {
    await assert.rejects(main([]), /Usage/);
    await assert.rejects(main(['--source', 'x', '--write']), /Usage/);
    await assert.rejects(
        generateGiftCatalog(resolve(__dirname, '../../../../..'), () => ''),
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
    const generateFrom = async () =>
        (await generateGiftCatalog(source, () => '', read, packagesFor())).catalog;
    return {
        source,
        first,
        commit,
        command,
        generateFrom,
        dispose: () => rmSync(root, { recursive: true, force: true }),
    };
}

void it('reads committed origin/main only, refusing a stale tracking ref or a dirty checkout', async () => {
    const f = gitFixture();
    try {
        const recorded = await f.generateFrom();
        assert.match(recorded, new RegExp(`origin/main commit: ${f.first}\n`));
        writeFileSync(join(f.source, balancePath), inputs[balancePath].replace('200', '300'));
        await assert.rejects(f.generateFrom(), /must be clean/);
        f.command(f.source, 'checkout', '--', balancePath);
        writeFileSync(join(f.source, 'untracked.txt'), 'stray');
        await assert.rejects(f.generateFrom(), /must be clean/);
        writeFileSync(join(f.source, 'untracked.txt'), 'no catalogue input changed');
        const advanced = f.commit('unrelated advance');
        f.command(f.source, 'update-ref', 'refs/remotes/origin/main', f.first);
        await assert.rejects(f.generateFrom(), /Local origin\/main is stale/);
        f.command(f.source, 'update-ref', 'refs/remotes/origin/main', advanced);
        // An advance with no input change keeps every byte but the recorded commit.
        const current = await f.generateFrom();
        assert.equal(sameGeneratedCatalog(recorded, current), true);
        assert.equal(versionOf(current), versionOf(recorded));
        // A committed input change is read at origin/main and moves the catalogue.
        writeFileSync(join(f.source, balancePath), inputs[balancePath].replace('200', '201'));
        f.commit('more items');
        const grown = await f.generateFrom();
        assert.equal(sameGeneratedCatalog(recorded, grown), false);
        assert.match(grown, /\n {8}"item_200",\n/);
    } finally {
        f.dispose();
    }
});

void it("records its source commit and that commit's date outside the version", async () => {
    const { catalog } = await generateBoth();
    assert.ok(
        catalog.includes(
            `export const GIFT_CATALOG_SOURCE = { commit: '${'a'.repeat(
                40,
            )}', committedAt: '${FIXTURE_DATE}' } as const;`,
        ),
    );
    const later = (
        await evaluateCatalog(
            'a'.repeat(40),
            path => inputs[path],
            packagesFor(),
            '2026-12-01T00:00:00.000Z',
        )
    ).catalog;
    assert.equal(versionOf(later), versionOf(catalog));
    assert.equal(sameGeneratedCatalog(catalog, later), true);
    await assert.rejects(
        evaluateCatalog('a'.repeat(40), path => inputs[path], packagesFor(), '2026-12-01'),
        /Invalid source commit date/,
    );
});
