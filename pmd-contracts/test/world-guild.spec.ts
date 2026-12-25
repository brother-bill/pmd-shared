import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import {
    GUILD_LIMITS,
    WORLD_CHAT_TEXT_MAX_CHARS,
    WORLD_FRIENDS_TOKEN_AUDIENCE,
    WORLD_FRIENDS_TOKEN_TTL_S,
    WORLD_GUILD_AROUND_MAX,
    WORLD_GUILD_PLACES,
    WorldFriendsTokenClaimsSchema,
    WorldServerFrameSchema,
    parseWorldClientFrame,
    parseWorldServerFrame,
} from '../src';

/**
 * The Guild channel (doc 102 §4, idea 3): the friends token's `g`, the
 * `friends` frame's `guild` switch, the `guild` line both ways, `guildRe` and
 * `guildAround`.
 */

const NOW = 1_766_000_000;
const claims = {
    aud: WORLD_FRIENDS_TOKEN_AUDIENCE,
    sub: '7',
    fr: ['8'],
    bl: ['10'],
    iat: NOW,
    exp: NOW + WORLD_FRIENDS_TOKEN_TTL_S,
};
const line = (text: string) => ({ k: 't', t: text, seq: 3 });
const quick = { k: 'q', q: 'hello', seq: 1 };
const client = (frame: unknown) => parseWorldClientFrame(JSON.stringify(frame));
const server = (frame: unknown) => parseWorldServerFrame(JSON.stringify(frame));

async function runTests(): Promise<void> {
    await describe('the friends token names the guild', async () => {
        await it('as an id in a string, absent for a player in none', () => {
            assert.deepEqual(WorldFriendsTokenClaimsSchema.parse({ ...claims, g: '12' }), { ...claims, g: '12' });
            assert.deepEqual(WorldFriendsTokenClaimsSchema.parse(claims), claims);
            for (const g of ['', 12, null, 'x'.repeat(33)]) {
                assert.equal(WorldFriendsTokenClaimsSchema.safeParse({ ...claims, g }).success, false, String(g));
            }
        });
    });

    await describe('the friends frame carries the switch', async () => {
        await it('apart from `open`, and may leave it out as an older client does', () => {
            const frame = { t: 'friends', token: 'a.b.c', open: 0 };
            assert.deepEqual(client(frame), frame);
            for (const guild of [0, 1]) assert.deepEqual(client({ ...frame, guild }), { ...frame, guild });
            for (const guild of [2, true, null]) assert.equal(client({ ...frame, guild }), null, String(guild));
        });
    });

    await describe('the guild frames', async () => {
        await it('say Quick Chat or free text to the guild, naming none', () => {
            for (const d of [quick, line('raid tonight?'), line('x'.repeat(WORLD_CHAT_TEXT_MAX_CHARS))]) {
                assert.deepEqual(client({ t: 'guild', d }), { t: 'guild', d });
            }
            // A guild a client names is not kept: the token says which.
            assert.deepEqual(client({ t: 'guild', g: '99', d: quick }), { t: 'guild', d: quick });
            for (const [name, d] of [
                ['an emote', { k: 'e', e: 'wave' }],
                ['an overlong line', line('x'.repeat(WORLD_CHAT_TEXT_MAX_CHARS + 1))],
                ['a line with no text', { k: 't' }],
                ['nothing', undefined],
            ] as const) {
                assert.equal(client({ t: 'guild', d }), null, name);
            }
        });

        await it('reach a guildmate with the sender\'s account id, which a client\'s never carries', () => {
            const heard = { t: 'guild', from: '7', d: line('raid tonight?') };
            assert.deepEqual(server(heard), heard);
            assert.equal(server({ t: 'guild', d: quick }), null);
            assert.deepEqual(client(heard), { t: 'guild', d: heard.d });
        });

        await it('answer a line nobody heard with one reason, and read a newer relay\'s as it', () => {
            const frame = { t: 'guildRe', r: 'unheard' };
            assert.deepEqual(server(frame), frame);
            assert.deepEqual(server({ t: 'guildRe', r: 'muted' }), frame);
            assert.deepEqual(server({ t: 'guildRe' }), frame);
            assert.equal(client(frame), null);
        });
    });

    await describe('guildAround', async () => {
        await it('names each guildmate once, with a word for where', () => {
            const frame = { t: 'guildAround', mates: WORLD_GUILD_PLACES.map((at, i) => ({ id: String(i + 1), at })) };
            assert.deepEqual(server(frame), frame);
            assert.deepEqual(server({ t: 'guildAround', mates: [] }), { t: 'guildAround', mates: [] });
            const twice = { t: 'guildAround', mates: [{ id: '8', at: 'out' }, { id: '8', at: 'town' }] };
            assert.equal(server(twice), null);
            assert.equal(client(frame), null);
        });

        await it('holds two full guilds, and no more', () => {
            assert.equal(WORLD_GUILD_AROUND_MAX, 2 * GUILD_LIMITS.maxMembers);
            const mates = (n: number) => Array.from({ length: n }, (_, i) => ({ id: String(i + 1), at: 'square' }));
            assert.equal(WorldServerFrameSchema.safeParse({ t: 'guildAround', mates: mates(WORLD_GUILD_AROUND_MAX) }).success, true);
            assert.equal(server({ t: 'guildAround', mates: mates(WORLD_GUILD_AROUND_MAX + 1) }), null);
        });

        await it('reads a place this build has no word for as around, and keeps no more than the word', () => {
            assert.deepEqual(server({ t: 'guildAround', mates: [{ id: '8', at: 'boat' }, { id: '9', at: 'out', since: 5 }] }), {
                t: 'guildAround',
                mates: [{ id: '8', at: 'around' }, { id: '9', at: 'out' }],
            });
        });
    });
}

runTests().catch((error: unknown) => {
    console.error(error);
    process.exitCode = 1;
});
