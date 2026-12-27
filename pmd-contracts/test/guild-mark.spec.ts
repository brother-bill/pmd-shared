import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import {
    GUILD_EMBLEM_COLORS,
    GUILD_EMBLEM_SHAPES,
    GUILD_EMBLEM_SYMBOLS,
    GUILD_LIMITS,
    GuildMarkSchema,
    GuildMembershipSchema,
    GuildSummarySchema,
    PlayerCardSchema,
    SetGuildMarkRequestSchema,
    WORLD_GUILD_MARK_KEY,
    WORLD_GUILD_MARK_TOKEN_AUDIENCE,
    WORLD_GUILD_MARK_TOKEN_TTL_S,
    WORLD_PRESENCE_KEYS,
    WorldGuildMarkTokenClaimsSchema,
    WorldPlayerCardResponseSchema,
    WorldTicketClaimsSchema,
    decodeTownGuildMark,
    encodeTownGuildMark,
    isWorldPresenceValue,
    pmdGuilds,
} from '../src';

/** The guild a member wears (doc 102 §4, idea 5): on the player card, in the world ticket and in presence. */

const NOW = 1_766_000_000;
const mark = {
    id: 12,
    name: 'Lamp Bearers',
    tag: 'LAMP',
    emblem: { shape: 'shield', symbol: 'beacon', primary: 'gold', secondary: 'navy' },
} as const;
const town = '12:LAMP:shield:beacon:gold:navy';
const card = {
    userId: 7,
    teamName: 'Team Comet',
    alias: 'Brave Charizard #4821',
    aliasAvatar: 'Charizard',
    leaderSpecies: 'Pikachu',
    rankTier: 3,
};
const ticket = { sub: '7', alias: card.alias, aud: 'pmd-world', iat: NOW, exp: NOW + 60, jti: 'ticket-0001' };

async function runTests(): Promise<void> {
    await describe('the guild on a player card', async () => {
        await it('is optional, and has a guild summary\'s own fields', () => {
            assert.deepEqual(PlayerCardSchema.parse({ ...card, guild: mark }).guild, mark);
            assert.equal('guild' in PlayerCardSchema.parse(card), false);
            for (const key of Object.keys(GuildMarkSchema.shape)) assert.ok(key in GuildSummarySchema.shape, key);
        });

        await it('reaches a world card', () => {
            const { userId: _userId, ...worldCard } = card;
            const response = {
                card: { ...worldCard, guild: mark },
                stats: { leaderLevel: null, dungeonsCleared: null, registered: null, joinedAt: null },
                relation: 'none',
            };
            assert.deepEqual(WorldPlayerCardResponseSchema.parse(response).card.guild, mark);
        });

        await it('costs the mark, never the card, when this build cannot read it', () => {
            const newer = { ...mark, emblem: { ...mark.emblem, symbol: 'a-later-symbol' } };
            const parsed = PlayerCardSchema.parse({ ...card, guild: newer });
            assert.equal(parsed.guild, undefined);
            assert.equal(parsed.alias, card.alias);
        });
    });

    await describe('the town mark', async () => {
        await it('is one string, back and forth, for every emblem part', () => {
            assert.equal(encodeTownGuildMark(mark), town);
            const { name: _name, ...worn } = mark;
            assert.deepEqual(decodeTownGuildMark(town), worn);
            for (const shape of GUILD_EMBLEM_SHAPES)
                for (const symbol of GUILD_EMBLEM_SYMBOLS)
                    for (const color of GUILD_EMBLEM_COLORS) {
                        const each = { id: 2_147_483_647, tag: 'ab', emblem: { shape, symbol, primary: color, secondary: color } };
                        const raw = encodeTownGuildMark(each);
                        assert.equal(isWorldPresenceValue('gm', raw), true, raw);
                        assert.deepEqual(decodeTownGuildMark(raw), each);
                    }
        });

        await it('is a presence value in that shape or empty, and nothing that reads as a message', () => {
            assert.equal(WORLD_GUILD_MARK_KEY, 'gm');
            assert.ok((WORLD_PRESENCE_KEYS as readonly string[]).includes(WORLD_GUILD_MARK_KEY));
            assert.equal(isWorldPresenceValue('gm', ''), true);
            // A part added after a relay was deployed still passes it.
            assert.equal(isWorldPresenceValue('gm', '12:LAMP:shield:a-later-one:gold:navy'), true);
            const refused = [
                0,
                null,
                'hello there',
                '0:LAMP:shield:beacon:gold:navy',
                '12:L:shield:beacon:gold:navy',
                `12:${'L'.repeat(GUILD_LIMITS.tagMaxChars + 1)}:shield:beacon:gold:navy`,
                '12:LAMP:shield:beacon:gold',
                `${town}:extra`,
                `${town}\n`,
            ];
            for (const value of refused) assert.equal(isWorldPresenceValue('gm', value), false, String(value));
        });

        await it('decodes to none for no mark and for a part this build does not know', () => {
            for (const raw of ['', 'nonsense', '12:LAMP:shield:a-later-one:gold:navy', '9999999999:LAMP:shield:beacon:gold:navy'])
                assert.equal(decodeTownGuildMark(raw), null, raw);
        });
    });

    await describe('the ticket\'s claim', async () => {
        await it('is optional and holds the town mark', () => {
            assert.equal(WorldTicketClaimsSchema.parse({ ...ticket, gm: town }).gm, town);
            assert.equal('gm' in WorldTicketClaimsSchema.parse(ticket), false);
            assert.equal(WorldTicketClaimsSchema.safeParse({ ...ticket, gm: 'hello there' }).success, false);
        });
    });

    await describe('the guild mark token', async () => {
        const claims = {
            aud: WORLD_GUILD_MARK_TOKEN_AUDIENCE,
            g: '12',
            gm: town,
            iat: NOW,
            exp: NOW + WORLD_GUILD_MARK_TOKEN_TTL_S,
        };
        const reads = (value: unknown) => WorldGuildMarkTokenClaimsSchema.safeParse(value).success;

        await it('names a guild and its mark, or none once it is gone', () => {
            assert.equal(reads(claims), true);
            assert.equal(reads({ ...claims, gm: '' }), true);
        });

        await it('is refused for another guild\'s mark, another audience and a longer life', () => {
            assert.equal(reads({ ...claims, g: '1' }), false);
            assert.equal(reads({ ...claims, aud: 'pmd-world' }), false);
            assert.equal(reads({ ...claims, exp: claims.exp + 1 }), false);
            assert.equal(reads({ ...claims, exp: NOW }), false);
        });
    });

    await describe('the member\'s switch', async () => {
        await it('is optional on their membership, and a boolean to set', () => {
            assert.equal(GuildMembershipSchema.shape.markShown.safeParse(undefined).success, true);
            assert.equal(GuildMembershipSchema.shape.markShown.safeParse(false).success, true);
            assert.deepEqual(SetGuildMarkRequestSchema.parse({ shown: false }), { shown: false });
            assert.equal(SetGuildMarkRequestSchema.safeParse({}).success, false);
        });

        await it('has its own route', () => {
            assert.equal(`${pmdGuilds.pmdSetGuildMark.method} ${pmdGuilds.pmdSetGuildMark.path}`, 'put /pmd/guilds/mine/mark');
            assert.deepEqual(Object.keys(pmdGuilds.pmdSetGuildMark.responses), ['204', '400', '401', '404', '429']);
        });
    });
}

runTests().catch((error: unknown) => {
    console.error(error);
    process.exitCode = 1;
});
