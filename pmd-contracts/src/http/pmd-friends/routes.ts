/**
 * Friends and friend requests (api-time `FriendsController`, `/pmd/friends`).
 *
 * Every refusal is a plain one whose `message` is the friend error code
 * (`FRIEND_ERROR_CODES` in @singularity/pmd-contracts), the throttle's 429
 * included.
 */
import { defineRoute, doc, intParam } from '@singularity/http-contract';
import {
    FriendRequestsResponseSchema,
    FriendsResponseSchema,
    SendFriendRequestSchema,
    SendWorldFriendRequestSchema,
    WORLD_CARD_TOKEN_TTL_S,
} from '@singularity/pmd-contracts';
import { z } from 'zod';
import { PmdErrorResponse, session, signedIn } from '../pmd-common/schemas';

/** A friend route's 429: the filter answers `rate-limited` as the message, keeping the guard's `Retry-After`. */
const friendsThrottled = (bucket: string) => ({
    429: {
        description: `Over the \`${bucket}\` rate limit: \`rate-limited\`; \`Retry-After\` gives the seconds until a retry`,
        body: PmdErrorResponse,
        headers: z.object({
            'Retry-After': z.string().meta({ description: 'Seconds until the limit lets a request through again.' }),
        }),
    },
}) as const;

/** `FriendIdPipe`: a positive integer, else a 400. */
const friendId = (description: string) => intParam(z.int().min(1)).meta({ description });

export const pmdListFriends = defineRoute({
    operationId: 'pmdListFriends',
    method: 'get',
    path: '/pmd/friends',
    tags: ['PmdFriends'],
    security: session,
    summary: 'List mutual account friends, oldest first',
    description: doc`
        The signed-in player's mutual friendships, oldest first, each as the
        friend's player card (projected from their latest synced save) and
        \`since\`, when the friendship began. At most
        \`FRIEND_LIMITS.maxFriends\`.
    `,
    responses: {
        200: { description: 'The friends', body: FriendsResponseSchema },
        ...signedIn,
        ...friendsThrottled('friends-read'),
    },
});

export const pmdListFriendRequests = defineRoute({
    operationId: 'pmdListFriendRequests',
    method: 'get',
    path: '/pmd/friends/requests',
    tags: ['PmdFriends'],
    security: session,
    summary: 'List pending incoming and outgoing requests, oldest first',
    description: doc`
        The pending friend requests the signed-in player sent (\`outgoing\`)
        and received (\`incoming\`), oldest first, each with both players'
        cards. Accepted and declined requests are not listed.
    `,
    responses: {
        200: { description: 'The pending requests', body: FriendRequestsResponseSchema },
        ...signedIn,
        ...friendsThrottled('friends-read'),
    },
});

export const pmdSendFriendRequest = defineRoute({
    operationId: 'pmdSendFriendRequest',
    method: 'post',
    path: '/pmd/friends/requests',
    tags: ['PmdFriends'],
    security: session,
    summary: 'Send a request, or accept a pending reverse request',
    description: doc`
        Sends a friend request to \`toUserId\`. When that player already has
        a request pending to the caller, this accepts it instead and the two
        are friends.

        Refused, with the code as the \`message\`: 400 \`self-request\`; 404
        \`player-gone\` when either account is not live; 409
        \`already-friends\`, \`request-pending\` (the caller's request to them
        is already pending), \`pending-outgoing-limit\` (the caller has
        \`FRIEND_LIMITS.maxPendingOutgoing\` requests pending) or, when it
        accepts the reverse request, \`friend-limit\` (either player is at
        \`FRIEND_LIMITS.maxFriends\`).
    `,
    body: SendFriendRequestSchema,
    responses: {
        204: { description: 'Sent, or the reverse request accepted' },
        400: { description: 'Not a valid body, or `self-request`', body: PmdErrorResponse },
        ...signedIn,
        404: { description: '`player-gone`: either account is not live', body: PmdErrorResponse },
        409: { description: '`already-friends`, `request-pending`, `pending-outgoing-limit` or `friend-limit`', body: PmdErrorResponse },
        ...friendsThrottled('friends-write'),
    },
});

