import assert from 'node:assert/strict';
import { it } from 'node:test';
import ts from 'typescript';
import { drawnFrom, evaluateTable, formerMiniBosses, gateOf, readStringConstant, strongestOf } from './generate-legality-table';
import { sameCatalogContent, sameGeneratedCatalog, type PackageLoader } from './pmd-source';

const adapterPath = 'src/app/shared/lib/pokemon-data/pmd-species-adapter.ts';
const generationsPath = 'src/app/shared/lib/pokemon-data/pmd-generations.ts';
const legendaryPath = 'src/app/shared/lib/pokemon-data/legendary.ts';
const registryPath = 'src/app/shared/config/dungeon-registry.ts';
const pitPath = 'src/app/shared/config/pit-config.ts';
const spawnPath = 'src/app/features/dungeon/config/dungeon-spawn-tables.generated.ts';
const townPath = 'src/app/shared/config/town/town-features.ts';
const gateRowsPath = 'src/app/features/dungeon/ui/dialog/dungeon-select-dialog/gate-rows.ts';
const FIXTURE_DATE = '2026-12-14T10:00:00.000Z';
const COMMIT = 'a'.repeat(40);

/** 104 dungeons: a group boss first, then a legendary guardian each (the real registry's shape). */
const inputs: Record<string, string> = {
    [adapterPath]: `
        import { pmdGenerations as gens } from './pmd-generations';
        export function getPMDSpriteInfo(name: string) {
            const species = gens.get(9).species.get(name);
            return { spriteId: species ? String(species.num).padStart(4, '0') : '0000', name: species ? species.name : name };
        }`,
    [generationsPath]: `
        import { Dex } from '@pkmn/dex';
        import { Generations } from '@pkmn/data';
        export const pmdGenerations = new Generations(Dex);`,
    [legendaryPath]: `
        import { pmdGenerations } from './pmd-generations';
        export const LEGENDARY_TAGS: readonly string[] = ['Legendary', 'Mythical'];
        export function isLegendarySpecies(name: string): boolean {
            const tags = pmdGenerations.get(9).species.get(name)?.tags ?? [];
            return tags.some((tag: string) => LEGENDARY_TAGS.includes(tag));
        }`,
    [registryPath]: `
        const def = (index: number, id: string, species: string, count?: number) => ({ id, index, floors: 10, boss: count ? { species, count } : { species } });
        export const DUNGEON_REGISTRY = [
            def(1, 'tiny-woods', 'Bidoof', 2),
            def(2, 'frosty-forest', 'Articuno'),
            def(3, 'western-cave', 'Mewtwo'),
            ...Array.from({ length: 101 }, (_, i) => def(i + 4, 'dungeon-' + (i + 4), 'Legend' + i)),
        ];`,
    [pitPath]: `
        import { PIT_BOSS_INTERVAL } from '@singularity/pmd-contracts';
        import { DUNGEON_REGISTRY } from './dungeon-registry';
        export { PIT_BOSS_INTERVAL };
        export const PIT_SEGMENT_FLOORS = 5;
        export function pitSegmentDef(floor: number) {
            return DUNGEON_REGISTRY[Math.floor((Math.max(1, floor) - 1) / PIT_SEGMENT_FLOORS) % DUNGEON_REGISTRY.length];
        }
        export function pitFloorInBand(floor: number, band: readonly [number, number] | undefined, dungeonFloors: number, slot: { at: number; of: number }) {
            if (!band) return true;
            const from = Math.floor(((band[0] - 1) * slot.of) / dungeonFloors) + 1;
            return slot.at >= from && slot.at <= Math.ceil((band[1] * slot.of) / dungeonFloors);
        }`,
    // Tiny Woods: the strongest is a legendary, the next left the deep floors, one has no sprite, two tie for third.
    [spawnPath]: `
        const wild = (species: string, floors?: [number, number]) => (floors ? { species, weight: 10, floors } : { species, weight: 10 });
        export const DUNGEON_SPAWN_TABLES: Record<string, unknown[]> = {
            'tiny-woods': [
                wild('Mewtwo'), wild('Filler600', [1, 7]), wild('Undrawn'), wild('Filler500'), wild('Filler400', [1, 3]), wild('Filler400', [9, 10]),
                wild('Zebstrika'), wild('Bidoof'), wild('Charmander'), wild('Filler650', [1, 6]),
            ],
            // Up to its floor 8 of 10: on the last of four fighting floors, not of five.
            'frosty-forest': [wild('Filler600', [1, 8]), wild('Filler500'), wild('Filler400'), wild('Zebstrika'), wild('Charmander')],
            'western-cave': [wild('Charmander')],
            ...Object.fromEntries(Array.from({ length: 101 }, (_, i) => ['dungeon-' + (i + 4), [wild('Charmander')]])),
        };`,
    [townPath]: `
        export const TOWN_FEATURES = [
            { id: 'chat', unlock: { kind: 'beat', beat: 'act1.guild-induction' }, beat: 'square.chat-intro', slowPath: { kind: 'rank', tier: 2 } },
            {
                id: 'pond',
                unlock: { kind: 'all', of: [{ kind: 'beat', beat: 'act1.first-graypatch' }, { kind: 'cleared', dungeonId: 'tiny-woods' }] },
                beat: 'square.pond',
                keyBase: 'story.square.pond',
                slowPath: { kind: 'rank', tier: 2 },
            },
        ];
        export function getTownFeature(id: string) { return TOWN_FEATURES.find(f => f.id === id)!; }`,
    // Never evaluated: it imports the game's UI. Only its syntax is read.
    [gateRowsPath]: `
        import { Component } from '@angular/core';
        export const RAID_LEVELS = { min: 1 };
        /** The pit and the raid open once the first dungeon proves the loop. */
        export const SPECIALS_OPEN_AFTER = 'tiny-woods';`,
};

