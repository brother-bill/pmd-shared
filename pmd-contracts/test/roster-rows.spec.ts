import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import {
    PAGE_LIMIT_MAX,
    PmdErrorResponse,
    PutSaveRequestSchema,
    REGISTER_CONFIG,
    ROSTER_ROWS,
    ROSTER_ROW_ERRORS,
    ROSTER_ROW_REFUSALS,
    RosterChangeResultSchema,
    RosterChangesRequestSchema,
    RosterChangesResponseSchema,
    RosterPageSchema,
    RosterRowSchema,
    SAVE_ERRORS,
    SAVE_SCHEMA_VERSION,
    SaveResponseSchema,
    canonicalHash,
    pmdRoster,
    pmdRoutes,
    pmdSave,
    rosterEntryHash,
    serializedSaveBytes,
} from '../src';
import type { PmdSaveBlob, RosterRow } from '../src';

/**
 * The roster as server rows (pmd-online `docs/design/96-roster-rows.md`,
 * #7237): the shapes the client and api-time exchange, and the save's side of
 * it. What the server does with them is api-time's.
 */

type Entry = PmdSaveBlob['roster'][number];

const stamp = '2026-12-21T12:00:00.000Z';
const uuid = (n: number) => `${n.toString(16).padStart(8, '0')}-1234-4abc-8def-0123456789ab`;
const hash = (c: string) => c.repeat(64);

function mon(n: number, overrides: Partial<Entry> = {}): Entry {
    return {
        id: uuid(n), species: 'Riolu', dexNo: 447, level: 5, xp: 0, moves: ['quick_attack'],
        heldItem: null, partySlot: -1, isBossRecruit: false, recruitedAt: stamp, ...overrides,
    };
}

/** The worst honest entry: every optional field set, every string at its longest (as `save-size.spec.ts`). */
function worstEntry(n: number): Entry {
    return mon(n, {
        species: 'Urshifu-Rapid-Strike-Gmax',
        dexNo: 1025,
        level: 100,
        xp: 9_999_999,
        moves: ['ten_million_volt_thunderbolt', 'genesis_supernova', 'clangorous_soulblaze', 'splintered_stormshards'],
        pp: [40, 40, 40, 40],
        moveLinks: [false, false, false],
        heldItem: 'choice_specs_of_the_wise',
        heldItemSticky: true,
        arrivedAs: { id: 'x'.repeat(40), name: 'X'.repeat(64) },
        forme: 'f'.repeat(24),
        // The longest name a partner has (pmd-online doc 113 §11), on every entry though only a few can fuse.
        fusedWith: { id: uuid(n + 2_000_000), species: 'Glastrier' },
        isBossRecruit: true,
        shiny: true,
        iq: 999,
        gender: 'F',
        statBoosts: { atk: 255, def: 255, spAtk: 255, spDef: 255, speed: 255, maxHp: 255 },
        origin: 'minecraft',
        vaultId: 'v'.repeat(64),
        acquisitionKey: uuid(n + 1_000_000),
        registered: true,
        registeredAt: stamp,
    });
}

function row(n: number, overrides: Partial<RosterRow> = {}): RosterRow {
    return { id: uuid(n), slot: 1, generation: 4, seq: 10 + n, entry: mon(n), ...overrides };
}

