import { z } from 'zod';
import { BLOCK_LIMITS, FRIEND_LIMITS } from './friend-limits';
import { PlayerCardSchema } from './home';
import { WorldCardTokenSchema } from './world';

/**
 * Account friends (doc 19 §4), carried by api-time rather than party presence.
 * The server validates shape, not value: player cards project synced saves.
 * Friend-plot prices are paid in local Poké; the server only records
 * `pricePaid` for refunds. Items are never transferred (on loan through deeds).
 * Zosma carries none of this but the friends token (`world.ts`,
 * `WorldFriendsTokenClaimsSchema`): an account's mutual friends and the
 * accounts it has blocked, for Friends chat (doc 84).
 */
export { BLOCK_LIMITS, FRIEND_LIMITS } from './friend-limits';

export const FriendSchema = PlayerCardSchema.extend({ since: z.string() });
export type Friend = z.infer<typeof FriendSchema>;

export const FriendRequestSchema = z.object({
    id: z.number().int(),
    from: PlayerCardSchema,
    to: PlayerCardSchema,
    createdAt: z.string(),
});
export type FriendRequest = z.infer<typeof FriendRequestSchema>;

/** GET /api/pmd/friends — accepted mutual friends. */
export const FriendsResponseSchema = z.object({
    friends: z.array(FriendSchema).max(FRIEND_LIMITS.maxFriends),
});
export type FriendsResponse = z.infer<typeof FriendsResponseSchema>;

export const FriendRequestsResponseSchema = z.object({
    incoming: z.array(FriendRequestSchema),
    outgoing: z.array(FriendRequestSchema).max(FRIEND_LIMITS.maxPendingOutgoing),
});
export type FriendRequestsResponse = z.infer<typeof FriendRequestsResponseSchema>;

/** POST /api/pmd/friends; accepting and declining requests need no body. */
export const SendFriendRequestSchema = z.object({
    toUserId: z.number().int().positive(),
});

/**
 * `POST /api/pmd/friends/world` (#4541): a friend request to a world
 * stranger, named by the card token the relay minted for them (`world.ts`,
 * `WorldCardTokenClaimsSchema`), since the client never learns a stranger's
 * account id. It behaves as `SendFriendRequestSchema`'s route, and a token
 * that does not verify, has expired or was minted for another session is
 * refused as `player-gone`: there is no error code of its own.
 */
export const SendWorldFriendRequestSchema = z.object({
    token: WorldCardTokenSchema,
});

/**
 * Blocks (Friends chat, doc 84). Blocking an account ends any friendship
 * with it (deeds evicted and refunded as `DELETE /pmd/friends/{userId}`
 * does), removes the pending requests between the two either way, and
 * keeps it out of the blocker's world: its direct messages never arrive
 * (the friends token's `bl`) and its friend requests are dropped. Nothing
 * tells the blocked account: a request it sends the blocker is answered as
 * if sent (204) and dropped, and a direct message to the blocker reads as
 * them being offline.
 *
 * A blocked player is listed by their player card, `userId` included, so
 * the blocker can unblock them: that names a world stranger's account id to
 * the one account that blocked them, and to nobody else.
 */
export const BlockedPlayerSchema = PlayerCardSchema.extend({
    /** When the block was made, ISO 8601. */
    since: z.string(),
});
export type BlockedPlayer = z.infer<typeof BlockedPlayerSchema>;

/** `GET /api/pmd/friends/blocks`: the accounts the player has blocked, oldest first. */
export const BlocksResponseSchema = z.object({
    blocked: z.array(BlockedPlayerSchema).max(BLOCK_LIMITS.maxBlocked),
});
export type BlocksResponse = z.infer<typeof BlocksResponseSchema>;

/**
 * `PUT /api/pmd/friends/blocks/world`: block a world stranger, named by the
 * card token the relay minted for their card (`WorldCardTokenClaimsSchema`),
 * since the client never learns a stranger's account id from the world.
 */
export const BlockWorldPlayerSchema = z.object({
    token: WorldCardTokenSchema,
});
export type BlockWorldPlayer = z.infer<typeof BlockWorldPlayerSchema>;

export const FRIEND_ERROR_CODES = [
    'player-gone',
    'self-request',
    'already-friends',
    'request-pending',
    'request-gone',
    'not-request-recipient',
    'friend-limit',
    'pending-outgoing-limit',
    'not-friends',
    'rate-limited',
    /** The caller sent a friend request to an account they have blocked: unblock it first. */
    'blocked',
    /** The caller has blocked `BLOCK_LIMITS.maxBlocked` accounts already. */
    'block-limit',
] as const;
export type FriendErrorCode = (typeof FRIEND_ERROR_CODES)[number];
