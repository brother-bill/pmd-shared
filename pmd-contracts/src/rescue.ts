import { z } from 'zod';

/**
 * Player rescues: an SOS a fallen team posts so another player can finish the
 * floor for them (`/pmd/rescues`). The seed and floor are the fallen run's, so
 * the rescuer replays the same dungeon.
 */
export const RescueJobStatusSchema = z.enum(['open', 'claimed', 'rescued', 'expired', 'cancelled']);
export type RescueJobStatus = z.infer<typeof RescueJobStatusSchema>;

export const RescueJobSchema = z.object({
    id: z.number().int(),
    dungeonId: z.string(),
    dungeonIndex: z.number().int(),
    floor: z.number().int(),
    seed: z.string(),
    teamName: z.string(),
    leaderSpecies: z.string(),
    /** @deprecated Kept for old clients; already-posted jobs still pay this item. */
    rewardItemId: z.string().nullable().optional(),
    status: RescueJobStatusSchema,
    claimedAt: z.string().nullable().optional(),
    /** Server-supplied deadline so clients need not know the claim duration. */
    claimExpiresAt: z.string().nullable().optional(),
    /** Claimer's pseudonym, never an account name; filled only on GET /pmd/rescues/mine. */
    claimedByName: z.string().nullable().optional(),
    /**
     * Private ownership hint, only on authenticated GET /pmd/rescues/mine.
     * True for the caller's own SOS, false for a rescue they claimed.
     * Omitted from all other responses; older servers may omit it on mine.
     * Contains no account identifiers or names.
     */
    postedByMe: z.boolean().optional(),
    createdAt: z.string(),
});
export type RescueJob = z.infer<typeof RescueJobSchema>;

/** POST /pmd/rescues. */
export const PostRescueRequestSchema = z.object({
    dungeonId: z.string().max(64),
    dungeonIndex: z.number().int().min(1).max(104),
    floor: z.number().int().min(1).max(6),
    seed: z.string().max(64),
    teamName: z.string().max(80),
    leaderSpecies: z.string().max(40),
    /** @deprecated Kept for old clients; already-posted jobs still pay this item. */
    rewardItemId: z.string().max(64).optional(),
});
export type PostRescueRequest = z.infer<typeof PostRescueRequestSchema>;

/** GET /pmd/rescues and GET /pmd/rescues/mine. */
export const RescueJobsListResponseSchema = z.object({
    jobs: z.array(RescueJobSchema),
});
export type RescueJobsListResponse = z.infer<typeof RescueJobsListResponseSchema>;

/** A thank-you chosen after the rescue, rather than attached when posting. */
export const RescueThanksGiftSchema = z.discriminatedUnion('kind', [
    z.object({ kind: z.literal('item'), itemId: z.string().max(64) }),
    z.object({ kind: z.literal('poke'), amount: z.number().int().min(1) }),
]);
export type RescueThanksGift = z.infer<typeof RescueThanksGiftSchema>;

/** POST /pmd/rescues/:id/thanks. */
export const SendRescueThanksRequestSchema = z.object({
    gift: RescueThanksGiftSchema,
});
export type SendRescueThanksRequest = z.infer<typeof SendRescueThanksRequestSchema>;

export const RescueThanksSchema = z.object({
    id: z.number().int(),
    jobId: z.number().int(),
    /** Sender's pseudonym, never an account name. */
    fromName: z.string(),
    teamName: z.string(),
    gift: RescueThanksGiftSchema,
    createdAt: z.string(),
});
export type RescueThanks = z.infer<typeof RescueThanksSchema>;

/** GET /pmd/rescues/thanks/pending; collect with POST /pmd/rescues/thanks/:id/collect. */
export const PendingRescueThanksResponseSchema = z.object({
    thanks: z.array(RescueThanksSchema),
});
export type PendingRescueThanksResponse = z.infer<typeof PendingRescueThanksResponseSchema>;

export const RESCUE_ERROR_CODES = [
    'rescue-withdrawn',
    'claim-expired',
    'not-your-job',
    'not-rescued',
    'already-thanked',
    'bad-gift',
] as const;
export type RescueErrorCode = (typeof RESCUE_ERROR_CODES)[number];
