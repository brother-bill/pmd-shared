import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import {
    IQ_SKILLS_OFF_LIMIT,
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
 * A roster entry's move links (pmd-online roster schema v8) and switched-off
 * IQ skills (v15) ride the cloud save. `PmdRosterEntrySchema` is a plain
 * `z.object`, which strips a key it does not declare, so until both were
 * declared every restore came back unlinked with every skill on (player
 * report, 2026-12-24).
 */
const stamp = '2026-12-24T12:00:00.000Z';
/** An entry as saved before the contract carried either field. */
const riolu = {
    id: 'riolu-local', species: 'Riolu', dexNo: 447, level: 20, xp: 900,
    moves: ['Quick Attack', 'Force Palm', 'Endure', 'Counter'], pp: [30, 10, 10, 20],
    heldItem: null, partySlot: 0, isBossRecruit: false, iq: 120, recruitedAt: stamp,
};
const moveLinks = [true, false, true];
const iqSkillsOff = ['Gap Prober', 'Item Catcher'];
const linked = { ...riolu, moveLinks, iqSkillsOff };

function save(entry: Record<string, unknown>) {
    return {
        profile: { id: 'main', teamName: 'Riverbank', money: 0, rankPoints: 0, storyFlags: {}, updatedAt: stamp },
        roster: [entry], bag: [], storage: [], missions: [], savedAt: stamp, schemaVersion: SAVE_SCHEMA_VERSION,
        progress: { id: 'main', highestUnlockedIndex: 1, clearedIds: [], updatedAt: stamp },
    };
}
const accepts = (extra: Record<string, unknown>) => PmdRosterEntrySchema.safeParse({ ...riolu, ...extra }).success;

void describe('roster moveLinks and iqSkillsOff in the save', () => {
    void it('keeps both through PmdSaveBlobSchema.parse, unchanged', () => {
        const parsed = PmdSaveBlobSchema.parse(save(linked)).roster[0];
        assert.deepEqual(parsed, linked);
        const links: boolean[] | undefined = parsed.moveLinks;
        const off: string[] | undefined = parsed.iqSkillsOff;
        assert.deepEqual([links, off], [moveLinks, iqSkillsOff]);
    });

    void it('keeps both across a whole cloud round trip: the PUT, then the JSON a GET returns', () => {
        const sent = PutSaveRequestSchema.parse({ ...save(linked), basedOnRevision: 1 });
        const restored = SaveResponseSchema.parse(
            JSON.parse(JSON.stringify({ savedAt: stamp, schemaVersion: SAVE_SCHEMA_VERSION, blob: sent })),
        ).blob;
        assert.ok(restored);
        assert.deepEqual(restored.roster[0], linked);
    });

    void it('keeps both across the roster rows: a pushed change, then a pulled row', async () => {
        const { changes } = RosterChangesRequestSchema.parse({
            slot: 1, generation: 0, expectedAccountId: 7,
            changes: [{ op: 'upsert', id: linked.id, baseHash: null, entry: linked }],
        });
        assert.ok(changes[0].op === 'upsert');
        assert.deepEqual(changes[0].entry, linked);
        const row = RosterRowSchema.parse(
            JSON.parse(JSON.stringify({ id: linked.id, slot: 1, generation: 0, seq: 1, entry: changes[0].entry })),
        );
        assert.deepEqual(row.entry, linked);
        // A change to either is a change to the row: its hash moves.
        const hash = await rosterEntryHash(changes[0].entry);
        assert.notEqual(await rosterEntryHash({ ...changes[0].entry, moveLinks: [true, true, true] }), hash);
        assert.notEqual(await rosterEntryHash({ ...changes[0].entry, iqSkillsOff: ['Gap Prober'] }), hash);
    });

    void it('leaves a save from before them as it was: no key added, the same hash, the same schema version', async () => {
        const parsed = PmdSaveBlobSchema.parse(save(riolu)).roster[0];
        assert.deepEqual(parsed, riolu);
        assert.equal('moveLinks' in parsed, false);
        assert.equal('iqSkillsOff' in parsed, false);
        // SHA-256 of the entry's canonical JSON, pinned: the hash its stored row already has.
        assert.equal(await rosterEntryHash(parsed), 'b0f288f156a0faf1c94b1f5437fe142989c4e1c0ec22fea658ea22fe925b5222');
        assert.equal(SAVE_SCHEMA_VERSION, 2);
        assert.equal(SUPPORTED_SAVE_SCHEMA_VERSIONS.at(-1), SAVE_SCHEMA_VERSION);
    });

    void it('takes up to three links, one per gap between four moves, and only booleans', () => {
        for (const links of [[], [true], [false, false, false]]) assert.equal(accepts({ moveLinks: links }), true, JSON.stringify(links));
        for (const links of [[true, true, true, true], [1], ['true'], [null], true, null]) {
            assert.equal(accepts({ moveLinks: links }), false, JSON.stringify(links));
        }
    });

    void it('takes a skill name it has never heard of, and bounds the names and the list', () => {
        const names = (n: number) => Array.from({ length: n }, (_, i) => `Skill ${i}`);
        assert.equal(accepts({ iqSkillsOff: [] }), true);
        assert.equal(accepts({ iqSkillsOff: ['A Skill From A Later Client'] }), true);
        assert.equal(accepts({ iqSkillsOff: names(IQ_SKILLS_OFF_LIMIT) }), true);
        assert.equal(accepts({ iqSkillsOff: names(IQ_SKILLS_OFF_LIMIT + 1) }), false);
        assert.equal(accepts({ iqSkillsOff: ['x'.repeat(SAVE_LIMITS.nameMax + 1)] }), false);
        for (const off of [[1], [null], 'Gap Prober', null]) assert.equal(accepts({ iqSkillsOff: off }), false, JSON.stringify(off));
    });
});
