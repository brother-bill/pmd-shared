import { parseDayKey } from './daily-gen';
import { isoWeekKey } from './raid-gen';

/**
 * The game day: ONE boundary for everything (owner decision 2026-10-04,
 * #1453).
 *
 * A game day starts at 02:00 America/New_York and runs to the next 02:00 New
 * York civil time. The daily board, the hub visitor, the coin-flip prize, the
 * pacing caps and the weekly raid all roll over at that one instant, for
 * every player, whatever their device's zone. It replaces both earlier
 * boundaries: 00:00 UTC for shared content and device-local midnight for
 * caps.
 *
 * DST comes from the IANA zone through Intl, never from a hand-coded table:
 * when the US moves its rules, the runtime's tz data moves with it. New York
 * changes its clocks at 02:00 local, exactly on the boundary, so the game day
 * that contains a change is not 24 hours long:
 *
 * - spring forward (second Sunday of March): the day keyed that Sunday starts
 *   at 03:00 EDT (07:00Z) and runs 23 hours;
 * - fall back (first Sunday of November): 01:00–01:59 happens twice, both
 *   before 02:00, so the day keyed the Saturday runs 25 hours and ends at
 *   02:00 EST (07:00Z).
 *
 * Like every generator in this lib, nothing here reads Date.now() or the
 * device's locale or zone: the instant is always an argument, and the zone
 * and formatting locale are fixed below. A key is still a calendar-date label
 * (`YYYY-MM-DD`), so `parseDayKey` and the `*ForDayKey` generators take it
 * unchanged.
 */

/**
 * The rule, stated as data. `version` is what a response's `dayRule` field
 * carries, so a client can tell a game-day server from an old UTC one; bump it
 * only if the boundary itself ever moves again.
 */
export const GAME_DAY_RULE = { version: 1, timeZone: 'America/New_York', startHour: 2 } as const;

const MS_PER_MINUTE = 60_000;
const MS_PER_HOUR = 3_600_000;
const MS_PER_DAY = 86_400_000;

/**
 * One formatter, built once. `en-CA` is fixed, not the device's locale, and
 * only the numeric parts are read; `h23` keeps midnight at `00`, never `24`.
 */
const CIVIL = new Intl.DateTimeFormat('en-CA', {
    timeZone: GAME_DAY_RULE.timeZone,
    hourCycle: 'h23',
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
    second: '2-digit',
});

interface CivilTime {
    year: number;
    month: number;
    day: number;
    hour: number;
    minute: number;
    second: number;
}

/** The New York wall-clock reading of an instant, to the second. */
function civilTime(instant: Date): CivilTime {
    const civil: CivilTime = { year: 0, month: 0, day: 0, hour: 0, minute: 0, second: 0 };
    for (const part of CIVIL.formatToParts(instant)) {
        switch (part.type) {
            case 'year':
            case 'month':
            case 'day':
            case 'hour':
            case 'minute':
            case 'second':
                civil[part.type] = Number(part.value);
                break;
        }
    }
    // Belt and braces: an engine that ignores hourCycle reports midnight as 24.
    civil.hour %= 24;
    return civil;
}

const pad = (n: number, width = 2) => String(n).padStart(width, '0');

/**
 * Game day key for an instant, e.g. `2026-10-04`: the New York civil date,
 * or the civil date before it when the civil hour is below 02:00.
 */
export function gameDayKey(instant: Date): string {
    const civil = civilTime(instant);
    // Date.UTC is used purely as calendar arithmetic here (day - 1 rolls the
    // month and year); no zone is involved.
    const dayOffset = civil.hour < GAME_DAY_RULE.startHour ? -1 : 0;
    const date = new Date(Date.UTC(civil.year, civil.month - 1, civil.day + dayOffset));
    return `${pad(date.getUTCFullYear(), 4)}-${pad(date.getUTCMonth() + 1)}-${pad(date.getUTCDate())}`;
}