void describe('ROSTER_ROWS', () => {
    void it('holds doc 96\'s numbers: batches and pages of 100, no tombstone window', () => {
        assert.equal(ROSTER_ROWS.maxBatch, 100);
        assert.equal(ROSTER_ROWS.maxPage, 100);
        assert.equal(ROSTER_ROWS.maxPage, PAGE_LIMIT_MAX);
        assert.equal(ROSTER_ROWS.maxBatchBytes, 256 * 1024);
        assert.equal(ROSTER_ROWS.tombstoneWindowDays, null);
        assert.equal(REGISTER_CONFIG.rosterCap % ROSTER_ROWS.maxPage, 0, 'a slot at the cap is whole pages');
    });

    void it('fits a full batch of the worst honest entries under the batch ceiling with 2x headroom', () => {
        const request = {
            slot: 2,
            generation: 999_999,
            expectedAccountId: 999_999,
            changes: Array.from({ length: ROSTER_ROWS.maxBatch }, (_, i) => ({ op: 'upsert', id: uuid(i), baseHash: hash('f'), entry: worstEntry(i) })),
        };
        assert.equal(RosterChangesRequestSchema.safeParse(request).success, true);
        const bytes = serializedSaveBytes(request);
        console.info(`[roster-rows] worst full batch: ${bytes} bytes (ceiling ${ROSTER_ROWS.maxBatchBytes})`);
        assert.ok(bytes * 2 <= ROSTER_ROWS.maxBatchBytes, `${bytes} bytes leaves under 2x headroom`);
    });

    void it('still fits a full batch with every IQ skill switched off on every entry', () => {
        // 24 skills a Pokémon, 21 characters at most: `save-size.spec.ts`'s `everyIqSkillOff`.
        const iqSkillsOff = Array.from({ length: 24 }, (_, i) => `skill ${i}`.padEnd(21, 'x'));
        const request = {
            slot: 2,
            generation: 999_999,
            expectedAccountId: 999_999,
            changes: Array.from({ length: ROSTER_ROWS.maxBatch }, (_, i) => ({ op: 'upsert', id: uuid(i), baseHash: hash('f'), entry: { ...worstEntry(i), iqSkillsOff } })),
        };
        assert.equal(RosterChangesRequestSchema.safeParse(request).success, true);
        const bytes = serializedSaveBytes(request);
        console.info(`[roster-rows] full batch with every IQ skill off: ${bytes} bytes (ceiling ${ROSTER_ROWS.maxBatchBytes})`);
        assert.ok(bytes * 1.5 <= ROSTER_ROWS.maxBatchBytes, `${bytes} bytes leaves under 1.5x headroom`);
    });

    void it('keys every refusal, under roster.*', () => {
        for (const code of Object.values(ROSTER_ROW_ERRORS)) assert.match(code, /^roster\.[a-zA-Z]+$/);
        assert.equal(new Set(Object.values(ROSTER_ROW_ERRORS)).size, Object.values(ROSTER_ROW_ERRORS).length);
        for (const code of ROSTER_ROW_REFUSALS) assert.ok(Object.values(ROSTER_ROW_ERRORS).includes(code), code);
        assert.ok(!(ROSTER_ROW_REFUSALS as readonly string[]).includes(ROSTER_ROW_ERRORS.tooLarge));
        assert.ok(!(ROSTER_ROW_REFUSALS as readonly string[]).includes(ROSTER_ROW_ERRORS.sinceTooOld));
    });
});

void describe('rosterEntryHash', () => {
    void it('is the canonical hash, so key order on either side does not move it', async () => {
        const entry = mon(1, { level: 12 });
        const reordered = Object.fromEntries(Object.entries(entry).reverse()) as Entry;
        const value = await rosterEntryHash(entry);
        assert.match(value, /^[0-9a-f]{64}$/);
        assert.equal(value, await canonicalHash(entry));
        assert.equal(await rosterEntryHash(reordered), value);
        assert.notEqual(await rosterEntryHash({ ...entry, xp: 1 }), value);
    });
});

void describe('RosterRowSchema', () => {
    void it('is a live entry, or a tombstone (entry null) with its reason', () => {
        assert.equal(RosterRowSchema.safeParse(row(1)).success, true);
        assert.equal(RosterRowSchema.safeParse(row(1, { entry: null, deletedReason: 'brobot' })).success, true);
        assert.equal(RosterRowSchema.safeParse(row(1, { entry: null, deletedReason: 'stolen' as never })).success, false);
        assert.equal(RosterRowSchema.safeParse(row(1, { slot: 3 as never })).success, false);
        assert.equal(RosterRowSchema.safeParse(row(1, { seq: -1 })).success, false);
        assert.equal(RosterRowSchema.safeParse(row(1, { id: 'x'.repeat(65) })).success, false);
    });
});

