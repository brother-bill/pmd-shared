import { z } from 'zod';

/**
 * Weekly shiny-legendary raid schedule (design doc 03).
 *
 * The SAME pure function runs on the Angular client (offline fallback) and in
 * api-time (the authority), exactly like generateDailyBoard — so both must
 * produce an identical week for a given instant. Never introduce Date.now()
 * or locale calls in here; the date always arrives as an argument.
 *
 * Why the server is the authority: `raidForWeek` is a function of the clock,
 * and a client clock is neither trustworthy nor necessarily right. Two party
 * members either side of a week boundary — or one machine with a skewed
 * clock — would otherwise fight different legendaries on the same seed. The
 * client asks api-time which week it is and only falls back to its own clock
 * when offline.
 */

/** Depth of a raid expedition before the boss arena. */
export const RAID_FLOORS = 20;

export interface RaidWeek {
    /** The legendary that headlines this week. Always spawns shiny. */
    boss: string;
    dexNo: number;
    /**
     * Registry dungeon whose tileset, spawn table and weather the raid wears.
     * A plain id string here keeps this lib dex-free (see board-gen).
     */
    sourceDungeonId: string;
}

export const RaidWeekSchema = z.object({
    boss: z.string(),
    dexNo: z.number().int().min(1).max(1025),
    sourceDungeonId: z.string(),
});

/** GET /pmd/raid — the live week, resolved against the SERVER clock. */
export const RaidResponseSchema = z.object({
    /** ISO year-week, e.g. `2026-W31`. */
    weekKey: z.string(),
    /** Server time that produced it, so a client can measure its own skew. */
    serverTime: z.string(),
    raid: RaidWeekSchema,
    floors: z.number().int().positive(),
    /**
     * `1` when `weekKey` is the game week (`gameWeekKey`, rolling Monday 02:00
     * New York); absent from an older server that still keys the UTC week.
     * Optional so both parse. The value is `GAME_DAY_RULE.version`.
     */
    dayRule: z.literal(1).optional(),
});

export type RaidResponse = z.infer<typeof RaidResponseSchema>;

/**
 * The rotation. Cycles forever, so appending extends the calendar — but
 * inserting in the MIDDLE shifts every later week's boss, so append only.
 *
 * This is the built-in default. Once the raid admin surface exists, a stored
 * override for a given weekKey should win over this list; the list stays the
 * fallback so an empty override table still yields a valid raid.
 */
export const RAID_SCHEDULE: readonly RaidWeek[] = [
    { boss: 'Rayquaza', dexNo: 384, sourceDungeonId: 'sky-tower' },
    { boss: 'Mewtwo', dexNo: 150, sourceDungeonId: 'western-cave' },
    { boss: 'Dialga', dexNo: 483, sourceDungeonId: 'temporal-tower' },
    { boss: 'Kyogre', dexNo: 382, sourceDungeonId: 'stormy-sea' },
    { boss: 'Giratina', dexNo: 487, sourceDungeonId: 'world-abyss' },
    { boss: 'Ho-Oh', dexNo: 250, sourceDungeonId: 'mt-faraway' },
    { boss: 'Palkia', dexNo: 484, sourceDungeonId: 'spacial-rift' },
    { boss: 'Darkrai', dexNo: 491, sourceDungeonId: 'dark-crater' },
    { boss: 'Groudon', dexNo: 383, sourceDungeonId: 'magma-cavern' },
    { boss: 'Lugia', dexNo: 249, sourceDungeonId: 'surrounded-sea' },
    { boss: 'Deoxys', dexNo: 386, sourceDungeonId: 'meteor-cave' },
    { boss: 'Arceus', dexNo: 493, sourceDungeonId: 'hidden-land' },
];

const MS_PER_DAY = 86_400_000;

/**
 * ISO-8601 week number and week-numbering year of a date's UTC calendar day.
 *
 * Read in UTC so the answer never depends on the device's zone: party members
 * in different timezones must agree on which raid is live. `gameWeekKey`
 * hands it the UTC midnight its game day's key names (`parseDayKey`), so the
 * week the calendar date falls in is the week returned.
 */
function isoWeek(date: Date): { year: number; week: number } {
    // Shift to the Thursday of this week — ISO weeks are numbered by the year
    // that Thursday falls in.
    const target = new Date(
        Date.UTC(date.getUTCFullYear(), date.getUTCMonth(), date.getUTCDate()),
    );
    const dayIndex = (target.getUTCDay() + 6) % 7; // Monday = 0
    target.setUTCDate(target.getUTCDate() - dayIndex + 3);
    const year = target.getUTCFullYear();
    const firstThursday = new Date(Date.UTC(year, 0, 4));
    const firstDayIndex = (firstThursday.getUTCDay() + 6) % 7;
    firstThursday.setUTCDate(firstThursday.getUTCDate() - firstDayIndex + 3);
    const week = 1 + Math.round((target.getTime() - firstThursday.getTime()) / (7 * MS_PER_DAY));
    return { year, week };
}

/**
 * `YYYY-Www` for the UTC calendar day of `date`. Not exported from the
 * package: game-day.ts's `gameWeekKey` is the public way in.
 */
export function isoWeekKey(date: Date): string {
    const { year, week } = isoWeek(date);
    return `${year}-W${String(week).padStart(2, '0')}`;
}

/**
 * Stable identifier for a raid week, e.g. `2026-W31`, with the week rolling
 * at Monday 00:00 UTC.
 *
 * @deprecated The game week rolls on Monday at 02:00 New York time (owner
 * 2026-10-04): use `gameWeekKey` from game-day.ts. Kept only while api-time
 * and pmd-online still import it.
 */
