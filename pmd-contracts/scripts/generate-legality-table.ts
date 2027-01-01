import { createHash } from 'node:crypto';
import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { runInNewContext } from 'node:vm';
import ts from 'typescript';
import {
    canonical,
    committedAt,
    compare,
    createModuleLoader,
    generatedMatches,
    installedPackages,
    leftOutForNoSprite,
    parseGeneratorArgs,
    PINNED_PACKAGES,
    pmdLockfile,
    readGit,
    renderSourceLine,
    showCommitted,
    staleCatalogMessage,
    verifyCanonicalSource,
    type GitReader,
    type PackageLoader,
    type SourceCommit,
} from './pmd-source';

/**
 * The legality table (parent #5690, the plausibility check's full data): what
 * a save's Pokémon could honestly be, read from committed pmd-online inputs.
 *
 * - **Learnsets**: per species (every gen-9 species and forme that is not
 *   battle-only, sprite or not), every move `@pkmn` lists it or a
 *   pre-evolution as learning in generations 3 to 9, the generations
 *   `getPMDMove` searches. Split in two: what play teaches (level-up, egg,
 *   TM/HM, tutor) and what only an event, Dream World or transfer gave. The
 *   gift learnsets (gift-learnsets.generated.ts) cover only the species the
 *   gift catalogue renders; this covers every species a save can name.
 * - **Guardians**: the main quest's dungeons in order, each with its boss
 *   (`DUNGEON_REGISTRY`). A plain guardian joins on a revisit and a shiny one
 *   on any clear, so its dungeon's first clear is what makes it obtainable. A
 *   boss that fights as a group (`count` > 1) has only shiny members join.
 * - **The Pit and the raid**: both open once `SPECIALS_OPEN_AFTER` is cleared
 *   (gate-rows.ts). The Pit cycles through the registry a segment of
 *   `PIT_SEGMENT_FLOORS` floors at a time (`pitSegmentDef`), and each boss
 *   arena's prize is its segment's guardian, always shiny; the raid's prize
 *   is always shiny too.
 * - **The Pit's mini bosses** (pmd-online doc 103 §2.2): each segment's
 *   strongest wild Pokémon on its last floor, by base stats and never a
 *   legendary, read from the spawn tables through `pitFloorInBand`. Which
 *   floors have one is the library's rule (`isPitMiniBossFloor`), not data.
 *   Beside who it can be, the short list a run's seed draws it from
 *   (`miniBossDraws`), in the order the game ranks them.
 * - **The mini bosses before** (`FORMER_PIT_MINI_BOSSES`): what this table
 *   replaces and no longer lists, carried over from the file on disk. New wild
 *   Pokémon push others out of a floor's strongest, and those stay accepted:
 *   the server has this table before the players have the game it was read
 *   from, and a save keeps who joined before.
 * - **The pond**: its shinies (`fishShinyChance`) come once the town's pond
 *   opens, `isFeatureRemembered` of `TOWN_FEATURES`' pond row: its beat, its
 *   unlock gate or its slow path (town-features.ts).
 * - **Legendaries**: the species pmd-online's `isLegendarySpecies` names
 *   (legendary.ts: the Legendary, Restricted Legendary, Sub-Legendary and
 *   Mythical tags; Ultra Beasts and Paradox Pokémon are not legendary).
 *
 * Gates are pmd-online's own (`Gate`, progression-gate/gate.ts), copied as
 * data, so the library evaluates them against a save the way the client's
 * snapshot does (legality.ts).
 */

const SPECIES_ADAPTER = 'src/app/shared/lib/pokemon-data/pmd-species-adapter.ts';
const GENERATIONS = 'src/app/shared/lib/pokemon-data/pmd-generations.ts';
const REGISTRY = 'src/app/shared/config/dungeon-registry.ts';
const PIT_CONFIG = 'src/app/shared/config/pit-config.ts';
const SPAWN_TABLES = 'src/app/features/dungeon/config/dungeon-spawn-tables.generated.ts';
const LEGENDARY = 'src/app/shared/lib/pokemon-data/legendary.ts';
const TOWN_FEATURES = 'src/app/shared/config/town/town-features.ts';
/** Not evaluated (it imports the game's UI layer); `SPECIALS_OPEN_AFTER` is read from its syntax. */
const GATE_ROWS = 'src/app/features/dungeon/ui/dialog/dungeon-select-dialog/gate-rows.ts';
/** pmd-online's own name for this library: pit-config re-exports one constant from it. */
const THIS_LIBRARY = '@singularity/pmd-contracts';

/** `getPMDMove` looks a move up from gen 9 down to this one (generate-gift-catalog.ts). */
const OLDEST_MOVE_GEN = 3;
const MAX_SPECIES_NAME = 40;
/** Gen 9 has ~1,200 species outside battle and ~830 moves; far fewer means a truncated input. */
const MIN_SPECIES = 1100;
const MIN_MOVES = 700;
/** The registry holds 104 dungeons; far fewer means a truncated input. */
const MIN_DUNGEONS = 100;
/** Gen 9 tags ~160 species legendary or mythical; far fewer means truncated species data. */
const MIN_LEGENDARIES = 140;

