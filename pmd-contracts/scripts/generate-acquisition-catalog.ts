import { createHash } from 'node:crypto';
import { existsSync, readFileSync, realpathSync, writeFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { runInNewContext } from 'node:vm';
import ts from 'typescript';
import {
    canonical,
    compare,
    createModuleLoader,
    generatedMatches,
    genderOf,
    installedPackages,
    leftOutForNoSprite,
    pmdLockfile,
    parseGeneratorArgs,
    PINNED_PACKAGES,
    readGit,
    sameCatalogContent,
    showCommitted,
    staleCatalogMessage,
    SUBSTITUTE_SPRITE_ID,
    verifyCanonicalSource,
    type Gender,
    type GeneratorArgs,
    type GitReader,
    type SourceCommit,
    type PackageLoader,
} from './pmd-source';

export {
    installedPackages,
    lockedPackage,
    pmdLockfile,
    PINNED_PACKAGES,
    type PackageLoader,
    type PinnedPackage,
    type PmdLockfile,
} from './pmd-source';

/**
 * Wild-recruit acquisition catalog (pmd-online doc 28 §3.1.8): the dungeons a
 * recruit can come from, their regular depth, their floor pools exactly as
 * `buildEnemyPool` filters them, each pool species' dex number and gender, and
 * the base shiny rate. The server checks a slot request against it and rolls
 * coat and gender from it, so every value is read from committed PMD inputs.
 *
 * Beside them, every dungeon's boss with its group size, in the registry's
 * order, which is the Pit's; how many floors the Pit spends on each; the
 * shorter story descents, whose boss stands on another floor; the
 * legendaries among the species it names; and the coat odds.
 */

const REGISTRY = 'src/app/shared/config/dungeon-registry.ts';
/** In the dungeon's feature folder since pmd-online's feature layout (2026-11-16). */
const SPAWN_TABLES = 'src/app/features/dungeon/config/dungeon-spawn-tables.generated.ts';
const BALANCE_CONFIG = 'src/app/shared/config/balance.config.ts';
const SPECIES_ADAPTER = 'src/app/shared/lib/pokemon-data/pmd-species-adapter.ts';
const GENERATIONS = 'src/app/shared/lib/pokemon-data/pmd-generations.ts';
const PIT_CONFIG = 'src/app/shared/config/pit-config.ts';
const LEGENDARY = 'src/app/shared/lib/pokemon-data/legendary.ts';
const STORY_DESCENTS = 'src/app/features/story/config/story-descents.config.ts';
/** pmd-online's own name for this library: pit-config and its imports read it, lazily. */
const THIS_LIBRARY = '@singularity/pmd-contracts';
/** The registry holds 104 dungeons; far fewer means a truncated input, not content. */
const MIN_DUNGEONS = 100;

const OUTPUT = resolve(__dirname, '../../src/acquisition-catalog.generated.ts');
/**
 * The catalog before the current one (owner 2026-12-20, #7062): api-time
 * accepts both, so a recruit seals in the gap after an api-time deploy moved
 * the catalog and before the client's deploy caught up.
 */
const PREVIOUS_OUTPUT = resolve(__dirname, '../../src/acquisition-catalog-previous.generated.ts');
const ROOT = resolve(__dirname, '../../../../..');
/** This library's own repository (pmd-shared), where a released pin's catalog is read. */
const LIBRARY = resolve(__dirname, '../../..');

interface PoolEntry {
    species: string;
    floors: [number, number] | null;
}
interface Boss {
    dungeonId: string;
    floors: number;
    species: string;
    count: number;
    dexNo: number;
    gender: Gender;
}
interface StoryDescent {
    dungeonId: string;
    floors: number;
    crew?: true;
}
interface Catalog {
    rareCoatChance: number;
    dungeons: Record<string, { floors: number; pool: PoolEntry[] }>;
    species: Record<string, { dexNo: number; gender: Gender }>;
    /** These four are absent from a catalog generated before 2026-12-24. */
    coatOdds?: { wild: number; boss: number; legendary: number };
    bosses?: Boss[];
    pitSegmentFloors?: number;
    legendaries?: string[];
    /** Absent from a catalog generated before 2026-12-25. */
    storyDescents?: StoryDescent[];
}

/**
 * Read only committed canonical inputs, never a working-tree catalog. The
 * species data is pinned by pmd-online's lockfile at the same commit
 * (`pmdLockfile`); `rootLockfile` is read only for a commit that has none.
 */
export function generateAcquisitionCatalog(
    sourceArgument: string,
    rootLockfile: () => string,
    read: GitReader = readGit,
    packages?: PackageLoader,
    pick: SourceCommit = {},
): string {
    const { source, commit } = verifyCanonicalSource(sourceArgument, read, pick);
    return evaluateCatalog(
        commit,
        path => showCommitted(source, commit, path),
        packages ?? installedPackages(source, pmdLockfile(source, commit, read, rootLockfile)),
    );
}

const own = (record: object, key: string): boolean =>
    Object.prototype.hasOwnProperty.call(record, key);

function catalogKey(key: unknown, what: string): string {
    if (
        typeof key !== 'string' ||
        !key ||
        key.length > 64 ||
        key !== key.trim() ||
        key === '__proto__'
    ) {
        throw new Error(`Invalid ${what}: ${String(key)}`);
    }
    return key;
}

function positiveInteger(value: unknown, what: string, max: number): number {
    if (typeof value !== 'number' || !Number.isInteger(value) || value < 1 || value > max) {
        throw new Error(`Invalid ${what}: ${String(value)}`);
    }
    return value;
}

/** Evaluate all runtime imports; exported for deterministic input-integrity tests. */
export function evaluateCatalog(
    commit: string,
    read: (path: string) => string,
    packages: PackageLoader,
): string {
    const pins = new Map<string, string>();
    // This library's own exports are never read through pmd-online: they are
    // re-exported lazily, and any read while loading fails generation.
    const library = new Proxy(Object.freeze({}), {
        get(_target, key) {
            if (key === '__esModule') return true;
            throw new Error(`pmd-online input read ${THIS_LIBRARY}.${String(key)} while loading`);
        },
    });
    const { load, hashes } = createModuleLoader(read, 'catalog', specifier => {
        if (specifier === THIS_LIBRARY) return library;
        if (!PINNED_PACKAGES.includes(specifier))
            throw new Error(`Unsupported import: ${specifier}`);
        const pinned = packages(specifier);
        if (!/^\S+ sha512-\S+$/.test(pinned.pin)) throw new Error(`Unpinned package: ${specifier}`);
        pins.set(specifier, pinned.pin);
        return pinned.exports;
    });
    const { DUNGEON_REGISTRY: registry } = load(REGISTRY);
    const { DUNGEON_SPAWN_TABLES: tables } = load(SPAWN_TABLES);
    const { BALANCE: balance } = load(BALANCE_CONFIG);
    const adapter = load(SPECIES_ADAPTER);
    const { getPMDSpriteInfo } = adapter;
    const { pmdGenerations } = load(GENERATIONS);
    const { PIT_SEGMENT_FLOORS: segmentFloors, pitSegmentDef } = load(PIT_CONFIG);
    const { isLegendarySpecies } = load(LEGENDARY);
    const { STORY_DESCENTS: descents, storyDescentDungeon } = load(STORY_DESCENTS);
    if (!Array.isArray(registry) || registry.length < MIN_DUNGEONS) {
        throw new Error('DUNGEON_REGISTRY is missing or truncated');
    }
    if (!tables || typeof tables !== 'object' || Array.isArray(tables)) {
        throw new Error('Missing DUNGEON_SPAWN_TABLES');
    }
    if (typeof getPMDSpriteInfo !== 'function') throw new Error('Missing getPMDSpriteInfo');
    const generation = (pmdGenerations as { get?: (gen: number) => unknown } | undefined)?.get?.(
        9,
    ) as { species?: { get?: (name: string) => unknown } } | undefined;
    const dex = generation?.species;
    if (typeof dex?.get !== 'function') throw new Error('Missing pmdGenerations');
    if (typeof pitSegmentDef !== 'function') throw new Error('Missing pitSegmentDef');
    if (typeof isLegendarySpecies !== 'function') throw new Error('Missing isLegendarySpecies');
    if (!Array.isArray(descents) || descents.length === 0) throw new Error('Missing STORY_DESCENTS');
    if (typeof storyDescentDungeon !== 'function') throw new Error('Missing storyDescentDungeon');
    const odds = (name: string): number => {
        const value = (balance as Record<string, unknown> | undefined)?.[name];
        if (typeof value !== 'number' || !(value > 0 && value < 1)) {
            throw new Error(`Missing or invalid BALANCE.${name}`);
        }
        return value;
    };
    const rareCoatChance = odds('shinySpawnChance');
    const coatOdds = {
        wild: rareCoatChance,
        boss: odds('shinyBossChance'),
        legendary: odds('legendaryShinyChance'),
    };

    /** A species' dex number and gender, under its own name in the dex. */
    const identify = (species: string): { dexNo: number; gender: Gender } => {
        const data = dex.get?.(species) as
            | { name?: unknown; num?: unknown; gender?: unknown; genderRatio?: { M?: unknown } }
            | undefined;
        if (data?.name !== species) {
            throw new Error(`Species ${species} does not resolve under its own name`);
        }
        return {
            dexNo: positiveInteger(data.num, `dex number of ${species}`, 1025),
            gender: genderOf(species, data),
        };
    };
    /** The dex number a species' sprite is filed under; null for one the game cannot draw (`leftOutForNoSprite`). */
    const spriteDexNo = (species: string): number | null => {
        const sprite = (getPMDSpriteInfo as (name: string) => { spriteId?: unknown } | undefined)(
            species,
        );
        if (leftOutForNoSprite(adapter, species, sprite?.spriteId)) return null;
        // A form the doll stands in for has no sprite to number it.
        if (sprite?.spriteId === SUBSTITUTE_SPRITE_ID) return identify(species).dexNo;
        if (typeof sprite?.spriteId !== 'string' || !/^\d{4}$/.test(sprite.spriteId)) {
            throw new Error(`Invalid sprite id for ${species}`);
        }
        return Number(sprite.spriteId);
    };

    const catalog: Catalog = { rareCoatChance, dungeons: {}, species: {} };
    const bosses: Boss[] = [];
    const seen = new Set<string>();
    const speciesNames = new Set<string>();
    for (const value of registry) {
        const dungeon = value as {
            id?: unknown;
            floors?: unknown;
            boss?: { species?: unknown; dexNo?: unknown; count?: unknown };
        };
        const id = catalogKey(dungeon.id, 'dungeon id');
        if (!/^[a-z0-9]+(?:-[a-z0-9]+)*$/.test(id) || seen.has(id)) {
            throw new Error(`Invalid or duplicate dungeon id: ${id}`);
        }
        seen.add(id);
        const floors = positiveInteger(dungeon.floors, `floors for ${id}`, 1000);
        const { boss } = dungeon;
        if (!boss) throw new Error(`Missing boss of ${id}`);
        const bossSpecies = catalogKey(boss.species, `boss of ${id}`);
        // A boss with no sprite of its own fights as the Substitute, so only the
        // dex is asked, and held to the registry's own number.
        const bossIdentity = identify(bossSpecies);
        if (boss.dexNo !== bossIdentity.dexNo) {
            throw new Error(`Boss of ${id}, ${bossSpecies}, is not dex ${String(boss.dexNo)}`);
        }
        bosses.push({
            dungeonId: id,
            floors,
            species: bossSpecies,
            count: positiveInteger(boss.count ?? 1, `boss count for ${id}`, 8),
            ...bossIdentity,
        });
        if (!own(tables, id)) continue;
        const table = (tables as Record<string, unknown>)[id];
        if (!Array.isArray(table)) throw new Error(`Invalid spawn table: ${id}`);
        const pool = new Map<string, PoolEntry>();
        for (const raw of table) {
            const entry = raw as { species?: unknown; floors?: unknown };
            const species = catalogKey(entry.species, `species in ${id}`);
            let band: [number, number] | null = null;
            if (entry.floors !== undefined) {
                const range = entry.floors;
                if (!Array.isArray(range) || range.length !== 2) {
                    throw new Error(`Invalid floor band for ${species} in ${id}`);
                }
                band = [
                    positiveInteger(range[0], `floor band for ${species} in ${id}`, 1000),
                    positiveInteger(range[1], `floor band for ${species} in ${id}`, 1000),
                ];
                if (band[0] > band[1])
                    throw new Error(`Inverted floor band for ${species} in ${id}`);
            }
            const dexNo = spriteDexNo(species);
            // A species with no sprite never spawns (`buildEnemyPool`).
            if (dexNo === null) continue;
            const identity = identify(species);
            if (identity.dexNo !== dexNo) {
                throw new Error(
                    `Species ${species} does not resolve to dex ${dexNo} under its own name`,
                );
            }
            if (!speciesNames.has(species)) {
                speciesNames.add(species);
                catalog.species[species] = identity;
            }
            pool.set(`${species}\u0000${band ? band.join('-') : ''}`, { species, floors: band });
        }
        if (pool.size === 0) continue;
        catalog.dungeons[id] = {
            floors,
            pool: [...pool.values()].sort(
                (a, b) =>
                    compare(a.species, b.species) ||
                    (a.floors?.[0] ?? 0) - (b.floors?.[0] ?? 0) ||
                    (a.floors?.[1] ?? 0) - (b.floors?.[1] ?? 0),
            ),
        };
    }
    if (Object.keys(catalog.dungeons).length === 0)
        throw new Error('No dungeon has a recruit pool');
    catalog.dungeons = sortedRecord(catalog.dungeons);
    catalog.species = sortedRecord(catalog.species);
    catalog.coatOdds = coatOdds;
    catalog.bosses = bosses;
    catalog.pitSegmentFloors = positiveInteger(segmentFloors, 'PIT_SEGMENT_FLOORS', 1000);
    // The Pit's rule as the library reads it (`acquisitionPitBossIn`): the
    // bosses in this order, a segment each, over and over. Held to
    // pitSegmentDef over two laps.
    for (let floor = 1; floor <= 2 * catalog.pitSegmentFloors * bosses.length; floor++) {
        const def = (pitSegmentDef as (floor: number) => { id?: unknown } | undefined)(floor);
        const expected =
            bosses[Math.floor((floor - 1) / catalog.pitSegmentFloors) % bosses.length].dungeonId;
        if (def?.id !== expected) throw new Error(`pitSegmentDef(${floor}) is not ${expected}`);
    }
    catalog.legendaries = [...new Set([...speciesNames, ...bosses.map(boss => boss.species)])]
        .filter(species => {
            const legendary = (isLegendarySpecies as (name: string) => unknown)(species);
            if (typeof legendary !== 'boolean')
                throw new Error(`Invalid isLegendarySpecies(${species})`);
            return legendary;
        })
        .sort(compare);
    catalog.storyDescents = storyDescents(
        registry,
        bosses,
        descents,
        storyDescentDungeon as (dungeon: unknown, descent: unknown) => unknown,
    );
    for (const name of PINNED_PACKAGES) {
        if (!pins.has(name)) throw new Error(`Species data was not read through ${name}`);
    }

    const inputs = [...hashes, ...pins].sort(([a], [b]) => compare(a, b));
    const version = createHash('sha256')
        .update(canonical({ catalog, inputs: Object.fromEntries(inputs) }))
        .digest('hex');
    return render(commit, inputs, version, catalog);
}

/**
 * The story descents in pmd-online's order, each as deep as the game's own
 * `storyDescentDungeon` makes it. Its boss is the dungeon's own, which is held
 * to here, or a `crew` of several species.
 */
function storyDescents(
    registry: readonly unknown[],
    bosses: readonly Boss[],
    descents: readonly unknown[],
    dungeonOf: (dungeon: unknown, descent: unknown) => unknown,
): StoryDescent[] {
    const seen = new Set<string>();
    return descents.map(value => {
        const descent = value as { dungeonId?: unknown; crew?: unknown };
        const dungeonId = catalogKey(descent.dungeonId, 'story descent');
        const index = bosses.findIndex(boss => boss.dungeonId === dungeonId);
        if (index < 0) throw new Error(`Story descent of an unknown dungeon: ${dungeonId}`);
        if (seen.has(dungeonId)) throw new Error(`Two story descents of ${dungeonId}`);
        seen.add(dungeonId);
        const own = bosses[index];
        // `bosses` is the registry's rows in the registry's order.
        const run = dungeonOf(registry[index], descent) as
            | { floors?: unknown; boss?: { species?: unknown; count?: unknown } }
            | undefined;
        const floors = positiveInteger(
            run?.floors,
            `floors for the story descent of ${dungeonId}`,
            own.floors,
        );
        if (Array.isArray(descent.crew) && descent.crew.length > 0)
            return { dungeonId, floors, crew: true };
        if (run?.boss?.species !== own.species || (run.boss.count ?? 1) !== own.count) {
            throw new Error(`The story descent of ${dungeonId} has another boss than the dungeon`);
        }
        return { dungeonId, floors };
    });
}

function sortedRecord<T>(record: Record<string, T>): Record<string, T> {
    return Object.fromEntries(Object.entries(record).sort(([a], [b]) => compare(a, b)));
}

const FREEZE: readonly string[] = [
    'function freeze<T>(value: T): T {',
    "    if (value && typeof value === 'object') {",
    '        for (const item of Object.values(value)) freeze(item);',
    '        Object.freeze(value);',
    '    }',
    '    return value;',
    '}',
];

/** `export const <name>: AcquisitionCatalog = freeze({ … });`, one line per entry. */
function renderCatalogLiteral(name: string, catalog: Catalog): string[] {
    const json = JSON.stringify;
    const gender = (value: Gender): string =>
        typeof value === 'string' ? json(value) : `{ male: ${json(value.male)} }`;
    const { coatOdds, bosses, pitSegmentFloors, legendaries, storyDescents } = catalog;
    const pool = (entry: PoolEntry): string =>
        `            { species: ${json(entry.species)}, floors: ${
            entry.floors ? `[${entry.floors.join(', ')}]` : 'null'
        } },`;
    return [
        `export const ${name}: AcquisitionCatalog = freeze({`,
        `    rareCoatChance: ${json(catalog.rareCoatChance)},`,
        '    dungeons: {',
        ...Object.entries(catalog.dungeons).flatMap(([id, dungeon]) => [
            `        ${json(id)}: { floors: ${dungeon.floors}, pool: [`,
            ...dungeon.pool.map(pool),
            '        ] },',
        ]),
        '    },',
        '    species: {',
        ...Object.entries(catalog.species).map(
            ([species, entry]) =>
                `        ${json(species)}: { dexNo: ${entry.dexNo}, gender: ${gender(entry.gender)} },`,
        ),
        '    },',
        // A catalog from before these fields is rendered without them.
        ...(coatOdds
            ? [
                  `    coatOdds: { wild: ${json(coatOdds.wild)}, boss: ${json(
                      coatOdds.boss,
                  )}, legendary: ${json(coatOdds.legendary)} },`,
              ]
            : []),
        ...(bosses
            ? [
                  '    bosses: [',
                  ...bosses.map(
                      boss =>
                          `        { dungeonId: ${json(boss.dungeonId)}, floors: ${
                              boss.floors
                          }, species: ${json(boss.species)}, count: ${boss.count}, dexNo: ${
                              boss.dexNo
                          }, gender: ${gender(boss.gender)} },`,
                  ),
                  '    ],',
              ]
            : []),
        ...(pitSegmentFloors ? [`    pitSegmentFloors: ${pitSegmentFloors},`] : []),
        ...(legendaries
            ? ['    legendaries: [', ...legendaries.map(name => `        ${json(name)},`), '    ],']
            : []),
        ...(storyDescents
            ? [
                  '    storyDescents: [',
                  ...storyDescents.map(
                      ({ dungeonId, floors, crew }) =>
                          `        { dungeonId: ${json(dungeonId)}, floors: ${floors}${
                              crew ? ', crew: true' : ''
                          } },`,
                  ),
                  '    ],',
              ]
            : []),
        '});',
    ];
}

function render(
    commit: string,
    inputs: readonly (readonly [string, string])[],
    version: string,
    catalog: Catalog,
): string {
    return [
        '// GENERATED FILE — DO NOT EDIT BY HAND.',
        '// Canonical PMD origin/main commit: ' + commit,
        '// Regenerate: pnpm run generate:acquisition-catalog --source <canonical-pmd-checkout>',
        '// Wild-recruit acquisition catalog (pmd-online doc 28 §3.1.8). Every evaluated runtime',
        '// input (SHA-256) and pinned package (version and lockfile integrity); the version hashes',
        '// these and the catalog, so any input change moves it.',
        ...inputs.map(([path, hash]) => `// ${path}: ${hash}`),
        '',
        '/** A floor-pool entry: `floors` is the inclusive band it spawns on, null for every floor. */',
        'export interface AcquisitionPoolEntry {',
        '    readonly species: string;',
        '    readonly floors: readonly [number, number] | null;',
        '}',
        '',
        'export interface AcquisitionDungeon {',
        '    /** Regular floors; the boss floor past them is not a recruit floor. */',
        '    readonly floors: number;',
        '    readonly pool: readonly AcquisitionPoolEntry[];',
        '}',
        '',
        '/** Genderless, a fixed gender, or the chance a roll is male. */',
        "export type AcquisitionGender = 'N' | 'M' | 'F' | { readonly male: number };",
        '',
        'export interface AcquisitionSpecies {',
        '    readonly dexNo: number;',
        '    readonly gender: AcquisitionGender;',
        '}',
        '',
        "/** A dungeon's boss. */",
        'export interface AcquisitionBoss {',
        '    readonly dungeonId: string;',
        "    /** The dungeon's regular floors; the boss is on the one after them. */",
        '    readonly floors: number;',
        '    readonly species: string;',
        '    /** How many stand on the floor: 1, or more for a boss that fights as a group. */',
        '    readonly count: number;',
        '    readonly dexNo: number;',
        '    readonly gender: AcquisitionGender;',
        '}',
        '',
        '/** A dungeon walked for the story: fewer floors, and its boss on the one after them. */',
        'export interface AcquisitionStoryDescent {',
        '    readonly dungeonId: string;',
        "    /** The descent's regular floors; the boss is on the one after them. */",
        '    readonly floors: number;',
        "    /** Fought against a crew of several species in the boss's place, none of which joins. */",
        '    readonly crew?: true;',
        '}',
        '',
        "/** The game's shiny odds. */",
        'export interface AcquisitionCoatOdds {',
        '    /** `BALANCE.shinySpawnChance`. */',
        '    readonly wild: number;',
        '    /** `BALANCE.shinyBossChance`. */',
        '    readonly boss: number;',
        '    /** `BALANCE.legendaryShinyChance`: a legendary, wild or a boss. */',
        '    readonly legendary: number;',
        '}',
        '',
        'export interface AcquisitionCatalog {',
        '    /** The base shiny rate, `BALANCE.shinySpawnChance`. */',
        '    readonly rareCoatChance: number;',
        '    readonly dungeons: Readonly<Record<string, AcquisitionDungeon>>;',
        '    readonly species: Readonly<Record<string, AcquisitionSpecies>>;',
        '    // The rest is absent from a catalog generated before 2026-12-24.',
        '    readonly coatOdds?: AcquisitionCoatOdds;',
        "    /** Every dungeon's boss, in the registry's order, which is the Pit's. */",
        '    readonly bosses?: readonly AcquisitionBoss[];',
        '    /** How many Pit floors each dungeon of `bosses` lasts. */',
        '    readonly pitSegmentFloors?: number;',
        '    /** The legendary and mythical species among those the catalog names. */',
        '    readonly legendaries?: readonly string[];',
        '    /** The story descents. Absent from a catalog generated before 2026-12-25. */',
        '    readonly storyDescents?: readonly AcquisitionStoryDescent[];',
        '}',
        '',
        `export const ACQUISITION_CATALOG_VERSION = '${version}';`,
        '',
        ...FREEZE,
        '',
        ...renderCatalogLiteral('ACQUISITION_CATALOG', catalog),
        '',
        '// Own keys only: an id such as `constructor` or `__proto__` is never a catalog entry.',
        'const own = (record: object, key: string): boolean =>',
        '    Object.prototype.hasOwnProperty.call(record, key);',
        '',
        'export function acquisitionDungeon(dungeonId: string): AcquisitionDungeon | undefined {',
        '    return own(ACQUISITION_CATALOG.dungeons, dungeonId) ? ACQUISITION_CATALOG.dungeons[dungeonId] : undefined;',
        '}',
        '',
        'export function acquisitionSpecies(species: string): AcquisitionSpecies | undefined {',
        '    return own(ACQUISITION_CATALOG.species, species) ? ACQUISITION_CATALOG.species[species] : undefined;',
        '}',
        '',
        '/** Whether `species` can spawn on regular floor `floor` of `dungeonId` (doc 28 §3.1.5 checks 4 and 7). */',
        'export function isAcquisitionPoolMember(dungeonId: string, floor: number, species: string): boolean {',
        '    const dungeon = acquisitionDungeon(dungeonId);',
        '    if (!dungeon || !Number.isInteger(floor) || floor < 1 || floor > dungeon.floors) return false;',
        '    return dungeon.pool.some(',
        '        entry =>',
        '            entry.species === species &&',
        '            (!entry.floors || (floor >= entry.floors[0] && floor <= entry.floors[1])),',
        '    );',
        '}',
        '',
    ].join('\n');
}

const VERSION_LINE = /^export const ACQUISITION_CATALOG_VERSION = '([a-f0-9]{64})';$/m;
const COMMIT_LINE = /^\/\/ Canonical PMD origin\/main commit: ([a-f0-9]{40})$/m;

function catalogVersionOf(text: string, what: string): string {
    const version = VERSION_LINE.exec(text)?.[1];
    if (!version) throw new Error(`${what} has no ACQUISITION_CATALOG_VERSION`);
    return version;
}

/**
 * The catalog a generated `acquisition-catalog.generated.ts` holds, read by
 * evaluating it (it imports nothing), so the outgoing catalog is carried over
 * exactly as it was written.
 */
export function readGeneratedCatalog(text: string): {
    version: string;
    commit: string | undefined;
    catalog: Catalog;
} {
    const version = catalogVersionOf(text, 'The recorded acquisition catalog');
    const result = ts.transpileModule(text, {
        fileName: 'acquisition-catalog.generated.ts',
        reportDiagnostics: true,
        compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 },
    });
    if (result.diagnostics?.some(d => d.category === ts.DiagnosticCategory.Error)) {
        throw new Error('The recorded acquisition catalog is not valid TypeScript');
    }
    const exports: Record<string, unknown> = {};
    runInNewContext(
        result.outputText,
        {
            exports,
            require: (specifier: string) => {
                throw new Error(`The recorded acquisition catalog imports ${specifier}`);
            },
        },
        { filename: 'acquisition-catalog.generated.ts', timeout: 5000 },
    );
    const catalog = exports.ACQUISITION_CATALOG as Partial<Catalog> | undefined;
    if (
        exports.ACQUISITION_CATALOG_VERSION !== version ||
        !catalog ||
        typeof catalog.rareCoatChance !== 'number' ||
        !catalog.dungeons ||
        typeof catalog.dungeons !== 'object' ||
        !catalog.species ||
        typeof catalog.species !== 'object'
    ) {
        throw new Error('The recorded acquisition catalog has no ACQUISITION_CATALOG');
    }
    // A plain, unfrozen copy in the evaluated key order (already sorted).
    const plain = JSON.parse(JSON.stringify(catalog)) as Catalog;
    return { version, commit: COMMIT_LINE.exec(text)?.[1], catalog: plain };
}