export const pmdSendWorldFriendRequest = defineRoute({
    operationId: 'pmdSendWorldFriendRequest',
    method: 'post',
    path: '/pmd/friends/world',
    tags: ['PmdFriends'],
    security: session,
    summary: 'Send a request to a world stranger, by the relay\'s card token',
    description: doc`
        \`pmdSendFriendRequest\` for a player met in a Zosma world (#4541),
        who carries no account id there: \`token\` is the card token the
        world relay answered a \`card\` frame with (pmd-world's WebSocket
        document, \`x-world-card-token\`), live for at most ${WORLD_CARD_TOKEN_TTL_S} s, and
        names the player. A POST, so the token never sits in a URL. When that
        player already has a request pending to the caller, this accepts it
        instead and the two are friends.

        Refused as \`pmdSendFriendRequest\` is, with the code as the
        \`message\`; a token that does not verify, has expired or was minted
        for another account (its \`by\` is not the caller) is 404
        \`player-gone\`, as is either account not being live.
    `,
    body: SendWorldFriendRequestSchema,
    responses: {
        204: { description: 'Sent, or the reverse request accepted' },
        400: { description: 'Not a valid body, or `self-request`', body: PmdErrorResponse },
        ...signedIn,
        404: { description: '`player-gone`: the token is not valid, live and the caller\'s, or either account is not live', body: PmdErrorResponse },
        409: { description: '`already-friends`, `request-pending`, `pending-outgoing-limit` or `friend-limit`', body: PmdErrorResponse },
        ...friendsThrottled('friends-write'),
    },
});

export const pmdAcceptFriendRequest = defineRoute({
    operationId: 'pmdAcceptFriendRequest',
    method: 'post',
    path: '/pmd/friends/requests/{id}/accept',
    tags: ['PmdFriends'],
    security: session,
    summary: 'Accept an incoming pending request',
    description: doc`
        Accepts a pending request sent to the caller; the two become friends.

        Refused, with the code as the \`message\`: 404 \`request-gone\` (no
        such request, or it is no longer pending) or \`player-gone\` (either
        account is not live); 403 \`not-request-recipient\` (the request was
        not sent to the caller); 409 \`already-friends\` or \`friend-limit\`
        (either player is at \`FRIEND_LIMITS.maxFriends\`).
    `,
    params: z.object({
        id: friendId('The friend request\'s id (`FriendRequest.id`).'),
    }),
    responses: {
        204: { description: 'Accepted: the two are friends' },
        400: { description: '`id` is not a positive integer', body: PmdErrorResponse },
        ...signedIn,
        403: { description: '`not-request-recipient`', body: PmdErrorResponse },
        404: { description: '`request-gone` or `player-gone`', body: PmdErrorResponse },
        409: { description: '`already-friends` or `friend-limit`', body: PmdErrorResponse },
        ...friendsThrottled('friends-write'),
    },
});

export const pmdDeclineFriendRequest = defineRoute({
    operationId: 'pmdDeclineFriendRequest',
    method: 'post',
    path: '/pmd/friends/requests/{id}/decline',
    tags: ['PmdFriends'],
    security: session,
    summary: 'Decline an incoming pending request',
    description: doc`
        Declines a pending request sent to the caller; it is no longer
        listed. Refused, with the code as the \`message\`: 404
        \`request-gone\` (no such request, or it is no longer pending) or
        \`player-gone\` (either account is not live); 403
        \`not-request-recipient\` (the request was not sent to the caller).
    `,
    params: z.object({
        id: friendId('The friend request\'s id (`FriendRequest.id`).'),
    }),
    responses: {
        204: { description: 'Declined' },
        400: { description: '`id` is not a positive integer', body: PmdErrorResponse },
        ...signedIn,
        403: { description: '`not-request-recipient`', body: PmdErrorResponse },
        404: { description: '`request-gone` or `player-gone`', body: PmdErrorResponse },
        ...friendsThrottled('friends-write'),
    },
});

export const pmdRemoveFriend = defineRoute({
    operationId: 'pmdRemoveFriend',
    method: 'delete',
    path: '/pmd/friends/{userId}',
    tags: ['PmdFriends'],
    security: session,
    summary: 'Remove a mutual friendship',
    description: doc`
        Ends the friendship with \`userId\`, and in the same transaction
        evicts the friend-plot deeds between the two: every deed either holds
        on the other's plots is removed, and each one the other player held on
        the caller's plots is refunded to them (\`pricePaid\`, reason
        \`unfriended\`). Refused, with the code as the \`message\`: 404
        \`not-friends\`, or \`player-gone\` when either account is not live.
    `,
    params: z.object({
        userId: friendId('The friend\'s user id (`userId` on their player card).'),
    }),
    responses: {
        204: { description: 'No longer friends' },
        400: { description: '`userId` is not a positive integer', body: PmdErrorResponse },
        ...signedIn,
        404: { description: '`not-friends` or `player-gone`', body: PmdErrorResponse },
        ...friendsThrottled('friends-write'),
    },
});

export const pmdFriendsRoutes = [
    pmdListFriends,
    pmdListFriendRequests,
    pmdSendFriendRequest,
    pmdSendWorldFriendRequest,
    pmdAcceptFriendRequest,
    pmdDeclineFriendRequest,
    pmdRemoveFriend,
] as const;
