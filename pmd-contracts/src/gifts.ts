import { z } from 'zod';
import { RegisteredPokemonSchema } from './register';

/**
 * Player gifts (parent #2662): a Pokémon an admin set aside for one player,
 * waiting in their mailbox until they accept or decline it, or (parent #3380)
 * a message alone, with no Pokémon attached. Contracts only; api-time owns the
 * rows and the register mint, the client the mailbox UI.
 *
 * Lifecycle (owner, 2026-10-17):
 *  - `pending`   — waiting for the player.
 *  - `declined`  — the player said no for now. NOT final: a declined gift can
 *                  still be accepted at any time, with no expiry.
 *  - `accepted`  — final. The gift was minted onto the register and joins the
 *                  roster as `origin: 'gift'`.
 *  - `withdrawn` — an admin took back a pending or declined gift. Final.
 *
 * Accept is idempotent: a replay through a dropped response answers with the
 * same register row and `alreadyAccepted: true` (the `MintResponse`
 * convention), rather than an error.
 */
export const GIFT_STATUSES = ['pending', 'declined', 'accepted', 'withdrawn'] as const;
export const GiftStatusSchema = z.enum(GIFT_STATUSES);
export type GiftStatus = z.infer<typeof GiftStatusSchema>;

export const GIFT_LIMITS = {
    /** The admin-written note shown to the player alongside the gift. */
    messageMax: 200,
    /** The player's reply to a gift that asked for one. */
    replyMax: 1000,
    /**
     * Reply throttle, per player: api-time's named throttlers mirror these
     * numbers, so a change here is a change there.
     */
    replyPerMinute: 5,
    replyPerDay: 20,
} as const;

/**
 * Whether the admin asked the player to write back (parent #3380).
 *  - `none`     — a plain gift; `POST /pmd/gifts/:id/reply` refuses with
 *                 `GIFT_ERRORS.replyNotRequested`.
 *  - `freeText` — the player may reply once, with a `GiftReplyBodySchema`.
 */
export const GIFT_REPLY_MODES = ['none', 'freeText'] as const;
export const GiftReplyModeSchema = z.enum(GIFT_REPLY_MODES);
export type GiftReplyMode = z.infer<typeof GiftReplyModeSchema>;

/**
 * An HTML tag — `<b>`, `</div>`, `<img src=…>` — and deliberately not every
 * angle bracket: `<3` and `a < b` are prose. Kept local on purpose: it is the
 * same content rule as `WikiCommentBodySchema`'s, not the XSS defence (that
 * is rendering the reply as text), and a gift reply need not follow the wiki.
 */
const HTML_TAG = /<\/?[a-zA-Z][^>]*>/;

/**
 * A player's reply: trimmed, non-empty, at most `GIFT_LIMITS.replyMax`, and
 * plain text. Trim happens before every length check, so whitespace around a
 * reply of exactly `replyMax` characters is fine and a reply of nothing but
 * whitespace is refused rather than stored empty.
 */
export const GiftReplyBodySchema = z
    .string()
    .trim()
    .min(1)
    .max(GIFT_LIMITS.replyMax)
    .refine(text => !HTML_TAG.test(text), { message: 'A reply is plain text: no HTML tags' });

/** The reply a player wrote back, once; null until they do. */
export const GiftReplySchema = z.object({
    text: GiftReplyBodySchema,
    submittedAt: z.string(),
});
export type GiftReply = z.infer<typeof GiftReplySchema>;

/**
 * What the gift is: the immutable facts the register mints from, plus the
 * roster extras the player receives with it. The optional fields carry the
 * same bounds as `PmdRosterEntrySchema`, so a gift the server accepts is
 * always a roster entry the save accepts.
 */
export const GiftPokemonSpecSchema = z.object({
    species: z.string().min(1).max(40),
    dexNo: z.number().int().min(0).max(1025),
    shiny: z.boolean(),
    /** 'M'/'F' for gendered species; null = genderless (the register's form). */
    gender: z.enum(['M', 'F']).nullable(),
    level: z.number().int().min(1).max(100),
    moves: z.array(z.string()).max(4),
    heldItem: z.string().nullish(),
    iq: z.number().int().nonnegative().optional(),
    statBoosts: z
        .object({
            atk: z.number().int().optional(),
            def: z.number().int().optional(),
            spAtk: z.number().int().optional(),
            spDef: z.number().int().optional(),
            speed: z.number().int().optional(),
            maxHp: z.number().int().optional(),
        })
        .optional(),
});
export type GiftPokemonSpec = z.infer<typeof GiftPokemonSpecSchema>;

