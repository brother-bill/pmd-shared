import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { PmdRosterEntrySchema, PmdSaveBlobSchema, PutSaveRequestSchema, SaveResponseSchema, SAVE_SCHEMA_VERSION } from '../src';

/**
 * A roster entry's look (pmd-online roster schema v16): alt n of
 * SpriteCollab's alternate colors for its species, picked at Chansey, rides
 * the cloud save. `PmdRosterEntrySchema` is a plain `z.object`, which strips
 * a key it does not declare, so an undeclared `look` came back from a restore
 * as the usual colors. Absent means the usual colors, and the bound is the
 * client's RxDB field's: an integer from 1 to 9.
 */
const stamp = '2026-12-21T12:00:00.000Z';
const bulbasaur = {
    id: 'bulb-local', species: 'Bulbasaur', dexNo: 1, level: 5, xp: 0,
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

void describe('roster look in the save blob', () => {
    void it('keeps it through PmdSaveBlobSchema.parse, unchanged', () => {
        const entry = { ...bulbasaur, look: 1 };
        const parsed = PmdSaveBlobSchema.parse(save(entry));
        assert.deepEqual(parsed.roster[0], entry);
        const look: number | undefined = parsed.roster[0].look;
        assert.equal(look, 1);
    });

    void it('keeps it across a whole cloud round trip: the PUT, then the JSON a GET returns', () => {
        const entry = { ...bulbasaur, shiny: true, look: 2 };
        const sent = PutSaveRequestSchema.parse(save(entry));
        const restored = SaveResponseSchema.parse(
            JSON.parse(JSON.stringify({ savedAt: stamp, schemaVersion: SAVE_SCHEMA_VERSION, blob: sent })),
        ).blob;
        assert.ok(restored);
        assert.equal(restored.roster[0].look, 2);
        assert.equal(restored.roster[0].shiny, true);
    });

    void it('accepts both ends of the range, 1 and 9', () => {
        for (const look of [1, 9]) {
            assert.equal(PmdRosterEntrySchema.parse({ ...bulbasaur, look }).look, look);
        }
    });

    void it('refuses 0, values above 9, negatives, fractions and non-numbers', () => {
        for (const look of [0, 10, -1, 1.5, Number.NaN, Infinity, '1', null, true]) {
            assert.equal(
                PmdRosterEntrySchema.safeParse({ ...bulbasaur, look }).success,
                false,
                `look ${String(look)} should be refused`,
            );
        }
    });

    void it('still parses an entry without one, and adds no key', () => {
        const parsed = PmdSaveBlobSchema.parse(save(bulbasaur));
        assert.equal('look' in parsed.roster[0], false);
        assert.deepEqual(parsed.roster[0], bulbasaur);
    });
});