/**
 * The smallest instant after `instant` at which `gameDayKey` changes — when to
 * schedule a client's rollover.
 *
 * A bisection on milliseconds rather than "02:00 minus an offset", so it is
 * exact in a gap (spring forward) and an overlap (fall back) alike with no
 * case analysis. That relies on the key never going backwards, which holds
 * because New York's clock changes happen at 02:00 itself: the repeated hour
 * is 01:00–01:59, wholly inside one game day. About 27 formatter reads.
 */
export function nextGameDayRollover(instant: Date): Date {
    const key = gameDayKey(instant);
    let lo = instant.getTime();
    // No game day is longer than 25 hours; widen anyway rather than trust it.
    let hi = lo + 26 * MS_PER_HOUR;
    while (gameDayKey(new Date(hi)) === key) {
        lo = hi;
        hi += MS_PER_DAY;
    }
    // Invariant: key(lo) === key, key(hi) !== key.
    while (hi - lo > 1) {
        const mid = lo + Math.floor((hi - lo) / 2);
        if (gameDayKey(new Date(mid)) === key) lo = mid;
        else hi = mid;
    }
    return new Date(hi);
}

/**
 * The instant game day `dayKey` begins: 02:00 America/New_York on that
 * calendar date, or null when `dayKey` is not a real `YYYY-MM-DD` date. The
 * inverse of `gameDayKey`: `gameDayKey(gameDayStart(k)) === k`, and the
 * millisecond before it belongs to the day before.
 *
 * DST-correct by construction, with no offset arithmetic: it is the rollover
 * out of the day before, found by `nextGameDayRollover`'s bisection, so on the
 * spring-forward Sunday (no 02:00 that night) it is 03:00 EDT, 07:00Z, and on
 * the fall-back Sunday it is 02:00 EST, 07:00Z, the end of the 25-hour day.
 * pmd-online uses it to stamp bred seeds and to settle a bed's growth at each
 * day boundary of a catch-up roll.
 */
export function gameDayStart(dayKey: string): Date | null {
    const date = parseDayKey(dayKey);
    if (!date) return null;
    // 12:00Z on the previous calendar date is 07:00 or 08:00 New York time on
    // that date, past 02:00, so always inside the previous game day.
    const start = nextGameDayRollover(new Date(date.getTime() - 12 * MS_PER_HOUR));
    // A calendar date the zone data cannot place (far outside the modern
    // tz rules) is refused rather than answered with a neighbour's start.
    return gameDayKey(start) === dayKey ? start : null;
}

/**
 * Fractional New York minute-of-day, in `[0, 1440)`, for lighting. This is the
 * wall clock, not time since the game day began: it jumps 02:00 → 03:00 in
 * spring and 01:59 → 01:00 in autumn, as the sky outside does.
 */
export function gameCivilMinutes(instant: Date): number {
    const civil = civilTime(instant);
    // Every IANA offset is a whole number of seconds, so the millisecond
    // within the second is the same in New York as in UTC.
    const ms = civil.second * 1000 + instant.getUTCMilliseconds();
    return civil.hour * 60 + civil.minute + ms / MS_PER_MINUTE;
}

/**
 * ISO year-week of the game day's calendar date, e.g. `2026-W41`. The raid
 * week therefore rolls on Monday at 02:00 New York time, with the game day.
 */
export function gameWeekKey(instant: Date): string {
    const date = parseDayKey(gameDayKey(instant));
    // gameDayKey only ever produces a real calendar date.
    if (!date) throw new RangeError(`gameWeekKey: unparseable game day for ${instant.toISOString()}`);
    return isoWeekKey(date);
}

/**
 * Normalise a stored pacing-cap day stamp against today's game day key.
 *
 * The clamp the device-local caps used, with today passed in instead of
 * read from a device clock. A stamp from the future names the period the
 * player is in right now — it was written under an older boundary that ran
 * ahead of this one, or by a clock since wound back — so it is clamped to
 * today rather than read as "not today". A past stamp stays as it is (stale,
 * so the cap resets), and a missing one stays missing. No save gains a free
 * reset, and none loses an allowance it already earned.
 */
export function healGameDayStamp(stored: string | undefined, today: string): string | undefined {
    if (!stored) return stored;
    return stored > today ? today : stored;
}