/** `acquisition-catalog-previous.generated.ts` for the catalog `recorded` holds. */
export function renderPreviousCatalog(recorded: string): string {
    const { version, commit, catalog } = readGeneratedCatalog(recorded);
    return [
        '// GENERATED FILE — DO NOT EDIT BY HAND.',
        '// The acquisition catalog before the current one (owner 2026-12-20, #7062). api-time',
        '// accepts it beside ACQUISITION_CATALOG, so a recruit seals in the gap after an api-time',
        '// deploy moved the catalog and before the client caught up. generate:acquisition-catalog',
        '// writes it from the outgoing acquisition-catalog.generated.ts when a write moves',
        '// ACQUISITION_CATALOG_VERSION, and keeps it when the outgoing one was never deployed:',
        '// it holds the version production runs. Nothing under the package root imports it:',
        "// it is the package's ./acquisition-catalog-previous subpath, kept out of client bundles.",
        `// Outgoing catalog read at PMD origin/main commit: ${commit ?? 'unrecorded'}`,
        '',
        "import type { AcquisitionCatalog } from './acquisition-catalog.generated';",
        '',
        `export const ACQUISITION_CATALOG_PREVIOUS_VERSION = '${version}';`,
        '',
        ...FREEZE,
        '',
        ...renderCatalogLiteral('ACQUISITION_CATALOG_PREVIOUS', catalog),
        '',
    ].join('\n');
}