interface FixtureSpecies {
    name: string;
    num: number;
    forme?: string;
    battleOnly?: string;
    prevo?: string;
    tags?: string[];
    /** The base stat total, split over six stats (300 when left out). */
    total?: number;
}

const named: FixtureSpecies[] = [
    { name: 'Bidoof', num: 399, total: 360 },
    { name: 'Articuno', num: 144, tags: ['Sub-Legendary', 'Legendary'] },
    { name: 'Mewtwo', num: 150, tags: ['Legendary'], total: 680 },
    { name: 'Mewtwo-Mega-X', num: 150, forme: 'Mega-X', battleOnly: 'Mewtwo', tags: ['Legendary'] },
    { name: 'Charmander', num: 4 },
    { name: 'Charmeleon', num: 5, prevo: 'Charmander' },
    { name: 'Charizard-Gmax', num: 6, forme: 'Gmax' },
    // No sprite in the gift catalogue's sense, but a species a save can name.
    { name: 'Zebstrika', num: 523, total: 360 },
    { name: 'Nihilego', num: 793, tags: ['Ultra Beast'] },
    // Its sprite id is the placeholder's, 0000.
    { name: 'Undrawn', num: 0, total: 700 },
];
const legends: FixtureSpecies[] = Array.from({ length: 140 }, (_, i) => ({ name: `Legend${i}`, num: 1000 + i, tags: ['Mythical'] }));
const filler: FixtureSpecies[] = Array.from({ length: 1000 }, (_, i) => ({ name: `Filler${i}`, num: (i % 900) + 1, total: i === 0 ? 300 : 299 + (i % 700) }));
const species = [...named, ...legends, ...filler];

const moves: Record<number, { id: string; name: string; isZ?: string; isMax?: boolean }[]> = {
    9: [
        { id: 'tackle', name: 'Tackle' },
        { id: 'ember', name: 'Ember' },
        { id: 'psystrike', name: 'Psystrike' },
        { id: 'breakneckblitz', name: 'Breakneck Blitz', isZ: 'Normalium Z' },
        { id: 'maxflare', name: 'Max Flare', isMax: true },
        ...Array.from({ length: 700 }, (_, i) => ({ id: `filler${i}`, name: `Filler ${i}` })),
    ],
    8: [{ id: 'tackle', name: 'Old Tackle' }, { id: 'cut', name: 'Cut' }],
    3: [{ id: 'hiddenpower', name: 'Hidden Power' }],
};