/** `@pkmn` learnset sources by their letter: what play teaches, and the rest. */
const LEARNABLE_SOURCES = new Set(['L', 'E', 'M', 'T']);
const EVENT_SOURCES = new Set(['S', 'D', 'V', 'R']);
/** `<gen><letter>`, with the level after L and the event index after S. */
const LEARN_SOURCE = /^[1-9](?:L\d+|S\d+|[EMTDVR])$/;
/** A mini boss is one of this many strongest wild Pokémon of its floor (doc 103 §2.2). */
const MINI_BOSS_CHOICES = 3;
const DUNGEON_ID = /^[a-z0-9]+(?:-[a-z0-9]+)*$/;

const OUTPUT = resolve(__dirname, '../../src/legality-table.generated.ts');
const ROOT = resolve(__dirname, '../../../../..');

interface Guardian {
    dungeon: string;
    species: string;
    /** The coats it joins in: a group boss's members (`count` > 1) join only as shinies. */
    joins: 'any' | 'shiny';
}
/** pmd-online's `Gate` (progression-gate/gate.ts), as data. */
export type Gate =
    | { kind: 'beat'; beat: string }
    | { kind: 'cleared'; dungeonId: string; times?: number }
    | { kind: 'region'; regionId: string }
    | { kind: 'key'; keyId: string }
    | { kind: 'token'; tokenId: string; count: number }
    | { kind: 'rank'; tier: number }
    | { kind: 'choice'; choiceId: string; is: string }
    | { kind: 'all' | 'any'; of: Gate[] };

interface Table {
    moves: string[];
    /** Per species: indexes into `moves`, what play teaches and what only an event gave. */
    learnsets: Record<string, { learnable: number[]; event: number[] }>;
    guardians: Guardian[];
    legendaries: string[];
    pit: { segmentFloors: number; miniBosses: string[][]; miniBossDraws: string[][][] };
    opens: { pit: Gate; raid: Gate; pond: Gate };
}

/** One dungeon's mini bosses: who it can be, and the lists a run's seed draws it from. */
export interface MiniBossLists {
    miniBosses: string[];
    miniBossDraws: string[][];
}
/** By dungeon id. */
export type MiniBossesByDungeon = Record<string, MiniBossLists>;

interface DexSpecies {
    name?: unknown;
    num?: unknown;
    forme?: unknown;
    battleOnly?: unknown;
    tags?: unknown;
    baseStats?: unknown;
}
interface DexMove {
    id?: unknown;
    name?: unknown;
    isZ?: unknown;
    isMax?: unknown;
}
interface Generation {
    species: Iterable<DexSpecies> & { get(name: string): DexSpecies | undefined };
    moves: Iterable<DexMove>;
    /** `all` yields the species' learnset, its forme fallback and each pre-evolution's. */
    learnsets: { all(species: DexSpecies): AsyncIterable<{ learnset?: unknown }> };
}

/**
 * Read only committed canonical inputs, never a working tree. The species
 * data is pinned by pmd-online's lockfile at the same commit (`pmdLockfile`);
 * `rootLockfile` is read only for a commit that has none.
 */
export async function generateLegalityTable(
    sourceArgument: string,
    rootLockfile: () => string,
    read: GitReader = readGit,
    packages?: PackageLoader,
    pick: SourceCommit = {},
    /** The generated module on disk, whose mini bosses stay accepted; none on a first generation. */
    recorded?: string,
): Promise<string> {
    const { source, commit } = verifyCanonicalSource(sourceArgument, read, pick);
    return evaluateTable(
        commit,
        path => showCommitted(source, commit, path),
        packages ?? installedPackages(source, pmdLockfile(source, commit, read, rootLockfile)),
        committedAt(source, commit, read),
        recorded,
    );
}

function name(value: unknown, what: string, max = 64): string {
    if (
        typeof value !== 'string' ||
        !value ||
        value.length > max ||
        value !== value.trim() ||
        value === '__proto__'
    ) {
        throw new Error(`Invalid ${what}: ${String(value)}`);
    }
    return value;
}

/**
 * `export const <name> = '<string>';` in `text`, read from its syntax: for a
 * module that cannot be evaluated here. Anything but one plain string literal
 * fails, so a constant that becomes computed is noticed, not misread.
 */
export function readStringConstant(text: string, path: string, constant: string): string {
    const file = ts.createSourceFile(path, text, ts.ScriptTarget.ES2022, false, ts.ScriptKind.TS);
    const found: string[] = [];
    for (const statement of file.statements) {
        if (!ts.isVariableStatement(statement)) continue;
        const exported = statement.modifiers?.some(m => m.kind === ts.SyntaxKind.ExportKeyword);
        for (const declaration of statement.declarationList.declarations) {
            if (!ts.isIdentifier(declaration.name) || declaration.name.text !== constant) continue;
            const init = declaration.initializer;
            if (!exported || !(statement.declarationList.flags & ts.NodeFlags.Const)) {
                throw new Error(`${constant} in ${path} is not an exported const`);
            }
            if (!init || !(ts.isStringLiteral(init) || ts.isNoSubstitutionTemplateLiteral(init))) {
                throw new Error(`${constant} in ${path} is not a string literal`);
            }
            found.push(init.text);
        }
    }
    if (found.length !== 1) throw new Error(`Missing or duplicate ${constant} in ${path}`);
    return found[0];
}

