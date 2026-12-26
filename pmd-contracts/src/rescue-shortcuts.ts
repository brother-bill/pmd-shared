import { hashString, mixSeed, mulberry32 } from './rng';

/**
 * Shortcuts on long rescues (pmd-online doc 105 §4): at the stairs of a few
 * floors of a long rescue, a team of a high enough rank may skip 10 to 20
 * floors. Which stairs, and how far, come from the rescue alone, so the game,
 * every member of a party and api-time work out the same ones.
 *
 * **The rescue id is a plain string: the game's mission id**, whichever kind
 * of rescue it is (an SOS from the board, an SOS taken by its code, a rescue
 * among the day's jobs). Both sides must pass that same string, whole: a bare
 * job number or a bare code names other shortcuts.
 *
 * `rescue-shortcuts-vectors.ts` holds what these functions gave when they were
 * written. Changing the rule or a number in the table moves the shortcuts of
 * rescues already under way, so the vectors change only on purpose.
 *
 * Pure: no clock, no run seed, no gameplay stream, no IO.
 */

/** Every number of the rule. Floors count from 1 (B1F); rank tiers from 1 (Normal) to 10 (Guildmaster). */
export const RESCUE_SHORTCUTS = {
    /** The first rank tier that finds shortcuts: Diamond. */
    firstRankTier: 5,
    /** The last rank tier: Guildmaster. A higher number has its chance, never a better one. */
    lastRankTier: 10,
    /** The chance of each roll at `firstRankTier`, in percent… */
    baseChancePercent: 25,
    /** …and what each tier above it adds. */
    chancePercentPerTier: 5,
    /** One roll for every this many full floors above the target. */
    floorsPerRoll: 20,
    /** The first floor whose stairs can have a shortcut. */
    firstStairsFloor: 2,
    /** The fewest floors one shortcut skips. */
    minSkip: 10,
    /** The most floors one shortcut skips. */
    maxSkip: 20,
    /** A shortcut lands at least this many floors above the target. */
    landingFloorsAboveTarget: 2,
    /** Floors walked between two shortcuts, the landing floor and the next stairs' floor included. */
    minWalkedBetween: 5,
} as const;

/** Salt of the streams the shortcuts are rolled on. */
const SHORTCUT_SALT = 'pmd-rescue-shortcut:v1:';

/** What decides a rescue's shortcuts. */
export interface ShortcutRescue {
    /** The game's mission id of the rescue (see the top of this file). */
    readonly rescueId: string;
    /** The floor the fallen team waits on. */
    readonly targetFloor: number;
    /** The rank tier of the player who set out, 1 to 10. */
    readonly rankTier: number;
}

/** One shortcut of a rescue. How far it goes depends on the run: `rescueShortcutLength`. */
export interface RescueShortcut {
    /** The floor whose stairs have it. */
    readonly stairsFloor: number;
    /** Its place in the range of lengths allowed there, in [0, 1). Fixed for the rescue. */
    readonly lengthRoll: number;
}

/** What a run brings to a staircase with a shortcut. */
export interface ShortcutRunState {
    /** Floors the run has skipped so far, by every shortcut taken. */
    readonly skippedFloors: number;
    /** The floor the last shortcut landed on, or null when none was taken. */
    readonly lastLandingFloor: number | null;
    /**
     * The first floor below these stairs that may not be passed (another job,
     * a story scene), or null. A shortcut lands above it, never on it.
     */
    readonly firstBlockedFloor: number | null;
}

/** How many rolls a rescue to `targetFloor` has: one for every 20 full floors above it. */
function rollCount(targetFloor: number): number {
    return Math.max(0, Math.floor((targetFloor - 1) / RESCUE_SHORTCUTS.floorsPerRoll));
}

/** The chance of each roll, 0 to 1. 0 below Diamond. */
export function rescueShortcutChance(rankTier: number): number {
    const { firstRankTier, lastRankTier, baseChancePercent, chancePercentPerTier } = RESCUE_SHORTCUTS;
    if (rankTier < firstRankTier) return 0;
    const tiersAbove = Math.min(rankTier, lastRankTier) - firstRankTier;
    return (baseChancePercent + tiersAbove * chancePercentPerTier) / 100;
}

/**
 * The shortcuts of a rescue, from the top down. The way down is split into as
 * many equal stretches as the rescue has rolls, and a roll that comes up puts
 * a shortcut at the stairs of one floor of its own stretch.
 *
 * A higher tier has every shortcut of a lower one, the same to the last digit,
 * and may have more: the same roll is held against a larger chance.
 */
export function rescueShortcuts({ rescueId, targetFloor, rankTier }: ShortcutRescue): RescueShortcut[] {
    const { firstStairsFloor, minSkip, landingFloorsAboveTarget } = RESCUE_SHORTCUTS;
    const rolls = rollCount(targetFloor);
    const chance = rescueShortcutChance(rankTier);
    // The last stairs from which the shortest shortcut still lands high enough.
    const lastStairsFloor = targetFloor - landingFloorsAboveTarget - minSkip - 1;
    const stairs = lastStairsFloor - firstStairsFloor + 1;
    const seed = hashString(SHORTCUT_SALT + rescueId);

    const shortcuts: RescueShortcut[] = [];
    for (let roll = 0; roll < rolls; roll++) {
        // A stream for each roll, always read in this order: chance, place, length.
        const rng = mulberry32(mixSeed(seed, roll));
        if (rng() >= chance) continue;
        const from = Math.floor((roll * stairs) / rolls);
        const to = Math.floor(((roll + 1) * stairs) / rolls);
        shortcuts.push({
            stairsFloor: firstStairsFloor + from + Math.floor(rng() * (to - from)),
            lengthRoll: rng(),
        });
    }
    return shortcuts;
}

/**
 * How many floors `shortcut` skips for a run in this state: 10 to 20, or 0
 * when there is no shortcut at these stairs for it. The same state always
 * gives the same length.
 */
export function rescueShortcutLength(targetFloor: number, shortcut: RescueShortcut, run: ShortcutRunState): number {
    const { minSkip, maxSkip, landingFloorsAboveTarget, minWalkedBetween } = RESCUE_SHORTCUTS;
    const { stairsFloor, lengthRoll } = shortcut;
    if (run.lastLandingFloor !== null && stairsFloor - run.lastLandingFloor + 1 < minWalkedBetween) return 0;

    const lastLandingAllowed = Math.min(
        targetFloor - landingFloorsAboveTarget,
        run.firstBlockedFloor === null ? Infinity : run.firstBlockedFloor - 1,
    );
    const longest = Math.min(
        maxSkip,
        rescueShortcutMaxSkipped(targetFloor) - run.skippedFloors,
        lastLandingAllowed - stairsFloor - 1,
    );
    if (longest < minSkip) return 0;
    return minSkip + Math.floor(lengthRoll * (longest - minSkip + 1));
}

/** The floor a shortcut of `length` floors lands on: a length of 10 at B14F lands on B25F. */
export function rescueShortcutLanding(stairsFloor: number, length: number): number {
    return stairsFloor + length + 1;
}

/**
 * The most floors all the shortcuts of one rescue to `targetFloor` can skip
 * together, at any rank: less than half of the way, and 0 for B20F or less.
 * What api-time allows for.
 */
export function rescueShortcutMaxSkipped(targetFloor: number): number {
    return rollCount(targetFloor) === 0 ? 0 : Math.ceil(targetFloor / 2) - 1;
}
