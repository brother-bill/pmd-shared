import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import {
    BLOCK_LIMITS,
    FRIEND_LIMITS,
    WORLD_CARD_TOKEN_AUDIENCE,
    WORLD_CHAT_TEXT_MAX_CHARS,
    WORLD_DM_KINDS,
    WORLD_FRIENDS_FRAME_MAX_BYTES,
    WORLD_FRIENDS_TOKEN_AUDIENCE,
    WORLD_FRIENDS_TOKEN_MAX_CHARS,
    WORLD_FRIENDS_TOKEN_TTL_S,
    WORLD_MAX_FRAME_BYTES,
    WORLD_SOCKET_MAX_PAYLOAD_BYTES,
    WorldClientFrameSchema,
    WorldFriendsTokenClaimsSchema,
    WorldFriendsTokenResponseSchema,
    WorldServerFrameSchema,
    WorldTicketClaimsSchema,
    parseWorldClientFrame,
    parseWorldServerFrame,
} from '../src';

/**
 * Friends chat (doc 84): the friends token, the `friends` and `dm` frames,
 * the relay's `dm`, `dmRe` and `friendsOnline`, and `report`'s two origins.
 */

const NOW = 1_766_000_000;
const claims = {
    aud: WORLD_FRIENDS_TOKEN_AUDIENCE,
    sub: '7',
    fr: ['8', '9'],
    bl: ['10'],
    iat: NOW,
    exp: NOW + WORLD_FRIENDS_TOKEN_TTL_S,
};

/** The longest account id the wire takes: a ticket's `sub` bound. */
const LONGEST_ID_CHARS = 64;
const accountId = (n: number, chars = LONGEST_ID_CHARS): string => String(n).padStart(chars, '0');
const ids = (count: number, from: number): string[] => Array.from({ length: count }, (_, i) => accountId(from + i));

/** An HS256 JWT's length for these claims: base64url header, payload and a 32-byte signature. */
function jwtLength(payload: unknown): number {
    const part = (value: unknown) => Buffer.from(JSON.stringify(value)).toString('base64url');
    return `${part({ alg: 'HS256', typ: 'JWT' })}.${part(payload)}.${Buffer.alloc(32).toString('base64url')}`.length;
}

const line = (text: string) => ({ k: 't', t: text, seq: 3 });
const quick = { k: 'q', q: 'hello', seq: 1 };