/**
 * A pmd-online gate, validated and copied as plain data (keys in a fixed
 * order, nothing else carried over). A `cleared` gate must name a registry
 * dungeon, so a renamed dungeon fails generation rather than a check.
 */
export function gateOf(value: unknown, what: string, dungeons: ReadonlySet<string>, depth = 0): Gate {
    const gate = value as Record<string, unknown> | null;
    if (!gate || typeof gate !== 'object' || depth > 8) throw new Error(`Invalid gate: ${what}`);
    const count = (n: unknown): number => {
        if (typeof n !== 'number' || !Number.isInteger(n) || n < 1) throw new Error(`Invalid gate: ${what}`);
        return n;
    };
    switch (gate.kind) {
        case 'beat':
            return { kind: 'beat', beat: name(gate.beat, what) };
        case 'cleared': {
            const dungeonId = name(gate.dungeonId, what);
            if (!dungeons.has(dungeonId)) throw new Error(`Gate ${what} names no dungeon: ${dungeonId}`);
            return gate.times === undefined
                ? { kind: 'cleared', dungeonId }
                : { kind: 'cleared', dungeonId, times: count(gate.times) };
        }
        case 'region':
            return { kind: 'region', regionId: name(gate.regionId, what) };
        case 'key':
            return { kind: 'key', keyId: name(gate.keyId, what) };
        case 'token':
            return { kind: 'token', tokenId: name(gate.tokenId, what), count: count(gate.count) };
        case 'rank':
            return { kind: 'rank', tier: count(gate.tier) };
        case 'choice':
            return { kind: 'choice', choiceId: name(gate.choiceId, what), is: name(gate.is, what) };
        case 'all':
        case 'any':
            if (!Array.isArray(gate.of)) throw new Error(`Invalid gate: ${what}`);
            return { kind: gate.kind, of: gate.of.map(g => gateOf(g, what, dungeons, depth + 1)) };
        default:
            throw new Error(`Unknown gate kind in ${what}: ${String(gate.kind)}`);
    }
}

/** A species' base stat total, all six stats. */
function baseStatTotal(data: DexSpecies | undefined, species: string): number {
    const stats = Object.values((data?.baseStats ?? {}) as Record<string, unknown>);
    if (stats.length !== 6 || !stats.every(stat => typeof stat === 'number' && Number.isInteger(stat) && stat > 0)) {
        throw new Error(`Invalid base stats for ${species}`);
    }
    return (stats as number[]).reduce((sum, stat) => sum + stat, 0);
}

/**
 * The `MINI_BOSS_CHOICES` strongest of `totals` (species → base stat total),
 * strongest first. Everyone level with the last of them is in, so the list
 * holds whichever of them the game picks.
 */
export function strongestOf(totals: ReadonlyMap<string, number>): string[] {
    const ranked = [...totals].sort(([a, x], [b, y]) => y - x || compare(a, b));
    const last = ranked[Math.min(MINI_BOSS_CHOICES, ranked.length) - 1]?.[1] ?? 0;
    return ranked.filter(([, total]) => total >= last).map(([species]) => species);
}

/** The exact `MINI_BOSS_CHOICES` the game draws from, in its order: strongest first, a tie by name (`pitMiniBossSpecies`). */
export function drawnFrom(totals: ReadonlyMap<string, number>): string[] {
    return strongestOf(totals).slice(0, MINI_BOSS_CHOICES);
}

const without = <T>(list: readonly T[], drop: readonly T[]): T[] => {
    const seen = new Set(drop.map(item => JSON.stringify(item)));
    return list.filter(item => {
        const key = JSON.stringify(item);
        return !seen.has(key) && seen.add(key);
    });
};

/**
 * What `current` no longer lists of the mini bosses in `recorded`, the
 * generated module it replaces: that module's own lists and the former ones it
 * carried. Each once, and none that is back. So nothing once listed is lost
 * however often the table moves, and a generation that moves nothing changes
 * nothing, which is what `--check` compares.
 */
export function formerMiniBosses(recorded: string | undefined, current: MiniBossesByDungeon): MiniBossesByDungeon {
    if (recorded === undefined) return {};
    const exports: {
        LEGALITY_TABLE?: Pick<Table, 'guardians' | 'pit'>;
        FORMER_PIT_MINI_BOSSES?: MiniBossesByDungeon;
    } = {};
    const { outputText } = ts.transpileModule(recorded, {
        compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 },
    });
    runInNewContext(outputText, { exports }, { filename: 'legality-table.generated.ts', timeout: 5000 });
    const { LEGALITY_TABLE: table, FORMER_PIT_MINI_BOSSES: carried = {} } = exports;
    if (!table?.guardians.length || table.pit.miniBosses.length !== table.guardians.length) {
        throw new Error('The recorded legality table has no mini bosses to carry over');
    }
    const outgoing = new Map(
        table.guardians.map(({ dungeon }, i) => [
            dungeon,
            { miniBosses: table.pit.miniBosses[i], miniBossDraws: table.pit.miniBossDraws[i] },
        ]),
    );
    const former: MiniBossesByDungeon = {};
    for (const dungeon of [...new Set([...outgoing.keys(), ...Object.keys(carried)])].sort(compare)) {
        const before = [outgoing.get(dungeon), carried[dungeon]].filter(lists => lists !== undefined);
        const now = Object.hasOwn(current, dungeon) ? current[dungeon] : { miniBosses: [], miniBossDraws: [] };
        const miniBosses = without(before.flatMap(lists => [...lists.miniBosses]), now.miniBosses).sort(compare);
        const miniBossDraws = without(before.flatMap(lists => [...lists.miniBossDraws]), now.miniBossDraws);
        if (miniBosses.length || miniBossDraws.length) former[dungeon] = { miniBosses, miniBossDraws };
    }
    return former;
}

