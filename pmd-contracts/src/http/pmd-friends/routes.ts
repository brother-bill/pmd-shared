/**
 * Friends, friend requests and blocks (api-time `FriendsController`,
 * `/pmd/friends`).
 *
 * Every refusal is a plain one whose `message` is the friend error code
 * (`FRIEND_ERROR_CODES` in @singularity/pmd-contracts), the throttle's 429
 * included.
 */
import { defineRoute, doc, intParam } from '@singularity/http-contract';
import {
    BLOCK_LIMITS,
    BlockWorldPlayerSchema,
    BlocksResponseSchema,
    FriendRequestsResponseSchema,
    FriendsResponseSchema,
    SendFriendRequestSchema,
    SendWorldFriendRequestSchema,
    WORLD_CARD_TOKEN_TTL_S,
} from '../../core';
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

/**
 * A shared paragraph on one line, to interpolate into a `doc` description:
 * `doc` dedents after interpolating, so a multi-line value would undo it.
 */
const inline = (text: string): string => text.trim().replace(/\s*\n\s*/g, ' ');

/**
 * What a request from an account the recipient has blocked gets: the
 * sender's answer is the one an ordinary request gets, so the block is
 * never revealed.
 */
const BLOCKED_SENDER = inline(doc`
    A request to a player who has blocked the caller is answered 204, as if
    sent, and dropped: it is never listed, and the block is never revealed.
`);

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
        are friends. ${BLOCKED_SENDER}

        Refused, with the code as the \`message\`: 400 \`self-request\`; 404
        \`player-gone\` when either account is not live; 409
        \`already-friends\`, \`request-pending\` (the caller's request to them
        is already pending), \`blocked\` (the caller has blocked them:
        unblock first), \`pending-outgoing-limit\` (the caller has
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
        409: { description: '`already-friends`, `request-pending`, `blocked`, `pending-outgoing-limit` or `friend-limit`', body: PmdErrorResponse },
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
        instead and the two are friends. ${BLOCKED_SENDER}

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
        409: { description: '`already-friends`, `request-pending`, `blocked`, `pending-outgoing-limit` or `friend-limit`', body: PmdErrorResponse },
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

export const pmdListBlocks = defineRoute({
    operationId: 'pmdListBlocks',
    method: 'get',
    path: '/pmd/friends/blocks',
    tags: ['PmdFriends'],
    security: session,
    summary: 'List the accounts this player has blocked, oldest first',
    description: doc`
        The accounts the signed-in player has blocked, oldest first, each as
        their player card (projected from their latest synced save) and
        \`since\`, when the block was made. At most
        \`BLOCK_LIMITS.maxBlocked\` (${BLOCK_LIMITS.maxBlocked}). A card
        carries \`userId\`, which \`pmdUnblockPlayer\` takes: for a stranger
        blocked from the world, that names their account id to the caller,
        who blocked them, and to nobody else.
    `,
    responses: {
        200: { description: 'The blocked players', body: BlocksResponseSchema },
        ...signedIn,
        ...friendsThrottled('friends-read'),
    },
});

/** What a block does, beyond the row: shared by the two routes that make one. */
const BLOCK_EFFECTS = inline(doc`
    In one transaction it ends any friendship between the two exactly as
    \`pmdRemoveFriend\` does (every friend-plot deed either holds on the
    other's plots is removed, and each one the blocked player held on the
    caller's plots is refunded to them: \`pricePaid\`, reason
    \`unfriended\`), and removes the pending friend requests between the two,
    either way. From then on a request from the blocked player is dropped
    unseen, and their direct messages never reach the caller (the friends
    token's \`bl\`; the caller's client fetches a new one). The blocked
    player is told nothing. Blocking a player already blocked changes
    nothing and is answered 204.
`);

export const pmdBlockPlayer = defineRoute({
    operationId: 'pmdBlockPlayer',
    method: 'put',
    path: '/pmd/friends/blocks/{userId}',
    tags: ['PmdFriends'],
    security: session,
    summary: 'Block a player by their user id',
    description: doc`
        Blocks \`userId\`. ${BLOCK_EFFECTS}

        Refused, with the code as the \`message\`: 400 \`self-request\` (the
        caller's own id); 404 \`player-gone\` when either account is not
        live; 409 \`block-limit\` when the caller has blocked
        \`BLOCK_LIMITS.maxBlocked\` accounts already.
    `,
    params: z.object({
        userId: friendId('The player\'s user id (`userId` on their player card).'),
    }),
    responses: {
        204: { description: 'Blocked' },
        400: { description: '`userId` is not a positive integer, or `self-request`', body: PmdErrorResponse },
        ...signedIn,
        404: { description: '`player-gone`: either account is not live', body: PmdErrorResponse },
        409: { description: '`block-limit`', body: PmdErrorResponse },
        ...friendsThrottled('friends-write'),
    },
});

export const pmdBlockWorldPlayer = defineRoute({
    operationId: 'pmdBlockWorldPlayer',
    method: 'put',
    path: '/pmd/friends/blocks/world',
    tags: ['PmdFriends'],
    security: session,
    summary: 'Block a world stranger, by the relay\'s card token',
    description: doc`
        \`pmdBlockPlayer\` for a player met in a Zosma world, who carries no
        account id there: \`token\` is the card token the world relay
        answered a \`card\` frame with (pmd-world's WebSocket document,
        \`x-world-card-token\`), live for at most ${WORLD_CARD_TOKEN_TTL_S} s,
        and names the player, so the card that opened can block them. In the
        body, so the token never sits in a URL. This path is literal: a server
        matches it before \`/pmd/friends/blocks/{userId}\`. ${BLOCK_EFFECTS}

        Refused as \`pmdBlockPlayer\` is, with the code as the \`message\`;
        a token that does not verify, has expired or was minted for another
        account (its \`by\` is not the caller) is 404 \`player-gone\`, as is
        either account not being live.
    `,
    body: BlockWorldPlayerSchema,
    responses: {
        204: { description: 'Blocked' },
        400: { description: 'Not a valid body, or `self-request`', body: PmdErrorResponse },
        ...signedIn,
        404: { description: '`player-gone`: the token is not valid, live and the caller\'s, or either account is not live', body: PmdErrorResponse },
        409: { description: '`block-limit`', body: PmdErrorResponse },
        ...friendsThrottled('friends-write'),
    },
});

export const pmdUnblockPlayer = defineRoute({
    operationId: 'pmdUnblockPlayer',
    method: 'delete',
    path: '/pmd/friends/blocks/{userId}',
    tags: ['PmdFriends'],
    security: session,
    summary: 'Unblock a player',
    description: doc`
        Lifts the caller's block on \`userId\`: the two may send each other
        friend requests again. It restores nothing the block ended (the
        friendship, deeds, requests). Unblocking a player who is not blocked
        changes nothing and is answered 204 too.
    `,
    params: z.object({
        userId: friendId('The blocked player\'s user id (`userId` on their card in `pmdListBlocks`).'),
    }),
    responses: {
        204: { description: 'Not blocked' },
        400: { description: '`userId` is not a positive integer', body: PmdErrorResponse },
        ...signedIn,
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
    pmdListBlocks,
    pmdBlockPlayer,
    pmdBlockWorldPlayer,
    pmdUnblockPlayer,
] as const;
