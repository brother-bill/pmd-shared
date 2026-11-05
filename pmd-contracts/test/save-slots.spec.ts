import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import {
    MintPartnerRequestSchema,
    MintStarterRequestSchema,
    PmdSaveBlobSchema,
    PutSaveRequestSchema,
    SAVE_SCHEMA_VERSION,
    SaveResponseSchema,
    UnlockPrereqSnapshotSchema,
    parkedRosterIds,
    parkedSaveSlots,
    parseSaveSlot,
    saveSlotOf,
    saveSlotView,
    slotOriginKey,
} from '../src';

const stamp = '2026-11-03T12:00:00.000Z';
function save(team: string, extra: Record<string, unknown> = {}, roster: unknown[] = []) {
    return {
        profile: { id: 'main', teamName: team, money: 0, rankPoints: 0, storyFlags: {}, updatedAt: stamp },
        roster, bag: [], storage: [], missions: [], savedAt: stamp, schemaVersion: SAVE_SCHEMA_VERSION,
        progress: { id: 'main', highestUnlockedIndex: 1, clearedIds: [], updatedAt: stamp },
        ...extra,
    };
}
const mon = (id: string) => ({
    id, species: 'Riolu', dexNo: 447, level: 5, xp: 0, moves: [], heldItem: null,
    partySlot: -1, isBossRecruit: false, recruitedAt: stamp,
});

void describe('save slots: the schema', () => {
    void it('keeps slot and the opaque parked slots through a parse', () => {
        const parked = { '1': save('First', {}, [mon('a')]) };
        const parsed = PmdSaveBlobSchema.parse(save('Second', { slot: 2, slots: parked }));
        assert.equal(parsed.slot, 2);
        assert.deepEqual(parsed.slots, parked);
    });

    void it('leaves a slotless save exactly as it was (absent stays absent)', () => {
        const parsed = PmdSaveBlobSchema.parse(save('Only'));
        assert.equal(Object.hasOwn(parsed, 'slot'), false);
        assert.equal(Object.hasOwn(parsed, 'slots'), false);
    });

    void it('refuses a slot that does not exist', () => {
        assert.equal(PmdSaveBlobSchema.safeParse(save('Bad', { slot: 3 })).success, false);
        assert.equal(PutSaveRequestSchema.safeParse(save('Bad', { slot: 0 })).success, false);
    });

    void it('carries slot on the response, mints and ledger snapshots, and strips nothing else', () => {
        assert.equal(SaveResponseSchema.parse({ savedAt: null, schemaVersion: null, blob: null, slot: 2 }).slot, 2);
        // An old server's answer simply has none: that is the "no slots here" signal.
        assert.equal(SaveResponseSchema.parse({ savedAt: null, schemaVersion: null, blob: null }).slot, undefined);
        assert.equal(MintStarterRequestSchema.parse({ nature: 'Hardy', species: 'Charmander', slot: 2 }).slot, 2);
        assert.equal(MintPartnerRequestSchema.parse({ species: 'Pikachu' }).slot, undefined);
        assert.equal(UnlockPrereqSnapshotSchema.parse({ slot: 2 }).slot, 2);
    });
});

void describe('save slots: reading and parking', () => {
    void it('parses a slot id from a query string, a number or nothing', () => {
        assert.equal(parseSaveSlot('2'), 2);
        assert.equal(parseSaveSlot(1), 1);
        assert.equal(parseSaveSlot('3'), null);
        assert.equal(parseSaveSlot(''), null);
        assert.equal(parseSaveSlot(undefined), null);
        assert.equal(saveSlotOf({}), 1);
        assert.equal(saveSlotOf({ slot: 2 }), 2);
        assert.equal(saveSlotOf({ slot: 'nonsense' }), 1);
    });

    void it('views each slot out of one stored blob, never with the parked copies', () => {
        const first = save('First');
        const stored = { ...save('Second', { slot: 2 }), slots: { '1': first } };
        assert.deepEqual(saveSlotView(stored, 1), first);
        const second = saveSlotView(stored, 2);
        assert.ok(second);
        assert.equal(second['slot'], 2);
        assert.equal(Object.hasOwn(second, 'slots'), false);
        assert.equal(saveSlotView(save('Only'), 2), null);
        assert.equal(saveSlotView({}, 1), null, 'an admin reset is no save in any slot');
        assert.equal(saveSlotView(null, 1), null);
    });

    void it('parks the previous top level when the slot changes, and unparks the incoming one', () => {
        const first = save('First');
        const parked = parkedSaveSlots(first, 2);
        assert.deepEqual(parked, { '1': first });

        const stored = { ...save('Second', { slot: 2 }), slots: parked };
        const back = parkedSaveSlots(stored, 1);
        assert.deepEqual(Object.keys(back), ['2']);
        assert.equal(Object.hasOwn(back['2'] as object, 'slots'), false, 'a parked slot never nests');

        assert.deepEqual(parkedSaveSlots(first, 1), {}, 'same slot again parks nothing');
        assert.deepEqual(parkedSaveSlots({}, 2), {}, 'a reset parks nothing');
        assert.deepEqual(parkedSaveSlots(null, 2), {});
    });

    void it('lists the parked rosters, ignoring anything malformed', () => {
        const ids = parkedRosterIds({ '1': save('First', {}, [mon('a'), mon('b'), { nope: 1 }]), '2': 'junk' });
        assert.deepEqual([...ids].sort(), ['a', 'b']);
    });

    void it('keeps slot 1 mint keys as they were and prefixes another slot', () => {
        assert.equal(slotOriginKey('partner'), 'partner');
        assert.equal(slotOriginKey('Hardy', 1), 'Hardy');
        assert.equal(slotOriginKey('partner', 2), 'slot2:partner');
        assert.equal(slotOriginKey('Hardy', 2), 'slot2:Hardy');
    });
});
