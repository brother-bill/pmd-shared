import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import {
    SAVE_ERRORS,
    SAVE_SCHEMA_VERSION,
    SAVE_STARTING_GRANT,
    SaveFreshOverProgressResponseSchema,
    hasRealSaveProgress,
    saveProgressSummary,
} from '../src';

const stamp = '2026-12-04T12:00:00.000Z';
const mon = (id: string) => ({
    id, species: 'Riolu', dexNo: 447, level: 5, xp: 0, moves: [], heldItem: null,
    partySlot: -1, isBossRecruit: false, recruitedAt: stamp,
});

/** A brand-new game with its tutorial settled: hero, partner, the rescue's 300 Poké. */
function freshGame(overrides: { profile?: Record<string, unknown>; progress?: Record<string, unknown>; roster?: unknown[] } = {}) {
    return {
        profile: {
            id: 'main', teamName: 'Team', money: 300, rankPoints: 20, storyFlags: {}, updatedAt: stamp,
            story: { beats: { 'spine.act1.awakening': true, 'spine.act1.tutorial': true }, choices: {}, witnessed: {} },
            ...overrides.profile,
        },
        roster: overrides.roster ?? [mon('hero'), mon('partner')],
        bag: [], storage: [], missions: [], savedAt: stamp, schemaVersion: SAVE_SCHEMA_VERSION,
        progress: { id: 'main', highestUnlockedIndex: 1, clearedIds: [], updatedAt: stamp, ...overrides.progress },
    };
}

void describe('hasRealSaveProgress', () => {
    void it('reads a fresh game, tutorial settled, as no progress', () => {
        assert.equal(hasRealSaveProgress(freshGame()), false);
        assert.deepEqual(saveProgressSummary(freshGame()), {
            storyBeats: 0, clearedDungeons: 0, rosterSize: 2, money: 300, bankMoney: 0,
        });
    });

    void it('reads the #5525 save (33 Pokémon, bank 3,471, dungeons cleared) as progress', () => {
        const played = freshGame({
            profile: { money: 120, bankMoney: 3471 },
            progress: { clearedIds: ['tiny-woods', 'thunderwave-cave'] },
            roster: Array.from({ length: 33 }, (_, i) => mon(`m${i}`)),
        });
        assert.equal(hasRealSaveProgress(played), true);
    });

    void it('counts any one signal on its own', () => {
        assert.equal(hasRealSaveProgress(freshGame({ progress: { clearedIds: ['tiny-woods'] } })), true);
        assert.equal(hasRealSaveProgress(freshGame({ roster: [mon('a'), mon('b'), mon('c')] })), true);
        assert.equal(hasRealSaveProgress(freshGame({ profile: { money: 301 } })), true);
        assert.equal(hasRealSaveProgress(freshGame({ profile: { money: 0, bankMoney: 301 } })), true);
        assert.equal(hasRealSaveProgress(freshGame({ profile: { money: 200, bankMoney: 101 } })), true);
        const beats = { 'spine.act1.awakening': true, 'spine.act1.tutorial': true, 'spine.act1.bidoof': true };
        assert.equal(hasRealSaveProgress(freshGame({ profile: { story: { beats, choices: {}, witnessed: {} } } })), true);
        const square = { 'spine.square.charter': true };
        assert.equal(hasRealSaveProgress(freshGame({ profile: { story: { beats: square, choices: {}, witnessed: {} } } })), true);
    });

    void it('holds the starting grant itself as no progress, one above it as progress', () => {
        assert.equal(hasRealSaveProgress(freshGame({ profile: { money: SAVE_STARTING_GRANT.money } })), false);
        assert.equal(hasRealSaveProgress(freshGame({ profile: { money: 0, bankMoney: SAVE_STARTING_GRANT.money } })), false);
        assert.equal(hasRealSaveProgress(freshGame({ roster: [mon('hero')] })), false);
    });

    void it('ignores tutorial beats, beats not done, and beats outside the campaigns', () => {
        const beats = {
            'spine.act1.awakening': true,
            'spine.act1.tutorial': true,
            'spine.act1.bidoof': false,
            'spine.restaurant.intro': true,
            'spine.home.deed.1': true,
        };
        assert.equal(hasRealSaveProgress(freshGame({ profile: { story: { beats, choices: {}, witnessed: {} } } })), false);
    });

    void it('reads nothing, a reset and garbage as no progress, without throwing', () => {
        for (const blob of [null, undefined, {}, [], 'save', 42, { profile: 'x', roster: 'y', progress: [] }]) {
            assert.equal(hasRealSaveProgress(blob), false, JSON.stringify(blob));
        }
        assert.deepEqual(
            saveProgressSummary({ profile: { money: -5, bankMoney: Number.NaN, story: { beats: [] } }, progress: { clearedIds: {} } }),
            { storyBeats: 0, clearedDungeons: 0, rosterSize: 0, money: 0, bankMoney: 0 },
        );
    });
});

void describe('SaveFreshOverProgressResponseSchema', () => {
    void it('parses the 409 api-time answers: the stored slot beside both summaries', () => {
        const stored = freshGame({ progress: { clearedIds: ['tiny-woods'] } });
        const body = {
            code: SAVE_ERRORS.freshOverProgress,
            message: 'nothing was written',
            savedAt: stamp,
            schemaVersion: SAVE_SCHEMA_VERSION,
            blob: stored,
            revision: 4,
            slotRevision: 0,
            slot: 1,
            accountId: 7,
            storedProgress: saveProgressSummary(stored),
            incomingProgress: saveProgressSummary(freshGame()),
        };
        const parsed = SaveFreshOverProgressResponseSchema.parse(body);
        assert.equal(parsed.code, 'save.freshOverProgress');
        assert.equal(parsed.storedProgress.clearedDungeons, 1);
        assert.equal(parsed.incomingProgress.clearedDungeons, 0);
        assert.equal(SaveFreshOverProgressResponseSchema.safeParse({ ...body, code: SAVE_ERRORS.superseded }).success, false);
    });

    void it('is a new code, shared with no other save error', () => {
        const codes = Object.values(SAVE_ERRORS);
        assert.equal(codes.filter(code => code === SAVE_ERRORS.freshOverProgress).length, 1);
    });
});
