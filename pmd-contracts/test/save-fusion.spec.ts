import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import {
    PmdRosterEntrySchema,
    PmdSaveBlobSchema,
    PutSaveRequestSchema,
    RosterChangesRequestSchema,
    RosterRowSchema,
    SAVE_LIMITS,
    SAVE_SCHEMA_VERSION,
    SUPPORTED_SAVE_SCHEMA_VERSIONS,
    SaveResponseSchema,
    rosterEntryHash,
} from '../src';

/**
 * A fusion (`fusedWith`, pmd-online roster schema v18, doc 113) rides the
 * cloud save and the roster rows. `PmdRosterEntrySchema` is a plain
 * `z.object`, which strips a key it does not declare, and a stripped note
 * separates the two. These are the schemas api-time parses a whole save and a
 * one-Pokémon sync with.
 */
const stamp = '2027-01-01T12:00:00.000Z';
/** An entry as saved before the contract carried the field. */
const kyurem = {
    id: 'kyurem-local', species: 'Kyurem', dexNo: 646, level: 60, xp: 900,
    moves: ['Scary Face', 'Glaciate', 'Dragon Pulse'], pp: [10, 10, 10],
    heldItem: null, partySlot: 0, isBossRecruit: true, recruitedAt: stamp,
};
const zekrom = { ...kyurem, id: 'zekrom-local', species: 'Zekrom', dexNo: 644, moves: ['Fusion Bolt'], pp: [5], partySlot: -1 };
const fused = { ...kyurem, fusedWith: { id: zekrom.id, species: 'Zekrom' } };

function save(roster: Record<string, unknown>[]) {
    return {
        profile: { id: 'main', teamName: 'Riverbank', money: 0, rankPoints: 0, storyFlags: {}, updatedAt: stamp },
        roster, bag: [], storage: [], missions: [], savedAt: stamp, schemaVersion: SAVE_SCHEMA_VERSION,
        progress: { id: 'main', highestUnlockedIndex: 1, clearedIds: [], updatedAt: stamp },
    };
}
const accepts = (fusedWith: unknown) => PmdRosterEntrySchema.safeParse({ ...kyurem, fusedWith }).success;

void describe('a fused Pokémon in the save', () => {
    void it('keeps the note and the partner across a whole cloud round trip: the PUT, then the JSON a GET returns', () => {
        const sent = PutSaveRequestSchema.parse({ ...save([fused, zekrom]), basedOnRevision: 1 });
        const restored = SaveResponseSchema.parse(
            JSON.parse(JSON.stringify({ savedAt: stamp, schemaVersion: SAVE_SCHEMA_VERSION, blob: sent })),
        ).blob;
        assert.ok(restored);
        assert.deepEqual(restored.roster, [fused, zekrom]);
    });

    void it('keeps it across a one-Pokémon sync: a pushed change, then a pulled row', async () => {
        const { changes } = RosterChangesRequestSchema.parse({
            slot: 1, generation: 0, expectedAccountId: 7,
            changes: [{ op: 'upsert', id: fused.id, baseHash: null, entry: fused }],
        });
        assert.ok(changes[0].op === 'upsert');
        assert.deepEqual(changes[0].entry, fused);
        const row = RosterRowSchema.parse(
            JSON.parse(JSON.stringify({ id: fused.id, slot: 1, generation: 0, seq: 1, entry: changes[0].entry })),
        );
        assert.deepEqual(row.entry, fused);
        // Fusing and separating are each a change to the one row.
        assert.notEqual(await rosterEntryHash(changes[0].entry), await rosterEntryHash(PmdRosterEntrySchema.parse(kyurem)));
    });

    void it('leaves a save from before it as it was: no key added, the same hash, the same schema version', async () => {
        const parsed = PmdSaveBlobSchema.parse(save([kyurem])).roster[0];
        assert.deepEqual(parsed, kyurem);
        assert.equal('fusedWith' in parsed, false);
        // SHA-256 of the entry's canonical JSON, pinned: the hash its stored row already has.
        assert.equal(await rosterEntryHash(parsed), 'e9e939af6ad2ff4dcc1b126c1a4d6b273023a2e0eabde4bd0f8ad7d08718325c');
        assert.equal(SAVE_SCHEMA_VERSION, 2);
        assert.equal(SUPPORTED_SAVE_SCHEMA_VERSIONS.at(-1), SAVE_SCHEMA_VERSION);
    });

    void it('is one bounded note, never a list, so the save needs no keeper for it', () => {
        assert.equal(accepts({ id: 'x'.repeat(SAVE_LIMITS.idMax), species: 'x'.repeat(SAVE_LIMITS.nameMax) }), true);
        // A pair only a later client knows is not this contract's to refuse.
        assert.equal(accepts({ id: 'glastrier-local', species: 'Glastrier' }), true);
        for (const note of [
            [fused.fusedWith], {}, { id: 'zekrom-local' }, { species: 'Zekrom' }, { id: '', species: 'Zekrom' }, { id: 'a', species: '' },
            { id: 'x'.repeat(SAVE_LIMITS.idMax + 1), species: 'Zekrom' }, { id: 'a', species: 'x'.repeat(SAVE_LIMITS.nameMax + 1) },
            'zekrom-local', true, null,
        ]) assert.equal(accepts(note), false, JSON.stringify(note));
    });
});
