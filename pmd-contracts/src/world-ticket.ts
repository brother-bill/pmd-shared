import { z } from 'zod';
import { SaveRevisionSchema } from './save-schema';
import { SaveSlotIdSchema } from './save-slots';
import { WORLD_FRIENDS_TOKEN_TTL_S, WorldFriendsTokenSchema } from './world';

/**
 * `POST /pmd/world/ticket` (pmd-online doc 50 §8): the save the client will
 * play in the world, which api-time checks against the stored one before it
 * mints a ticket (409 `ONLINE_STANDING_ERRORS.saveOutOfSync` when they
 * differ), so a world session never starts from a save the server has not
 * seen.
 *
 * - `slot`: the save slot being played.
 * - `revision`: the `revision` of the client's last answer about that slot
 *   (the push that stored it, or the read it adopted).
 * - `blobHash`: `saveBlobHash` of the save as the client holds it: SHA-256
 *   of its canonical JSON, lowercase hex.
 */
export const WorldTicketRequestSchema = z.object({
    slot: SaveSlotIdSchema,
    revision: SaveRevisionSchema,
    blobHash: z.string().regex(/^[0-9a-f]{64}$/),
});
export type WorldTicketRequest = z.infer<typeof WorldTicketRequestSchema>;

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

/**
 * `POST /pmd/world/friends-token` (Friends chat, doc 84). Only the envelope:
 * what is inside `token` is `WorldFriendsTokenClaimsSchema` in `world.ts`,
 * which the relay verifies; the client hands it over in a `friends` frame
 * and otherwise treats it as opaque. `expiresIn` is its lifetime in seconds,
 * at most `WORLD_FRIENDS_TOKEN_TTL_S`: the client fetches the next one
 * before then.
 */
export const WorldFriendsTokenResponseSchema = z.object({
    token: WorldFriendsTokenSchema,
    expiresIn: z.number().int().positive().max(WORLD_FRIENDS_TOKEN_TTL_S),
});
export type WorldFriendsTokenResponse = z.infer<typeof WorldFriendsTokenResponseSchema>;
