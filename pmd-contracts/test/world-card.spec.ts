import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import {
    FRIEND_ERROR_CODES,
    PlayerProfileStatsSchema,
    SendWorldFriendRequestSchema,
    WORLD_CARD_TOKEN_AUDIENCE,
    WORLD_CARD_TOKEN_MAX_CHARS,
    WORLD_CARD_TOKEN_TTL_S,
    WORLD_PLAYER_RELATIONS,
    WorldCardClientFrameSchema,
    WorldCardServerFrameSchema,
    WorldCardTokenClaimsSchema,
    WorldClientFrameSchema,
    WorldPlayerCardRequestSchema,
    WorldPlayerCardResponseSchema,
    WorldPlayerWalkerSchema,
    WorldServerFrameSchema,
    WorldTicketClaimsSchema,
    parseWorldClientFrame,
    parseWorldServerFrame,
} from '../src';

/**
 * The hub player card's contract (#4541): the world `card` frames, the
 * relay's card token and api-time's world-card and world-friend bodies.
 */

const TOKEN = 'header.claims.signature';
const claims = {
    aud: 'pmd-card',
    sub: '42',
    by: '7',
    iat: 1794787200,
    exp: 1794787200 + WORLD_CARD_TOKEN_TTL_S,
    jti: 'c4Rd8vX0fN2mYk7Lr5TdW1',
};
const card = {
    teamName: 'Lampkeepers',
    alias: 'Brave Charizard #4821',
    aliasAvatar: 'charizard',
    leaderSpecies: 'Charizard',
    rankTier: 3,
};
const stats = { leaderLevel: 36, dungeonsCleared: 12, registered: 48, joinedAt: '2026-01-01T00:00:00.000Z' };