export interface CatalogFiles {
    /** `src/acquisition-catalog.generated.ts`. */
    readonly current: string;
    /** `src/acquisition-catalog-previous.generated.ts`. */
    readonly previous: string;
}

/** The catalog version production runs, and where that came from (for the message). */
export interface LiveVersion {
    /** A full version, or (from `--live`) a prefix of at least 8 hex digits. */
    readonly version: string;
    readonly from: string;
}

/**
 * Asked only when a write moves `ACQUISITION_CATALOG_VERSION`: the live
 * version, or why none is known.
 */
export type LiveLookup = () => LiveVersion | { readonly missing: string };

export interface WriteOptions {
    readonly check: boolean;
    /** With `check`: compare content alone. A write compares content alone whatever it says. */
    readonly contentOnly: boolean;
    /**
     * Write even when only the provenance moved (`--provenance`): the header's
     * commit and input hashes, and with them the version.
     */
    readonly provenance?: boolean;
    readonly live?: LiveLookup;
}

const PREVIOUS_VERSION_LINE =
    /^export const ACQUISITION_CATALOG_PREVIOUS_VERSION = '([a-f0-9]{64})';$/m;

function previousVersionOf(text: string): string {
    const version = PREVIOUS_VERSION_LINE.exec(text)?.[1];
    if (!version)
        throw new Error(
            'The previous acquisition catalog has no ACQUISITION_CATALOG_PREVIOUS_VERSION',
        );
    return version;
}

