import { z } from 'zod';
import { PlayerCardSchema } from './home';

/**
 * Account friends (doc 19 §4), carried by api-time rather than party presence.
 * The server validates shape, not value: player cards project synced saves.
 * Friend-plot prices are paid in local Poké; the server only records
 * `pricePaid` for refunds. Items are never transferred (on loan through deeds).
 * Zosma carries none of this.
 */
export const FRIEND_LIMITS = {
    maxFriends: 100,
    maxPendingOutgoing: 20,
} as const;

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
export type SendFriendRequest = z.infer<typeof SendFriendRequestSchema>;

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
] as const;
export type FriendErrorCode = (typeof FRIEND_ERROR_CODES)[number];
