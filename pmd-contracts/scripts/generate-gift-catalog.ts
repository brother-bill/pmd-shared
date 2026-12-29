import { createHash } from 'node:crypto';
import { readFileSync, writeFileSync } from 'node:fs';
import { resolve } from 'node:path';
import {
    canonical,
    committedAt,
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
    renderSourceLine,
    showCommitted,
    staleCatalogMessage,
    SUBSTITUTE_SPRITE_ID,
    verifyCanonicalSource,
    type Gender,
    type GitReader,
    type SourceCommit,
    type PackageLoader,
} from './pmd-source';

/**
 * Player-gift catalogue (parent #2662): every species the client can render
 * (dex number and gender rule), every move it knows and every item it can
 * hold. The server checks an admin-composed gift against it, so every value is
 * read from committed PMD inputs.
 *
 * Plain items (doc 81 §5) are the items an admin may gift into the bag, not
 * onto a Pokémon: every registry item but the exclusions below, and but a
 * `retired` one (found and sold nowhere any more), a `formeFor` one (it gives
 * one Pokémon another forme and comes from that Pokémon's boss alone,
 * pmd-online doc 109) or a `replaced` one (old
 * furniture that never changes hands). Both stay in `items`, which also says
 * what a save may still hold.
 *
 * Learnsets (parent #2742) go to a module of their own: per species, the
 * catalogue moves `@pkmn` lists it, or a pre-evolution, as learning, by
 * source. They only warn: an admin may give an egg or event move on purpose,
 * and `giftSpecWarnings` says so rather than refusing the gift.
 */

const SPECIES_ADAPTER = 'src/app/shared/lib/pokemon-data/pmd-species-adapter.ts';
const GENERATIONS = 'src/app/shared/lib/pokemon-data/pmd-generations.ts';
const ITEM_REGISTRY = 'src/app/shared/config/item-registry.ts';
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

/**
 * Plain-item gifts (doc 81 §5), by registry category: `true` may be gifted
 * into the bag, `false` never. Every category is listed, so a registry that
 * gains one fails generation until it is decided here, before an admin can
 * gift it.
 */
const PLAIN_ITEM_CATEGORIES: Readonly<Record<string, boolean>> = {
    food: true,
    berry: true,
    seed: true,
    orb: true,
    drink: true,
    held: true,
    tm: true,
    throwable: true,
    // Deposit boxes, opened by Xatu: found and sold like any loot.
    box: true,
    furniture: true,
    material: true,
    tool: true,
    // Key items: the Key, found and never sold, opens a sealed staircase,
    // and the Link Box is spent linking moves. Not an admin's to hand out.
    key: false,
    // Eggs hatch into a Pokémon, which is minted with its own register origin
    // (`egg`); a plain-item gift would hand out a Pokémon around that.
    // Operator default 2026-12-16 pending the owner's call.
    egg: false,
    // Explorers of Sky's exclusive items (pmd-online doc 88, EX-1a): they
    // never pass between players (doc 88 §9 Q5) and come only from the
    // sources EX-2 to EX-5 give them, so an admin gift would be a way round
    // both. Operator default 2026-12-20 (fleet job 10671), as the Egg's.
    exclusive: false,
};
/**
 * Id words (between underscores) never gifted as plain items, and the
 * categories each applies in (`all`, or a list): deeds (a home tier is bought
 * from the bank, not carried) and story items, which the game must not hand
 * out twice, anywhere; ribbons among held items (the Joy, Luminous, Sun and
 * Lunar Ribbons), not a furniture piece named for one (the Wreath Ribbon). A
 * ribbon stays in `items`, so a gifted Pokémon may still hold one.
 */
const PLAIN_ITEM_EXCLUDED_WORDS: Readonly<Record<string, 'all' | readonly string[]>> = {
    deed: 'all',
    story: 'all',
    ribbon: ['held'],
};
/** The plain items are most of the registry; far fewer means a misread category. */
const MIN_PLAIN_ITEMS = MIN_ITEMS;