const LIVE_PREFIX = /^[a-f0-9]{8,64}$/;
const VERSION_PREFIX_SHOWN = 8;
const short = (version: string): string => version.slice(0, VERSION_PREFIX_SHOWN);

/** `live`'s version among the ones the files know, or an error saying why it is none of them. */
function resolveLive(live: LiveVersion, known: readonly string[]): string {
    if (!LIVE_PREFIX.test(live.version)) {
        throw new Error(
            `The live acquisition catalog version (${live.from}) is not 8 to 64 hex digits: ${live.version}`,
        );
    }
    const matches = [...new Set(known)].filter(version => version.startsWith(live.version));
    if (matches.length > 1) {
        throw new Error(
            `The live acquisition catalog version ${live.version} (${live.from}) is ambiguous: give more digits`,
        );
    }
    return matches[0] ?? live.version;
}

/**
 * Check or write a freshly generated catalog, keeping the previous file the
 * catalog production runs (#7062 option A: api-time accepts the current and
 * the previous version only, so the previous slot is what keeps live clients'
 * wild recruits sealing across a deploy).
 *
 * - `--check` compares the current file alone, so the previous file never fails it.
 * - A write happens only when the catalog's CONTENT moved (`sameCatalogContent`),
 *   or with `provenance`. The version also hashes the raw text of every input
 *   (a comment in `balance.config.ts` moves it), so a write on provenance alone
 *   would move it for nothing (2026-12-20: ca9350f8 → 61c12f5e, same content).
 * - A write that moves the version asks `live` for the version production
 *   runs. The current file's: it rotates into the previous file. The previous
 *   file's (the current one was never deployed): the previous file is kept and
 *   the undeployed one dropped, so two moves between two deploys still leave
 *   live clients accepted. The new one's: it rotates as usual. Any other, or
 *   none known: nothing is written, and the error says how to supply it.
 * - A missing previous file is seeded from the catalog on disk, so it always exists.
 *
 * Returns what it did, in a sentence; nothing for a check.
 */