/** Evaluate all runtime imports; exported for deterministic input-integrity tests. */
export async function evaluateTable(
    commit: string,
    read: (path: string) => string,
    packages: PackageLoader,
    /** `commit`'s committer date (ISO 8601, UTC), rendered as `LEGALITY_TABLE_SOURCE`. */
    date: string,
    /** The generated module this one replaces (`formerMiniBosses`). */
    recorded?: string,
): Promise<string> {
    if (!/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{3}Z$/.test(date)) {
        throw new Error(`Invalid source commit date: ${date}`);
    }
    const pins = new Map<string, string>();
    // This library's own constants are never read through pmd-online: pit-config
    // re-exports one, lazily, and any read of it fails generation.
    const library = new Proxy(Object.freeze({}), {
        get(_target, key) {
            if (key === '__esModule') return true;
            throw new Error(`pmd-online input read ${THIS_LIBRARY}.${String(key)} while loading`);
        },
    });
    const { load, hashes } = createModuleLoader(read, 'legality', specifier => {
        if (specifier === THIS_LIBRARY) return library;
        if (!PINNED_PACKAGES.includes(specifier)) throw new Error(`Unsupported import: ${specifier}`);
        const pinned = packages(specifier);
        if (!/^\S+ sha512-\S+$/.test(pinned.pin)) throw new Error(`Unpinned package: ${specifier}`);
        pins.set(specifier, pinned.pin);
        return pinned.exports;
    });
    // Loaded for its hash and its check: every guardian is a species the client renders.
    const adapter = load(SPECIES_ADAPTER);
    const { getPMDSpriteInfo } = adapter;
    const { pmdGenerations } = load(GENERATIONS);
    const { DUNGEON_REGISTRY: registry } = load(REGISTRY);
    const { PIT_SEGMENT_FLOORS: segmentFloors, pitSegmentDef, pitFloorInBand } = load(PIT_CONFIG);
    const { DUNGEON_SPAWN_TABLES: spawnTables } = load(SPAWN_TABLES);
    const { isLegendarySpecies } = load(LEGENDARY);
    const { getTownFeature } = load(TOWN_FEATURES);
    const gateRows = read(GATE_ROWS);
    if (!gateRows.trim()) throw new Error(`Empty legality input: ${GATE_ROWS}`);
    const parsed = new Map([[GATE_ROWS, createHash('sha256').update(gateRows).digest('hex')]]);
    const specialsOpenAfter = readStringConstant(gateRows, GATE_ROWS, 'SPECIALS_OPEN_AFTER');

    if (typeof getPMDSpriteInfo !== 'function') throw new Error('Missing getPMDSpriteInfo');
    if (typeof pitSegmentDef !== 'function') throw new Error('Missing pitSegmentDef');
    if (typeof pitFloorInBand !== 'function') throw new Error('Missing pitFloorInBand');
    if (!spawnTables || typeof spawnTables !== 'object') throw new Error('Missing DUNGEON_SPAWN_TABLES');
    if (typeof isLegendarySpecies !== 'function') throw new Error('Missing isLegendarySpecies');
    if (typeof getTownFeature !== 'function') throw new Error('Missing getTownFeature');
    if (!Number.isInteger(segmentFloors) || (segmentFloors as number) < 1) {
        throw new Error('Missing or invalid PIT_SEGMENT_FLOORS');
    }
    const generation = (gen: number): Generation => {
        const data = (pmdGenerations as { get?: (gen: number) => unknown } | undefined)?.get?.(
            gen,
        ) as Partial<Generation> | undefined;
        if (
            typeof data?.species?.[Symbol.iterator] !== 'function' ||
            typeof data.species.get !== 'function' ||
            typeof data.moves?.[Symbol.iterator] !== 'function' ||
            typeof data.learnsets?.all !== 'function'
        ) {
            throw new Error('Missing pmdGenerations');
        }
        return data as Generation;
    };

    // Moves: as the gift catalogue names them, the newest generation's name,
    // minus Z-moves and Max moves, which no moveset holds.
    const moveNames = new Map<string, string>();
    for (let gen = 9; gen >= OLDEST_MOVE_GEN; gen--) {
        for (const data of generation(gen).moves) {
            const id = name(data.id, 'move id');
            if (moveNames.has(id) || data.isZ || data.isMax) continue;
            moveNames.set(id, name(data.name, 'move'));
        }
    }
    const moves = [...moveNames.values()].sort(compare);
    if (moves.length < MIN_MOVES || new Set(moves).size !== moves.length) {
        throw new Error('Move data is missing, truncated or ambiguous');
    }
    const moveIndex = new Map(moves.map((move, i) => [move, i]));

    // Species and learnsets.
    const learnsets: Table['learnsets'] = {};
    const legendaries: string[] = [];
    for (const data of generation(9).species) {
        const species = name(data.name, 'species', MAX_SPECIES_NAME);
        if (data.battleOnly) continue;
        if (typeof data.forme === 'string' && /(?:^|-)Gmax$/.test(data.forme)) continue;
        if (Object.hasOwn(learnsets, species)) throw new Error(`Duplicate species: ${species}`);
        const legendary = (isLegendarySpecies as (name: string) => unknown)(species);
        if (typeof legendary !== 'boolean') throw new Error(`Invalid isLegendarySpecies(${species})`);
        if (legendary) legendaries.push(species);
        const learnable = new Set<number>();
        const event = new Set<number>();
        for (let gen = 9; gen >= OLDEST_MOVE_GEN; gen--) {
            const dex = generation(gen);
            const specie = dex.species.get(species);
            if (!specie) continue;
            for await (const entry of dex.learnsets.all(specie)) {
                if (entry.learnset === undefined) continue;
                if (!entry.learnset || typeof entry.learnset !== 'object') {
                    throw new Error(`Invalid learnset for ${species}`);
                }
                for (const [id, sources] of Object.entries(entry.learnset)) {
                    if (!Array.isArray(sources) || !sources.length) {
                        throw new Error(`Invalid learnset sources for ${species}: ${id}`);
                    }
                    const move = moveNames.get(id);
                    for (const source of sources as unknown[]) {
                        if (typeof source !== 'string' || !LEARN_SOURCE.test(source)) {
                            throw new Error(`Unknown learnset source for ${species}: ${String(source)}`);
                        }
                        if (move === undefined) continue;
                        const at = moveIndex.get(move)!;
                        if (LEARNABLE_SOURCES.has(source[1])) learnable.add(at);
                        else if (EVENT_SOURCES.has(source[1])) event.add(at);
                    }
                }
            }
        }
        for (const at of learnable) event.delete(at);
        learnsets[species] = {
            learnable: [...learnable].sort((a, b) => a - b),
            event: [...event].sort((a, b) => a - b),
        };
    }
    const species = Object.keys(learnsets);
    if (species.length < MIN_SPECIES) throw new Error('Species data is missing or truncated');
    if (species.filter(s => learnsets[s].learnable.length > 0).length < MIN_SPECIES) {
        throw new Error('Learnset data is missing or truncated');
    }
    if (legendaries.length < MIN_LEGENDARIES) throw new Error('Legendary tags are missing or truncated');

    // Guardians, in the registry's order, which is the main quest's.
    if (!Array.isArray(registry) || registry.length < MIN_DUNGEONS) {
        throw new Error('DUNGEON_REGISTRY is missing or truncated');
    }
    const guardians: Guardian[] = [];
    const seen = new Set<string>();
    registry.forEach((value: unknown, i: number) => {
        const dungeon = value as { id?: unknown; index?: unknown; boss?: { species?: unknown; count?: unknown } };
        const id = name(dungeon.id, 'dungeon id');
        if (!DUNGEON_ID.test(id) || seen.has(id)) throw new Error(`Invalid or duplicate dungeon id: ${id}`);
        seen.add(id);
        if (dungeon.index !== i + 1) throw new Error(`Dungeon ${id} is out of order`);
        const boss = name(dungeon.boss?.species, `boss of ${id}`, MAX_SPECIES_NAME);
        if (!Object.hasOwn(learnsets, boss)) throw new Error(`Boss of ${id} is not a species: ${boss}`);
        const sprite = (getPMDSpriteInfo as (name: string) => { name?: unknown } | undefined)(boss);
        if (sprite?.name !== boss) throw new Error(`Boss of ${id} does not render as itself: ${boss}`);
        const count = dungeon.boss?.count ?? 1;
        if (!Number.isInteger(count) || (count as number) < 1) throw new Error(`Invalid boss count in ${id}`);
        guardians.push({ dungeon: id, species: boss, joins: count === 1 ? 'any' : 'shiny' });
    });
    if (!seen.has(specialsOpenAfter)) {
        throw new Error(`SPECIALS_OPEN_AFTER names no dungeon: ${specialsOpenAfter}`);
    }
    // The Pit's rule, mirrored for the library (save-plausibility.ts reads
    // it with `PIT_BOSS_INTERVAL`): floor f skins dungeon
    // ⌊(f − 1) / segmentFloors⌋ mod n. Held to pitSegmentDef over two laps.
    const floors = segmentFloors as number;
    for (let floor = 1; floor <= 2 * floors * guardians.length; floor++) {
        const def = (pitSegmentDef as (floor: number) => { id?: unknown } | undefined)(floor);
        const expected = guardians[Math.floor((floor - 1) / floors) % guardians.length].dungeon;
        if (def?.id !== expected) throw new Error(`pitSegmentDef(${floor}) is not ${expected}`);
    }

    // The Pit's mini bosses: per segment, the strongest wild Pokémon of its
    // last floor. A floor without wild Pokémon in the segment (the mini boss's
    // own, a rest floor of doc 97) leaves one fighting floor fewer to lay the
    // spawn bands onto (`pitSegmentSlot`), which can let more species onto the
    // last one, so every reading counts.
    const inBand = pitFloorInBand as (
        floor: number,
        band: readonly [number, number] | undefined,
        dungeonFloors: number,
        slot: { at: number; of: number },
    ) => unknown;
    const wildTotalsOf = (dungeon: string, segment: number) => {
        const table = Object.hasOwn(spawnTables, dungeon) ? (spawnTables as Record<string, unknown>)[dungeon] : undefined;
        if (!Array.isArray(table) || table.length === 0) throw new Error(`No spawn table for ${dungeon}`);
        const dungeonFloors = (registry[segment] as { floors?: unknown }).floors;
        if (!Number.isInteger(dungeonFloors) || (dungeonFloors as number) < 1) {
            throw new Error(`Invalid floors for ${dungeon}`);
        }
        const lastFloor = (segment + 1) * floors;
        /** Species → base stat total of the last floor, its bands laid onto `fighting` floors. */
        return (fighting: number): Map<string, number> => {
            const totals = new Map<string, number>();
            for (const raw of table as unknown[]) {
                const entry = raw as { species?: unknown; floors?: [number, number] };
                const wild = name(entry.species, `species in ${dungeon}`, MAX_SPECIES_NAME);
                const on = inBand(lastFloor, entry.floors, dungeonFloors as number, { at: fighting, of: fighting });
                if (typeof on !== 'boolean') throw new Error(`Invalid pitFloorInBand(${lastFloor}) for ${wild}`);
                if (!on || (isLegendarySpecies as (name: string) => unknown)(wild)) continue;
                const drawn = (getPMDSpriteInfo as (name: string) => { spriteId?: unknown } | undefined)(wild);
                if (leftOutForNoSprite(adapter, wild, drawn?.spriteId)) continue;
                if (!Object.hasOwn(learnsets, wild)) throw new Error(`Wild ${wild} in ${dungeon} is not a species`);
                totals.set(wild, baseStatTotal(generation(9).species.get(wild), wild));
            }
            return totals;
        };
    };
    const miniBosses: string[][] = [];
    const miniBossDraws: string[][][] = [];
    guardians.forEach(({ dungeon }, segment) => {
        const totalsOver = wildTotalsOf(dungeon, segment);
        const overFloors = (counts: number[]) => [...new Set(counts.map(count => Math.max(1, count)))].map(totalsOver);
        const candidates = new Set(overFloors([floors, floors - 1, floors - 2]).flatMap(strongestOf));
        if (candidates.size === 0) throw new Error(`No mini boss for ${dungeon}`);
        miniBosses.push([...candidates].sort(compare));
        // The run draws from the floors above it, without or with a rest floor among them.
        const draws = overFloors([floors - 1, floors - 2]).map(drawnFrom);
        miniBossDraws.push(draws.filter((draw, i) => i === 0 || draw.join() !== draws[0].join()));
    });

    // The pond: `isFeatureRemembered`, its beat or either gate.
    const pond = (getTownFeature as (id: string) => unknown)('pond') as
        | { id?: unknown; beat?: unknown; unlock?: unknown; slowPath?: unknown }
        | undefined;
    if (pond?.id !== 'pond') throw new Error('Missing the pond town feature');
    const pondGate: Gate = {
        kind: 'any',
        of: [
            { kind: 'beat', beat: name(pond.beat, 'pond beat') },
            gateOf(pond.unlock, 'pond unlock', seen),
            gateOf(pond.slowPath, 'pond slow path', seen),
        ],
    };
    const specials: Gate = { kind: 'cleared', dungeonId: specialsOpenAfter };

    for (const pkg of PINNED_PACKAGES) {
        if (!pins.has(pkg)) throw new Error(`Species data was not read through ${pkg}`);
    }
    const table: Table = {
        moves,
        learnsets: Object.fromEntries(Object.entries(learnsets).sort(([a], [b]) => compare(a, b))),
        guardians,
        legendaries: legendaries.sort(compare),
        pit: { segmentFloors: floors, miniBosses, miniBossDraws },
        opens: { pit: specials, raid: specials, pond: pondGate },
    };
    const inputs = [...hashes, ...parsed, ...pins].sort(([a], [b]) => compare(a, b));
    const version = createHash('sha256')
        .update(canonical({ table, inputs: Object.fromEntries(inputs) }))
        .digest('hex');
    // Left out of the version, which names what this commit's game has.
    const former = formerMiniBosses(
        recorded,
        Object.fromEntries(
            guardians.map(({ dungeon }, i) => [dungeon, { miniBosses: miniBosses[i], miniBossDraws: miniBossDraws[i] }]),
        ),
    );
    return render(commit, date, inputs, version, table, former);
}

