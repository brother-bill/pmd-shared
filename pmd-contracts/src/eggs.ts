/**
 * The egg rules the client and api-time both run (doc 91 §2.1, §3.1, §8).
 *
 * An Egg is the "???" reward of a daily board notice (Explorers of Sky's
 * mission reward). Which notice carries one is decided by the notice's id
 * alone, so every player sees the same notice carry the same Egg, and the
 * register's `egg` mint (EG-2) re-runs `boardEgg` to check a claim.
 *
 * An Egg hatches at the first daily roll once about a day has passed since it
 * arrived (owner, 2026-12-13: "about a day", not a hard 24 hours), and after
 * 250 dungeon steps in the bag. The steps are the client's (the app's
 * `BALANCE.eggs.hatchSteps`), because the server never sees the dungeon loop;
 * the day is `eggHatchDueAt`, which the register checks against its own
 * clock.
 */
import type { Mission } from './mission';
import { nextGameDayRollover } from './game-day';
import { hashString, mulberry32 } from './rng';

/**
 * How far short of a full day an Egg may hatch (doc 91 §2.1, decided and
 * tunable). An Egg that arrives within this many minutes after a daily roll
 * hatches at the next roll, a little under 24 hours on; any later and it waits
 * for the roll after that.
 */
export const EGG_HATCH_SLACK_MINUTES = 60;

/**
 * The share of daily notices whose "???" is an Egg (doc 91 §3.1, 8% since the
 * owner's call of 2026-12-25, 5% before). It lives here, not in the app's
 * `BALANCE`, because api-time re-runs `boardEgg` and the two must agree.
 */
export const EGG_BOARD_CHANCE = 0.08;

const MS_PER_MINUTE = 60_000;
const MS_PER_DAY = 24 * 60 * MS_PER_MINUTE;

/**
 * Whether this notice's "???" reward is an Egg. Daily notices only (story
 * jobs and player rescues keep their own rewards), any rating (doc 91 §3.1:
 * no source limits EoS's "???" to a rank).
 *
 * The board must also find a species for the notice's floor before it shows
 * the Egg (the app's `eggSpeciesFor`, EG-4): a floor with no candidate carries
 * none, which this rule cannot see.
 */
export function boardEgg(mission: Pick<Mission, 'id' | 'kind'>): boolean {
    if (mission.kind !== 'daily') return false;
    return mulberry32(hashString(`board-egg:${mission.id}`))() < EGG_BOARD_CHANCE;
}

/**
 * The instant an Egg that arrived at `receivedAt` (the server's clock) has
 * waited its day: the first daily roll (02:00 New York, `game-day.ts`) after
 * `receivedAt + 24 h - EGG_HATCH_SLACK_MINUTES`. The day half of the hatch
 * rule is met once the server's instant reaches it.
 *
 * With the hour of slack, an Egg that arrives at 02:00 up to (not including)
 * 03:00 hatches at the next roll, 23 to 24 hours on; any other arrival waits
 * through the next roll and hatches at the one after it, 24 to 47 hours on.
 */
export function eggHatchDueAt(receivedAt: Date): Date {
    return nextGameDayRollover(new Date(receivedAt.getTime() + MS_PER_DAY - EGG_HATCH_SLACK_MINUTES * MS_PER_MINUTE));
}