type LearnTable = Record<number, Record<string, Record<string, unknown>>>;
const learnsets: LearnTable = {
    9: {
        // An event move also learnable by play is learnable, not event-only.
        Mewtwo: { psystrike: ['9L1'], tackle: ['9S0'], filler1: ['8S1', '8M'] },
        Charmeleon: { filler2: ['9T'] },
        // Egg moves are the base form's; Z moves and unknown ids are not moves here.
        Charmander: { ember: ['9E'], breakneckblitz: ['9L1'], mystery: ['9L1'] },
    },
    8: { Zebstrika: { cut: ['8M'], filler3: ['5D'] } },
    3: { Mewtwo: { hiddenpower: ['3T'] } },
};
/** Every other gen-9 species learns Tackle. */
const defaultLearnset = { tackle: ['9L1'] };

function packagesFor(table: FixtureSpecies[] = species): PackageLoader {
    const exports: Record<string, unknown> = {
        '@pkmn/dex': { Dex: { species: table } },
        '@pkmn/data': {
            Generations: class {
                constructor(private readonly dex: { species: FixtureSpecies[] }) {}
                get(gen: number) {
                    const list = this.dex.species.map(s => {
                        const rest = (s.total ?? 300) - 5;
                        return { tags: [], baseStats: { hp: rest, atk: 1, def: 1, spa: 1, spd: 1, spe: 1 }, ...s };
                    });
                    const find = (name: string) => list.find(s => s.name === name);
                    const learnsetOf = (name: string): unknown => {
                        const byGen = learnsets[gen] ?? {};
                        if (Object.hasOwn(byGen, name)) return byGen[name];
                        return gen === 9 ? defaultLearnset : undefined;
                    };
                    return {
                        species: { get: find, [Symbol.iterator]: () => list[Symbol.iterator]() },
                        moves: { [Symbol.iterator]: () => (moves[gen] ?? [])[Symbol.iterator]() },
                        learnsets: {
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
    return name => ({ pin: `0.10.10 sha512-${name.length}fixture==`, exports: exports[name] });
}

const generate = (read: (path: string) => string = path => inputs[path], packages = packagesFor(), recorded?: string) =>
    evaluateTable(COMMIT, read, packages, FIXTURE_DATE, recorded);
const withInput = (path: string, text: string) => (p: string) => (p === path ? text : inputs[p]);

/** Evaluate the generated module, as the library compiles it. */
function load(output: string) {
    const exports: Record<string, unknown> = {};
    const js = ts.transpileModule(output, {
        compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 },
    }).outputText;
    // This realm, so the decoded arrays compare strictly against literals.
    new Function('exports', 'require', js)(exports, () => assert.fail('the table imports nothing'));
    return exports as {
        LEGALITY_TABLE: {
            moves: string[];
            guardians: { dungeon: string; species: string; joins: 'any' | 'shiny' }[];
            legendaries: string[];
            pit: { segmentFloors: number; miniBosses: string[][]; miniBossDraws: string[][][] };
            opens: Record<'pit' | 'raid' | 'pond', unknown>;
        };
        FORMER_PIT_MINI_BOSSES: Record<string, { miniBosses: string[]; miniBossDraws: string[][] }>;
        LEGALITY_TABLE_VERSION: string;
        legalLearnset(species: string): { learnable: string[]; event: string[] } | undefined;
    };
}

void it('counts a form the Substitute doll stands in for among the strongest of its floor (pmd-online doc 109)', async () => {
    const first = (output: string) => load(output).LEGALITY_TABLE.pit.miniBosses[0];
    assert.ok(!first(await generate()).includes('Undrawn'));
    const doll = `${inputs[adapterPath]}
        export function canLiveWild(name: string) { return name === 'Undrawn'; }`
        .replace("species ? String", "species && species.num ? String");
    assert.ok(first(await generate(withInput(adapterPath, doll))).includes('Undrawn'));
});

void it('emits every species outside battle with its learnable and event-only moves', async () => {
    const output = await generate();
    assert.equal(await generate(), output, 'regenerating gives byte-identical output');
    const { legalLearnset, LEGALITY_TABLE } = load(output);
    // Generations 9 down to 3; the newest generation names a move; no Z or Max moves.
    assert.ok(LEGALITY_TABLE.moves.includes('Tackle') && LEGALITY_TABLE.moves.includes('Hidden Power'));
    assert.ok(!LEGALITY_TABLE.moves.some(move => /Old Tackle|Breakneck|Max Flare/.test(move)));
    assert.deepEqual(legalLearnset('Mewtwo'), {
        learnable: ['Filler 1', 'Hidden Power', 'Psystrike'],
        event: ['Tackle'],
    });
    // A pre-evolution's moves, egg moves included.
    assert.deepEqual(legalLearnset('Charmeleon'), { learnable: ['Ember', 'Filler 2'], event: [] });
    // Every generation's learnset counts, not only gen 9's.
    assert.deepEqual(legalLearnset('Zebstrika'), { learnable: ['Cut', 'Tackle'], event: ['Filler 3'] });
    // Identical rows are shared, and read back the same.
    assert.match(output, /\n {4}"Filler1": "Articuno",\n/);
    assert.deepEqual(legalLearnset('Filler1'), legalLearnset('Bidoof'));
    // Battle-only and Gigantamax formes are no roster species; unknown names have no learnset.
    assert.equal(legalLearnset('Mewtwo-Mega-X'), undefined);
    assert.equal(legalLearnset('Charizard-Gmax'), undefined);
    assert.equal(legalLearnset('constructor'), undefined);
    // Every input is hashed, gate-rows.ts too, though it is only parsed.
    for (const path of Object.keys(inputs)) assert.match(output, new RegExp(`// ${path}: [a-f0-9]{64}\n`));
    assert.match(output, /\/\/ @pkmn\/dex: 0\.10\.10 sha512-9fixture==\n/);
});

void it('emits the guardians in order, the legendaries, and when the Pit, the raid and the pond open', async () => {
    const { LEGALITY_TABLE } = load(await generate());
    assert.equal(LEGALITY_TABLE.guardians.length, 104);
    assert.deepEqual(LEGALITY_TABLE.guardians.slice(0, 3), [
        { dungeon: 'tiny-woods', species: 'Bidoof', joins: 'shiny' },
        { dungeon: 'frosty-forest', species: 'Articuno', joins: 'any' },
        { dungeon: 'western-cave', species: 'Mewtwo', joins: 'any' },
    ]);
    // pmd-online's own definition: no Ultra Beast, no battle-only forme.
    assert.ok(LEGALITY_TABLE.legendaries.includes('Mewtwo') && LEGALITY_TABLE.legendaries.includes('Articuno'));
    assert.ok(!LEGALITY_TABLE.legendaries.includes('Nihilego') && !LEGALITY_TABLE.legendaries.includes('Mewtwo-Mega-X'));
    assert.equal(LEGALITY_TABLE.pit.segmentFloors, 5);
    assert.deepEqual(LEGALITY_TABLE.opens, {
        pit: { kind: 'cleared', dungeonId: 'tiny-woods' },
        raid: { kind: 'cleared', dungeonId: 'tiny-woods' },
        pond: {
            kind: 'any',
            of: [
                { kind: 'beat', beat: 'square.pond' },
                { kind: 'all', of: [{ kind: 'beat', beat: 'act1.first-graypatch' }, { kind: 'cleared', dungeonId: 'tiny-woods' }] },
                { kind: 'rank', tier: 2 },
            ],
        },
    });
});

void it('emits who a mini boss can be: the strongest wild Pokémon on each segment\'s last floor', async () => {
    const { miniBosses } = load(await generate()).LEGALITY_TABLE.pit;
    assert.equal(miniBosses.length, 104, 'one row a segment');
    // No legendary, nothing off the last floor (Filler650), nothing undrawn; a second band counts; the tie for third is whole. Every reading of the
    // segment, down to three fighting floors, whose last one Filler600 is on.
    assert.deepEqual(miniBosses[0], ['Bidoof', 'Filler400', 'Filler500', 'Filler600', 'Zebstrika']);
    assert.deepEqual(miniBosses[1], ['Filler400', 'Filler500', 'Filler600', 'Zebstrika']);
    // Fewer than three wild species is all of them.
    assert.deepEqual(miniBosses[2], ['Charmander']);
});

void it('emits the three a mini boss is drawn from, strongest first, and both lists where a rest floor changes them', async () => {
    const { miniBossDraws } = load(await generate()).LEGALITY_TABLE.pit;
    assert.equal(miniBossDraws.length, 104, 'one row a segment');
    // Filler600 lives on floors 1 to 7 of 10: on the last of three fighting floors, not of four. Bidoof wins the tie by name.
    assert.deepEqual(miniBossDraws[0], [['Filler500', 'Filler400', 'Bidoof'], ['Filler600', 'Filler500', 'Filler400']]);
    // On the last of either: one list.
    assert.deepEqual(miniBossDraws[1], [['Filler600', 'Filler500', 'Filler400']]);
    assert.deepEqual(miniBossDraws[2], [['Charmander']]);
});

void it('carries over the mini bosses a new table drops, however often it moves', async () => {
    const pool = (species: string) => withInput(spawnPath, inputs[spawnPath].replace("'western-cave': [wild('Charmander')]", `'western-cave': [wild('${species}')]`));
    const former = (output: string) => load(output).FORMER_PIT_MINI_BOSSES;
    const first = await generate();
    assert.deepEqual(former(first), {}, 'a first generation has none');
    assert.equal(await generate(undefined, undefined, first), first, 'nothing moved, nothing carried');

    const second = await generate(pool('Bidoof'), undefined, first);
    assert.deepEqual(load(second).LEGALITY_TABLE.pit.miniBosses[2], ['Bidoof']);
    assert.deepEqual(former(second), { 'western-cave': { miniBosses: ['Charmander'], miniBossDraws: [['Charmander']] } });
    // The version is the game's alone, and a check against the file on disk is stable.
    assert.equal(load(second).LEGALITY_TABLE_VERSION, load(await generate(pool('Bidoof'))).LEGALITY_TABLE_VERSION);
    assert.equal(await generate(pool('Bidoof'), undefined, second), second);

    // A second move keeps both; one that comes back is current again.
    const third = await generate(pool('Zebstrika'), undefined, second);
    assert.deepEqual(former(third)['western-cave'], { miniBosses: ['Bidoof', 'Charmander'], miniBossDraws: [['Bidoof'], ['Charmander']] });
    const back = await generate(undefined, undefined, third);
    assert.deepEqual(former(back)['western-cave'], { miniBosses: ['Bidoof', 'Zebstrika'], miniBossDraws: [['Zebstrika'], ['Bidoof']] });
});

void it('refuses to replace a module whose mini bosses it cannot read', () => {
    assert.deepEqual(formerMiniBosses(undefined, {}), {});
    assert.throws(() => formerMiniBosses('export const OTHER = 1;', {}), /no mini bosses to carry over/);
});

void it('ranks by base stat total and keeps every species level with the third', () => {
    const totals = (list: Record<string, number>) => new Map(Object.entries(list));
    assert.deepEqual(strongestOf(totals({ D: 1, C: 2, A: 4, B: 3 })), ['A', 'B', 'C']);
    assert.deepEqual(strongestOf(totals({ D: 2, C: 2, E: 2, A: 4, B: 3, F: 1 })), ['A', 'B', 'C', 'D', 'E']);
    assert.deepEqual(strongestOf(new Map()), []);
    // The game itself breaks the tie by name.
    assert.deepEqual(drawnFrom(totals({ E: 2, D: 2, C: 2, A: 4, B: 3 })), ['A', 'B', 'C']);
});

void it('a provenance-only change passes the check; a content change fails even content-only', async () => {
    const output = await generate();
    const later = output.replace(`commit: ${COMMIT}`, `commit: ${'b'.repeat(40)}`);
    assert.ok(sameGeneratedCatalog(output, later));
    // balance.config moves every input hash and the version, not the content.
    const rehashed = await generate(withInput(registryPath, `${inputs[registryPath]}\n// tuned`));
    assert.ok(!sameGeneratedCatalog(output, rehashed));
    assert.ok(sameCatalogContent(output, rehashed));
    const moved = await generate(withInput(gateRowsPath, inputs[gateRowsPath].replace("'tiny-woods'", "'frosty-forest'")));
    assert.ok(!sameCatalogContent(output, moved));
});

void it('refuses inputs it cannot read faithfully', async () => {
    const refuses = async (read: (path: string) => string, pattern: RegExp, packages?: PackageLoader) =>
        assert.rejects(generate(read, packages), pattern);
    // SPECIALS_OPEN_AFTER computed, missing or naming no dungeon.
    await refuses(withInput(gateRowsPath, "export const SPECIALS_OPEN_AFTER = ['tiny', 'woods'].join('-');"), /not a string literal/);
    await refuses(withInput(gateRowsPath, 'export const OTHER = 1;'), /Missing or duplicate SPECIALS_OPEN_AFTER/);
    await refuses(withInput(gateRowsPath, "export const SPECIALS_OPEN_AFTER = 'nowhere';"), /names no dungeon/);
    // The Pit's rule changed under the mirror.
    await refuses(withInput(pitPath, inputs[pitPath].replace('% DUNGEON_REGISTRY.length]', '% 3]')), /pitSegmentDef\(\d+\) is not/);
    // A pmd-online module reading this library's constants while loading.
    await refuses(withInput(pitPath, `${inputs[pitPath]}\nexport const TRIAL = PIT_BOSS_INTERVAL * 2;`), /read @singularity\/pmd-contracts\.PIT_BOSS_INTERVAL/);
    // A pond gate on a dungeon the registry does not have, or a kind this table cannot carry.
    await refuses(withInput(townPath, inputs[townPath].replace("dungeonId: 'tiny-woods'", "dungeonId: 'tiny-wood'")), /names no dungeon: tiny-wood/);
    await refuses(withInput(townPath, inputs[townPath].replace(/slowPath: \{ kind: 'rank', tier: 2 \},\n/, "slowPath: { kind: 'server' },\n")), /Unknown gate kind/);
    // A guardian out of order, or not a species.
    await refuses(withInput(registryPath, inputs[registryPath].replace("def(2, 'frosty-forest'", "def(3, 'frosty-forest'")), /out of order/);
    await refuses(withInput(registryPath, inputs[registryPath].replace("'Articuno'", "'Articunoo'")), /not a species/);
    // A mini boss's floor it cannot read: no spawn table, no one on the last floor, no base stats.
    await refuses(withInput(spawnPath, inputs[spawnPath].replace("'western-cave':", "'western-hollow':")), /No spawn table for western-cave/);
    await refuses(withInput(spawnPath, inputs[spawnPath].replace("'western-cave': [wild('Charmander')]", "'western-cave': [wild('Mewtwo')]")), /No mini boss for western-cave/);
    await refuses(path => inputs[path], /Invalid base stats for Charmander/, packagesFor(species.map(s => (s.name === 'Charmander' ? { ...s, total: NaN } : s))));
    // Truncated species data.
    await refuses(path => inputs[path], /Species data is missing or truncated/, packagesFor(named));
});

void it('reads a string constant only as a plain exported literal', () => {
    assert.equal(readStringConstant("export const X = 'a';", 'x.ts', 'X'), 'a');
    assert.equal(readStringConstant('export const X = `a`;', 'x.ts', 'X'), 'a');
    assert.throws(() => readStringConstant("const X = 'a';", 'x.ts', 'X'), /not an exported const/);
    assert.throws(() => readStringConstant("export let X = 'a';", 'x.ts', 'X'), /not an exported const/);
    assert.throws(() => readStringConstant("export const X = 'a', Y = 1; export const X2 = 'b';", 'x.ts', 'Z'), /Missing/);
});

void it('copies a gate as plain data, keys in a fixed order', () => {
    const dungeons = new Set(['tiny-woods']);
    assert.deepEqual(gateOf({ is: 'b', choiceId: 'c', kind: 'choice', extra: 1 }, 'g', dungeons), { kind: 'choice', choiceId: 'c', is: 'b' });
    assert.deepEqual(gateOf({ kind: 'cleared', dungeonId: 'tiny-woods', times: 2 }, 'g', dungeons), {
        kind: 'cleared',
        dungeonId: 'tiny-woods',
        times: 2,
    });
    assert.throws(() => gateOf({ kind: 'rank', tier: 0 }, 'g', dungeons), /Invalid gate/);
    assert.throws(() => gateOf({ kind: 'any' }, 'g', dungeons), /Invalid gate/);
    assert.throws(() => gateOf(null, 'g', dungeons), /Invalid gate/);
});