export function writeAcquisitionCatalog(
    output: string,
    { check, contentOnly, provenance = false, live }: WriteOptions,
    files: CatalogFiles = { current: OUTPUT, previous: PREVIOUS_OUTPUT },
): string | undefined {
    const recorded = readFileSync(files.current, 'utf8');
    if (check) {
        if (!generatedMatches(recorded, output, contentOnly))
            throw new Error(
                staleCatalogMessage('Acquisition catalog', 'generate:acquisition-catalog', output),
            );
        return undefined;
    }
    const current = catalogVersionOf(recorded, 'The recorded acquisition catalog');
    const next = catalogVersionOf(output, 'The generated acquisition catalog');
    const hasPrevious = existsSync(files.previous);
    const sameContent = sameCatalogContent(recorded, output);
    if (recorded === output || (sameContent && !provenance)) {
        if (!hasPrevious) writeFileSync(files.previous, renderPreviousCatalog(recorded));
        const seeded = hasPrevious
            ? ''
            : `; the missing previous file was seeded with ${short(current)}`;
        return recorded === output
            ? `Acquisition catalog unchanged (${short(current)})${seeded}.`
            : `Acquisition catalog content unchanged: not rewritten, so ACQUISITION_CATALOG_VERSION stays ${short(
                  current,
              )} ` +
                  `(only provenance moved; --provenance records it, and moves the version)${seeded}.`;
    }
    if (current === next) {
        if (!hasPrevious) writeFileSync(files.previous, renderPreviousCatalog(recorded));
        writeFileSync(files.current, output);
        return `Acquisition catalog rewritten; ACQUISITION_CATALOG_VERSION stays ${short(
            current,
        )}.`;
    }

    const previous = hasPrevious
        ? previousVersionOf(readFileSync(files.previous, 'utf8'))
        : undefined;
    const held = `the current file holds ${short(current)}, the previous file ${
        previous ? short(previous) : 'nothing'
    }`;
    const found = live?.() ?? { missing: 'no lookup was given' };
    if ('missing' in found) {
        throw new Error(
            `ACQUISITION_CATALOG_VERSION would move ${short(current)} → ${short(
                next,
            )}, and the version production runs is not known ` +
                `(${found.missing}). Nothing was written: ${held}. Pass --live <version production runs>, ` +
                'so the previous file keeps it (api-time accepts the current and the previous version only).',
        );
    }
    const liveVersion = resolveLive(found, [current, next, ...(previous ? [previous] : [])]);
    const what = `live ${short(liveVersion)}, from ${found.from}`;
    if (liveVersion === current || liveVersion === next) {
        writeFileSync(files.previous, renderPreviousCatalog(recorded));
        writeFileSync(files.current, output);
        return `Acquisition catalog moved ${short(current)} → ${short(
            next,
        )}; the previous file now holds ${short(current)} (${what}).`;
    }
    if (liveVersion === previous) {
        writeFileSync(files.current, output);
        return (
            `Acquisition catalog moved ${short(current)} → ${short(next)}; NOT rotated: ${short(
                current,
            )} was never deployed, ` +
            `so the previous file keeps ${short(previous)} (${what}) and ${short(
                current,
            )} is dropped.`
        );
    }
    throw new Error(
        `ACQUISITION_CATALOG_VERSION would move ${short(current)} → ${short(
            next,
        )}, but the live version ${short(liveVersion)} ` +
            `(${found.from}) is in neither file: ${held}. Nothing was written: the previous file can only be written from ` +
            'a catalog on disk. Check the live version, or regenerate from the deployed commit first.',
    );
}

