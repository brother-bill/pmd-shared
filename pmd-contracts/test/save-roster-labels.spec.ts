import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { PmdRosterEntrySchema, PmdSaveBlobSchema, PutSaveRequestSchema, SaveResponseSchema, SAVE_SCHEMA_VERSION } from '../src';

/**
 * A roster entry's nickname (pmd-online roster schema v12) and favorite star
 * (v13) ride the cloud save. `PmdRosterEntrySchema` is a plain `z.object`,
 * which strips a key it does not declare, so until both were declared a push
 * dropped them and a restore arrived with every Pokémon unnamed and unstarred.
 */
const stamp = '2026-12-08T12:00:00.000Z';
const ordinary = {
    id: 'eevee-local', species: 'Eevee', dexNo: 133, level: 5, xp: 0,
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

void describe('roster nickname and favorite in the save blob', () => {
    void it('keeps both through PmdSaveBlobSchema.parse, unchanged', () => {
        const entry = { ...ordinary, nickname: 'Sparky', favorite: true };
        const parsed = PmdSaveBlobSchema.parse(save(entry));
        assert.deepEqual(parsed.roster[0], entry);
        const nickname: string | undefined = parsed.roster[0].nickname;
        const favorite: true | undefined = parsed.roster[0].favorite;
        assert.equal(nickname, 'Sparky');
        assert.equal(favorite, true);
    });

    void it('keeps both across a whole cloud round trip: the PUT, then the JSON a GET returns', () => {
        const entry = { ...ordinary, nickname: 'Sparky', favorite: true };
        const sent = PutSaveRequestSchema.parse(save(entry));
        const restored = SaveResponseSchema.parse(JSON.parse(JSON.stringify({
            savedAt: stamp, schemaVersion: SAVE_SCHEMA_VERSION, blob: sent,
        }))).blob;
        assert.ok(restored);
        assert.deepEqual(restored.roster[0], entry);
    });

    void it('leaves an entry without them without them', () => {
        const parsed = PmdSaveBlobSchema.parse(JSON.parse(JSON.stringify(save(ordinary))));
        assert.deepEqual(parsed.roster[0], ordinary);
        assert.equal(Object.hasOwn(parsed.roster[0], 'nickname'), false);
        assert.equal(Object.hasOwn(parsed.roster[0], 'favorite'), false);
    });

    // Zod counts code points, as the RxDB field's JSON Schema `maxLength` does,
    // so ten emoji pass here even though the client's input stops at five
    // (it counts UTF-16 units): the contract is never the tighter of the two.
    void it('accepts a nickname up to 10 code points, as the client field does', () => {
        for (const nickname of ['B', 'Bulbasaur!', '🌟🌟🌟🌟🌟', '🌟'.repeat(10)]) {
            assert.deepEqual(PmdRosterEntrySchema.parse({ ...ordinary, nickname }), { ...ordinary, nickname });
        }
    });

    void it('refuses an 11-character or non-string nickname', () => {
        for (const nickname of ['Bulbasaur!!', '🌟'.repeat(11), 1, null, true, [], {}]) {
            assert.equal(PmdRosterEntrySchema.safeParse({ ...ordinary, nickname }).success, false);
            assert.equal(PmdSaveBlobSchema.safeParse(save({ ...ordinary, nickname })).success, false);
        }
    });

    void it('refuses a favorite that is anything but true: unstarring deletes the key', () => {
        for (const favorite of [false, 'true', 1, null, {}]) {
            assert.equal(PmdRosterEntrySchema.safeParse({ ...ordinary, favorite }).success, false);
            assert.equal(PmdSaveBlobSchema.safeParse(save({ ...ordinary, favorite })).success, false);
        }
    });
});
