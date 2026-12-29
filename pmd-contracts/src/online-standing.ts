import { z } from 'zod';

/**
 * A player's online standing (the anti-cheat system's player-facing wire):
 * whether they have accepted the online-play notice, what an admin has told
 * them about their account, and whether they are banned from online play.
 *
 * `GET /pmd/online/standing` answers it (`http/pmd-online/routes.ts`); the
 * world ticket and TURN credentials refuse with `ONLINE_STANDING_ERRORS` until
 * the notice is accepted, and while a ban lasts.
 *
 * `z.object` strips unknown keys, as in `world.ts`: a newer server adding an
 * optional field must not break an older client.
 */

/**
 * The version of the online-play notice a player accepts. Bump it whenever
 * the notice's English text changes: pmd-online pins that text to this number
 * with a spec, and every player is asked again, since what they accepted is
 * no longer what the notice says.
 */
export const ONLINE_CONSENT_VERSION = 1;

/** A consent version: a positive integer, never above the current one on a server that issued it. */
export const OnlineConsentVersionSchema = z.int().min(1);

/**
 * How serious an infraction is, mildest first. `note` is for the record only;
 * from `warning` up the player must acknowledge it (`noticeMustAcknowledge`).
 * `rollback` and `reset` say what was done to the save, `ban` that online play
 * is closed (for a time, or for good).
 */
export const INFRACTION_LEVELS = ['note', 'warning', 'rollback', 'reset', 'ban'] as const;
export const InfractionLevelSchema = z.enum(INFRACTION_LEVELS);
export type InfractionLevel = z.infer<typeof InfractionLevelSchema>;

/** Does a notice at this level wait for the player's acknowledgement? `warning` and above. */
export function noticeMustAcknowledge(level: InfractionLevel): boolean {
    return INFRACTION_LEVELS.indexOf(level) >= INFRACTION_LEVELS.indexOf('warning');
}

export const PLAYER_NOTICE_LIMITS = {
    /** The admin's player-facing text. */
    summaryMax: 500,
    /** One change's label (`Gold`, `Charmander's level`). */
    changeLabelMax: 100,
    /** One change's before or after value, as the player reads it. */
    changeValueMax: 200,
} as const;

/**
 * One thing an admin changed in the player's save, as the player reads it:
 * `{ label: 'Gold', before: '9,999,999', after: '12,400' }`. Display text,
 * already formatted by the server; the client shows it and computes nothing.
 */
export const PlayerNoticeChangeSchema = z.object({
    label: z.string().min(1).max(PLAYER_NOTICE_LIMITS.changeLabelMax),
    before: z.string().max(PLAYER_NOTICE_LIMITS.changeValueMax),
    after: z.string().max(PLAYER_NOTICE_LIMITS.changeValueMax),
});
export type PlayerNoticeChange = z.infer<typeof PlayerNoticeChangeSchema>;

/**
 * What an admin told the player about one infraction.
 *
 * - `id`: the notice's id, what `POST /pmd/online/notices/{id}/ack` takes.
 * - `summary`: the admin's text for the player, shown as written.
 * - `changes`: what was changed in the save, empty when nothing was.
 * - `mustAcknowledge`: `noticeMustAcknowledge(level)`. The client keeps the
 *   notice in front of the player until they acknowledge it.
 * - `acknowledgedAt`: when they acknowledged it; null until then.
 */
export const PlayerNoticeSchema = z.object({
    id: z.guid(),
    level: InfractionLevelSchema,
    createdAt: z.iso.datetime(),
    summary: z.string().max(PLAYER_NOTICE_LIMITS.summaryMax),
    changes: z.array(PlayerNoticeChangeSchema),
    mustAcknowledge: z.boolean(),
    acknowledgedAt: z.iso.datetime().nullable(),
});
export type PlayerNotice = z.infer<typeof PlayerNoticeSchema>;

/**
 * The order `OnlineStandingSchema.notices` is in: unacknowledged first, then
 * newest first within each group (by `createdAt`, then `id` so a tie is
 * stable). Returns a new array.
 */