/** pmd-online's release tags, `YYYY.MM.DD+<singularity sha7>`: one per production build (scripts/pmd-release.mjs). */
const RELEASE_TAGS = 'refs/tags/[0-9][0-9][0-9][0-9].[0-9][0-9].[0-9][0-9]+*';
/** Where pmd-online pins this library. */
const LIBRARY_PIN = 'libs/pmd-shared';
const CATALOG_IN_LIBRARY = 'pmd-contracts/src/acquisition-catalog.generated.ts';

/**
 * The recorded deployed pin: the catalog version of pmd-online's newest
 * release tag. Each production build of pmd-online tags the commit it builds
 * (scripts/pmd-release.mjs, in build-sites.yml), and that commit pins this
 * library at `libs/pmd-shared`; the catalog there is the one its clients
 * send. Read offline, from the tags the `source` checkout holds and the pin's
 * commit in `library` (this library's own repository). A tag cut for a build
 * that never rolled out reads as live; `--live` overrides it.
 */
export function releasedCatalogVersion(
    source: string,
    library: string,
    read: GitReader = readGit,
): LiveVersion | { missing: string } {
    let tag: string;
    try {
        tag = read(source, [
            'for-each-ref',
            '--sort=-creatordate',
            '--count=1',
            '--format=%(refname:short)',
            RELEASE_TAGS,
        ]);
    } catch {
        return { missing: 'the PMD checkout could not list its release tags' };
    }
    if (!tag)
        return {
            missing: 'the PMD checkout holds no release tag (YYYY.MM.DD+sha7); fetch its tags',
        };
    let pin: string;
    try {
        pin = read(source, ['rev-parse', '--verify', '--quiet', `${tag}^{commit}:${LIBRARY_PIN}`]);
    } catch {
        return { missing: `release tag ${tag} pins no ${LIBRARY_PIN}` };
    }
    try {
        return {
            version: catalogVersionOf(
                read(library, ['show', `${pin}:${CATALOG_IN_LIBRARY}`]),
                'The released acquisition catalog',
            ),
            from: `release tag ${tag}, ${LIBRARY_PIN} at ${pin.slice(0, 12)}`,
        };
    } catch {
        return {
            missing: `release tag ${tag} pins ${LIBRARY_PIN} at ${pin.slice(
                0,
                12,
            )}, which this library's checkout cannot read`,
        };
    }
}

