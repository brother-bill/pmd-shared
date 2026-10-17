import { createHash } from 'node:crypto';
import { readFileSync, writeFileSync } from 'node:fs';
import { resolve } from 'node:path';
import {
    canonical,
    compare,
    createModuleLoader,
    genderOf,
    installedPackages,
    PINNED_PACKAGES,
    readGit,
    sameGeneratedCatalog,
    showCommitted,
    verifyCanonicalSource,
    type Gender,
    type GitReader,
    type PackageLoader,
} from './pmd-source';

/**
 * Player-gift catalogue (parent #2662): every species the client can render
 * (dex number and gender rule), every move it knows and every item it can
 * hold. The server checks an admin-composed gift against it, so every value is
 * read from committed PMD inputs. Learnsets are deliberately absent: an admin
 * may give an egg or event move on purpose.
 */

const SPECIES_ADAPTER = 'src/app/shared/lib/pokemon-data/pmd-species-adapter.ts';
const GENERATIONS = 'src/app/shared/lib/pokemon-data/pmd-generations.ts';
const ITEM_REGISTRY = 'src/app/shared/config/item-registry.ts';
/** `getPMDSpriteInfo`'s Substitute id: a species with no sprite of its own. */
const SUBSTITUTE_SPRITE_ID = '0000';
/**
 * `getPMDMove` (pmd-move-adapter.ts) looks a move up in gen 9, then each older
 * generation down to this one, before falling back to Tackle. The adapter is
 * not evaluated (its power table imports Angular), so the walk is mirrored.
 */
const OLDEST_MOVE_GEN = 3;
/** `GiftPokemonSpecSchema.species` is at most 40 characters. */
const MAX_SPECIES_NAME = 40;
/** Gen 9 renders ~1,100 species and knows ~830 moves; far fewer means a truncated input. */
const MIN_SPECIES = 1000;
const MIN_MOVES = 700;
const MIN_ITEMS = 200;

const OUTPUT = resolve(__dirname, '../../src/gift-catalog.generated.ts');
const ROOT = resolve(__dirname, '../../../..');

interface Catalog {
    species: Record<string, { dexNo: number; gender: Gender }>;
    moves: string[];
    items: string[];
}

interface DexSpecies {
    name?: unknown;
    num?: unknown;
    forme?: unknown;
    battleOnly?: unknown;
    gender?: unknown;
    genderRatio?: { M?: unknown };
}
interface DexMove {
    id?: unknown;
    name?: unknown;
    isZ?: unknown;
    isMax?: unknown;
}
interface Generation {
    species: Iterable<DexSpecies>;
    moves: Iterable<DexMove>;
}

/** Read only committed canonical inputs, never a working-tree catalog. */
export function generateGiftCatalog(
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
    const { getPMDSpriteInfo } = load(SPECIES_ADAPTER);
    const { pmdGenerations } = load(GENERATIONS);
    const { ITEM_REGISTRY: registry, POKE_MONEY_ITEM_ID: currency } = load(ITEM_REGISTRY);
    if (typeof getPMDSpriteInfo !== 'function') throw new Error('Missing getPMDSpriteInfo');
    const generation = (gen: number): Generation => {
        const data = (pmdGenerations as { get?: (gen: number) => unknown } | undefined)?.get?.(
            gen,
        ) as Partial<Generation> | undefined;
        if (
            typeof data?.species?.[Symbol.iterator] !== 'function' ||
            typeof data.moves?.[Symbol.iterator] !== 'function'
        ) {
            throw new Error('Missing pmdGenerations');
        }
        return data as Generation;
    };
    if (!registry || typeof registry !== 'object' || typeof currency !== 'string') {
        throw new Error('Missing ITEM_REGISTRY or POKE_MONEY_ITEM_ID');
    }

    const catalog: Catalog = { species: {}, moves: [], items: [] };

    // Species: every gen-9 species with a sprite of its own, minus the formes
    // that exist only in battle (megas are a held-stone mode, not a roster
    // species) and the Gigantamax formes, which are battle-only too.
    for (const data of generation(9).species) {
        const species = name(data.name, 'species', MAX_SPECIES_NAME);
        if (data.battleOnly) continue;
        if (typeof data.forme === 'string' && /(?:^|-)Gmax$/.test(data.forme)) continue;
        const sprite = (
            getPMDSpriteInfo as (name: string) => { spriteId?: unknown; name?: unknown } | undefined
        )(species);
        if (sprite?.spriteId === SUBSTITUTE_SPRITE_ID) continue;
        if (typeof sprite?.spriteId !== 'string' || !/^\d{4}$/.test(sprite.spriteId)) {
            throw new Error(`Invalid sprite id for ${species}`);
        }
        const dexNo = Number(sprite.spriteId);
        if (sprite.name !== species || data.num !== dexNo) {
            throw new Error(
                `Species ${species} does not resolve to dex ${dexNo} under its own name`,
            );
        }
        if (Object.hasOwn(catalog.species, species)) {
            throw new Error(`Duplicate species: ${species}`);
        }
        catalog.species[species] = { dexNo, gender: genderOf(species, data) };
    }
    if (Object.keys(catalog.species).length < MIN_SPECIES) {
        throw new Error('Species data is missing or truncated');
    }

    // Moves: what `getPMDMove` resolves rather than the Tackle fallback, by
    // the name a roster entry holds, minus Z-moves and Max moves, which no
    // moveset holds. The newest generation that knows a move names it.
    const moves = new Map<string, string>();
    for (let gen = 9; gen >= OLDEST_MOVE_GEN; gen--) {
        for (const data of generation(gen).moves) {
            const id = name(data.id, 'move id');
            if (moves.has(id) || data.isZ || data.isMax) continue;
            moves.set(id, name(data.name, 'move'));
        }
    }
    catalog.moves = [...moves.values()].sort(compare);
    if (catalog.moves.length < MIN_MOVES || new Set(catalog.moves).size !== catalog.moves.length) {
        throw new Error('Move data is missing, truncated or ambiguous');
    }

    // Items: everything the bag holds is holdable, except the currency pseudo-item.
    for (const [id, value] of Object.entries(registry as Record<string, unknown>)) {
        const item = value as { id?: unknown } | null;
        if (!/^[a-z0-9_]+$/.test(id) || id.length > 64 || item?.id !== id) {
            throw new Error(`Invalid registry entry: ${id}`);
        }
        if (id !== currency) catalog.items.push(id);
    }
    catalog.items.sort(compare);
    if (catalog.items.length < MIN_ITEMS || !Object.hasOwn(registry, currency)) {
        throw new Error('Item registry is missing or truncated');
    }

    for (const pkg of PINNED_PACKAGES) {
        if (!pins.has(pkg)) throw new Error(`Species data was not read through ${pkg}`);
    }
    catalog.species = Object.fromEntries(
        Object.entries(catalog.species).sort(([a], [b]) => compare(a, b)),
    );
    const inputs = [...hashes, ...pins].sort(([a], [b]) => compare(a, b));
    const version = createHash('sha256')
        .update(canonical({ catalog, inputs: Object.fromEntries(inputs) }))
        .digest('hex');
    return render(commit, inputs, version, catalog);
}

