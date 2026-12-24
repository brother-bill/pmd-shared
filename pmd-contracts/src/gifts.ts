import { z } from 'zod';
import { BugReportKindSchema } from './bug-report';
import { PlayerReportReasonSchema } from './player-report';
import { RegisteredPokemonSchema } from './register';

/**
 * Player gifts (parent #2662): a Pokémon an admin set aside for one player,
 * waiting in their mailbox until they accept or decline it, (parent #3380) a
 * message alone, with no Pokémon attached, or (pmd-online doc 81) an amount
 * of Poké or a list of plain items. A gift carries exactly one thing, the
 * kind being whichever of `pokemon`, `money` and `items` is non-null.
 * Contracts only; api-time owns the rows and the register mint, the client
 * the mailbox UI and the credit.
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

export const GIFT_LIMITS = {
    /**
     * The admin-written note shown to the player alongside the gift: what an
     * admin may SEND. A reader never enforces it (`PlayerGiftSchema.message`).
     */
    messageMax: 1000,
    /** The player's reply to a gift that asked for one. */
    replyMax: 1000,
    /**
     * Reply throttle, per player: api-time's named throttlers mirror these
     * numbers, so a change here is a change there.
     */
    replyPerMinute: 5,
    replyPerDay: 20,
    /** A money gift's amount of Poké, inclusive (doc 81 §3). */
    moneyMin: 1,
    /**
     * Per gift: an extra zero or two typed by mistake is still refused, and
     * no sum of gifts comes near `Number.MAX_SAFE_INTEGER`.
     */
    moneyMax: 1_000_000,
    /** Item rows on one item gift. */
    itemKindsMax: 5,
    /** Quantity of one item row: the bag's stack size. */
    itemQtyMax: 99,
    /**
     * The player's own words quoted back on an answer (`GiftAnswersSchema`),
     * in UTF-16 code units. A report may be longer
     * (`BUG_REPORT_LIMITS.textMaxChars`), so api-time cuts it to this. A
     * reader enforces it: raising it makes every build that knows the old
     * number refuse a mailbox holding a longer quote.
     */
    answerQuoteMax: 500,
} as const;

/**
 * Whether the admin asked the player to write back (parent #3380).
 *  - `none`     — a plain gift; `POST /pmd/gifts/:id/reply` refuses with
 *                 `GIFT_ERRORS.replyNotRequested`.
 *  - `freeText` — the player may reply once, with a `GiftReplyBodySchema`.
 */
export const GIFT_REPLY_MODES = ['none', 'freeText'] as const;
export const GiftReplyModeSchema = z.enum(GIFT_REPLY_MODES);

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
    .refine(text => !HTML_TAG.test(text), { error: 'A reply is plain text: no HTML tags' });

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

/** One row of an item gift: a plain item (not held by a Pokémon) and how many. */
export const GiftItemSchema = z.object({
    itemId: z.string().min(1).max(64),
    qty: z.number().int().min(1).max(GIFT_LIMITS.itemQtyMax),
});
export type GiftItem = z.infer<typeof GiftItemSchema>;

/**
 * The report a gift answers (parent #7515): an admin's reply to a report
 * reaches the player as a message-only gift, and this says which report it is
 * about, so the mailbox can show it beside the reply.
 *
 *  - `ticket`        — a bug report, idea or question (`bug-report.ts`), by
 *                      the fleet ticket it was filed as. `quote` is what the
 *                      player wrote, null when the report had no text.
 *  - `player-report` — a report of another player (`player-report.ts`): the
 *                      reason and when, and nothing else. No quote, because
 *                      the reporter's note may name the reported player; no
 *                      number, and nothing about that player, because a
 *                      report's subject is not to be repeated in a mailbox.
 *                      An extra key is stripped, never passed on.
 *
 * A new `type` is a breaking change: a client that meets one it does not know
 * fails to parse the whole mailbox, not just this gift. Clients must know it
 * before api-time sends it.
 */
export const GiftAnswersSchema = z.discriminatedUnion('type', [
    z.object({
        type: z.literal('ticket'),
        ticketId: z.number().int().min(1),
        kind: BugReportKindSchema,
        quote: z.string().max(GIFT_LIMITS.answerQuoteMax).nullable(),
        reportedAt: z.iso.datetime(),
    }),
    z.object({
        type: z.literal('player-report'),
        reason: PlayerReportReasonSchema,
        reportedAt: z.iso.datetime(),
    }),
]);
export type GiftAnswers = z.infer<typeof GiftAnswersSchema>;