export interface AcquisitionArgs extends GeneratorArgs {
    /** `--live <version>`: the version production runs, 8 to 64 hex digits. */
    readonly live?: string;
    /** `--provenance`: write when only the provenance moved. */
    readonly provenance: boolean;
}

/** The shared generator arguments, plus `--live <version>` and `--provenance`. */
export function parseAcquisitionArgs(args: readonly string[]): AcquisitionArgs {
    const usage = new Error(
        'Usage: --source <canonical-pmd-checkout> [--at <commit> | --candidate <commit>] ' +
            '[--check [--content-only] | [--content-only | --provenance] [--live <version>]]',
    );
    const rest: string[] = [];
    let live: string | undefined;
    let provenance = false;
    for (let i = 0; i < args.length; i++) {
        const arg = args[i];
        if (arg === '--live') {
            const value = args[i + 1];
            if (live !== undefined || !value || !LIVE_PREFIX.test(value)) throw usage;
            live = value;
            i++;
        } else if (arg === '--provenance') {
            if (provenance) throw usage;
            provenance = true;
        } else {
            rest.push(arg);
        }
    }
    const parsed = parseGeneratorArgs(rest);
    // A check writes nothing, and --content-only already is the write's rule.
    if ((parsed.check && (provenance || live !== undefined)) || (provenance && parsed.contentOnly))
        throw usage;
    return { ...parsed, live, provenance };
}

export function main(args: string[]): void {
    const { source, at, candidate, check, contentOnly, live, provenance } =
        parseAcquisitionArgs(args);
    // The compiled script lives in .test-dist/scripts; output is always this root lib.
    if (readGit(ROOT, ['rev-parse', '--show-toplevel']) !== ROOT)
        throw new Error('Run from the root repository');
    // pmd-online's committed lockfile pins the species data; singularity's
    // committed root lockfile only for a pmd-online commit without one.
    const rootLockfile = () => readGit(ROOT, ['show', 'HEAD:pnpm-lock.yaml']);
    const output = generateAcquisitionCatalog(source, rootLockfile, readGit, undefined, {
        at,
        candidate,
    });
    const report = writeAcquisitionCatalog(output, {
        check,
        contentOnly,
        provenance,
        live: () =>
            live !== undefined
                ? { version: live, from: '--live' }
                : releasedCatalogVersion(realpathSync(source), LIBRARY),
    });
    if (report) console.info(report);
}

if (require.main === module) main(process.argv.slice(2));
