import { z } from 'zod';
import { RegisteredPokemonSchema } from './register';

/**
 * Player gifts (parent #2662): a Pokémon an admin set aside for one player,
 * waiting in their mailbox until they accept or decline it. Contracts only;
 * api-time owns the rows and the register mint, the client the mailbox UI.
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
} as const;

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
    pokemon: GiftPokemonSpecSchema,
    /** Written by the admin and shown to the player; absent = no note. */
    message: z.string().max(GIFT_LIMITS.messageMax).optional(),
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
 * `pokemon` is the register row the gift became; `alreadyAccepted` tells a
 * replay apart from the first call.
 */
export const AcceptGiftResponseSchema = z.object({
    gift: PlayerGiftSchema,
    pokemon: RegisteredPokemonSchema,
    alreadyAccepted: z.boolean(),
});
export type AcceptGiftResponse = z.infer<typeof AcceptGiftResponseSchema>;

/** POST /pmd/gifts/:id/decline — no body. Valid from `pending` or `declined`. */
export const DeclineGiftResponseSchema = z.object({
    gift: PlayerGiftSchema,
});
export type DeclineGiftResponse = z.infer<typeof DeclineGiftResponseSchema>;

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
} as const;
export const GIFT_ERROR_CODES = Object.values(GIFT_ERRORS);
export type GiftErrorCode = (typeof GIFT_ERRORS)[keyof typeof GIFT_ERRORS];
