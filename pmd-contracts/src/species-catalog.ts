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
    // Everything `source` evolves into by its own `evos`, any number of steps…
    const reachable = new Set<string>();
    let frontier = [source.id];
    for (let i = 0; frontier.length > 0 && i < MAX_STEPS; i++) {
        frontier = frontier
            .flatMap(id => speciesById(id)?.evos ?? [])
            .filter(id => !reachable.has(id));
        for (const id of frontier) reachable.add(id);
    }
    // …then down the target's own `prevo` chain, which may meet it or the source.
    let step: string | null = target.id;
    for (let i = 0; step && i < MAX_STEPS; i++) {
        if (step === source.id || reachable.has(step)) return true;
        step = speciesById(step)?.prevo ?? null;
    }
    return false;
}
