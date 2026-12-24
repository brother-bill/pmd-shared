import { z } from 'zod';
import { FRIEND_LIMITS } from './friends';

/**
 * The café's Weekly Shift and its friends board (pmd-online doc 45 §20,
 * #6476), on the seeded friends board's pattern (`seeded-attempt.ts`).
 *
 * - `POST /pmd/cafe/weekly/results` (signed in) records a finished shift.
 *   The server keeps the account's best for the week, so a repeat or a lower
 *   score answers with the stored best and writes nothing.
 * - `GET /pmd/cafe/weekly/board` (signed in) ranks the caller's and their
 *   friends' bests for one week.
 *
 * **The takings are the client's word** (doc 45 §20.4), as a seeded run's
 * depth is: the server knows who sent a result and in which week, not that
 * the shift was played. Only friends see the board, and rank pays nothing.
 *
 * **No assists and no stars, on the request or on a row** (doc 45 §20.6).
 * An assist is an accessibility setting, and a label would show it to the
 * player's friends. Stars are counted differently under relaxed patience, so
 * they would reveal it too.
 */

/** The bounds a result is held to on the wire. */
export const CAFE_WEEKLY_LIMITS = {
    /** The most takings a result may report. */
    maxTakings: 10_000,
    /**
     * The most dishes a result may report: about one a second over a 3:30
     * shift, where a good solo shift serves 12 to 15.
     */
    maxServed: 200,
    /** Board rows: the caller and at most `FRIEND_LIMITS.maxFriends` friends, one row each. */
    maxRows: FRIEND_LIMITS.maxFriends + 1,
} as const;

/**
 * Keyed refusals. The code IS the refusal's `message` (the seeded attempts'
 * convention), and it is an i18n key a client turns into its own string. A
 * refusal writes nothing.
 */
export const CAFE_WEEKLY_ERRORS = {
    /** Result: `weekKey` is not the server's current game week. */
    weekClosed: 'cafe.week-closed',
} as const;

export const CAFE_WEEKLY_ERROR_CODES = Object.values(CAFE_WEEKLY_ERRORS);
export type CafeWeeklyErrorCode = (typeof CAFE_WEEKLY_ERRORS)[keyof typeof CAFE_WEEKLY_ERRORS];

/** The HTTP status each keyed refusal travels under. */
export const CAFE_WEEKLY_ERROR_STATUS: Readonly<Record<CafeWeeklyErrorCode, 409>> = Object.freeze({
    [CAFE_WEEKLY_ERRORS.weekClosed]: 409,
});

// ── wire pieces ─────────────────────────────────────────────────────────────

/** A game week key (`gameWeekKey`), `2026-W52`: the shape only, not that its year has the week. */
const WeekKeySchema = z.string().regex(/^\d{4}-W\d{2}$/);
const TakingsSchema = z.int().min(0).max(CAFE_WEEKLY_LIMITS.maxTakings).meta({
    description: 'What the shift took, in Poké. The client\'s word: the server does not check that the shift was played.',
});
const ServedSchema = z.int().min(0).max(CAFE_WEEKLY_LIMITS.maxServed).meta({
    description: 'Dishes served in the shift. The client\'s word, as the takings are.',
});

// ── POST /pmd/cafe/weekly/results ───────────────────────────────────────────

/** A finished Weekly Shift. */
export const CafeWeeklyResultRequestSchema = z.object({
    weekKey: WeekKeySchema.meta({
        description: 'The game week the shift was started in (`2026-W52`). Only the server\'s current game week is taken.',
    }),
    takings: TakingsSchema,
    served: ServedSchema,
});
export type CafeWeeklyResultRequest = z.infer<typeof CafeWeeklyResultRequestSchema>;

/**
 * The account's best for the week, as stored: the result just sent when it
 * took more than every earlier one, else the earlier best. `served` is that
 * same shift's, never another's.
 */
export const CafeWeeklyBestSchema = z.object({
    weekKey: z.string(),
    takings: TakingsSchema,
    served: ServedSchema,
});
export type CafeWeeklyBest = z.infer<typeof CafeWeeklyBestSchema>;

// ── GET /pmd/cafe/weekly/board ──────────────────────────────────────────────

/** `GET /pmd/cafe/weekly/board`: which week's board. */
export const CafeWeeklyBoardQuerySchema = z.object({
    key: WeekKeySchema.meta({
        description: 'The game week key (`2026-W52`); a week its year has.',
    }),
});
export type CafeWeeklyBoardQuery = z.infer<typeof CafeWeeklyBoardQuerySchema>;

/** One player's place on the board. */
export const CafeWeeklyBoardRowSchema = z.object({
    /** 1 for the highest takings; rows with equal takings share one, and the next rank skips (1, 1, 3). */
    rank: z.int().min(1),
    /** The account, as a friends list or player card names it. */
    userId: z.int(),
    /** True on the caller's own row. */
    you: z.boolean(),
    /** The player's chosen name, else their pseudonym. Never the Google account name. */
    alias: z.string(),
    /** The pseudonym's portrait species, as on a player card. */
    aliasAvatar: z.string(),
    takings: TakingsSchema,
    served: ServedSchema,
});
export type CafeWeeklyBoardRow = z.infer<typeof CafeWeeklyBoardRowSchema>;

/** `GET /pmd/cafe/weekly/board`: the board, highest takings first. Empty when nobody on it has sent a result. */
export const CafeWeeklyBoardResponseSchema = z.object({
    key: z.string(),
    rows: z.array(CafeWeeklyBoardRowSchema).max(CAFE_WEEKLY_LIMITS.maxRows),
});
export type CafeWeeklyBoardResponse = z.infer<typeof CafeWeeklyBoardResponseSchema>;