export function raidWeekKey(date: Date): string {
    return isoWeekKey(date);
}

/** Parse a `YYYY-Www` key back to its rotation index (invalid → null). */
export function parseRaidWeekKey(weekKey: string): { year: number; week: number } | null {
    const match = /^(\d{4})-W(\d{2})$/.exec(weekKey);
    if (!match) return null;
    const year = Number(match[1]);
    const week = Number(match[2]);
    if (week < 1 || week > 53) return null;
    return { year, week };
}

/**
 * Absolute week index, so the rotation advances by exactly one every week and
 * never repeats a boss two weeks running (given >1 scheduled entry).
 */
function rotationIndex(year: number, week: number): number {
    return (year * 53 + week) % RAID_SCHEDULE.length;
}

/**
 * The legendary headlining the UTC week containing `date`.
 *
 * @deprecated Reads the UTC week. Use `raidForWeekKey(gameWeekKey(date))`.
 */
export function raidForWeek(date: Date): RaidWeek {
    const { year, week } = isoWeek(date);
    return RAID_SCHEDULE[rotationIndex(year, week)];
}

/** The legendary for an explicit week key (null when the key is malformed). */
export function raidForWeekKey(weekKey: string): RaidWeek | null {
    const parsed = parseRaidWeekKey(weekKey);
    if (!parsed) return null;
    return RAID_SCHEDULE[rotationIndex(parsed.year, parsed.week)];
}

// ── overrides and week arithmetic (#4967) ──────────────────────────────────
//
// Additive only: nothing below changes `RAID_SCHEDULE` or the rotation.

/**
 * Every registry dungeon the schedule dresses a raid in, once each, in
 * schedule order: the dungeons an override may name.
 */
export const RAID_SOURCE_DUNGEON_IDS: readonly [string, ...string[]] = (() => {
    const ids = [...new Set(RAID_SCHEDULE.map(week => week.sourceDungeonId))];
    if (ids.length === 0) throw new Error('raid-gen: RAID_SCHEDULE is empty');
    return Object.freeze(ids) as unknown as readonly [string, ...string[]];
})();

/**
 * A stored override for one week: any boss, but a dungeon the schedule
 * already uses, so the raid still wears a tileset the client has.
 */
export const RaidOverrideWeekSchema = RaidWeekSchema.extend({
    sourceDungeonId: z.enum(RAID_SOURCE_DUNGEON_IDS),
});
export type RaidOverrideWeek = z.infer<typeof RaidOverrideWeekSchema>;

/** UTC midnight of the Monday that starts ISO week 1 of `year`. */
function isoWeekOneMonday(year: number): number {
    // Jan 4th is always in week 1.
    const jan4 = Date.UTC(year, 0, 4);
    const dayIndex = (new Date(jan4).getUTCDay() + 6) % 7; // Monday = 0
    return jan4 - dayIndex * MS_PER_DAY;
}

/**
 * The week `n` weeks after `weekKey` (before it, for a negative `n`), in ISO
 * weeks: `2026-W53` + 1 is `2027-W01`, `2025-W52` + 1 is `2026-W01`. Null
 * when `weekKey` is malformed or names a week its year lacks (`2025-W53`).
 * Throws on an `n` that is not a safe integer.
 */
export function addRaidWeeks(weekKey: string, n: number): string | null {
    if (!Number.isSafeInteger(n)) throw new RangeError(`addRaidWeeks: ${n} is not a whole number of weeks`);
    const parsed = parseRaidWeekKey(weekKey);
    if (!parsed) return null;
    const monday = isoWeekOneMonday(parsed.year) + (parsed.week - 1) * 7 * MS_PER_DAY;
    // A week past the year's last lands in the next year's week 1.
    if (monday >= isoWeekOneMonday(parsed.year + 1)) return null;
    return isoWeekKey(new Date(monday + n * 7 * MS_PER_DAY));
}

/**
 * The calendar date (`YYYY-MM-DD`) of the Monday that starts `weekKey`: the
 * game day the game week opens on. Null when `weekKey` is malformed or names
 * a week its year lacks (`2025-W53`), as `addRaidWeeks` refuses it.
 */
export function raidWeekMonday(weekKey: string): string | null {
    const parsed = parseRaidWeekKey(weekKey);
    if (!parsed) return null;
    const monday = isoWeekOneMonday(parsed.year) + (parsed.week - 1) * 7 * MS_PER_DAY;
    if (monday >= isoWeekOneMonday(parsed.year + 1)) return null;
    return new Date(monday).toISOString().slice(0, 10);
}

/**
 * An ISO year-week that exists, e.g. `2026-W49`: the game week
 * (`gameWeekKey`, rolling Monday 02:00 New York). `W53` only in a year that
 * has one.
 */
export const RaidWeekKeySchema = z
    .string()
    .regex(/^\d{4}-W(0[1-9]|[1-4][0-9]|5[0-3])$/)
    .refine(weekKey => addRaidWeeks(weekKey, 0) !== null, { message: 'Not an ISO week' });

/**
 * The raid for `weekKey`: its stored override when there is one, else the
 * rotation's (`raidForWeekKey`). Null when `weekKey` is malformed, override
 * or not.
 */
export function resolveRaidWeek(weekKey: string, override: RaidOverrideWeek | null): RaidWeek | null {
    const scheduled = raidForWeekKey(weekKey);
    if (scheduled === null) return null;
    return override ?? scheduled;
}
