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

void describe('wild recruit acquisition key', () => {
    const key = '9e8d7c6b-5a49-4382-a170-6f5e4d3c2b1a';
    const roundTrip = (entry: Record<string, unknown>) => {
        const sent = PutSaveRequestSchema.parse(save(entry));
        const restored = SaveResponseSchema.parse(JSON.parse(JSON.stringify({
            savedAt: stamp, schemaVersion: SAVE_SCHEMA_VERSION, blob: sent,
        }))).blob;
        assert.ok(restored);
        return restored.roster[0];
    };

    void it('keeps a granted acquisitionKey across a cloud round-trip, without granting a seal', () => {
        const entry = { ...ordinary, id: key, origin: 'wild', acquisitionKey: key, gender: 'F' };
        const restored = roundTrip(entry);
        assert.deepEqual(restored, entry);
        const granted: string | undefined = restored.acquisitionKey;
        assert.equal(granted, key);
        assert.equal(Object.hasOwn(restored, 'registered'), false);
        assert.equal(SAVE_SCHEMA_VERSION, 2);
    });

    void it('leaves acquisitionKey absent on every historical entry shape', () => {
        const historical = [
            ordinary,
            { ...ordinary, origin: 'wild' },
            { ...ordinary, id: uuid, origin: 'vault', registered: false },
            { ...ordinary, id: uuid, origin: 'vault', vaultId: uuid, registered: false },
            { ...ordinary, id: uuid, origin: 'quiz', registered: true, registeredAt: stamp },
        ];
        for (const entry of historical) {
            const restored = roundTrip(entry);
            assert.deepEqual(restored, entry);
            assert.equal(Object.hasOwn(restored, 'acquisitionKey'), false);
            assert.equal(Object.hasOwn(PmdRosterEntrySchema.parse(entry), 'acquisitionKey'), false);
        }
    });

    void it('refuses an acquisitionKey that is not a uuid', () => {
        for (const acquisitionKey of ['', 'pikachu-local', `${key}0`, key.replace(/-/g, ''), 1, null, false, {}]) {
            assert.equal(PmdRosterEntrySchema.safeParse({ ...ordinary, acquisitionKey }).success, false);
            assert.equal(PmdSaveBlobSchema.safeParse(save({ ...ordinary, acquisitionKey })).success, false);
        }
    });
});