/** `@pkmn` learnset sources by their letter: level-up, egg, TM/HM, tutor, and the rest. */
const LEARN_CATEGORIES = ['levelUp', 'egg', 'machine', 'tutor', 'event'] as const;
type LearnCategory = (typeof LEARN_CATEGORIES)[number];
const CATEGORY_BY_SOURCE: Readonly<Record<string, LearnCategory>> = {
    L: 'levelUp',
    E: 'egg',
    M: 'machine',
    T: 'tutor',
    // Event, Dream World, Virtual Console transfer and forme-restricted moves.
    S: 'event',
    D: 'event',
    V: 'event',
    R: 'event',
};
/** `<gen><letter>`, with the level after L and the event index after S. */
const LEARN_SOURCE = /^[1-9](?:L\d+|S\d+|[EMTDVR])$/;
/** Nearly every species learns a level-up move; far fewer means truncated learnsets. */
const MIN_LEARNING_SPECIES = MIN_SPECIES;

const OUTPUT = resolve(__dirname, '../../src/gift-catalog.generated.ts');
const LEARNSETS_OUTPUT = resolve(__dirname, '../../src/gift-learnsets.generated.ts');
const ROOT = resolve(__dirname, '../../../../..');

interface Catalog {
    species: Record<string, { dexNo: number; gender: Gender }>;
    moves: string[];
    items: string[];
    plainItems: string[];
}

/** Move names by category, each sorted. */
type Learnset = Record<LearnCategory, string[]>;