/** A gate as a TypeScript literal, keys in `gateOf`'s order. */
function renderGate(gate: Gate): string {
    const json = JSON.stringify;
    switch (gate.kind) {
        case 'all':
        case 'any':
            return `{ kind: ${json(gate.kind)}, of: [${gate.of.map(renderGate).join(', ')}] }`;
        default:
            return `{ ${Object.entries(gate)
                .map(([key, value]) => `${key}: ${json(value)}`)
                .join(', ')} }`;
    }
}

function render(
    commit: string,
    date: string,
    inputs: readonly (readonly [string, string])[],
    version: string,
    table: Table,
    former: MiniBossesByDungeon,
): string {
    const json = JSON.stringify;
    const names = (species: readonly string[]) => `[${species.map(s => json(s)).join(', ')}]`;
    const first = new Map<string, string>();
    const rows = Object.entries(table.learnsets).map(([species, row]) => {
        const text = `[[${row.learnable.join(', ')}], [${row.event.join(', ')}]]`;
        const same = first.get(text);
        if (same === undefined) first.set(text, species);
        return `    ${json(species)}: ${same === undefined ? text : json(same)},`;
    });
    return [
        '// GENERATED FILE — DO NOT EDIT BY HAND.',
        '// Canonical PMD origin/main commit: ' + commit,
        '// Regenerate: pnpm run generate:legality-table --source <canonical-pmd-checkout>',
        '// Legality table (parent #5690): every species\' learnable moves, the main quest\'s',
        '// guardians in order, the legendaries, and when the Pit, the raid and the pond open.',
        '// Every runtime input (SHA-256; gate-rows.ts is read, not evaluated) and pinned package',
        '// (version and lockfile integrity); the version hashes these and the table.',
        ...inputs.map(([path, hash]) => `// ${path}: ${hash}`),
        '',
        '/** Move names by how a species learns them, each sorted. */',
        'export interface LegalLearnset {',
        '    /** Level-up, egg, TM/HM and tutor moves, its pre-evolutions\' included. */',
        '    readonly learnable: readonly string[];',
        '    /** Moves only an event, Dream World or transfer gave, and not in `learnable`. */',
        '    readonly event: readonly string[];',
        '}',
        '',
        '/** A main-quest dungeon and the boss that can join there. */',
        'export interface LegalGuardian {',
        '    readonly dungeon: string;',
        '    readonly species: string;',
        '    /** The coats it joins in: `shiny` for a boss that fights as a group, whose plain members never join. */',
        "    readonly joins: 'any' | 'shiny';",
        '}',
        '',
        '/** pmd-online\'s progression `Gate` (progression-gate/gate.ts), as data. */',
        'export type LegalGate =',
        "    | { readonly kind: 'beat'; readonly beat: string }",
        "    | { readonly kind: 'cleared'; readonly dungeonId: string; readonly times?: number }",
        "    | { readonly kind: 'region'; readonly regionId: string }",
        "    | { readonly kind: 'key'; readonly keyId: string }",
        "    | { readonly kind: 'token'; readonly tokenId: string; readonly count: number }",
        "    | { readonly kind: 'rank'; readonly tier: number }",
        "    | { readonly kind: 'choice'; readonly choiceId: string; readonly is: string }",
        "    | { readonly kind: 'all' | 'any'; readonly of: readonly LegalGate[] };",
        '',
        'export interface LegalityTable {',
        '    /** Every move name a learnset names, sorted: what `Row` indexes. */',
        '    readonly moves: readonly string[];',
        '    /**',
        '     * The main quest\'s dungeons in order (`DUNGEON_REGISTRY`), each with its',
        '     * guardian, obtainable in the coats it `joins` in once its dungeon is',
        '     * cleared.',
        '     */',
        '    readonly guardians: readonly LegalGuardian[];',
        '    /** Every species pmd-online\'s `isLegendarySpecies` names, sorted. */',
        '    readonly legendaries: readonly string[];',
        '    /** The Pit: floor f is dungeon ⌊(f − 1) / segmentFloors⌋ mod n\'s segment (`pitSegmentDef`). */',
        '    readonly pit: {',
        '        readonly segmentFloors: number;',
        '        /**',
        '         * By segment, in `guardians`\' order: who a mini boss on its last floor can',
        '         * be. The three strongest wild Pokémon there by base stats, ties for third',
        '         * included, never a legendary (`pitMiniBossesOn`).',
        '         */',
        '        readonly miniBosses: readonly (readonly string[])[];',
        '        /**',
        '         * By segment too: the three a run\'s seed draws its mini boss from,',
        '         * strongest first (`pitMiniBossesDrawn`). A second list where a rest floor',
        '         * in the segment changes them.',
        '         */',
        '        readonly miniBossDraws: readonly (readonly (readonly string[])[])[];',
        '    };',
        '    /**',
        '     * When each source past the guardians opens: the Pit and the weekly raid',
        '     * (`SPECIALS_OPEN_AFTER`, both always shiny), and the pond, whose catches',
        '     * can be shiny (`isFeatureRemembered` of its town feature).',
        '     */',
        '    readonly opens: { readonly pit: LegalGate; readonly raid: LegalGate; readonly pond: LegalGate };',
        '}',
        '',
        `export const LEGALITY_TABLE_VERSION = '${version}';`,
        '',
        '/** The PMD commit this table was last written from, and its committer date (UTC). Ignored by `--check`. */',
        renderSourceLine('LEGALITY_TABLE_SOURCE', commit, date),
        '',
        'function freeze<T>(value: T): T {',
        "    if (value && typeof value === 'object') {",
        '        for (const item of Object.values(value)) freeze(item);',
        '        Object.freeze(value);',
        '    }',
        '    return value;',
        '}',
        '',
        'export const LEGALITY_TABLE: LegalityTable = freeze({',
        '    moves: [',
        ...table.moves.map(move => `        ${json(move)},`),
        '    ],',
        '    guardians: [',
        ...table.guardians.map(
            g =>
                `        { dungeon: ${json(g.dungeon)}, species: ${json(g.species)}, joins: ${json(g.joins)} },`,
        ),
        '    ],',
        '    legendaries: [',
        ...table.legendaries.map(species => `        ${json(species)},`),
        '    ],',
        '    pit: {',
        `        segmentFloors: ${table.pit.segmentFloors},`,
        '        miniBosses: [',
        ...table.pit.miniBosses.map(
            (species, i) => `            ${names(species)}, // ${table.guardians[i].dungeon}`,
        ),
        '        ],',
        '        miniBossDraws: [',
        ...table.pit.miniBossDraws.map(
            (draws, i) =>
                `            [${draws.map(names).join(', ')}], // ${table.guardians[i].dungeon}`,
        ),
        '        ],',
        '    },',
        '    opens: {',
        ...(['pit', 'raid', 'pond'] as const).map(key => `        ${key}: ${renderGate(table.opens[key])},`),
        '    },',
        '});',
        '',
        '/**',
        ' * The Pit\'s mini bosses of earlier tables that `LEGALITY_TABLE.pit` no longer',
        ' * lists, by dungeon: the names, and the lists a run\'s seed drew from. Still',
        ' * accepted (legality.ts), for a player whose game is older than this table',
        ' * and for a save that holds one. Carried over by the generator; not hashed in',
        ' * the version.',
        ' */',
        'export const FORMER_PIT_MINI_BOSSES: Readonly<',
        '    Record<string, { readonly miniBosses: readonly string[]; readonly miniBossDraws: readonly (readonly string[])[] }>',
        '> = freeze({',
        ...Object.entries(former).map(
            ([dungeon, { miniBosses, miniBossDraws }]) =>
                `    ${json(dungeon)}: { miniBosses: ${names(miniBosses)}, miniBossDraws: [${miniBossDraws.map(names).join(', ')}] },`,
        ),
        '});',
        '',
        '/** Indexes into `LEGALITY_TABLE.moves`: learnable, event only. */',
        'type Row = readonly [learnable: readonly number[], event: readonly number[]];',
        '',
        '/** A species with identical rows names the first such species instead. */',
        'function rows(table: Record<string, Row | string>): Readonly<Record<string, Row | string>> {',
        '    return Object.freeze(table);',
        '}',
        '',
        '// Pure, so a bundle that never asks for a learnset drops the table.',
        'const LEARNSETS = /* @__PURE__ */ rows({',
        ...rows,
        '});',
        '',
        '// Own keys only: a name such as `constructor` or `__proto__` is never a species.',
        'const own = (record: object, key: string): boolean =>',
        '    Object.prototype.hasOwnProperty.call(record, key);',
        'const decoded = /* @__PURE__ */ new Map<string, LegalLearnset>();',
        '',
        '/** The moves `species` can learn, by how; undefined for a name no species has. */',
        'export function legalLearnset(species: string): LegalLearnset | undefined {',
        '    if (!own(LEARNSETS, species)) return undefined;',
        '    let learnset = decoded.get(species);',
        '    if (!learnset) {',
        '        const entry = LEARNSETS[species];',
        "        const row = (typeof entry === 'string' ? LEARNSETS[entry] : entry) as Row;",
        '        const names = (indexes: readonly number[]): readonly string[] =>',
        '            Object.freeze(indexes.map(i => LEGALITY_TABLE.moves[i]));',
        '        learnset = Object.freeze({ learnable: names(row[0]), event: names(row[1]) });',
        '        decoded.set(species, learnset);',
        '    }',
        '    return learnset;',
        '}',
        '',
    ].join('\n');
}

