import { randomUUID } from 'node:crypto';
import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import {
    ACQUISITION_CATALOG_VERSION,
    ClearSuspendedRunResponseSchema,
    OpenAcquisitionRunRequestSchema,
    PutSaveRequestSchema,
    RUN_ENTRY_KINDS,
    RUN_LOADOUT_LIMITS,
    RunEntryKindSchema,
    RunLoadoutSchema,
    SAVE_LIMITS,
    SaveResponseSchema,
    SuspendedRunRecordSchema,
    SuspendedRunStateSchema,
    pmdRoutes,
    pmdSave,
} from '../src';

const runRequest = { protocolVersion: 1, catalogVersion: ACQUISITION_CATALOG_VERSION, dungeonId: 'sky-tower' };
const bag = [
    { itemId: 'oran_berry', qty: 99 },
    { itemId: 'oran_berry', qty: 4 },
    { itemId: 'power_band', qty: 1 },
];
const suspended = {
    dungeonId: 'sky-tower',
    floor: 12,
    belly: 64.5,
    loot: [{ itemId: 'gravelerock', qty: 9 }],
    bag,
    runKey: randomUUID(),
    suspendedAt: '2026-12-09T13:40:00.000Z',
    detail: { turnCount: 812, lootedTiles: [[3, 4]] },
};

void describe('run loadout (#6247)', () => {
    void it('rides on the run grant request, optional, with the save slot it was entered from', () => {
        assert.deepEqual(OpenAcquisitionRunRequestSchema.parse(runRequest), runRequest);
        const withBag = { ...runRequest, loadout: bag, saveSlot: 2 };
        assert.deepEqual(OpenAcquisitionRunRequestSchema.parse(withBag), withBag);
        assert.deepEqual(OpenAcquisitionRunRequestSchema.parse({ ...runRequest, loadout: [] }).loadout, []);
        assert.equal(OpenAcquisitionRunRequestSchema.safeParse({ ...runRequest, saveSlot: 3 }).success, false);
    });

    void it('says which way in it was, so a Pit, raid, story or dojo entry carries its bag too (job 9023)', () => {
        assert.deepEqual(RUN_ENTRY_KINDS, ['expedition', 'story', 'pit', 'raid', 'dojo']);
        for (const entryKind of RUN_ENTRY_KINDS) {
            const request = { ...runRequest, dungeonId: 'the-pit', loadout: bag, entryKind };
            assert.deepEqual(OpenAcquisitionRunRequestSchema.parse(request), request);
        }
        // Absent is an expedition: every client before the field sent only those.
        assert.equal(OpenAcquisitionRunRequestSchema.parse(runRequest).entryKind, undefined);
        // The tutorial's bag is not the save's, so it has no kind here.
        for (const entryKind of ['tutorial', 'Expedition', '', 1, null]) {
            assert.equal(RunEntryKindSchema.safeParse(entryKind).success, false, String(entryKind));
            assert.equal(OpenAcquisitionRunRequestSchema.safeParse({ ...runRequest, entryKind }).success, false);
        }
    });

    void it('caps a loadout at the saved bag\'s own row cap', () => {
        assert.equal(RUN_LOADOUT_LIMITS.rows, SAVE_LIMITS.bagMax);
    });

    void it('is one row per slot: positive copies, a bounded id, a bounded row count', () => {
        assert.equal(RunLoadoutSchema.safeParse([{ itemId: 'apple', qty: 0 }]).success, false);
        assert.equal(RunLoadoutSchema.safeParse([{ itemId: '', qty: 1 }]).success, false);
        assert.equal(RunLoadoutSchema.safeParse([{ itemId: 'x'.repeat(65), qty: 1 }]).success, false);
        assert.equal(RunLoadoutSchema.safeParse([{ itemId: 'apple', qty: 1.5 }]).success, false);
        // Over the stack cap still parses: the server reads it as a signal.
        assert.equal(RunLoadoutSchema.safeParse([{ itemId: 'apple', qty: 500 }]).success, true);
        const full = Array.from({ length: RUN_LOADOUT_LIMITS.rows }, () => ({ itemId: 'apple', qty: 1 }));
        assert.equal(RunLoadoutSchema.safeParse(full).success, true);
        assert.equal(RunLoadoutSchema.safeParse([...full, { itemId: 'apple', qty: 1 }]).success, false);
    });

    void it('fits a full 56-slot bag in about 2 KB', () => {
        const rows = Array.from({ length: 56 }, (_, i) => ({ itemId: `item_number_${i}`, qty: 99 }));
        assert.ok(JSON.stringify(rows).length < 2_500);
    });
});