export const PlayerGiftSchema = z.object({
    id: z.uuid(),
    status: GiftStatusSchema,
    /**
     * What the gift is; null = a message-only gift (parent #3380), which
     * accepting mints nothing for. The server requires `message` when
     * `pokemon` is null (a gift must carry something); the schema does not,
     * so a Pokémon gift with no note stays valid exactly as before.
     */
    pokemon: GiftPokemonSpecSchema.nullable(),
    /**
     * A money gift's amount of Poké (doc 81); null when the gift is anything
     * else. The server refuses a gift carrying more than one of `pokemon`,
     * `money` and `items`; the schema does not. Absent on the wire = null, so
     * a mailbox from a server predating money gifts still parses.
     */
    money: z.number().int().min(GIFT_LIMITS.moneyMin).max(GIFT_LIMITS.moneyMax).nullable().default(null),
    /**
     * An item gift's rows, 1 to `GIFT_LIMITS.itemKindsMax` of them; null when
     * the gift is anything else. Absent on the wire = null, as for `money`.
     */
    items: z.array(GiftItemSchema).min(1).max(GIFT_LIMITS.itemKindsMax).nullable().default(null),
    /**
     * Written by the admin and shown to the player; absent = no note. No
     * maximum on purpose: `GIFT_LIMITS.messageMax` bounds the admin's request,
     * and a reader that enforced it refused the WHOLE mailbox over one message
     * longer than its own build knew of (every build from when it was 200).
     */
    message: z.string().optional(),
    /**
     * Whether the admin asked for a reply; see `GIFT_REPLY_MODES`. Absent on
     * the wire = `none`: the client and api-time deploy separately, and a
     * mailbox from a server predating replies must still parse.
     */
    replyMode: GiftReplyModeSchema.default('none'),
    /** The player's one reply, when `replyMode` allows it; null (or absent) until written. */
    reply: GiftReplySchema.nullable().default(null),
    /**
     * The report this gift answers; null or absent when it answers none.
     * Nullish rather than defaulted to null: `PlayerGift` is the output type,
     * so a default would make the field required of everything that builds one.
     */
    answers: GiftAnswersSchema.nullish(),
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
 * POST /pmd/gifts/:id/accept — an optional body (doc 81 §4). `acceptKey` is a
 * uuid the client mints when it first records the accept in its slot-scoped
 * ledger and sends on every replay; the first accept stores it on the gift.
 * Absent (or no body at all) is valid for a Pokémon or message gift; a money
 * or item gift accepted without one is refused with
 * `GIFT_ERRORS.updateRequired`, so a build that cannot credit it never
 * accepts it.
 */
export const AcceptGiftRequestSchema = z.object({
    acceptKey: z.uuid().optional(),
});
export type AcceptGiftRequest = z.infer<typeof AcceptGiftRequestSchema>;

/**
 * POST /pmd/gifts/:id/accept — valid from `pending` or `declined`. `pokemon`
 * is the register row the gift became, null for a message, money or item gift
 * (nothing is minted); `alreadyAccepted` tells a replay apart from the first
 * call.
 *
 * `acceptedHere` says whose accept it was: true for the request that moved
 * the gift and for a replay carrying the stored `acceptKey`; false for a
 * replay under another key, or none, once a key is stored. The client
 * credits money and items only when it is true. Pokémon and message gifts
 * ignore it (their placement is already idempotent) and the server answers
 * true for them. Absent on the wire = true, the answer a server predating
 * accept keys would have given.
 */
export const AcceptGiftResponseSchema = z.object({
    gift: PlayerGiftSchema,
    pokemon: RegisteredPokemonSchema.nullable(),
    alreadyAccepted: z.boolean(),
    acceptedHere: z.boolean().default(true),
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
    /**
     * A money or item gift accepted with no `acceptKey`: the caller is a
     * build that predates them and would credit nothing. The gift is left
     * as it was, to accept once the game updates.
     */
    updateRequired: 'gift.update-required',
} as const;
export const GIFT_ERROR_CODES = Object.values(GIFT_ERRORS);
export type GiftErrorCode = (typeof GIFT_ERRORS)[keyof typeof GIFT_ERRORS];
