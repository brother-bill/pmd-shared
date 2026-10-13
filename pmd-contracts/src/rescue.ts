import { z } from 'zod';

/**
 * Player rescues: an SOS a fallen team posts so another player can finish the
 * floor for them (`/pmd/rescues`). The seed and floor are the fallen run's, so
 * the rescuer replays the same dungeon.
 */
export const RescueJobStatusSchema = z.enum(['open', 'claimed', 'rescued', 'expired']);
export type RescueJobStatus = z.infer<typeof RescueJobStatusSchema>;

export const RescueJobSchema = z.object({
    id: z.number().int(),
    dungeonId: z.string(),
    dungeonIndex: z.number().int(),
    floor: z.number().int(),
    seed: z.string(),
    teamName: z.string(),
    leaderSpecies: z.string(),
    /** Poster-attached thank-you item (2026-07-21), extra rescuer reward. */
    rewardItemId: z.string().nullable().optional(),
    status: RescueJobStatusSchema,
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
    rewardItemId: z.string().max(64).optional(),
});
export type PostRescueRequest = z.infer<typeof PostRescueRequestSchema>;

/** GET /pmd/rescues and GET /pmd/rescues/mine. */
export const RescueJobsListResponseSchema = z.object({
    jobs: z.array(RescueJobSchema),
});
export type RescueJobsListResponse = z.infer<typeof RescueJobsListResponseSchema>;
