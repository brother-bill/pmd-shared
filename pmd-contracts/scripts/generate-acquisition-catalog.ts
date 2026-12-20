import { createHash } from 'node:crypto';
import { existsSync, readFileSync, writeFileSync } from 'node:fs';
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
    pmdLockfile,
    parseGeneratorArgs,
    PINNED_PACKAGES,
    readGit,
    sameCatalogContent,
    showCommitted,
    staleCatalogMessage,
    verifyCanonicalSource,
    type Gender,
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
 */

const REGISTRY = 'src/app/shared/config/dungeon-registry.ts';
/** In the dungeon's feature folder since pmd-online's feature layout (2026-11-16). */
const SPAWN_TABLES = 'src/app/features/dungeon/config/dungeon-spawn-tables.generated.ts';
const BALANCE_CONFIG = 'src/app/shared/config/balance.config.ts';
const SPECIES_ADAPTER = 'src/app/shared/lib/pokemon-data/pmd-species-adapter.ts';
const GENERATIONS = 'src/app/shared/lib/pokemon-data/pmd-generations.ts';
/** The registry holds 104 dungeons; far fewer means a truncated input, not content. */
const MIN_DUNGEONS = 100;
/** `getPMDSpriteInfo`'s Substitute id: a species `buildEnemyPool` drops. */
const SUBSTITUTE_SPRITE_ID = '0000';

const OUTPUT = resolve(__dirname, '../../src/acquisition-catalog.generated.ts');
/**
 * The catalog before the current one (owner 2026-12-20, #7062): api-time
 * accepts both, so a recruit seals in the gap after an api-time deploy moved
 * the catalog and before the client's deploy caught up.
 */
const PREVIOUS_OUTPUT = resolve(__dirname, '../../src/acquisition-catalog-previous.generated.ts');
const ROOT = resolve(__dirname, '../../../../..');

interface PoolEntry {
    species: string;
    floors: [number, number] | null;
}
interface Catalog {
    rareCoatChance: number;
    dungeons: Record<string, { floors: number; pool: PoolEntry[] }>;
    species: Record<string, { dexNo: number; gender: Gender }>;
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
    const { load, hashes } = createModuleLoader(read, 'catalog', specifier => {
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
    const { getPMDSpriteInfo } = load(SPECIES_ADAPTER);
    const { pmdGenerations } = load(GENERATIONS);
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
    if (typeof generation?.species?.get !== 'function') throw new Error('Missing pmdGenerations');
    const rareCoatChance = (balance as { shinySpawnChance?: unknown } | undefined)
        ?.shinySpawnChance;
    if (typeof rareCoatChance !== 'number' || !(rareCoatChance > 0 && rareCoatChance < 1)) {
        throw new Error('Missing or invalid BALANCE.shinySpawnChance');
    }

    const catalog: Catalog = { rareCoatChance, dungeons: {}, species: {} };
    const seen = new Set<string>();
    const speciesNames = new Set<string>();
    for (const value of registry) {
        const dungeon = value as { id?: unknown; floors?: unknown };
        const id = catalogKey(dungeon.id, 'dungeon id');
        if (!/^[a-z0-9]+(?:-[a-z0-9]+)*$/.test(id) || seen.has(id)) {
            throw new Error(`Invalid or duplicate dungeon id: ${id}`);
        }
        seen.add(id);
        const floors = positiveInteger(dungeon.floors, `floors for ${id}`, 1000);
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
            const sprite = (
                getPMDSpriteInfo as (name: string) => { spriteId?: unknown } | undefined
            )(species);
            if (sprite?.spriteId === SUBSTITUTE_SPRITE_ID) continue;
            if (typeof sprite?.spriteId !== 'string' || !/^\d{4}$/.test(sprite.spriteId)) {
                throw new Error(`Invalid sprite id for ${species}`);
            }
            const dexNo = Number(sprite.spriteId);
            const data = generation.species.get(species) as
                | { name?: unknown; num?: unknown; gender?: unknown; genderRatio?: { M?: unknown } }
                | undefined;
            if (data?.name !== species || data.num !== dexNo) {
                throw new Error(
                    `Species ${species} does not resolve to dex ${dexNo} under its own name`,
                );
            }
            if (!speciesNames.has(species)) {
                speciesNames.add(species);
                catalog.species[species] = { dexNo, gender: genderOf(species, data) };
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
    for (const name of PINNED_PACKAGES) {
        if (!pins.has(name)) throw new Error(`Species data was not read through ${name}`);
    }

    const inputs = [...hashes, ...pins].sort(([a], [b]) => compare(a, b));
    const version = createHash('sha256')
        .update(canonical({ catalog, inputs: Object.fromEntries(inputs) }))
        .digest('hex');
    return render(commit, inputs, version, catalog);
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
                `        ${json(species)}: { dexNo: ${entry.dexNo}, gender: ${
                    typeof entry.gender === 'string'
                        ? json(entry.gender)
                        : `{ male: ${json(entry.gender.male)} }`
                } },`,
        ),
        '    },',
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
        'export interface AcquisitionCatalog {',
        '    /** The base shiny rate, `BALANCE.shinySpawnChance`. */',
        '    readonly rareCoatChance: number;',
        '    readonly dungeons: Readonly<Record<string, AcquisitionDungeon>>;',
        '    readonly species: Readonly<Record<string, AcquisitionSpecies>>;',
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
        '// writes it from the outgoing acquisition-catalog.generated.ts whenever it writes one',
        '// with another ACQUISITION_CATALOG_VERSION. Nothing under the package root imports it:',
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

/**
 * Check or write a freshly generated catalog. `--check` compares the current
 * file alone, so the previous file never fails it. A write that moves
 * `ACQUISITION_CATALOG_VERSION` first rotates the outgoing catalog into the
 * previous file; no write (an identical rerun, or `--content-only` over the
 * same content) rotates nothing. A missing previous file is seeded from the
 * catalog on disk, so it always exists.
 */
export function writeAcquisitionCatalog(
    output: string,
    { check, contentOnly }: { check: boolean; contentOnly: boolean },
    files: CatalogFiles = { current: OUTPUT, previous: PREVIOUS_OUTPUT },
): void {
    const recorded = readFileSync(files.current, 'utf8');
    if (check) {
        if (!generatedMatches(recorded, output, contentOnly))
            throw new Error(
                staleCatalogMessage('Acquisition catalog', 'generate:acquisition-catalog', output),
            );
        return;
    }
    const write = !contentOnly || !sameCatalogContent(recorded, output);
    const rotate =
        write &&
        catalogVersionOf(recorded, 'The recorded acquisition catalog') !==
            catalogVersionOf(output, 'The generated acquisition catalog');
    if (rotate || !existsSync(files.previous)) {
        writeFileSync(files.previous, renderPreviousCatalog(recorded));
    }
    if (write) writeFileSync(files.current, output);
}

export function main(args: string[]): void {
    const { source, at, candidate, check, contentOnly } = parseGeneratorArgs(args);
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
    writeAcquisitionCatalog(output, { check, contentOnly });
}

if (require.main === module) main(process.argv.slice(2));
