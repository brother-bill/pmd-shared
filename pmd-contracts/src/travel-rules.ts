import { EVOLUTION_EDGES } from './evolution-edges.generated';
import { isGiftItem } from './gift-catalog.generated';
import { giftLearnset } from './gift-learnsets.generated';
import { legalLearnset } from './legality-table.generated';
import { REGISTER_FORM_SWAPS } from './register';
import { findSpecies, speciesById, toShowdownId } from './species-catalog';
import type { SpeciesCatalogEntry } from './species-catalog.generated';

/**
 * The rules a Pokémon passes when it leaves PMD for another game (pmd-online
 * doc 100 §4.5): which of its moves travel, the level each game gets, and how
 * many may be sent in a day. The travel model (`travel.ts`) says how a
 * Pokémon's fields move between games; this file says what PMD may hand over.
 *
 * What does not travel stays in PMD: nothing here changes the Pokémon's own
 * PMD level or moves. Pure: no clock and no IO, so the caller gives the time
 * a visit lasted.
 */

/** Every number the rules use. A setting is changed here and nowhere else. */
export const TRAVEL_RULES = {
    /**
     * The highest level PMD sends a Pokémon to Minecraft at. One that was
     * there before and left at a higher level goes back at that one.
     */
    minecraftLevelMax: 50,
    /** Levels a brobot Pokémon may gain for each day it stays in PMD. */
    brobotLevelsPerDay: 10,
    /** Sends an account may make in a game day (`gameDayKey`), to each game. */
    sendsPerDay: 10,
} as const;

// ── moves ───────────────────────────────────────────────────────────────────

/**
 * What PMD gives a species that the learnset table does not list for it: a
 * Pokémon that knows no level-up move yet at its level joins with Tackle
 * (pmd-online `getDefaultMoveset`). Moves its evolutions keep are theirs too.
 */
const PMD_ONLY_MOVES: Readonly<Record<string, readonly string[]>> = {
    Bounsweet: ['Tackle'],
    Ditto: ['Tackle'],
    Smeargle: ['Tackle'],
    Spoink: ['Tackle'],
    Wailmer: ['Tackle'],
};

const own = <T>(record: Readonly<Record<string, T>>, key: string): T | undefined =>
    Object.prototype.hasOwnProperty.call(record, key) ? record[key] : undefined;

/** Whether PMD has a TM for `move` (pmd-online `tmItemId`). */
function hasPmdTm(move: string): boolean {
    const slug = move
        .toLowerCase()
        .replace(/[^a-z0-9]+/g, '_')
        .replace(/^_|_$/g, '');
    return isGiftItem(`tm_${slug}`);
}

/**
 * One species' learnset: the gift table `giftSpecWarnings` reads, and for a
 * species that table has no row for (it lists only those PMD draws), the
 * legality table, which lists every species from the same source.
 */
function rowOf(species: string): { learnable: readonly string[]; event: readonly string[] } | undefined {
    const gift = giftLearnset(species);
    if (!gift) return legalLearnset(species);
    return {
        learnable: [...gift.levelUp, ...gift.egg, ...gift.machine, ...gift.tutor],
        event: gift.event,
    };
}

/** `entry`, everything it can have evolved from, and the forms it can have changed from. */
function lineOf(entry: SpeciesCatalogEntry): SpeciesCatalogEntry[] {
    const line = new Map<string, SpeciesCatalogEntry>();
    const pending = [entry];
    for (let next = pending.pop(); next; next = pending.pop()) {
        if (line.has(next.id)) continue;
        line.set(next.id, next);
        const { name, prevo } = next;
        const before = [
            ...(prevo ? [prevo] : []),
            ...(own(EVOLUTION_EDGES, name)?.from ?? []),
            ...(REGISTER_FORM_SWAPS.find(forms => forms.includes(name)) ?? []),
        ];
        for (const species of before) {
            const found = findSpecies(species);
            if (found) pending.push(found);
        }
    }
    return [...line.values()];
}

/**
 * The `@pkmn` ids of every move `species` (a name or an id) can have learned:
 * what it, or anything it evolved from, learns by level, Egg, TM or tutor. An
 * event move counts only where PMD teaches it, by TM. A cosmetic form with no
 * row of its own reads its base species'. Empty for a species the catalogue
 * does not know.
 */
export function travelLearnableMoves(species: string): ReadonlySet<string> {
    const learnable = new Set<string>();
    const entry = findSpecies(species);
    if (!entry) return learnable;
    for (const { name, baseSpecies } of lineOf(entry)) {
        const row = rowOf(name) ?? rowOf(speciesById(baseSpecies)?.name ?? '');
        const moves = [
            ...(row?.learnable ?? []),
            ...(row?.event ?? []).filter(hasPmdTm),
            ...(own(PMD_ONLY_MOVES, name) ?? []),
        ];
        for (const move of moves) learnable.add(toShowdownId(move));
    }
    return learnable;
}

/**
 * The moves of `moves` (names or ids) that travel, as `@pkmn` ids in their
 * order: those `species` can have learned (`travelLearnableMoves`), and those
 * in `brought`, which another game gave it before PMD had it. None may
 * travel; then the receiving game chooses (Minecraft gives a first visit the
 * moves of its level) or keeps its own.
 */
export function travelMoves(
    species: string,
    moves: readonly string[],
    brought: readonly string[] = [],
): string[] {
    const allowed = new Set([...travelLearnableMoves(species), ...brought.map(toShowdownId)]);
    return moves.map(toShowdownId).filter(move => allowed.has(move));
}

// ── levels ──────────────────────────────────────────────────────────────────

/**
 * The level a Pokémon arrives in Minecraft at: `level`, at most `max`, and
 * never lower than `leftAt`, the level it last left Minecraft at (null on a
 * first visit).
 */
export function minecraftTravelLevel(
    level: number,
    leftAt: number | null,
    max: number = TRAVEL_RULES.minecraftLevelMax,
): number {
    return Math.max(leftAt ?? 1, Math.min(level, max));
}

const MS_PER_DAY = 86_400_000;

/** A brobot Pokémon's stay in PMD, as `brobotTravelLevel` counts it. */
export interface BrobotStay {
    /** Its brobot level when the stay began. */
    readonly level: number;
    /**
     * How long ago that was. Visits within one day are one stay: count from
     * the start of the first.
     */
    readonly stayedMs: number;
}

/**
 * The level a brobot Pokémon goes home at: `level`, at most
 * `TRAVEL_RULES.brobotLevelsPerDay` above the level it came with for each day
 * of its stay. A day that has begun counts, so a short visit counts as one.
 * Never lower than it came with.
 */
export function brobotTravelLevel(level: number, stay: BrobotStay): number {
    const days = Math.max(1, Math.ceil(stay.stayedMs / MS_PER_DAY));
    return Math.max(stay.level, Math.min(level, stay.level + days * TRAVEL_RULES.brobotLevelsPerDay));
}
