import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { PmdRosterEntrySchema, PmdSaveBlobSchema, PutSaveRequestSchema, SaveResponseSchema, SAVE_SCHEMA_VERSION } from '../src';

const uuid = '3a7138f8-192c-4a0a-9cb4-81998e96ad2c';
const stamp = '2026-10-14T12:00:00.000Z';
const ordinary = {
    id: 'pikachu-local', species: 'Pikachu', dexNo: 25, level: 5, xp: 0,
    moves: ['Thunder Shock'], heldItem: null, partySlot: -1, isBossRecruit: false,
    recruitedAt: stamp,
};
function save(entry: Record<string, unknown>) {
    return {
        profile: { id: 'main', teamName: 'Riverbank', money: 0, rankPoints: 0, storyFlags: {}, updatedAt: stamp },
        roster: [entry], bag: [], storage: [], missions: [], savedAt: stamp, schemaVersion: SAVE_SCHEMA_VERSION,
        progress: { id: 'main', highestUnlockedIndex: 1, clearedIds: [], updatedAt: stamp },
    };
}

void describe('vault withdrawal save history', () => {
    void it('retains canonical UUID/origin/vault history across actual parsed cloud JSON without granting a seal', () => {
        const entry = { ...ordinary, id: uuid, origin: 'vault', vaultId: uuid, registered: false };
        const sent = PutSaveRequestSchema.parse(save(entry));
        const restored = SaveResponseSchema.parse(JSON.parse(JSON.stringify({
            savedAt: stamp, schemaVersion: SAVE_SCHEMA_VERSION, blob: sent,
        }))).blob;
        assert.ok(restored);
        assert.deepEqual(restored.roster[0], entry);
        const history: string | undefined = restored.roster[0].vaultId;
        assert.equal(history, uuid);
        assert.equal(restored.roster[0].registered, false);
        assert.equal(Object.hasOwn(restored.roster[0], 'registeredAt'), false);
        assert.equal(SAVE_SCHEMA_VERSION, 2);
    });

    void it('preserves absence for old vault and ordinary local saves', () => {
        for (const entry of [ordinary, { ...ordinary, id: uuid, origin: 'vault', registered: false }]) {
            const restored = PmdSaveBlobSchema.parse(JSON.parse(JSON.stringify(save(entry))));
            assert.deepEqual(restored.roster[0], entry);
            assert.equal(Object.hasOwn(restored.roster[0], 'vaultId'), false);
            assert.equal(Object.hasOwn(restored.roster[0], 'registeredAt'), false);
        }
    });

    void it('keeps supplied history as data even on an ordinary local entry, without inferring registration', () => {
        const parsed = PmdRosterEntrySchema.parse({ ...ordinary, origin: 'wild', vaultId: 'withdrawal-history-only' });
        assert.deepEqual(parsed, { ...ordinary, origin: 'wild', vaultId: 'withdrawal-history-only' });
        assert.equal(Object.hasOwn(parsed, 'registered'), false);
        assert.equal(Object.hasOwn(parsed, 'registeredAt'), false);
    });

    void it('accepts the exact 64-character bound and rejects empty, overlong and non-string history', () => {
        const value = 'v'.repeat(64);
        assert.deepEqual(PmdRosterEntrySchema.parse({ ...ordinary, vaultId: value }), { ...ordinary, vaultId: value });
        for (const vaultId of ['', 'v'.repeat(65), 1, null, false, [], {}]) {
            assert.equal(PmdRosterEntrySchema.safeParse({ ...ordinary, vaultId }).success, false);
            assert.equal(PmdSaveBlobSchema.safeParse(save({ ...ordinary, vaultId })).success, false);
        }
    });
});