async function runTests(): Promise<void> {
    await describe('the friends token', async () => {
        await it('carries the friends and blocks, under its own audience', () => {
            assert.deepEqual(WorldFriendsTokenClaimsSchema.parse(claims), claims);
            assert.equal(WORLD_FRIENDS_TOKEN_AUDIENCE, 'pmd-world-friends');
            assert.notEqual(WORLD_FRIENDS_TOKEN_AUDIENCE, WORLD_CARD_TOKEN_AUDIENCE);
            assert.equal(WorldFriendsTokenClaimsSchema.safeParse({ ...claims, aud: 'pmd-world' }).success, false);
            assert.equal(WorldFriendsTokenClaimsSchema.safeParse({ ...claims, aud: WORLD_CARD_TOKEN_AUDIENCE }).success, false);
            assert.equal(WorldFriendsTokenClaimsSchema.safeParse({ ...claims, fr: [], bl: [] }).success, true);
        });

        await it('never passes as a world ticket', () => {
            const ticket = { sub: '7', alias: 'Ann', aud: 'pmd-world', iat: NOW, exp: NOW + 60, jti: 'abcdefgh' };
            assert.equal(WorldTicketClaimsSchema.safeParse(ticket).success, true);
            assert.equal(WorldTicketClaimsSchema.safeParse({ ...ticket, aud: WORLD_FRIENDS_TOKEN_AUDIENCE }).success, false);
            assert.equal(WorldFriendsTokenClaimsSchema.safeParse({ ...ticket, fr: [], bl: [] }).success, false);
        });

        await it('lives at most WORLD_FRIENDS_TOKEN_TTL_S, and ends after it starts', () => {
            assert.equal(WORLD_FRIENDS_TOKEN_TTL_S, 900);
            assert.equal(WorldFriendsTokenClaimsSchema.safeParse({ ...claims, exp: NOW + WORLD_FRIENDS_TOKEN_TTL_S + 1 }).success, false);
            assert.equal(WorldFriendsTokenClaimsSchema.safeParse({ ...claims, exp: NOW }).success, false);
            assert.equal(WorldFriendsTokenClaimsSchema.safeParse({ ...claims, exp: NOW - 1 }).success, false);
        });

        await it('lists at most maxFriends friends and maxBlocked blocks', () => {
            assert.deepEqual(BLOCK_LIMITS, { maxBlocked: 200 });
            const full = { ...claims, fr: ids(FRIEND_LIMITS.maxFriends, 1000), bl: ids(BLOCK_LIMITS.maxBlocked, 5000) };
            assert.equal(WorldFriendsTokenClaimsSchema.safeParse(full).success, true);
            assert.equal(WorldFriendsTokenClaimsSchema.safeParse({ ...full, fr: ids(FRIEND_LIMITS.maxFriends + 1, 1000) }).success, false);
            assert.equal(WorldFriendsTokenClaimsSchema.safeParse({ ...full, bl: ids(BLOCK_LIMITS.maxBlocked + 1, 5000) }).success, false);
        });

        await it('names each account once: never sub, never twice, never a friend who is blocked', () => {
            for (const bad of [
                { fr: ['8', '8'], bl: [] },
                { fr: ['7'], bl: [] },
                { fr: [], bl: ['7'] },
                { fr: ['8'], bl: ['8'] },
                { fr: [''], bl: [] },
                { fr: ['x'.repeat(LONGEST_ID_CHARS + 1)], bl: [] },
            ])
                assert.equal(WorldFriendsTokenClaimsSchema.safeParse({ ...claims, ...bad }).success, false, JSON.stringify(bad));
        });

        await it('fits in a friends frame at its largest', () => {
            const largest = {
                ...claims,
                sub: accountId(1),
                fr: ids(FRIEND_LIMITS.maxFriends, 1000),
                bl: ids(BLOCK_LIMITS.maxBlocked, 5000),
                iat: 9_999_999_999,
                exp: 9_999_999_999 + WORLD_FRIENDS_TOKEN_TTL_S,
            };
            assert.equal(WorldFriendsTokenClaimsSchema.safeParse(largest).success, true);
            const length = jwtLength(largest);
            assert.ok(length <= WORLD_FRIENDS_TOKEN_MAX_CHARS, `${length} chars`);
            const frame = JSON.stringify({ t: 'friends', token: 'x'.repeat(WORLD_FRIENDS_TOKEN_MAX_CHARS), open: 1 });
            assert.ok(Buffer.byteLength(frame) <= WORLD_FRIENDS_FRAME_MAX_BYTES);
            assert.ok(WORLD_FRIENDS_FRAME_MAX_BYTES < WORLD_SOCKET_MAX_PAYLOAD_BYTES);
        });

        await it('is answered with its lifetime, never more than the TTL', () => {
            const body = { token: 'a.b.c', expiresIn: WORLD_FRIENDS_TOKEN_TTL_S };
            assert.deepEqual(WorldFriendsTokenResponseSchema.parse(body), body);
            assert.equal(WorldFriendsTokenResponseSchema.safeParse({ ...body, expiresIn: WORLD_FRIENDS_TOKEN_TTL_S + 1 }).success, false);
            assert.equal(WorldFriendsTokenResponseSchema.safeParse({ ...body, expiresIn: 0 }).success, false);
            assert.equal(WorldFriendsTokenResponseSchema.safeParse({ ...body, token: '' }).success, false);
        });
    });

    await describe('the friends frame', async () => {
        await it('hands over the token and the player\'s own switch', () => {
            for (const open of [0, 1]) {
                const frame = { t: 'friends', token: 'a.b.c', open };
                assert.deepEqual(parseWorldClientFrame(JSON.stringify(frame)), frame);
            }
            for (const bad of [
                { t: 'friends', token: 'a.b.c' },
                { t: 'friends', token: 'a.b.c', open: 2 },
                { t: 'friends', token: 'a.b.c', open: true },
                { t: 'friends', token: '', open: 1 },
                { t: 'friends', token: 'x'.repeat(WORLD_FRIENDS_TOKEN_MAX_CHARS + 1), open: 1 },
                { t: 'friends', open: 1 },
            ])
                assert.equal(WorldClientFrameSchema.safeParse(bad).success, false, JSON.stringify(bad).slice(0, 80));
        });

        await it('is the one client frame allowed past WORLD_MAX_FRAME_BYTES, up to its own bound', () => {
            const big = { t: 'friends', token: 'x'.repeat(WORLD_MAX_FRAME_BYTES * 2), open: 1 };
            assert.ok(Buffer.byteLength(JSON.stringify(big)) > WORLD_MAX_FRAME_BYTES);
            assert.deepEqual(parseWorldClientFrame(JSON.stringify(big)), big);

            // Any other frame that size is still oversize.
            const msg = { t: 'msg', a: 'chat', d: Object.fromEntries(Array.from({ length: 20 }, (_, i) => [`k${i}`, 'x'.repeat(500)])) };
            assert.ok(Buffer.byteLength(JSON.stringify(msg)) > WORLD_MAX_FRAME_BYTES);
            assert.equal(WorldClientFrameSchema.safeParse(msg).success, true);
            assert.equal(parseWorldClientFrame(JSON.stringify(msg)), null);

            // And past its own bound, so is a friends frame, however it is padded.
            const padded = `${JSON.stringify({ t: 'friends', token: 'a.b.c', open: 1 })}${' '.repeat(WORLD_FRIENDS_FRAME_MAX_BYTES)}`;
            assert.equal(parseWorldClientFrame(padded), null);
        });
    });

    await describe('the dm frames', async () => {
        await it('send Quick Chat or a free-text line to a friend by account id', () => {
            for (const d of [quick, line('hi there'), line('x'.repeat(WORLD_CHAT_TEXT_MAX_CHARS))]) {
                const frame = { t: 'dm', to: '8', d };
                assert.deepEqual(parseWorldClientFrame(JSON.stringify(frame)), frame);
            }
            assert.deepEqual([...WORLD_DM_KINDS].sort(), ['q', 't']);
        });

        await it('refuse an emote, an unknown kind, an overlong or non-string line, and a bad account id', () => {
            for (const bad of [
                { t: 'dm', to: '8', d: { k: 'e', e: 'wave' } },
                { t: 'dm', to: '8', d: { k: 'x' } },
                { t: 'dm', to: '8', d: { t: 'no kind' } },
                { t: 'dm', to: '8', d: line('x'.repeat(WORLD_CHAT_TEXT_MAX_CHARS + 1)) },
                { t: 'dm', to: '8', d: { k: 't', t: 5 } },
                { t: 'dm', to: '8', d: { k: 't' } },
                { t: 'dm', to: '8', d: { k: 'q', nested: { no: 1 } } },
                { t: 'dm', to: '', d: quick },
                { t: 'dm', to: 'x'.repeat(LONGEST_ID_CHARS + 1), d: quick },
                { t: 'dm', to: 8, d: quick },
                { t: 'dm', d: quick },
                { t: 'dm', to: '8' },
            ])
                assert.equal(parseWorldClientFrame(JSON.stringify(bad)), null, JSON.stringify(bad).slice(0, 80));
        });

        await it('deliver a friend\'s line, stamped with their account id', () => {
            const frame = { t: 'dm', from: '7', d: line('hello') };
            assert.deepEqual(parseWorldServerFrame(JSON.stringify(frame)), frame);
            assert.equal(parseWorldServerFrame(JSON.stringify({ t: 'dm', d: quick })), null);
            assert.equal(parseWorldServerFrame(JSON.stringify({ t: 'dm', from: '7', d: { k: 'e' } })), null);
        });

        await it('answer an undelivered one with one reason, and read a newer relay\'s as it', () => {
            const frame = { t: 'dmRe', to: '8', r: 'unreachable' };
            assert.deepEqual(parseWorldServerFrame(JSON.stringify(frame)), frame);
            assert.deepEqual(parseWorldServerFrame(JSON.stringify({ ...frame, r: 'blocked' })), frame);
            assert.deepEqual(parseWorldServerFrame(JSON.stringify({ t: 'dmRe', to: '8' })), frame);
            assert.equal(parseWorldServerFrame(JSON.stringify({ t: 'dmRe', r: 'unreachable' })), null);
        });
    });

    await describe('friendsOnline', async () => {
        await it('lists each reachable friend once, at most maxFriends', () => {
            const frame = { t: 'friendsOnline', ids: ['8', '9'] };
            assert.deepEqual(parseWorldServerFrame(JSON.stringify(frame)), frame);
            assert.deepEqual(parseWorldServerFrame(JSON.stringify({ t: 'friendsOnline', ids: [] })), { t: 'friendsOnline', ids: [] });
            const full = { t: 'friendsOnline', ids: ids(FRIEND_LIMITS.maxFriends, 1) };
            assert.equal(WorldServerFrameSchema.safeParse(full).success, true);
            const over = { t: 'friendsOnline', ids: ids(FRIEND_LIMITS.maxFriends + 1, 1) };
            assert.equal(parseWorldServerFrame(JSON.stringify(over)), null);
            assert.equal(parseWorldServerFrame(JSON.stringify({ t: 'friendsOnline', ids: ['8', '8'] })), null);
            assert.equal(parseWorldServerFrame(JSON.stringify({ t: 'friendsOnline', ids: [''] })), null);
        });
    });

    await describe('report, from a room or a direct message', async () => {
        await it('names a room line by peer, a direct message by account id', () => {
            const room = { t: 'report', peer: 'Zr4uQ1x8bGc', line: 'hi' };
            const dm = { t: 'report', from: '8', line: 'hi' };
            assert.deepEqual(parseWorldClientFrame(JSON.stringify(room)), room);
            assert.deepEqual(parseWorldClientFrame(JSON.stringify(dm)), dm);
        });

        await it('names exactly one of the two, and keeps the line rules', () => {
            for (const bad of [
                { t: 'report', peer: 'Zr4uQ1x8bGc', from: '8', line: 'hi' },
                { t: 'report', line: 'hi' },
                { t: 'report', from: '', line: 'hi' },
                { t: 'report', from: 'x'.repeat(LONGEST_ID_CHARS + 1), line: 'hi' },
                { t: 'report', from: '8', line: '' },
                { t: 'report', from: '8', line: 'x'.repeat(WORLD_CHAT_TEXT_MAX_CHARS + 1) },
                { t: 'report', from: '8' },
            ])
                assert.equal(WorldClientFrameSchema.safeParse(bad).success, false, JSON.stringify(bad).slice(0, 80));
        });
    });
}

runTests().catch((error: unknown) => {
    console.error(error);
    process.exitCode = 1;
});
