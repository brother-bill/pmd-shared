import type { PmdSaveBlob, SaveClamp } from './save-schema';
import { pmdXpForLevel } from './transfer';

/**
 * The limits of a roster entry's permanent values (`statBoosts`, `iq`), the
 * level its EXP gives, and the one rule for keeping a held value in place of
 * an out-of-range one. The save scan (save-scan.ts), the import check
 * (save-plausibility.ts) and whoever stores an entry all read them here.
 *
 * Pure and browser-safe: no clock, no IO, no Node.
 */

type RosterEntry = PmdSaveBlob['roster'][number];

/** The keys of a roster entry's `statBoosts`. */
export const STAT_BOOST_KEYS = ['atk', 'def', 'spAtk', 'spDef', 'maxHp', 'speed'] as const;
export type StatBoostKey = (typeof STAT_BOOST_KEYS)[number];

/**
 * The most a stat may reach: the species' natural stat at level 100 plus its
 * permanent boosts (owner, 2026-12-29). Speed has no total, since nothing
 * boosts it.
 */
export const STAT_TOTAL_MAX = { atk: 450, def: 550, spAtk: 450, spDef: 550, maxHp: 999 } as const;

/** No species' stat is lower than this (Shedinja's HP). */
const LEAST_NATURAL_STAT = 1;

/**
 * The most `stat` may be boosted by: what `STAT_TOTAL_MAX` leaves above
 * `natural`, the species' own stat at level 100, and never below 0. Always 0
 * for Speed.
 *
 * This library holds no base stats, so its own callers leave `natural` out
 * and get the bound of the weakest Pokémon there could be: at or above every
 * species' real limit, whatever the entry evolves into or changes forme to.
 */
export function statBoostMax(stat: StatBoostKey, natural: number = LEAST_NATURAL_STAT): number {
    return stat === 'speed' ? 0 : Math.max(0, STAT_TOTAL_MAX[stat] - natural);
}

/** Whether a boost is inside 0 to `statBoostMax(stat, natural)`. */
export function isStatBoostInRange(stat: StatBoostKey, boost: number, natural?: number): boolean {
    return boost >= 0 && boost <= statBoostMax(stat, natural);
}

/** pmd-online's `MAX_IQ`: feeding stops here. */
export const ROSTER_IQ_MAX = 999;

/** pmd-online's `MAX_LEVEL`, and the save schema's `level` bound. */
export const MAX_LEVEL = 100;

/** The level `xp` reaches on the level³ curve (pmd-online's `levelForXp`), in integers. */
export function levelForXp(xp: number): number {
    let level = 1;
    while (level < MAX_LEVEL && pmdXpForLevel(level + 1) <= xp) level++;
    return level;
}

/**
 * `holdBackValues`' answer: the entry to store, and each value that was not
 * taken (`before` as sent, `after` as kept, null for none), in the shape of a
 * clamp so a caller can report both alike.
 */
export interface HoldBackResult {
    readonly entry: RosterEntry;
    readonly heldBack: SaveClamp[];
}

/**
 * The hold-back rule: `sent` with every out-of-range permanent value (a
 * `statBoosts` value outside `statBoostMax`, an `iq` over `ROSTER_IQ_MAX`)
 * replaced by the value `held` has, or removed when `held` has none (or there
 * is no `held`). A held value is kept as it is, in range or not. An in-range
 * value and every other field pass as sent.
 *
 * A value sent as it is already held is not in `heldBack`: nothing changed.
 * Each path is `at` and the field, as `clampRosterEntry`'s. The inputs are
 * never changed, and with nothing to hold back `entry` is `sent` itself.
 */
export function holdBackValues(sent: RosterEntry, held: RosterEntry | null, at = ''): HoldBackResult {
    const heldBack: SaveClamp[] = [];
    const note = (field: string, before: number, after: number | undefined) =>
        heldBack.push({ path: at === '' ? field : `${at}.${field}`, before, after: after ?? null });
    let entry = sent;

    if (sent.iq !== undefined && sent.iq > ROSTER_IQ_MAX && sent.iq !== held?.iq) {
        note('iq', sent.iq, held?.iq);
        const { iq: _sent, ...rest } = entry;
        entry = held?.iq === undefined ? rest : { ...rest, iq: held.iq };
    }

    const boosts = { ...sent.statBoosts };
    let changed = false;
    for (const stat of STAT_BOOST_KEYS) {
        const boost = boosts[stat];
        const kept = held?.statBoosts?.[stat];
        if (boost === undefined || isStatBoostInRange(stat, boost) || boost === kept) continue;
        note(`statBoosts.${stat}`, boost, kept);
        if (kept === undefined) delete boosts[stat];
        else boosts[stat] = kept;
        changed = true;
    }
    if (changed) {
        const { statBoosts: _sent, ...rest } = entry;
        entry = Object.keys(boosts).length === 0 ? rest : { ...rest, statBoosts: boosts };
    }

    return { entry, heldBack };
}