void describe('RosterChangesRequestSchema', () => {
    const request = (changes: unknown[]) => ({ slot: 1, generation: 4, expectedAccountId: 7, changes });
    const upsert = (n: number, baseHash: string | null = null) => ({ op: 'upsert', id: uuid(n), baseHash, entry: mon(n) });

    void it('takes upserts and deletes, each with the hash it was based on', () => {
        const parsed = RosterChangesRequestSchema.parse(request([
            upsert(1),
            upsert(2, hash('a')),
            { op: 'delete', id: uuid(3), baseHash: hash('b') },
            { op: 'delete', id: uuid(4), baseHash: null, reason: 'adopted' },
        ]));
        assert.deepEqual(parsed.changes.map(change => change.op), ['upsert', 'upsert', 'delete', 'delete']);
    });

    void it('refuses an empty batch and one over ROSTER_ROWS.maxBatch', () => {
        assert.equal(RosterChangesRequestSchema.safeParse(request([])).success, false);
        const full = Array.from({ length: ROSTER_ROWS.maxBatch }, (_, i) => upsert(i));
        assert.equal(RosterChangesRequestSchema.safeParse(request(full)).success, true);
        assert.equal(RosterChangesRequestSchema.safeParse(request([...full, upsert(ROSTER_ROWS.maxBatch)])).success, false);
    });

    void it('refuses an id changed twice in one batch, and an upsert whose entry is another id', () => {
        assert.equal(RosterChangesRequestSchema.safeParse(request([upsert(1), { op: 'delete', id: uuid(1), baseHash: null }])).success, false);
        assert.equal(RosterChangesRequestSchema.safeParse(request([{ ...upsert(1), id: uuid(2) }])).success, false);
    });

    void it('refuses a malformed hash, entry, op, or a missing account or generation', () => {
        assert.equal(RosterChangesRequestSchema.safeParse(request([upsert(1, 'abc')])).success, false);
        assert.equal(RosterChangesRequestSchema.safeParse(request([upsert(1, hash('A'))])).success, false);
        assert.equal(RosterChangesRequestSchema.safeParse(request([{ ...upsert(1), entry: { ...mon(1), level: 101 } }])).success, false);
        assert.equal(RosterChangesRequestSchema.safeParse(request([{ op: 'patch', id: uuid(1), baseHash: null }])).success, false);
        assert.equal(RosterChangesRequestSchema.safeParse(request([{ op: 'delete', id: uuid(1), baseHash: null, reason: 'released' }])).success, false);
        const { expectedAccountId: _account, ...anonymous } = request([upsert(1)]);
        assert.equal(RosterChangesRequestSchema.safeParse(anonymous).success, false);
        const { generation: _generation, ...ungenerated } = request([upsert(1)]);
        assert.equal(RosterChangesRequestSchema.safeParse(ungenerated).success, false);
    });
});

void describe('RosterChangesResponseSchema', () => {
    void it('answers each change: applied, unchanged, adjusted, conflict or refused', () => {
        const results = [
            { id: uuid(1), outcome: 'applied', seq: 41 },
            { id: uuid(2), outcome: 'unchanged', seq: 12 },
            { id: uuid(3), outcome: 'adjusted', row: row(3, { seq: 42 }), clamps: [{ path: 'level', before: 101, after: 100 }] },
            { id: uuid(4), outcome: 'conflict', row: row(4) },
            { id: uuid(5), outcome: 'conflict', row: row(5, { entry: null, deletedReason: 'released' }) },
            { id: uuid(6), outcome: 'refused', code: ROSTER_ROW_ERRORS.foreign, row: row(6, { entry: null, deletedReason: 'foreign' }) },
            { id: uuid(7), outcome: 'refused', code: ROSTER_ROW_ERRORS.cap },
        ];
        const parsed = RosterChangesResponseSchema.parse({ slot: 1, generation: 4, seq: 42, results });
        assert.deepEqual(parsed.results.map(result => result.outcome), ['applied', 'unchanged', 'adjusted', 'conflict', 'conflict', 'refused', 'refused']);
    });

    void it('carries the server\'s row on a conflict, and a known code on a refusal', () => {
        assert.equal(RosterChangeResultSchema.safeParse({ id: uuid(1), outcome: 'conflict' }).success, false);
        assert.equal(RosterChangeResultSchema.safeParse({ id: uuid(1), outcome: 'adjusted', seq: 3 }).success, false);
        assert.equal(RosterChangeResultSchema.safeParse({ id: uuid(1), outcome: 'refused', code: ROSTER_ROW_ERRORS.tooLarge }).success, false);
        assert.equal(RosterChangeResultSchema.safeParse({ id: uuid(1), outcome: 'accepted', seq: 3 }).success, false);
    });
});

void describe('RosterPageSchema', () => {
    const page = { slot: 2, generation: 4, accountId: 7, rows: [row(1), row(2, { entry: null, deletedReason: 'client' })], nextSince: 12, hasMore: false, floorSeq: 0 };

    void it('is a page of rows, where to read from next and the tombstone horizon', () => {
        assert.deepEqual(RosterPageSchema.parse(page), page);
        assert.equal(RosterPageSchema.safeParse({ ...page, rows: [] }).success, true);
    });

    void it('says whose rows they are, and holds at most a page', () => {
        const { accountId: _account, ...anonymous } = page;
        assert.equal(RosterPageSchema.safeParse(anonymous).success, false);
        const over = Array.from({ length: ROSTER_ROWS.maxPage + 1 }, (_, i) => row(i));
        assert.equal(RosterPageSchema.safeParse({ ...page, rows: over }).success, false);
    });
});

