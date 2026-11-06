import { SPECIES_CATALOG, type SpeciesCatalogEntry } from './species-catalog.generated';

/**
 * Lookups over the generated species catalogue (`species-catalog.generated.ts`,
 * ~1.4k entries). The indexes are built on first use, not at import, and
 * nothing here belongs in a per-frame or per-tile path: a travel rule runs a
 * handful of lookups per Pokémon moved.
 */

let byId: ReadonlyMap<string, SpeciesCatalogEntry> | undefined;
let byName: ReadonlyMap<string, SpeciesCatalogEntry> | undefined;

function index(): void {
    byId = new Map(SPECIES_CATALOG.map(entry => [entry.id, entry]));
    byName = new Map(SPECIES_CATALOG.map(entry => [entry.name.normalize('NFC'), entry]));
}

/**
 * Showdown's id for a name: lowercase alphanumerics, diacritics folded
 * (`Flabébé` → `flabebe`, `Thunder Punch` → `thunderpunch`). The travel model
 * spells species, moves, natures and abilities this way.
 */
export function toShowdownId(text: string): string {
    return text
        .normalize('NFD')
        .replace(/[\u0300-\u036f]/g, '')
        .toLowerCase()
        .replace(/[^a-z0-9]+/g, '');
}

/** The entry for a showdown id (`raichualola`); the argument is normalised first. */
export function speciesById(id: string): SpeciesCatalogEntry | undefined {
    if (!byId) index();
    return byId!.get(toShowdownId(id));
}

/**
 * The entry for an exact `@pkmn` name (`Raichu-Alola`, `Farfetch’d`). Exact
 * up to Unicode normalisation: the dex spells `Flabébé` decomposed, a
 * keyboard composed.
 */
export function speciesByName(name: string): SpeciesCatalogEntry | undefined {
    if (!byName) index();
    return byName!.get(name.normalize('NFC'));
}

/** By exact name first, then by id: what a caller holding either spelling wants. */
export function findSpecies(nameOrId: string): SpeciesCatalogEntry | undefined {
    return speciesByName(nameOrId) ?? speciesById(nameOrId);
}

/** The longest evolution chain is three stages; anything past this is a cycle. */
const MAX_STEPS = 8;

/** The entry of `baseSpecies` (a showdown id) with `forme`, if the catalogue lists one. */
function formeOf(baseSpecies: string, forme: string): SpeciesCatalogEntry | undefined {
    const entry = speciesById(baseSpecies + toShowdownId(forme));
    return entry?.baseSpecies === baseSpecies && entry.forme === forme ? entry : undefined;
}

/**
 * The base species `entry` is a cosmetic forme of on the evolution chain, if
 * it is one: a forme that evolves exactly as its base does, same `prevo` and
 * the same, non-empty `evos` (`Shellos-East`, `Burmy-Trash`,
 * `Deerling-Winter`). The catalogue does not carry `@pkmn`'s
 * `cosmeticFormes`; on the evolving formes this matches it, plus
 * `Gimmighoul-Roaming`, which is harmless: Gholdengo has no formes to carry
 * it into. A regional forme has its own edges (`Meowth-Galar` →
 * `Perrserker`), a forme that cannot evolve none (`Pikachu-Alola`, a cap).
 */
function cosmeticBase(entry: SpeciesCatalogEntry): SpeciesCatalogEntry | undefined {
    if (!entry.forme || entry.battleOnly || entry.evos.length === 0) return undefined;
    const base = speciesById(entry.baseSpecies);
    if (!base || base.prevo !== entry.prevo || base.evos.length !== entry.evos.length) return undefined;
    return base.evos.every((id, i) => entry.evos[i] === id) ? base : undefined;
}

/** Whether `to` is reached from `from` forward along the evolution edges, any number of steps. */
function reaches(from: SpeciesCatalogEntry, to: SpeciesCatalogEntry): boolean {
    // Everything `from` evolves into by its own `evos`, any number of steps…
    const reachable = new Set<string>();
    let frontier = [from.id];
    for (let i = 0; frontier.length > 0 && i < MAX_STEPS; i++) {
        frontier = frontier
            .flatMap(id => speciesById(id)?.evos ?? [])
            .filter(id => !reachable.has(id));
        for (const id of frontier) reachable.add(id);
    }
    // …then down the target's own `prevo` chain, which may meet it or `from`.
    let step: string | null = to.id;
    for (let i = 0; step && i < MAX_STEPS; i++) {
        if (step === from.id || reachable.has(step)) return true;
        step = speciesById(step)?.prevo ?? null;
    }
    return false;
}

/**
 * Whether a Pokémon that was `from` may now be `to` (names or showdown ids):
 *
 *  - forward along the evolution edges, any number of steps (`Charmander` →
 *    `Charizard`, `Pikachu` → `Raichu-Alola`, `Meowth-Galar` → `Perrserker`).
 *    The dex records an edge on either end — the target's `prevo`, or the
 *    source's `evos` (`Gimmighoul-Roaming` → `Gholdengo`, whose prevo is the
 *    base forme) — and either counts;
 *  - or a forme change within the same base species (`Rotom` → `Rotom-Wash`,
 *    and back).
 *
 * A cosmetic forme (`cosmeticBase`) stands for its base species on the chain,
 * since `@pkmn` gives `Gastrodon-East` the prevo `Shellos`, never
 * `Shellos-East`. The forme carries over when the target's species has it, as
 * in the games: `Shellos-East` → `Gastrodon-East` and `Burmy-Trash` →
 * `Mothim` (no Trash forme), but not `Shellos-East` → `Gastrodon` nor
 * `Shellos` → `Gastrodon-East`. This is brobot's `evolutionOnReturn` rule
 * (`isStep`), so a Pokémon one accepts the other does too.
 *
 * Never backwards, never sideways between evolutions (`Vaporeon` → `Jolteon`),
 * never across regional lines the chain does not join (`Farfetch’d` →
 * `Sirfetch’d`: only the Galarian one evolves), never onto a battle-only
 * forme, and never to itself (that is no change, not an evolution). An unknown
 * species on either side is false.
 */
export function isForwardEvolution(from: string, to: string): boolean {
    const source = findSpecies(from);
    const target = findSpecies(to);
    if (!source || !target || source.id === target.id || target.battleOnly) return false;
    if (source.baseSpecies === target.baseSpecies) return true;
    const base = cosmeticBase(source);
    if (!reaches(base ?? source, target)) return false;
    if (base) return target.forme === source.forme || !formeOf(target.baseSpecies, source.forme);
    // A base species evolves into the base forme, not a cosmetic forme of its own.
    const cosmetic = target.forme ? formeOf(source.id, target.forme) : undefined;
    return !cosmetic || cosmeticBase(cosmetic) !== source;
}
