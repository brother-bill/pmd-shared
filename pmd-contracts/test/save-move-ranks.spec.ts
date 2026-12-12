import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import {
    PmdProfileSchema,
    PmdSaveBlobSchema,
    PutSaveRequestSchema,
    SAVE_LIMITS,
    SAVE_SCHEMA_VERSION,
    SaveResponseSchema,
} from '../src';

/**
 * Move ranks (pmd-online doc 87 §5) ride the profile as rank points per move
 * id. `PmdProfileSchema` is a plain `z.object`, which strips a key it does not
 * declare, so an undeclared `moveRanks` would be lost on the first cloud round
 * trip. The cap is rank 5's threshold, 250.
 */
const stamp = '2026-12-12T12:00:00.000Z';
const profile = {
    id: 'main',
    teamName: 'Riverbank',
    money: 0,
    rankPoints: 0,
    storyFlags: {},
    updatedAt: stamp,
};
function save(extra: Record<string, unknown>) {
    return {
        profile: { ...profile, ...extra },
        roster: [],
        bag: [],
        storage: [],
        missions: [],
        savedAt: stamp,
        schemaVersion: SAVE_SCHEMA_VERSION,
        progress: { id: 'main', highestUnlockedIndex: 1, clearedIds: [], updatedAt: stamp },
    };
}
const moveRanks = { thunderbolt: 250, quickattack: 0, tackle: 37 };

void describe('profile moveRanks in the save blob', () => {
    void it('caps points at rank 5 threshold', () => {
        assert.equal(SAVE_LIMITS.moveRankPointsMax, 250);
    });

    void it('keeps them through PmdSaveBlobSchema.parse, unchanged', () => {
        const parsed = PmdSaveBlobSchema.parse(save({ moveRanks }));
        const kept: Record<string, number> | undefined = parsed.profile.moveRanks;
        assert.deepEqual(kept, moveRanks);
    });

    void it('keeps them across a whole cloud round trip: the PUT, then the JSON a GET returns', () => {
        const sent = PutSaveRequestSchema.parse({ ...save({ moveRanks }), basedOnRevision: 1 });
        const restored = SaveResponseSchema.parse(
            JSON.parse(
                JSON.stringify({ savedAt: stamp, schemaVersion: SAVE_SCHEMA_VERSION, blob: sent }),
            ),
        ).blob;
        assert.ok(restored);
        assert.deepEqual(restored.profile.moveRanks, moveRanks);
    });

    void it('leaves a profile without them without them', () => {
        const parsed = PmdSaveBlobSchema.parse(save({}));
        assert.equal(Object.hasOwn(parsed.profile, 'moveRanks'), false);
        assert.deepEqual(PmdProfileSchema.parse({ ...profile, moveRanks: {} }).moveRanks, {});
    });

    void it('refuses points that are negative, fractional, past the cap or not numbers', () => {
        for (const points of [-1, 1.5, 251, '250', null, true, Number.NaN]) {
            assert.equal(
                PmdProfileSchema.safeParse({ ...profile, moveRanks: { thunderbolt: points } })
                    .success,
                false,
                String(points),
            );
        }
    });

    void it('bounds the record in key length and count like every other record', () => {
        const at = (key: string) => ({ ...profile, moveRanks: { [key]: 1 } });
        assert.equal(
            PmdProfileSchema.safeParse(at('m'.repeat(SAVE_LIMITS.recordKeyMax))).success,
            true,
        );
        assert.equal(
            PmdProfileSchema.safeParse(at('m'.repeat(SAVE_LIMITS.recordKeyMax + 1))).success,
            false,
        );
        const many = (n: number) => ({
            ...profile,
            moveRanks: Object.fromEntries(Array.from({ length: n }, (_, i) => [`m${i}`, 1])),
        });
        assert.equal(PmdProfileSchema.safeParse(many(SAVE_LIMITS.recordEntriesMax)).success, true);
        assert.equal(
            PmdProfileSchema.safeParse(many(SAVE_LIMITS.recordEntriesMax + 1)).success,
            false,
        );
    });
});
