import { createHash } from 'node:crypto';
import { readFileSync, writeFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { join, resolve } from 'node:path';
import {
    createModuleLoader,
    readGit,
    sameGeneratedCatalog,
    showCommitted,
    verifyCanonicalSource,
    type GitReader,
} from './pmd-source';

/**
 * Wild-recruit acquisition catalog (pmd-online doc 28 §3.1.8): the dungeons a
 * recruit can come from, their regular depth, their floor pools exactly as
 * `buildEnemyPool` filters them, each pool species' dex number and gender, and
 * the base shiny rate. The server checks a slot request against it and rolls
 * coat and gender from it, so every value is read from committed PMD inputs.
 */

const REGISTRY = 'src/app/shared/config/dungeon-registry.ts';
const SPAWN_TABLES = 'src/app/shared/config/dungeon-spawn-tables.generated.ts';
const BALANCE_CONFIG = 'src/app/shared/config/balance.config.ts';
const SPECIES_ADAPTER = 'src/app/shared/lib/pokemon-data/pmd-species-adapter.ts';
const GENERATIONS = 'src/app/shared/lib/pokemon-data/pmd-generations.ts';
/** The species data `pmd-generations.ts` wraps; resolved only at the version the root lockfile pins. */
export const PINNED_PACKAGES: readonly string[] = ['@pkmn/data', '@pkmn/dex'];
const PMD_IMPORTER = 'apps/pmd-online';
/** The registry holds 104 dungeons; far fewer means a truncated input, not content. */
const MIN_DUNGEONS = 100;
/** `getPMDSpriteInfo`'s Substitute id: a species `buildEnemyPool` drops. */
const SUBSTITUTE_SPRITE_ID = '0000';

const OUTPUT = resolve(__dirname, '../../src/acquisition-catalog.generated.ts');
const ROOT = resolve(__dirname, '../../../..');

export interface PinnedPackage {
    /** `<version> <lockfile integrity>`, recorded and hashed like an input file. */
    readonly pin: string;
    readonly exports: unknown;
}
export type PackageLoader = (name: string) => PinnedPackage;

type Gender = 'N' | 'M' | 'F' | { male: number };
interface PoolEntry {
    species: string;
    floors: [number, number] | null;
}
interface Catalog {
    rareCoatChance: number;
    dungeons: Record<string, { floors: number; pool: PoolEntry[] }>;
    species: Record<string, { dexNo: number; gender: Gender }>;
}

/** Read only committed canonical inputs, never a working-tree catalog. */
export function generateAcquisitionCatalog(
    sourceArgument: string,
    lockfile: string,
    read: GitReader = readGit,
    packages?: PackageLoader,
): string {
    const { source, commit } = verifyCanonicalSource(sourceArgument, read);
    return evaluateCatalog(
        commit,
        path => showCommitted(source, commit, path),
        packages ?? installedPackages(source, lockfile),
    );
}

/**
 * The version and integrity the root lockfile pins for one of pmd-online's
 * dependencies. A plain-text read: the lockfile layout is pnpm's v9 format.
 */
export function lockedPackage(
    lockfile: string,
    name: string,
): { version: string; integrity: string } {
    const lines = lockfile.split('\n');
    const importer = lines.indexOf(`  ${PMD_IMPORTER}:`);
    if (importer < 0) throw new Error(`Lockfile has no ${PMD_IMPORTER} importer`);
    let version: string | undefined;
    for (let i = importer + 1; i < lines.length && !/^ {0,2}\S/.test(lines[i]); i++) {
        if (lines[i] !== `      '${name}':`) continue;
        const pinned = /^ {8}version: ([0-9][0-9A-Za-z.+-]*)$/.exec(lines[i + 2] ?? '');
        if (!/^ {8}specifier: /.test(lines[i + 1] ?? '') || !pinned) {
            throw new Error(`Malformed lockfile pin for ${name}`);
        }
        version = pinned[1];
        break;
    }
    if (!version) throw new Error(`${PMD_IMPORTER} does not pin ${name}`);
    const at = lines.indexOf(`  '${name}@${version}':`);
    const integrity = /^ {4}resolution: \{integrity: (sha512-[A-Za-z0-9+/]+={0,2})\}$/.exec(
        lines[at + 1] ?? '',
    );
    if (at < 0 || !integrity) throw new Error(`Lockfile has no integrity for ${name}@${version}`);
    return { version, integrity: integrity[1] };
}

/** The PMD checkout's installed packages, refused unless each is the locked version. */
export function installedPackages(source: string, lockfile: string): PackageLoader {
    const requireFromSource = createRequire(join(source, 'package.json'));
    return name => {
        if (!PINNED_PACKAGES.includes(name)) throw new Error(`Unsupported import: ${name}`);
        const locked = lockedPackage(lockfile, name);
        const manifest = JSON.parse(
            readFileSync(requireFromSource.resolve(`${name}/package.json`), 'utf8'),
        ) as { version?: unknown };
        if (manifest.version !== locked.version) {
            throw new Error(
                `Installed ${name}@${String(manifest.version)} is not the locked ${
                    locked.version
                }; run pnpm install`,
            );
        }
        return { pin: `${locked.version} ${locked.integrity}`, exports: requireFromSource(name) };
    };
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

/** `rollGender`'s reading of the same species data (doc 16). */
function genderOf(
    species: string,
    data: { gender?: unknown; genderRatio?: { M?: unknown } },
): Gender {
    if (data.gender === 'N' || data.gender === 'M' || data.gender === 'F') return data.gender;
    const male = data.genderRatio?.M ?? 0.5;
    if (typeof male !== 'number' || !(male > 0 && male < 1)) {
        throw new Error(`Invalid gender ratio for ${species}`);
    }
    return { male };
}

function compare(a: string, b: string): number {
    return a < b ? -1 : a > b ? 1 : 0;
}

function sortedRecord<T>(record: Record<string, T>): Record<string, T> {
    return Object.fromEntries(Object.entries(record).sort(([a], [b]) => compare(a, b)));
}

/** Sorted keys, no whitespace: the bytes the version hashes. */
function canonical(value: unknown): string {
    if (Array.isArray(value)) return `[${value.map(canonical).join(',')}]`;
    if (value && typeof value === 'object') {
        return `{${Object.entries(value)
            .sort(([a], [b]) => compare(a, b))
            .map(([key, item]) => `${JSON.stringify(key)}:${canonical(item)}`)
            .join(',')}}`;
    }
    return JSON.stringify(value);
}

function render(
    commit: string,
    inputs: readonly (readonly [string, string])[],
    version: string,
    catalog: Catalog,
): string {
    const json = JSON.stringify;
    const pool = (entry: PoolEntry): string =>
        `            { species: ${json(entry.species)}, floors: ${
            entry.floors ? `[${entry.floors.join(', ')}]` : 'null'
        } },`;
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
        'function freeze<T>(value: T): T {',
        "    if (value && typeof value === 'object') {",
        '        for (const item of Object.values(value)) freeze(item);',
        '        Object.freeze(value);',
        '    }',
        '    return value;',
        '}',
        '',
        'export const ACQUISITION_CATALOG: AcquisitionCatalog = freeze({',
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
            ([name, species]) =>
                `        ${json(name)}: { dexNo: ${species.dexNo}, gender: ${
                    typeof species.gender === 'string'
                        ? json(species.gender)
                        : `{ male: ${json(species.gender.male)} }`
                } },`,
        ),
        '    },',
        '});',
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

export function main(args: string[]): void {
    const sourceIndex = args.indexOf('--source');
    if (
        sourceIndex < 0 ||
        !args[sourceIndex + 1] ||
        args.some((arg, i) => i !== sourceIndex && i !== sourceIndex + 1 && arg !== '--check')
    ) {
        throw new Error('Usage: --source <canonical-pmd-checkout> [--check]');
    }
    // The compiled script lives in .test-dist/scripts; output is always this root lib.
    if (readGit(ROOT, ['rev-parse', '--show-toplevel']) !== ROOT)
        throw new Error('Run from the root repository');
    // The committed root lockfile, never a working-tree edit, pins the species data.
    const lockfile = readGit(ROOT, ['show', 'HEAD:pnpm-lock.yaml']);
    const output = generateAcquisitionCatalog(args[sourceIndex + 1], lockfile);
    if (args.includes('--check')) {
        if (!sameGeneratedCatalog(readFileSync(OUTPUT, 'utf8'), output))
            throw new Error('Acquisition catalog is stale');
    } else {
        writeFileSync(OUTPUT, output);
    }
}

if (require.main === module) main(process.argv.slice(2));
