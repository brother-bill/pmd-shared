import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import {
    FriendSchema,
    MyPlayerCardSchema,
    PLAYER_BADGES,
    PLAYER_BADGES_MAX,
    PlayerCardSchema,
    WorldPlayerCardResponseSchema,
    isPlayerBadge,
} from '../src';

/**
 * Badges on the player card (#6137): any well-formed id parses, a client shows
 * only the ids in `PLAYER_BADGES`, and absent means none.
 */

const card = {
    userId: 7,
    teamName: 'Team Ember',
    alias: 'Brave Charizard #4821',
    aliasAvatar: 'charizard',
    leaderSpecies: 'charmander',
    rankTier: 2,
};

async function runTests(): Promise<void> {
    await describe('PLAYER_BADGES', async () => {
        await it('lists the badges a client shows, appended in order', () => {
            // Append only: #6137's, then doc 100 §6's service badges, then doc 87 §10.2's trial badges.
            assert.deepEqual([...PLAYER_BADGES], [
                'sos-rescuer',
                'helper',
                'playtester',
                'rescue-regular',
                'board-regular',
                'raid-veteran',
                'trial-explorer',
                'trial-expert',
                'trial-master',
                'trial-veteran',
            ]);
        });

        await it('isPlayerBadge knows the listed ids and nothing else', () => {
            for (const id of PLAYER_BADGES) assert.equal(isPlayerBadge(id), true, id);
            for (const id of ['first-clear', 'Helper', '', 'helper ']) assert.equal(isPlayerBadge(id), false, id);
        });

        await it('every listed id is a well-formed wire id', () => {
            assert.equal(PlayerCardSchema.safeParse({ ...card, badges: [...PLAYER_BADGES] }).success, true);
        });
    });

    await describe('PlayerCardSchema: badges', async () => {
        await it('keeps a known badge', () => {
            assert.deepEqual(PlayerCardSchema.parse({ ...card, badges: ['sos-rescuer'] }).badges, ['sos-rescuer']);
        });

        await it('keeps an unknown badge, in order, so a later badge never fails an older client', () => {
            const badges = ['helper', 'first-clear-2027', 'playtester'];
            const parsed = PlayerCardSchema.parse({ ...card, badges });
            assert.deepEqual(parsed.badges, badges);
            assert.deepEqual(parsed.badges.filter(isPlayerBadge), ['helper', 'playtester']);
        });

        await it('parses a card without badges, as an older api-time sends it, which means none', () => {
            const parsed = PlayerCardSchema.parse(card);
            assert.equal(parsed.badges, undefined);
            assert.equal('badges' in parsed, false);
        });

        await it('keeps an empty list', () => {
            assert.deepEqual(PlayerCardSchema.parse({ ...card, badges: [] }).badges, []);
        });

        await it(`refuses more than ${PLAYER_BADGES_MAX} badges`, () => {
            const max = Array.from({ length: PLAYER_BADGES_MAX }, (_, i) => `badge-${i}`);
            assert.equal(PlayerCardSchema.safeParse({ ...card, badges: max }).success, true);
            assert.equal(PlayerCardSchema.safeParse({ ...card, badges: [...max, 'one-more'] }).success, false);
        });

        await it('refuses an id over 32 characters', () => {
            const at32 = `a${'b'.repeat(31)}`;
            assert.equal(PlayerCardSchema.safeParse({ ...card, badges: [at32] }).success, true);
            assert.equal(PlayerCardSchema.safeParse({ ...card, badges: [`${at32}c`] }).success, false);
        });

        await it('refuses an id that is not lowercase kebab-case', () => {
            for (const id of ['', 'Helper', '1-helper', '-helper', 'sos_rescuer', 'sos rescuer']) {
                assert.equal(PlayerCardSchema.safeParse({ ...card, badges: [id] }).success, false, JSON.stringify(id));
            }
            assert.equal(PlayerCardSchema.safeParse({ ...card, badges: 'helper' }).success, false);
        });
    });

    await describe('every card surface carries badges', async () => {
        await it('my card, beside helper', () => {
            const mine = MyPlayerCardSchema.parse({ ...card, helper: true, badges: ['helper'] });
            assert.equal(mine.helper, true);
            assert.deepEqual(mine.badges, ['helper']);
        });

        await it('a friend', () => {
            const friend = FriendSchema.parse({ ...card, since: '2026-12-01T00:00:00.000Z', badges: ['playtester'] });
            assert.deepEqual(friend.badges, ['playtester']);
        });

        await it('the world card', () => {
            const { userId: _userId, ...worldCard } = card;
            const stats = { leaderLevel: 36, dungeonsCleared: 12, registered: 48, joinedAt: '2026-01-01T00:00:00.000Z' };
            const response = { card: { ...worldCard, badges: ['sos-rescuer'] }, stats, relation: 'none' };
            assert.deepEqual(WorldPlayerCardResponseSchema.parse(response).card.badges, ['sos-rescuer']);
        });
    });
}

runTests().catch((error: unknown) => {
    console.error(error);
    process.exitCode = 1;
});
