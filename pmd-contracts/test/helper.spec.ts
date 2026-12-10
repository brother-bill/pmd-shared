import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { MyPlayerCardSchema, PlayerCardSchema, WorldTicketClaimsSchema, pmdHome } from '../src';

/** Owner 2026-12-08: the owner-granted Helper flag on my card and the world ticket. */

async function runTests(): Promise<void> {
    await describe('MyPlayerCardSchema: helper', async () => {
        const card = {
            userId: 7,
            teamName: 'Team Ember',
            alias: 'Brave Charizard #4821',
            aliasAvatar: 'charizard',
            leaderSpecies: 'charmander',
            rankTier: 2,
        };

        await it('parses a card without helper, as an older api-time sends it', () => {
            assert.equal(MyPlayerCardSchema.parse(card).helper, undefined);
        });

        await it('keeps helper true and false', () => {
            assert.equal(MyPlayerCardSchema.parse({ ...card, helper: true }).helper, true);
            assert.equal(MyPlayerCardSchema.parse({ ...card, helper: false }).helper, false);
        });

        await it('refuses a helper that is not a boolean', () => {
            assert.equal(MyPlayerCardSchema.safeParse({ ...card, helper: 1 }).success, false);
        });

        await it('is not on the shared player card, which other players see', () => {
            assert.equal('helper' in PlayerCardSchema.shape, false);
            assert.equal('helper' in PlayerCardSchema.parse({ ...card, helper: true }), false);
        });

        await it('is the body of GET /pmd/players/me', () => {
            assert.equal(pmdHome.pmdGetMyPlayerCard.responses[200].body, MyPlayerCardSchema);
        });
    });

    await describe('world ticket claims: helper', async () => {
        const claims = {
            sub: 'account-1',
            alias: 'Brave Pichu',
            aud: 'pmd-world',
            iat: 1_700_000_000,
            exp: 1_700_000_060,
            jti: 'abcdefgh1234',
        };

        await it('parses a ticket without helper, as older api-times mint', () => {
            assert.equal(WorldTicketClaimsSchema.parse(claims).helper, undefined);
        });

        await it('parses a ticket with helper: 1, and keeps it', () => {
            assert.equal(WorldTicketClaimsSchema.parse({ ...claims, helper: 1 }).helper, 1);
        });

        await it('refuses any other helper value', () => {
            for (const helper of [0, 2, true, '1']) {
                assert.equal(WorldTicketClaimsSchema.safeParse({ ...claims, helper }).success, false, String(helper));
            }
        });
    });
}

runTests().catch((error: unknown) => {
    console.error(error);
    process.exitCode = 1;
});