export function orderPlayerNotices<T extends Pick<PlayerNotice, 'id' | 'createdAt' | 'acknowledgedAt'>>(notices: readonly T[]): T[] {
    return [...notices].sort((a, b) => {
        const pending = Number(a.acknowledgedAt !== null) - Number(b.acknowledgedAt !== null);
        if (pending !== 0) return pending;
        const age = Date.parse(b.createdAt) - Date.parse(a.createdAt);
        if (age !== 0) return age;
        return a.id < b.id ? -1 : a.id > b.id ? 1 : 0;
    });
}

/** The player's acceptance of the online-play notice: which version, and when. */
export const OnlineConsentSchema = z.object({
    version: OnlineConsentVersionSchema,
    acceptedAt: z.iso.datetime(),
});
export type OnlineConsent = z.infer<typeof OnlineConsentSchema>;

/** A ban from online play: since when, and until when (null: for good). */
export const OnlineBanSchema = z.object({
    until: z.iso.datetime().nullable(),
    since: z.iso.datetime(),
});
export type OnlineBan = z.infer<typeof OnlineBanSchema>;

/**
 * A restriction: what reaches other players (rankings, Spar, the market,
 * gifts, prizes, sends, trades) is closed to the account until a person lifts
 * it. Playing, saving, chat, rescues and joining friends stay open.
 *
 * - `since`: when it began; null when that was not recorded.
 * - `noticeId`: the notice in `notices` that explains it; null when it was
 *   set without one.
 */
export const OnlineRestrictionSchema = z.object({
    since: z.iso.datetime().nullable(),
    noticeId: z.guid().nullable(),
});
export type OnlineRestriction = z.infer<typeof OnlineRestrictionSchema>;

/**
 * `GET /pmd/online/standing`, and the answer of the consent and acknowledge
 * writes.
 *
 * - `consent`: the player's latest acceptance, null when they never accepted.
 *   Below `currentConsentVersion`, the notice changed since: the client asks
 *   again before online play (`hasCurrentOnlineConsent`).
 * - `currentConsentVersion`: the server's `ONLINE_CONSENT_VERSION`, the one
 *   `POST /pmd/online/consent` takes.
 * - `notices`: what admins told the player, in `orderPlayerNotices` order
 *   (unacknowledged first).
 * - `ban`: the ban in force, null when there is none (an expired one is null).
 * - `appealUrl`: where a player appeals, https only; null when this
 *   deployment has none.
 * - `restriction`: the restriction in force; absent, never null, when there
 *   is none. Its notice's `level` is `warning`: released games reject a level
 *   they do not know, so `INFRACTION_LEVELS` has none for it.
 */
export const OnlineStandingSchema = z.object({
    consent: OnlineConsentSchema.nullable(),
    currentConsentVersion: OnlineConsentVersionSchema,
    notices: z.array(PlayerNoticeSchema),
    ban: OnlineBanSchema.nullable(),
    appealUrl: z.url({ protocol: /^https$/ }).nullable(),
    restriction: OnlineRestrictionSchema.optional(),
});
export type OnlineStanding = z.infer<typeof OnlineStandingSchema>;

/** Has the player accepted the notice as it reads now? */
export function hasCurrentOnlineConsent(standing: Pick<OnlineStanding, 'consent' | 'currentConsentVersion'>): boolean {
    return standing.consent !== null && standing.consent.version >= standing.currentConsentVersion;
}

/** `POST /pmd/online/consent`: the notice version the player accepted. */
export const OnlineConsentRequestSchema = z.object({
    version: OnlineConsentVersionSchema,
});
export type OnlineConsentRequest = z.infer<typeof OnlineConsentRequestSchema>;

/** The keyed refusals (`code`) the online-standing checks answer with. */
export const ONLINE_STANDING_ERRORS = {
    /**
     * 403 (world ticket, TURN credentials): the player has not accepted the
     * current notice. 409 (`POST /pmd/online/consent`): the version accepted
     * is not the current one; the body carries `currentConsentVersion`.
     */
    consentRequired: 'online_consent_required',
    /** 403 (world ticket, TURN credentials): a ban is in force; the standing says until when. */
    banned: 'online_banned',
    /**
     * 409 (world ticket): the stored save of the slot the client will play is
     * not the revision and hash it named. Push (or adopt) the save, then ask
     * again.
     */
    saveOutOfSync: 'save_out_of_sync',
} as const;
export type OnlineStandingError = (typeof ONLINE_STANDING_ERRORS)[keyof typeof ONLINE_STANDING_ERRORS];
