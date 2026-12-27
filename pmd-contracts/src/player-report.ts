import { z } from 'zod';
import { WorldCardTokenSchema } from './world';

/**
 * `POST /pmd/players/report` (#5820; owner, 2026-12-06): the player card's
 * "Report player" option. A player reports another to the operator, who
 * reads it in the admin player inspector.
 *
 * The card names its player one of two ways, and so does a report:
 *
 * - `userId`, for a card that carries one (`PlayerCardSchema.userId`: a
 *   friend, a home's owner, any card opened by id).
 * - `token`, for a world stranger, who carries no account id in a world (doc
 *   50 §8): the card token the relay mints in answer to a `card` frame
 *   (`WorldCardTokenClaimsSchema` in `world.ts`), as the hub player card
 *   (#4541) is opened with. api-time resolves it to the account. A token
 *   lives `WORLD_CARD_TOKEN_TTL_S` (60 s), less than a player may take
 *   choosing a reason and writing a note, so the client asks the relay for a
 *   fresh one (`card` frame) when the player submits, not when the form opens.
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
 * - `guild`: their guild's name, tag or emblem (`guilds.ts`); an admin may
 *   reset the name (`pmdAdminResetGuildName`) or the tag
 *   (`pmdAdminResetGuildTag`), or disband the guild.
 * - `story`: a story they made and showed to their party (pmd-online doc 90
 *   §9, PS-12): its words are the player's own. The note carries the
 *   story's `scenePackHash` (`story <64 hex>`), so the operator can tell
 *   which story it was; the story itself never reaches a server.
 * - `other`: anything else; the note says what.
 */
export const PLAYER_REPORT_REASONS = ['chat', 'name', 'harassment', 'cheating', 'guild', 'story', 'other'] as const;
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
 * The body: exactly one of `userId` (a card that carries the account id) and
 * `token` (a world stranger's card token, as the relay answered it), the
 * reason, and `note`, optional free text for the operator, trimmed by
 * api-time (a note of only whitespace is no note).
 */
export const PlayerReportRequestSchema = z
    .object({
        /** An account id; api-time's ids are Postgres `int4`, so nothing above its max names anyone. */
        userId: z.number().int().min(1).max(2_147_483_647).optional(),
        token: WorldCardTokenSchema.optional(),
        reason: PlayerReportReasonSchema,
        note: z.string().max(PLAYER_REPORT_LIMITS.noteMaxChars).optional(),
    })
    .refine(body => (body.userId === undefined) !== (body.token === undefined), {
        error: 'a report names its player by exactly one of userId or token',
    });
export type PlayerReportRequest = z.infer<typeof PlayerReportRequestSchema>;

/** The refusals a report gets, each the error's `message`. */
export const PLAYER_REPORT_ERROR_CODES = {
    /** 404: the token is not valid, live and the caller's, or either account is not live (an unknown `userId` included). */
    playerGone: 'player-gone',
    /** 400: the `userId` or token names the caller. */
    selfReport: 'self-report',
    /** 409: the caller reported this player within `samePlayerCooldownHours`. */
    alreadyReported: 'already-reported',
    /** 429: the caller filed `perReporterPerDay` reports in the last 24 hours. */
    reportLimit: 'report-limit',
} as const;