export async function main(args: string[]): Promise<void> {
    const { source, at, candidate, check, contentOnly } = parseGeneratorArgs(args);
    // The compiled script lives in .test-dist/scripts; output is always this root lib.
    if (readGit(ROOT, ['rev-parse', '--show-toplevel']) !== ROOT)
        throw new Error('Run from the root repository');
    // pmd-online's committed lockfile pins the species data; singularity's
    // committed root lockfile only for a pmd-online commit without one.
    const rootLockfile = () => readGit(ROOT, ['show', 'HEAD:pnpm-lock.yaml']);
    const recorded = existsSync(OUTPUT) ? readFileSync(OUTPUT, 'utf8') : undefined;
    const output = await generateLegalityTable(source, rootLockfile, readGit, undefined, { at, candidate }, recorded);
    // A first generation has nothing to compare: `--check` fails, a write writes.
    const matches = recorded !== undefined && generatedMatches(recorded, output, contentOnly);
    if (check) {
        if (!matches) throw new Error(staleCatalogMessage('Legality table', 'generate:legality-table', output));
    } else if (!contentOnly || !matches) {
        writeFileSync(OUTPUT, output);
    }
}

if (require.main === module) {
    main(process.argv.slice(2)).catch((error: unknown) => {
        console.error(error);
        process.exitCode = 1;
    });
}
