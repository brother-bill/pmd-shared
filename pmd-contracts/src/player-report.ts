import { z } from 'zod';
import { WorldCardTokenSchema } from './world';

/**
 * `POST /pmd/players/report` (#5820): a player reports a world stranger to
 * the operator, who reads it in the admin player inspector. The stranger is
 * named the way the hub player card names them (#4541), by the card token
 * the relay mints in answer to a `card` frame (`WorldCardTokenClaimsSchema`
 * in `world.ts`): a stranger carries no account id in a world (doc 50 §8),
 * and api-time resolves the token to the account.
 *
 * A token lives `WORLD_CARD_TOKEN_TTL_S` (60 s), less than a player may take
 * choosing a reason and writing a note, so the client asks the relay for a
 * fresh one (`card` frame) when the player submits, not when the form opens.
 *
 * A report is a record for a person to read, never a sanction: nothing about
 * the reported player changes, and they are never told. The relay's own
 * `report` frame (audit WORLD-03, a free-text line's hash in its log) is a
 * separate thing and stays as it is.
 */

/**
 * Why a player is reported, as the client offers them.
 *
 * - `chat`: something they said (free text or Quick Chat).
 * - `name`: their team name, café name or another name they chose.
 * - `harassment`: following, or spamming invites, emotes or requests.
 * - `cheating`: progress or items that cannot be legitimate.
 * - `other`: anything else; the note says what.
 */
export const PLAYER_REPORT_REASONS = ['chat', 'name', 'harassment', 'cheating', 'other'] as const;
export const PlayerReportReasonSchema = z.enum(PLAYER_REPORT_REASONS);
export type PlayerReportReason = z.infer<typeof PlayerReportReasonSchema>;

/** Bounds on reporting, enforced by api-time per reporting account. */
export const PLAYER_REPORT_LIMITS = {
    /** The note's length, in UTF-16 code units, after trimming. */
    noteMaxChars: 500,
    /** Reports one account may file in any rolling 24 hours (429 `report-limit` past it). */
    perReporterPerDay: 10,
    /** Hours before the same reporter may report the same player again (409 `already-reported`). */
    samePlayerCooldownHours: 24,
} as const;

/**
 * The body. `token` is the card token for the player being reported, as the
 * relay answered it; `note` is optional free text for the operator, trimmed
 * by api-time (a note of only whitespace is no note).
 */
export const PlayerReportRequestSchema = z.object({
    token: WorldCardTokenSchema,
    reason: PlayerReportReasonSchema,
    note: z.string().max(PLAYER_REPORT_LIMITS.noteMaxChars).optional(),
});
export type PlayerReportRequest = z.infer<typeof PlayerReportRequestSchema>;

/** The refusals a report gets, each the error's `message`. */
export const PLAYER_REPORT_ERROR_CODES = {
    /** 404: the token is not valid, live and the caller's, or the player's account is not live. */
    playerGone: 'player-gone',
    /** 400: the token names the caller. */
    selfReport: 'self-report',
    /** 409: the caller reported this player within `samePlayerCooldownHours`. */
    alreadyReported: 'already-reported',
    /** 429: the caller filed `perReporterPerDay` reports in the last 24 hours. */
    reportLimit: 'report-limit',
} as const;