export const PlayerGiftSchema = z.object({
    id: z.string().uuid(),
    status: GiftStatusSchema,
    /**
     * What the gift is; null = a message-only gift (parent #3380), which
     * accepting mints nothing for. The server requires `message` when
     * `pokemon` is null (a gift must carry something); the schema does not,
     * so a Pokémon gift with no note stays valid exactly as before.
     */
    pokemon: GiftPokemonSpecSchema.nullable(),
    /** Written by the admin and shown to the player; absent = no note. */
    message: z.string().max(GIFT_LIMITS.messageMax).optional(),
    /**
     * Whether the admin asked for a reply; see `GIFT_REPLY_MODES`. Absent on
     * the wire = `none`: the client and api-time deploy separately, and a
     * mailbox from a server predating replies must still parse.
     */
    replyMode: GiftReplyModeSchema.default('none'),
    /** The player's one reply, when `replyMode` allows it; null (or absent) until written. */
    reply: GiftReplySchema.nullable().default(null),
    createdAt: z.string(),
    /**
     * When the player last declined it; null if they never have. Kept after a
     * later accept, so the history reads "declined, then accepted".
     */
    declinedAt: z.string().nullable(),
});
export type PlayerGift = z.infer<typeof PlayerGiftSchema>;

/**
 * GET /pmd/gifts — the caller's mailbox: `pending` and `declined` gifts only.
 * Accepted gifts live on the register and roster; withdrawn ones are gone.
 */
export const GiftsResponseSchema = z.object({
    gifts: z.array(PlayerGiftSchema),
});
export type GiftsResponse = z.infer<typeof GiftsResponseSchema>;

/**
 * POST /pmd/gifts/:id/accept — no body. Valid from `pending` or `declined`.
 * `pokemon` is the register row the gift became, null for a message-only gift
 * (nothing is minted); `alreadyAccepted` tells a replay apart from the first
 * call.
 */
export const AcceptGiftResponseSchema = z.object({
    gift: PlayerGiftSchema,
    pokemon: RegisteredPokemonSchema.nullable(),
    alreadyAccepted: z.boolean(),
});
export type AcceptGiftResponse = z.infer<typeof AcceptGiftResponseSchema>;

/** POST /pmd/gifts/:id/decline — no body. Valid from `pending` or `declined`. */
export const DeclineGiftResponseSchema = z.object({
    gift: PlayerGiftSchema,
});
export type DeclineGiftResponse = z.infer<typeof DeclineGiftResponseSchema>;

/**
 * POST /pmd/gifts/:id/reply — the player writes back, once. Valid in any
 * status the caller can still see (`pending`, `declined`, `accepted`) when
 * `replyMode` is `freeText` and `reply` is still null; throttled per player at
 * `GIFT_LIMITS.replyPerMinute` and `replyPerDay`.
 */
export const ReplyToGiftRequestSchema = z.object({
    text: GiftReplyBodySchema,
});
export type ReplyToGiftRequest = z.infer<typeof ReplyToGiftRequestSchema>;

/** The gift as it now reads, `reply` filled in. */
export const ReplyToGiftResponseSchema = z.object({
    gift: PlayerGiftSchema,
});
export type ReplyToGiftResponse = z.infer<typeof ReplyToGiftResponseSchema>;

/** Keyed i18n codes a gift route refuses with (the `ACQUISITION_ERRORS` convention). */
export const GIFT_ERRORS = {
    /** No gift with this id belongs to the caller. */
    unknown: 'gift.unknown',
    /** An admin withdrew the gift; it can no longer be accepted or declined. */
    withdrawn: 'gift.withdrawn',
    /** Accepting would take the roster past `REGISTER_CONFIG.rosterCap`. */
    rosterFull: 'gift.roster-full',
    /** Decline after accept: accepting is final. */
    alreadyAccepted: 'gift.already-accepted',
    /** Reply to a gift whose `replyMode` is `none`. */
    replyNotRequested: 'gift.reply-not-requested',
    /** A second reply: the player writes back once. */
    alreadyReplied: 'gift.already-replied',
    /** Past `GIFT_LIMITS.replyPerMinute` or `replyPerDay`. */
    replyRateLimited: 'gift.reply-rate-limited',
} as const;
export const GIFT_ERROR_CODES = Object.values(GIFT_ERRORS);
export type GiftErrorCode = (typeof GIFT_ERRORS)[keyof typeof GIFT_ERRORS];
