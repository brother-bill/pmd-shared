import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { PmdRosterEntrySchema, PmdSaveBlobSchema, PutSaveRequestSchema, SaveResponseSchema, SAVE_SCHEMA_VERSION } from '../src';

/**
 * A Spinda's spot seed (pmd-online roster schema v17, doc 94 §7) rides the
 * cloud save. `PmdRosterEntrySchema` is a plain `z.object`, which strips a key
 * it does not declare, so an undeclared `spotSeed` would come back from a
 * restore as a different pattern. Absent means "derive it from the id", `0`
 * means SpriteCollab's own pattern on purpose (doc 94 §7, amended), and any
 * other seed is an unsigned 32-bit integer.
 */
const stamp = '2026-12-21T12:00:00.000Z';
const spinda = {
    id: 'spinda-local', species: 'Spinda', dexNo: 327, level: 5, xp: 0,
    moves: ['Tackle'], heldItem: null, partySlot: 0, isBossRecruit: false,
    recruitedAt: stamp,
};
function save(entry: Record<string, unknown>) {
    return {
        profile: { id: 'main', teamName: 'Riverbank', money: 0, rankPoints: 0, storyFlags: {}, updatedAt: stamp },
        roster: [entry], bag: [], storage: [], missions: [], savedAt: stamp, schemaVersion: SAVE_SCHEMA_VERSION,
        progress: { id: 'main', highestUnlockedIndex: 1, clearedIds: [], updatedAt: stamp },
    };
}

void describe('roster spotSeed in the save blob', () => {
    void it('keeps it through PmdSaveBlobSchema.parse, unchanged', () => {
        const entry = { ...spinda, spotSeed: 0x9e3779b9 };
        const parsed = PmdSaveBlobSchema.parse(save(entry));
        assert.deepEqual(parsed.roster[0], entry);
        const seed: number | undefined = parsed.roster[0].spotSeed;
        assert.equal(seed, 0x9e3779b9);
    });

    void it('keeps it across a whole cloud round trip: the PUT, then the JSON a GET returns', () => {
        const entry = { ...spinda, spotSeed: 12345 };
        const sent = PutSaveRequestSchema.parse(save(entry));
        const restored = SaveResponseSchema.parse(
            JSON.parse(JSON.stringify({ savedAt: stamp, schemaVersion: SAVE_SCHEMA_VERSION, blob: sent })),
        ).blob;
        assert.ok(restored);
        assert.equal(restored.roster[0].spotSeed, 12345);
    });

    void it('accepts both ends of the seed range, 1 and 0xFFFFFFFF', () => {
        for (const spotSeed of [1, 0xffffffff]) {
            assert.equal(PmdRosterEntrySchema.parse({ ...spinda, spotSeed }).spotSeed, spotSeed);
        }
    });

    void it('keeps 0, the stock pattern chosen on purpose, rather than refusing the save', () => {
        const parsed = PmdSaveBlobSchema.parse(save({ ...spinda, spotSeed: 0 }));
        assert.equal(parsed.roster[0].spotSeed, 0);
    });

    void it('refuses negatives, fractions, values above 0xFFFFFFFF and non-numbers', () => {
        for (const spotSeed of [-1, -0x80000000, 1.5, 0.25, 0x100000000, Number.NaN, Infinity, '7', null]) {
            assert.equal(
                PmdRosterEntrySchema.safeParse({ ...spinda, spotSeed }).success,
                false,
                `spotSeed ${String(spotSeed)} should be refused`,
            );
        }
    });

    void it('still parses an entry without one, and adds no key', () => {
        const parsed = PmdSaveBlobSchema.parse(save(spinda));
        assert.equal('spotSeed' in parsed.roster[0], false);
        assert.deepEqual(parsed.roster[0], spinda);
    });
});
