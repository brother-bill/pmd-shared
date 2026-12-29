import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { DEFAULT_TEAM_NAME, MyPlayerCardSchema, PlayerCardSchema } from '../src';

/** Owner 2026-12-29: a name other players are not shown, told to its own player only. */

async function runTests(): Promise<void> {
    await describe('MyPlayerCardSchema: unfitNames', async () => {
        const card = {
            userId: 7,
            teamName: DEFAULT_TEAM_NAME,
            alias: 'Brave Charizard #4821',
            aliasAvatar: 'charizard',
            leaderSpecies: 'charmander',
            rankTier: 2,
        };
        const unfitNames = [{ kind: 'team', name: 'Team Example' }];

        await it('parses a card without it, as an older api-time sends it', () => {
            assert.equal(MyPlayerCardSchema.parse(card).unfitNames, undefined);
        });

        await it('keeps the kind and the name it is about', () => {
            assert.deepEqual(MyPlayerCardSchema.parse({ ...card, unfitNames }).unfitNames, unfitNames);
        });

        await it('costs the list, never the card, when a later kind arrives', () => {
            const parsed = MyPlayerCardSchema.parse({ ...card, unfitNames: [{ kind: 'boat', name: 'x' }] });
            assert.equal(parsed.unfitNames, undefined);
            assert.equal(parsed.alias, card.alias);
        });

        await it('is not on the card other players see', () => {
            assert.equal('unfitNames' in PlayerCardSchema.shape, false);
            assert.equal('unfitNames' in PlayerCardSchema.parse({ ...card, unfitNames }), false);
        });
    });
}

runTests().catch((error: unknown) => {
    console.error(error);
    process.exitCode = 1;
});
