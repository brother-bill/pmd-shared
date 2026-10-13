import { z } from 'zod';

/**
 * `POST /pmd/world/ticket` (pmd-online doc 50 §8). Only the envelope: what is
 * inside `ticket` is `WorldTicketClaimsSchema` in `world.ts`, which the world
 * server verifies. The client treats it as opaque.
 *
 * Its own file rather than `world.ts`, which is the relay's wire: this is an
 * api-time response the relay never sees.
 */
export const WorldTicketResponseSchema = z.object({
    ticket: z.string().min(1),
    expiresIn: z.number().int().positive(),
});
export type WorldTicketResponse = z.infer<typeof WorldTicketResponseSchema>;