void describe('Rest and leave (#6247)', () => {
    void it('rides on the save PUT as request metadata', () => {
        const parsed = SuspendedRunStateSchema.parse(suspended);
        assert.deepEqual(parsed, suspended);
        const shape = PutSaveRequestSchema.shape.suspendedRun;
        assert.equal(shape.safeParse(undefined).success, true);
        assert.equal(shape.safeParse(suspended).success, true);
    });

    void it('bounds the floor, the belly, the stamp and the opaque detail', () => {
        assert.equal(SuspendedRunStateSchema.safeParse({ ...suspended, floor: 0 }).success, false);
        assert.equal(SuspendedRunStateSchema.safeParse({ ...suspended, belly: -1 }).success, false);
        assert.equal(SuspendedRunStateSchema.safeParse({ ...suspended, suspendedAt: 'yesterday' }).success, false);
        assert.equal(SuspendedRunStateSchema.safeParse({ ...suspended, runKey: 'nope' }).success, false);
        const big = { blob: 'x'.repeat(RUN_LOADOUT_LIMITS.detailBytes) };
        assert.equal(SuspendedRunStateSchema.safeParse({ ...suspended, detail: big }).success, false);
        const { detail: _detail, runKey: _runKey, ...bare } = suspended;
        assert.equal(SuspendedRunStateSchema.safeParse(bare).success, true);
    });

    void it('takes a Pit run on floor 1,500 up with the save and back on its answer', () => {
        const deep = { ...suspended, dungeonId: 'the-pit', floor: 1500 };
        assert.deepEqual(PutSaveRequestSchema.shape.suspendedRun.parse(deep), deep);
        const record = { ...deep, slot: 1, storedAt: '2026-12-09T13:40:01.000Z' };
        const answer = { savedAt: null, schemaVersion: null, blob: null, suspendedRun: record };
        assert.deepEqual(SaveResponseSchema.parse(answer).suspendedRun, record);
        assert.equal(SuspendedRunStateSchema.safeParse({ ...deep, floor: RUN_LOADOUT_LIMITS.maxFloor }).success, true);
        assert.equal(SuspendedRunStateSchema.safeParse({ ...deep, floor: RUN_LOADOUT_LIMITS.maxFloor + 1 }).success, false);
        assert.equal(SuspendedRunStateSchema.safeParse({ ...deep, floor: 1500.5 }).success, false);
    });

    void it('comes back on the slot\'s save answer with its slot and receipt, or null', () => {
        const record = { ...suspended, slot: 1, storedAt: '2026-12-09T13:40:01.000Z' };
        assert.deepEqual(SuspendedRunRecordSchema.parse(record), record);
        const answer = { savedAt: null, schemaVersion: null, blob: null };
        assert.equal(SaveResponseSchema.safeParse({ ...answer, suspendedRun: record }).success, true);
        assert.equal(SaveResponseSchema.safeParse({ ...answer, suspendedRun: null }).success, true);
        assert.equal(SaveResponseSchema.safeParse(answer).success, true);
    });

    void it('is cleared by DELETE /pmd/save/suspended-run, a signed-in save route', () => {
        const route = pmdSave.pmdClearSuspendedRun;
        assert.ok(pmdSave.pmdSaveRoutes.includes(route));
        assert.ok(pmdRoutes.includes(route));
        assert.equal(`${route.method} ${route.path}`, 'delete /pmd/save/suspended-run');
        assert.deepEqual(route.security, [{ cookieAuth: [] }]);
        assert.equal(route.responses[200].body, ClearSuspendedRunResponseSchema);
        assert.deepEqual(Object.keys(route.responses).sort(), ['200', '400', '401', '429']);
        assert.equal(route.query.safeParse({ slot: '3' }).success, false);
        assert.deepEqual(ClearSuspendedRunResponseSchema.parse({ slot: 2, cleared: false }), { slot: 2, cleared: false });
    });
});