async function runTests(): Promise<void> {
    await describe('the card frames', async () => {
        await it('round-trip, client and server, through their direction\'s parser', () => {
            const ask = { t: 'card', peer: 'Zr4uQ1x8bGc' };
            assert.deepEqual(WorldCardClientFrameSchema.parse(ask), ask);
            assert.deepEqual(parseWorldClientFrame(JSON.stringify(ask)), ask);
            for (const answer of [
                { t: 'card', peer: 'Zr4uQ1x8bGc', token: TOKEN },
                { t: 'card', peer: 'Zr4uQ1x8bGc', token: null },
            ]) {
                assert.deepEqual(WorldCardServerFrameSchema.parse(answer), answer);
                assert.deepEqual(parseWorldServerFrame(JSON.stringify(answer)), answer);
            }
        });

        await it('are in each direction\'s union, and only there', () => {
            assert.ok((WorldClientFrameSchema.options as readonly unknown[]).includes(WorldCardClientFrameSchema));
            assert.ok((WorldServerFrameSchema.options as readonly unknown[]).includes(WorldCardServerFrameSchema));
            // A server card always says a token (or null); a client card carries none, and an extra key is stripped.
            assert.equal(parseWorldServerFrame(JSON.stringify({ t: 'card', peer: 'Zr4uQ1x8bGc' })), null);
            assert.deepEqual(parseWorldClientFrame(JSON.stringify({ t: 'card', peer: 'Zr4uQ1x8bGc', token: TOKEN })), {
                t: 'card',
                peer: 'Zr4uQ1x8bGc',
            });
        });

        await it('refuse a peer id that is not one, and a token that is empty or too long', () => {
            assert.equal(parseWorldClientFrame(JSON.stringify({ t: 'card', peer: 'not a peer!' })), null);
            assert.equal(parseWorldClientFrame(JSON.stringify({ t: 'card' })), null);
            const answer = (token: unknown) => ({ t: 'card', peer: 'Zr4uQ1x8bGc', token });
            assert.equal(WorldCardServerFrameSchema.safeParse(answer('')).success, false);
            assert.equal(WorldCardServerFrameSchema.safeParse(answer('x'.repeat(WORLD_CARD_TOKEN_MAX_CHARS + 1))).success, false);
            assert.equal(WorldCardServerFrameSchema.safeParse(answer('x'.repeat(WORLD_CARD_TOKEN_MAX_CHARS))).success, true);
        });
    });

    await describe('the card token\'s claims', async () => {
        await it('accept a token of the full lifetime, and any shorter one', () => {
            assert.equal(WORLD_CARD_TOKEN_TTL_S, 60);
            assert.deepEqual(WorldCardTokenClaimsSchema.parse(claims), claims);
            assert.equal(WorldCardTokenClaimsSchema.safeParse({ ...claims, exp: claims.iat + 1 }).success, true);
        });

        await it('refuse a lifetime past the TTL, an exp not after iat', () => {
            const at = (exp: number) => WorldCardTokenClaimsSchema.safeParse({ ...claims, exp }).success;
            assert.equal(at(claims.iat + WORLD_CARD_TOKEN_TTL_S + 1), false);
            assert.equal(at(claims.iat), false);
            assert.equal(at(claims.iat - 1), false);
        });

        await it('refuse a token missing who it is for or who asked, or its id', () => {
            for (const key of ['sub', 'by', 'jti', 'iat', 'exp', 'aud'] as const) {
                const { [key]: _gone, ...rest } = claims;
                assert.equal(WorldCardTokenClaimsSchema.safeParse(rest).success, false, key);
            }
            assert.equal(WorldCardTokenClaimsSchema.safeParse({ ...claims, jti: 'short' }).success, false);
            assert.equal(WorldCardTokenClaimsSchema.safeParse({ ...claims, iat: 1.5 }).success, false);
        });

        await it('never pass as a world ticket, nor a ticket as a card token', () => {
            assert.equal(WORLD_CARD_TOKEN_AUDIENCE, 'pmd-card');
            assert.equal(WorldCardTokenClaimsSchema.safeParse({ ...claims, aud: 'pmd-world' }).success, false);
            assert.equal(WorldTicketClaimsSchema.safeParse({ ...claims, alias: 'Brave Charizard #4821' }).success, false);
            const ticket = { sub: '42', alias: 'Brave Charizard #4821', aud: 'pmd-world', iat: claims.iat, exp: claims.exp, jti: claims.jti };
            assert.equal(WorldTicketClaimsSchema.safeParse(ticket).success, true);
            assert.equal(WorldCardTokenClaimsSchema.safeParse({ ...ticket, by: '7' }).success, false);
        });
    });

    await describe('api-time\'s world-card and world-friend bodies', async () => {
        await it('carry the token, bounded as the frame bounds it', () => {
            for (const schema of [WorldPlayerCardRequestSchema, SendWorldFriendRequestSchema]) {
                assert.deepEqual(schema.parse({ token: TOKEN }), { token: TOKEN });
                assert.equal(schema.safeParse({ token: '' }).success, false);
                assert.equal(schema.safeParse({ token: 'x'.repeat(WORLD_CARD_TOKEN_MAX_CHARS + 1) }).success, false);
                assert.equal(schema.safeParse({}).success, false);
            }
        });

        await it('add no friend error code: a token failure is player-gone', () => {
            assert.ok((FRIEND_ERROR_CODES as readonly string[]).includes('player-gone'));
            assert.equal(FRIEND_ERROR_CODES.some(code => code.includes('token')), false);
        });

        await it('stats are all nullable, and bounded when present', () => {
            assert.deepEqual(PlayerProfileStatsSchema.parse(stats), stats);
            const none = { leaderLevel: null, dungeonsCleared: null, registered: null, joinedAt: null };
            assert.deepEqual(PlayerProfileStatsSchema.parse(none), none);
            assert.equal(PlayerProfileStatsSchema.safeParse({ ...stats, leaderLevel: 0 }).success, false);
            assert.equal(PlayerProfileStatsSchema.safeParse({ ...stats, leaderLevel: 101 }).success, false);
            assert.equal(PlayerProfileStatsSchema.safeParse({ ...stats, dungeonsCleared: -1 }).success, false);
            assert.equal(PlayerProfileStatsSchema.safeParse({ ...stats, registered: 1.5 }).success, false);
            assert.equal(PlayerProfileStatsSchema.safeParse({ ...stats, joinedAt: 'yesterday' }).success, false);
            assert.equal(PlayerProfileStatsSchema.safeParse({ leaderLevel: 36 }).success, false);
        });

        await it('the response carries a card with no account id, the stats and the relation', () => {
            for (const relation of WORLD_PLAYER_RELATIONS) {
                const response = { card, stats, relation };
                assert.deepEqual(WorldPlayerCardResponseSchema.parse(response), response);
            }
            assert.deepEqual(WORLD_PLAYER_RELATIONS, ['self', 'friend', 'incoming', 'outgoing', 'none']);
            // `userId` is not part of it: a stranger's account id never reaches the client.
            const leaked = WorldPlayerCardResponseSchema.parse({ card: { ...card, userId: 42 }, stats, relation: 'none' });
            assert.equal('userId' in leaked.card, false);
            assert.equal(WorldPlayerCardResponseSchema.safeParse({ card, stats, relation: 'blocked' }).success, false);
            assert.equal(WorldPlayerCardResponseSchema.safeParse({ card, relation: 'none' }).success, false);
        });

        await it('requestId rides only with a pending request', () => {
            for (const relation of ['incoming', 'outgoing'] as const) {
                const response = { card, stats, relation, requestId: 9 };
                assert.deepEqual(WorldPlayerCardResponseSchema.parse(response), response);
            }
            for (const relation of ['self', 'friend', 'none'] as const) {
                assert.equal(WorldPlayerCardResponseSchema.safeParse({ card, stats, relation, requestId: 9 }).success, false, relation);
            }
            assert.equal(WorldPlayerCardResponseSchema.safeParse({ card, stats, relation: 'incoming', requestId: 0 }).success, false);
        });

        await it('the walker is the register row\'s species and origin, null, or absent from an older api-time', () => {
            for (const walker of [{ species: 'Pikachu', origin: 'minecraft' }, { species: 'Eevee', origin: 'brobot' }, null]) {
                const response = { card, stats, relation: 'none', walker };
                assert.deepEqual(WorldPlayerCardResponseSchema.parse(response), response);
            }
            assert.equal('walker' in WorldPlayerCardResponseSchema.parse({ card, stats, relation: 'none' }), false);
            assert.deepEqual(WorldPlayerWalkerSchema.parse({ species: 'Mew', origin: 'raid', id: 'row-uuid' }), { species: 'Mew', origin: 'raid' });
            for (const walker of [{ species: 'Pikachu', origin: 'cobblemon' }, { species: '', origin: 'minecraft' }, { origin: 'minecraft' }, 'minecraft']) {
                assert.equal(WorldPlayerCardResponseSchema.safeParse({ card, stats, relation: 'none', walker }).success, false, JSON.stringify(walker));
            }
        });
    });
}

runTests().catch((error: unknown) => {
    console.error(error);
    process.exitCode = 1;
});