void describe('the save\'s side of rows', () => {
    const blob = {
        profile: { id: 'main', teamName: 'Team', money: 0, rankPoints: 0, storyFlags: {}, updatedAt: stamp },
        roster: [mon(1), mon(2)],
        bag: [],
        progress: { id: 'main', highestUnlockedIndex: 1, clearedIds: [], updatedAt: stamp },
        savedAt: stamp,
        schemaVersion: SAVE_SCHEMA_VERSION,
    };

    void it('marks a PUT whose roster is compared (push) or held as rows and sent empty (held); absent is today\'s', () => {
        assert.equal(PutSaveRequestSchema.parse(blob).rosterRows, undefined);
        assert.equal(PutSaveRequestSchema.parse({ ...blob, rosterRows: 'push' }).rosterRows, 'push');
        const held = PutSaveRequestSchema.parse({ ...blob, roster: [], rosterRows: 'held' });
        assert.equal(held.rosterRows, 'held');
        assert.deepEqual(held.roster, []);
        assert.equal(PutSaveRequestSchema.safeParse({ ...blob, rosterRows: 'rows' }).success, false);
    });

    void it('says on a save answer that the server keeps rows; absent is today\'s server', () => {
        const answer = { savedAt: stamp, schemaVersion: SAVE_SCHEMA_VERSION, blob, revision: 4, slotRevision: 4 };
        assert.equal(SaveResponseSchema.parse(answer).rosterRows, undefined);
        assert.deepEqual(SaveResponseSchema.parse({ ...answer, rosterRows: { generation: 4, seq: 0 } }).rosterRows, { generation: 4, seq: 0 });
        assert.equal(SaveResponseSchema.safeParse({ ...answer, rosterRows: { generation: 4 } }).success, false);
    });

    void it('lets a GET ask for the blob without its roster', () => {
        const query = pmdSave.pmdGetSave.query;
        assert.equal(query.safeParse({ rows: '1' }).success, true);
        assert.equal(query.safeParse({}).success, true);
        assert.equal(query.safeParse({ rows: 'yes' }).success, false);
    });
});

void describe('the roster routes', () => {
    const { pmdGetRoster, pmdPushRosterChanges, pmdRosterRoutes } = pmdRoster;

    void it('are GET /pmd/roster and POST /pmd/roster/changes, save routes, signed in and throttled', () => {
        assert.deepEqual(pmdRosterRoutes.map(route => `${route.method} ${route.path}`), ['get /pmd/roster', 'post /pmd/roster/changes']);
        for (const route of pmdRosterRoutes) {
            assert.ok(pmdRoutes.includes(route), route.operationId);
            assert.deepEqual(route.tags, ['PmdSave']);
            assert.deepEqual(route.security, [{ cookieAuth: [] }]);
            assert.equal(route.responses[409].body, PmdErrorResponse);
        }
        assert.match(pmdGetRoster.responses[429].description, /roster-read/);
        assert.match(pmdPushRosterChanges.responses[429].description, /roster-write/);
    });

    void it('read a page and push a batch with core\'s schemas', () => {
        assert.equal(pmdGetRoster.responses[200].body, RosterPageSchema);
        assert.equal(pmdPushRosterChanges.body, RosterChangesRequestSchema);
        assert.equal(pmdPushRosterChanges.responses[200].body, RosterChangesResponseSchema);
        assert.match(pmdGetRoster.description, new RegExp(ROSTER_ROW_ERRORS.sinceTooOld.replace('.', '\\.')));
        assert.match(pmdPushRosterChanges.description, new RegExp(SAVE_ERRORS.superseded.replace('.', '\\.')));
        assert.match(pmdPushRosterChanges.description, new RegExp(ROSTER_ROW_ERRORS.tooLarge.replace('.', '\\.')));
    });

    void it('page from since 0 by 100 when the query leaves them out, and refuse a page over 100', () => {
        const query = pmdGetRoster.query;
        const parsed = query.parse({ slot: '2', generation: '4' });
        assert.deepEqual(parsed, { slot: '2', generation: 4, since: 0, limit: ROSTER_ROWS.maxPage });
        assert.equal(query.safeParse({ slot: '1', generation: '4', since: '12', limit: '101' }).success, false);
        assert.equal(query.safeParse({ slot: '3', generation: '4' }).success, false);
        assert.equal(query.safeParse({ slot: '1' }).success, false);
    });
});
