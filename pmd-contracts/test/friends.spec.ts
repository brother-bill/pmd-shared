import assert from 'node:assert/strict';
import { it } from 'node:test';
import {
    BLOCK_LIMITS,
    BlockWorldPlayerSchema,
    BlockedPlayerSchema,
    BlocksResponseSchema,
    FRIEND_ERROR_CODES,
    FRIEND_LIMITS,
    FriendSchema,
    FriendRequestSchema,
    FriendsResponseSchema,
    FriendRequestsResponseSchema,
    SendFriendRequestSchema,
} from '../src';

const card = {
    userId: 1, teamName: 'Lampkeepers', alias: 'Brave Charizard #4821',
    aliasAvatar: 'charizard', leaderSpecies: null, rankTier: 1,
};
const friend = { ...card, since: '2026-10-14T12:00:00Z' };
const request = { id: 7, from: card, to: { ...card, userId: 2 }, createdAt: friend.since };

async function runTests(): Promise<void> {
    await it('round-trips projected player cards in friends and requests', () => {
        assert.deepEqual(FriendSchema.parse(friend), friend);
        assert.deepEqual(FriendRequestSchema.parse(request), request);
        assert.equal(FriendSchema.safeParse(card).success, false);
        assert.equal(FriendRequestSchema.safeParse({ ...request, from: 1 }).success, false);
        assert.deepEqual(FriendsResponseSchema.parse({ friends: [] }), { friends: [] });
        assert.deepEqual(FriendRequestsResponseSchema.parse({ incoming: [request], outgoing: [] }),
            { incoming: [request], outgoing: [] });
    });
    await it('bounds friends and outgoing requests at the shared limits', () => {
        assert.deepEqual(FRIEND_LIMITS, { maxFriends: 100, maxPendingOutgoing: 20 });
        assert.equal(FriendsResponseSchema.safeParse({ friends: Array.from({ length: 100 }, () => friend) }).success, true);
        assert.equal(FriendsResponseSchema.safeParse({ friends: Array.from({ length: 101 }, () => friend) }).success, false);
        assert.equal(FriendRequestsResponseSchema.safeParse({ incoming: [], outgoing: Array.from({ length: 20 }, () => request) }).success, true);
        assert.equal(FriendRequestsResponseSchema.safeParse({ incoming: [], outgoing: Array.from({ length: 21 }, () => request) }).success, false);
    });
    await it('accepts only positive integer recipients and requires no extra request fields', () => {
        assert.deepEqual(SendFriendRequestSchema.parse({ toUserId: 2 }), { toUserId: 2 });
        for (const toUserId of [0, -1, 1.5, '2', null]) {
            assert.equal(SendFriendRequestSchema.safeParse({ toUserId }).success, false);
        }
        assert.equal(SendFriendRequestSchema.safeParse({}).success, false);
    });
    await it('exports distinct error codes for friendship caps and request failures', () => {
        assert.equal(new Set(FRIEND_ERROR_CODES).size, FRIEND_ERROR_CODES.length);
        assert.ok(FRIEND_ERROR_CODES.includes('friend-limit'));
        assert.ok(FRIEND_ERROR_CODES.includes('pending-outgoing-limit'));
        assert.ok(FRIEND_ERROR_CODES.includes('request-gone'));
    });
    await it('lists blocked players by card and since, at most maxBlocked', () => {
        const blocked = { ...card, since: friend.since };
        assert.deepEqual(BLOCK_LIMITS, { maxBlocked: 200 });
        assert.deepEqual(BlockedPlayerSchema.parse(blocked), blocked);
        assert.equal(BlockedPlayerSchema.safeParse(card).success, false);
        assert.deepEqual(BlocksResponseSchema.parse({ blocked: [blocked] }), { blocked: [blocked] });
        assert.equal(BlocksResponseSchema.safeParse({ blocked: Array.from({ length: 200 }, () => blocked) }).success, true);
        assert.equal(BlocksResponseSchema.safeParse({ blocked: Array.from({ length: 201 }, () => blocked) }).success, false);
    });
    await it('blocks a world stranger by a card token, never by an account id', () => {
        assert.deepEqual(BlockWorldPlayerSchema.parse({ token: 'a.b.c' }), { token: 'a.b.c' });
        assert.deepEqual(BlockWorldPlayerSchema.parse({ token: 'a.b.c', userId: 2 }), { token: 'a.b.c' });
        for (const token of ['', 'x'.repeat(2049), 2, null]) {
            assert.equal(BlockWorldPlayerSchema.safeParse({ token }).success, false);
        }
    });
    await it('refuses a request to a blocked account, and a block past the limit, with codes of their own', () => {
        assert.ok(FRIEND_ERROR_CODES.includes('blocked'));
        assert.ok(FRIEND_ERROR_CODES.includes('block-limit'));
    });
}

runTests().catch((error: unknown) => {
    console.error(error);
    process.exitCode = 1;
});