/** Both generated modules; `--check` compares each. */
export interface GiftCatalogOutput {
    readonly catalog: string;
    readonly learnsets: string;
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
interface DexLearnset {
    learnset?: unknown;
}
interface Generation {
    species: Iterable<DexSpecies> & { get(name: string): DexSpecies | undefined };
    moves: Iterable<DexMove>;
    /** `all` yields the species' learnset, its forme fallback and each pre-evolution's. */
    learnsets: { all(species: DexSpecies): AsyncIterable<DexLearnset> };
}

/**
 * Read only committed canonical inputs, never a working-tree catalog. The
 * species data is pinned by pmd-online's lockfile at the same commit
 * (`pmdLockfile`); `rootLockfile` is read only for a commit that has none.
 */
export async function generateGiftCatalog(
    sourceArgument: string,
    rootLockfile: () => string,
    read: GitReader = readGit,
    packages?: PackageLoader,
    pick: SourceCommit = {},
): Promise<GiftCatalogOutput> {
    const { source, commit } = verifyCanonicalSource(sourceArgument, read, pick);
    return evaluateCatalog(
        commit,
        path => showCommitted(source, commit, path),
        packages ?? installedPackages(source, pmdLockfile(source, commit, read, rootLockfile)),
        committedAt(source, commit, read),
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
export async function evaluateCatalog(
    commit: string,
    read: (path: string) => string,
    packages: PackageLoader,
    /** `commit`'s committer date (ISO 8601, UTC), rendered as `GIFT_CATALOG_SOURCE`. */
    date: string,
): Promise<GiftCatalogOutput> {
    if (!/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{3}Z$/.test(date)) {
        throw new Error(`Invalid source commit date: ${date}`);
    }
    const pins = new Map<string, string>();
    const { load, hashes } = createModuleLoader(read, 'catalog', specifier => {
        if (!PINNED_PACKAGES.includes(specifier))
            throw new Error(`Unsupported import: ${specifier}`);
        const pinned = packages(specifier);
        if (!/^\S+ sha512-\S+$/.test(pinned.pin)) throw new Error(`Unpinned package: ${specifier}`);
        pins.set(specifier, pinned.pin);
        return pinned.exports;
    });
    const adapter = load(SPECIES_ADAPTER);
    const { getPMDSpriteInfo } = adapter;
    const { pmdGenerations } = load(GENERATIONS);
    const { ITEM_REGISTRY: registry, POKE_MONEY_ITEM_ID: currency } = load(ITEM_REGISTRY);
    if (typeof getPMDSpriteInfo !== 'function') throw new Error('Missing getPMDSpriteInfo');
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
    if (!registry || typeof registry !== 'object' || typeof currency !== 'string') {
        throw new Error('Missing ITEM_REGISTRY or POKE_MONEY_ITEM_ID');
    }

    const catalog: Catalog = { species: {}, moves: [], items: [], plainItems: [] };

    // Species: every gen-9 species with a sprite the game can draw (or the doll for a form with none), minus the formes
    // that exist only in battle (megas are a held-stone mode, not a roster
    // species) and the Gigantamax formes, which are battle-only too.
    for (const data of generation(9).species) {
        const species = name(data.name, 'species', MAX_SPECIES_NAME);
        if (data.battleOnly) continue;
        if (typeof data.forme === 'string' && /(?:^|-)Gmax$/.test(data.forme)) continue;
        const sprite = (
            getPMDSpriteInfo as (name: string) => { spriteId?: unknown; name?: unknown } | undefined
        )(species);
        if (leftOutForNoSprite(adapter, species, sprite?.spriteId)) continue;
        if (typeof sprite?.spriteId !== 'string' || !/^\d{4}$/.test(sprite.spriteId)) {
            throw new Error(`Invalid sprite id for ${species}`);
        }
        // A form the doll stands in for (Galarian Stunfisk) has no sprite to number it.
        const dexNo = sprite.spriteId === SUBSTITUTE_SPRITE_ID ? Number(data.num) : Number(sprite.spriteId);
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
    // Plain items: the same, minus the excluded categories and id words.
    for (const [id, value] of Object.entries(registry as Record<string, unknown>)) {
        const item = value as {
            id?: unknown;
            category?: unknown;
            retired?: unknown;
            replaced?: unknown;
            formeFor?: unknown;
        } | null;
        if (
            !/^[a-z0-9_]+$/.test(id) ||
            id.length > 64 ||
            item?.id !== id ||
            typeof item.category !== 'string'
        ) {
            throw new Error(`Invalid registry entry: ${id}`);
        }
        if (id === currency) continue;
        catalog.items.push(id);
        if (!Object.hasOwn(PLAIN_ITEM_CATEGORIES, item.category)) {
            throw new Error(`Unclassified item category ${item.category} (${id})`);
        }
        const category = item.category;
        const excluded = id.split('_').some(word => {
            const where = Object.hasOwn(PLAIN_ITEM_EXCLUDED_WORDS, word)
                ? PLAIN_ITEM_EXCLUDED_WORDS[word]
                : undefined;
            return where === 'all' || (where !== undefined && where.includes(category));
        });
        const withdrawn = item.retired === true || item.replaced === true || item.formeFor !== undefined;
        if (PLAIN_ITEM_CATEGORIES[category] && !excluded && !withdrawn) {
            catalog.plainItems.push(id);
        }
    }
    catalog.items.sort(compare);
    catalog.plainItems.sort(compare);
    if (catalog.items.length < MIN_ITEMS || !Object.hasOwn(registry, currency)) {
        throw new Error('Item registry is missing or truncated');
    }
    if (catalog.plainItems.length < MIN_PLAIN_ITEMS) {
        throw new Error('Plain items are missing or truncated');
    }

    for (const pkg of PINNED_PACKAGES) {
        if (!pins.has(pkg)) throw new Error(`Species data was not read through ${pkg}`);
    }
    catalog.species = Object.fromEntries(
        Object.entries(catalog.species).sort(([a], [b]) => compare(a, b)),
    );

    // Learnsets: what the move relearner and egg tutor read (move-learn.ts),
    // widened to every source and every generation `getPMDMove` searches.
    // `all` is @pkmn's own walk: the species, the base forme when a forme has
    // no learnset, then each pre-evolution, so egg moves come from the base
    // form. Moves outside the catalogue are dropped.
    const learnsets: Record<string, Learnset> = {};
    let learning = 0;
    for (const species of Object.keys(catalog.species)) {
        const found = new Map<LearnCategory, Set<string>>(
            LEARN_CATEGORIES.map(category => [category, new Set<string>()]),
        );
        for (let gen = 9; gen >= OLDEST_MOVE_GEN; gen--) {
            const data = generation(gen);
            const specie = data.species.get(species);
            if (!specie) continue;
            for await (const learnset of data.learnsets.all(specie)) {
                if (learnset.learnset === undefined) continue;
                if (!learnset.learnset || typeof learnset.learnset !== 'object') {
                    throw new Error(`Invalid learnset for ${species}`);
                }
                for (const [id, sources] of Object.entries(learnset.learnset)) {
                    if (!Array.isArray(sources) || !sources.length) {
                        throw new Error(`Invalid learnset sources for ${species}: ${id}`);
                    }
                    const move = moves.get(id);
                    for (const source of sources as unknown[]) {
                        if (typeof source !== 'string' || !LEARN_SOURCE.test(source)) {
                            throw new Error(
                                `Unknown learnset source for ${species}: ${String(source)}`,
                            );
                        }
                        if (move) found.get(CATEGORY_BY_SOURCE[source[1]])!.add(move);
                    }
                }
            }
        }
        const learnset = Object.fromEntries(
            LEARN_CATEGORIES.map(category => [category, [...found.get(category)!].sort(compare)]),
        ) as Learnset;
        if (LEARN_CATEGORIES.some(category => learnset[category].length)) learning++;
        learnsets[species] = learnset;
    }
    if (learning < MIN_LEARNING_SPECIES) throw new Error('Learnset data is missing or truncated');

    const inputs = [...hashes, ...pins].sort(([a], [b]) => compare(a, b));
    const version = createHash('sha256')
        .update(canonical({ catalog, learnsets, inputs: Object.fromEntries(inputs) }))
        .digest('hex');
    return {
        catalog: render(commit, date, inputs, version, catalog),
        learnsets: renderLearnsets(commit, catalog, learnsets),
    };
}

function render(
    commit: string,
    date: string,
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
        '    /**',
        '     * Every item id an admin may gift into the bag (doc 81 §5), sorted: the',
        '     * items minus key items, deeds, story items and ribbons.',
        '     */',
        '    readonly plainItems: readonly string[];',
        '}',
        '',
        `export const GIFT_CATALOG_VERSION = '${version}';`,
        '',
        '/**',
        ' * The PMD commit this catalogue was last written from, and its committer',
        ' * date (UTC). Not part of the version, and ignored by `--check`. The bump',
        ' * gate rewrites the file only when its content moves, so later PMD commits',
        ' * can match it too: the date is a lower bound on how current it is. A client',
        ' * build stamped after that day may hold items this catalogue has not seen.',
        ' */',
        renderSourceLine('GIFT_CATALOG_SOURCE', commit, date),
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
        '    plainItems: [',
        ...catalog.plainItems.map(item => `        ${json(item)},`),
        '    ],',
        '});',
        '',
        '// Own keys only: a name such as `constructor` or `__proto__` is never a catalogue entry.',
        'const own = (record: object, key: string): boolean =>',
        '    Object.prototype.hasOwnProperty.call(record, key);',
        'const giftMoves: ReadonlySet<string> = new Set(GIFT_CATALOG.moves);',
        'const giftItems: ReadonlySet<string> = new Set(GIFT_CATALOG.items);',
        'const giftPlainItems: ReadonlySet<string> = new Set(GIFT_CATALOG.plainItems);',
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
        '/** Whether an admin may gift `itemId` into the bag as a plain item (doc 81 §5). */',
        'export function isGiftPlainItem(itemId: string): boolean {',
        '    return giftPlainItems.has(itemId);',
        '}',
        '',
    ].join('\n');
}

/**
 * Indexes into the sorted catalogue moves, per category; a species whose rows
 * equal an earlier one's (most cosmetic formes) names that species instead.
 */
function renderLearnsets(
    commit: string,
    catalog: Catalog,
    learnsets: Record<string, Learnset>,
): string {
    const json = JSON.stringify;
    const index = new Map(catalog.moves.map((move, i) => [move, i]));
    const first = new Map<string, string>();
    const rows = Object.entries(learnsets).map(([species, learnset]) => {
        const row = `[${LEARN_CATEGORIES.map(
            category => `[${learnset[category].map(move => index.get(move)!).join(', ')}]`,
        ).join(', ')}]`;
        const same = first.get(row);
        if (same === undefined) first.set(row, species);
        return `    ${json(species)}: ${same === undefined ? row : json(same)},`;
    });
    return [
        '// GENERATED FILE — DO NOT EDIT BY HAND.',
        '// Canonical PMD origin/main commit: ' + commit,
        '// Regenerate: pnpm run generate:gift-catalog --source <canonical-pmd-checkout>',
        '// Gift learnsets (parent #2742): per catalogue species, the catalogue moves @pkmn lists',
        `// it or a pre-evolution as learning in generations ${OLDEST_MOVE_GEN} to 9, by source. Its inputs`,
        '// are recorded in gift-catalog.generated.ts, whose GIFT_CATALOG_VERSION hashes these too.',
        '',
        "import { GIFT_CATALOG } from './gift-catalog.generated';",
        '',
        '/** Move names by how the species learns them, each sorted; a move may be in several. */',
        'export interface GiftLearnset {',
        '    readonly levelUp: readonly string[];',
        '    readonly egg: readonly string[];',
        '    /** TMs and HMs. */',
        '    readonly machine: readonly string[];',
        '    readonly tutor: readonly string[];',
        '    /** Event, Dream World, Virtual Console transfer and forme-restricted moves. */',
        '    readonly event: readonly string[];',
        '}',
        '',
        `/** Indexes into \`GIFT_CATALOG.moves\`: ${LEARN_CATEGORIES.join(', ')}. */`,
        'type Row = readonly [',
        ...LEARN_CATEGORIES.map(category => `    ${category}: readonly number[],`),
        '];',
        '',
        '/** A species with identical rows names the first such species instead. */',
        'function table(rows: Record<string, Row | string>): Readonly<Record<string, Row | string>> {',
        '    return Object.freeze(rows);',
        '}',
        '',
        '// Pure, so a bundle that never asks for a learnset drops the table.',
        'const ROWS = /* @__PURE__ */ table({',
        ...rows,
        '});',
        '',
        '// Own keys only: a name such as `constructor` or `__proto__` is never a catalogue entry.',
        'const own = (record: object, key: string): boolean =>',
        '    Object.prototype.hasOwnProperty.call(record, key);',
        'const decoded = /* @__PURE__ */ new Map<string, GiftLearnset>();',
        '',
        '/** The catalogue moves `species` can learn, by category; undefined for an unknown species. */',
        'export function giftLearnset(species: string): GiftLearnset | undefined {',
        '    if (!own(ROWS, species)) return undefined;',
        '    let learnset = decoded.get(species);',
        '    if (!learnset) {',
        '        const entry = ROWS[species];',
        "        const row = (typeof entry === 'string' ? ROWS[entry] : entry) as Row;",
        '        const names = (indexes: readonly number[]): readonly string[] =>',
        '            Object.freeze(indexes.map(i => GIFT_CATALOG.moves[i]));',
        '        learnset = Object.freeze({',
        ...LEARN_CATEGORIES.map((category, i) => `            ${category}: names(row[${i}]),`),
        '        });',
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
    const output = await generateGiftCatalog(source, rootLockfile, readGit, undefined, {
        at,
        candidate,
    });
    const matches = (path: string, text: string) =>
        generatedMatches(readFileSync(path, 'utf8'), text, contentOnly);
    if (check) {
        if (!matches(OUTPUT, output.catalog))
            throw new Error(
                staleCatalogMessage('Gift catalog', 'generate:gift-catalog', output.catalog),
            );
        if (!matches(LEARNSETS_OUTPUT, output.learnsets))
            throw new Error(
                staleCatalogMessage('Gift learnsets', 'generate:gift-catalog', output.learnsets),
            );
    } else if (
        !contentOnly ||
        !matches(OUTPUT, output.catalog) ||
        !matches(LEARNSETS_OUTPUT, output.learnsets)
    ) {
        // Both or neither: the learnsets name the catalogue's commit and read its species.
        writeFileSync(OUTPUT, output.catalog);
        writeFileSync(LEARNSETS_OUTPUT, output.learnsets);
    }
}

if (require.main === module) {
    main(process.argv.slice(2)).catch((error: unknown) => {
        console.error(error);
        process.exitCode = 1;
    });
}