function render(
    commit: string,
    inputs: readonly (readonly [string, string])[],
    version: string,
    catalog: Catalog,
): string {
    const json = JSON.stringify;
    return [
        '// GENERATED FILE — DO NOT EDIT BY HAND.',
        '// Canonical PMD origin/main commit: ' + commit,
        '// Regenerate: pnpm run generate:gift-catalog --source <canonical-pmd-checkout>',
        '// Player-gift catalogue (parent #2662). Every evaluated runtime input (SHA-256) and',
        '// pinned package (version and lockfile integrity); the version hashes these and the',
        '// catalogue, so any input change moves it.',
        ...inputs.map(([path, hash]) => `// ${path}: ${hash}`),
        '',
        '/** Genderless, a fixed gender, or the chance a roll is male. */',
        "export type GiftGender = 'N' | 'M' | 'F' | { readonly male: number };",
        '',
        'export interface GiftSpecies {',
        '    readonly dexNo: number;',
        '    readonly gender: GiftGender;',
        '}',
        '',
        'export interface GiftCatalog {',
        '    /** Every species the client renders with its own sprite, by dex name. */',
        '    readonly species: Readonly<Record<string, GiftSpecies>>;',
        '    /** Every move name the client resolves, sorted. */',
        '    readonly moves: readonly string[];',
        '    /** Every holdable item id, sorted; the currency pseudo-item is not one. */',
        '    readonly items: readonly string[];',
        '}',
        '',
        `export const GIFT_CATALOG_VERSION = '${version}';`,
        '',
        'function freeze<T>(value: T): T {',
        "    if (value && typeof value === 'object') {",
        '        for (const item of Object.values(value)) freeze(item);',
        '        Object.freeze(value);',
        '    }',
        '    return value;',
        '}',
        '',
        'export const GIFT_CATALOG: GiftCatalog = freeze({',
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
        '    moves: [',
        ...catalog.moves.map(move => `        ${json(move)},`),
        '    ],',
        '    items: [',
        ...catalog.items.map(item => `        ${json(item)},`),
        '    ],',
        '});',
        '',
        '// Own keys only: a name such as `constructor` or `__proto__` is never a catalogue entry.',
        'const own = (record: object, key: string): boolean =>',
        '    Object.prototype.hasOwnProperty.call(record, key);',
        'const giftMoves: ReadonlySet<string> = new Set(GIFT_CATALOG.moves);',
        'const giftItems: ReadonlySet<string> = new Set(GIFT_CATALOG.items);',
        '',
        'export function giftSpecies(species: string): GiftSpecies | undefined {',
        '    return own(GIFT_CATALOG.species, species) ? GIFT_CATALOG.species[species] : undefined;',
        '}',
        '',
        '/** Whether the client knows `move` by this exact name (the form a roster entry holds). */',
        'export function isGiftMove(move: string): boolean {',
        '    return giftMoves.has(move);',
        '}',
        '',
        'export function isGiftItem(itemId: string): boolean {',
        '    return giftItems.has(itemId);',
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
    const output = generateGiftCatalog(args[sourceIndex + 1], lockfile);
    if (args.includes('--check')) {
        if (!sameGeneratedCatalog(readFileSync(OUTPUT, 'utf8'), output))
            throw new Error('Gift catalog is stale');
    } else {
        writeFileSync(OUTPUT, output);
    }
}

if (require.main === module) main(process.argv.slice(2));
