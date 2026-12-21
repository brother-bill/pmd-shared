import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import {
    SEEDED_PUBLIC_BOARD_LIMITS,
    SEEDED_PUBLIC_BOARD_MODES,
    SEEDED_REPORT_LIMITS,
    SeededBoardReportRequestSchema,
    SeededInputLogWriter,
    SeededPublicBoardQuerySchema,
    SeededPublicBoardResponseSchema,
    pmdSeeded,
    summarizeSeededInputLog,
    type SeededLogEntry,
    type SeededPublicBoardRow,
} from '../src';

function logOf(entries: readonly SeededLogEntry[]) {
    const writer = new SeededInputLogWriter();
    for (const entry of entries) assert.equal(writer.append(entry), true, JSON.stringify(entry));
    return writer.toLog();
}

const row: SeededPublicBoardRow = {
    rank: 1,
    entryId: 7,
    you: false,
    alias: 'Sparkling Gloom #3860',
    aliasAvatar: 'Gloom',
    floor: 47,
    outcome: 'fainted',
    timeMs: 2_292_000,
    review: 'pending',
};

void describe('the public board (doc 87 §5.3, SR-7)', () => {
    void it('takes the weekly and, since SR-8, the daily; a key of neither shape is refused', () => {
        assert.deepEqual([...SEEDED_PUBLIC_BOARD_MODES], ['weekly', 'daily']);
        assert.ok(SeededPublicBoardQuerySchema.safeParse({ mode: 'weekly', key: '2026-W51' }).success);
        assert.ok(SeededPublicBoardQuerySchema.safeParse({ mode: 'daily', key: '2026-12-15' }).success);
        assert.equal(SeededPublicBoardQuerySchema.safeParse({ mode: 'monthly', key: '2026-12-15' }).success, false);
        for (const key of ['2026-12', '2026-W5', 'W51', '2026-12-15T00:00']) {
            assert.equal(SeededPublicBoardQuerySchema.safeParse({ mode: 'daily', key }).success, false, key);
        }
        // Which shape goes with which mode, and whether the day or week is real, is api-time's 400.
    });

    void it('answers a daily board in the weekly\'s shape', () => {
        assert.ok(
            SeededPublicBoardResponseSchema.safeParse({ mode: 'daily', key: '2026-12-15', heldRows: 10, rows: [row], own: null }).success,
        );
    });

    void it('holds fewer rows than it shows', () => {
        const { heldRows, maxRows }: { heldRows: number; maxRows: number } = SEEDED_PUBLIC_BOARD_LIMITS;
        assert.ok(heldRows > 0);
        assert.ok(heldRows <= maxRows);
    });

    void it('carries no account id, attempt key, seed or turn count on a row', () => {
        const parsed = SeededPublicBoardResponseSchema.parse({
            mode: 'weekly',
            key: '2026-W51',
            heldRows: SEEDED_PUBLIC_BOARD_LIMITS.heldRows,
            rows: [{ ...row, userId: 12, attemptKey: 'x', seed: 1, turns: 40 }],
            own: null,
        });
        assert.deepEqual(Object.keys(parsed.rows[0] ?? {}).sort(), Object.keys(row).sort());
    });

    void it('reads review as pending, cleared or null, and nothing else', () => {
        const board = (review: unknown) =>
            SeededPublicBoardResponseSchema.safeParse({ mode: 'weekly', key: '2026-W51', heldRows: 10, rows: [{ ...row, review }], own: null });
        assert.ok(board('pending').success);
        assert.ok(board('cleared').success);
        assert.ok(board(null).success);
        assert.equal(board('removed').success, false);
    });

    void it('bounds a report note and needs an entry', () => {
        assert.ok(SeededBoardReportRequestSchema.safeParse({ entryId: 7 }).success);
        assert.ok(SeededBoardReportRequestSchema.safeParse({ entryId: 7, note: 'x'.repeat(SEEDED_REPORT_LIMITS.noteMaxChars) }).success);
        assert.equal(SeededBoardReportRequestSchema.safeParse({ entryId: 7, note: 'x'.repeat(SEEDED_REPORT_LIMITS.noteMaxChars + 1) }).success, false);
        assert.equal(SeededBoardReportRequestSchema.safeParse({ entryId: 0 }).success, false);
        assert.equal(SeededBoardReportRequestSchema.safeParse({}).success, false);
    });

    void it('routes the board and the report beside the friends board', () => {
        assert.equal(pmdSeeded.pmdGetSeededPublicBoard.path, '/pmd/seeded/board/public');
        assert.equal(pmdSeeded.pmdReportSeededBoardEntry.path, '/pmd/seeded/board/reports');
        assert.ok(pmdSeeded.pmdSeededRoutes.includes(pmdSeeded.pmdGetSeededPublicBoard));
        assert.ok(pmdSeeded.pmdSeededRoutes.includes(pmdSeeded.pmdReportSeededBoardEntry));
    });
});

void describe('summarizeSeededInputLog', () => {
    void it('counts commands and action types per floor, repeats expanded', () => {
        const summary = summarizeSeededInputLog(
            logOf([
                { kind: 'floor', floor: 1 },
                ...Array.from({ length: 12 }, () => ({ kind: 'action', type: 'move', direction: 'right' }) as const),
                { kind: 'action', type: 'attack', direction: 'up', name: 'Ember' },
                { kind: 'choice', prompt: 'stairs', answer: true },
                { kind: 'floor', floor: 2 },
                { kind: 'action', type: 'wait' },
            ]),
        );
        assert.ok(summary.ok);
        assert.equal(summary.commands, 15);
        assert.equal(summary.truncated, false);
        assert.deepEqual(summary.floors, [
            { floor: 1, commands: 14, actions: { move: 12, attack: 1 }, resumed: 0, gap: false },
            { floor: 2, commands: 1, actions: { wait: 1 }, resumed: 0, gap: false },
        ]);
    });

    void it('marks a floor played again after a reload, and a gap before a floor', () => {
        const summary = summarizeSeededInputLog(
            logOf([
                { kind: 'floor', floor: 3 },
                { kind: 'action', type: 'wait' },
                { kind: 'resumed' },
                { kind: 'action', type: 'wait' },
                { kind: 'gap' },
                { kind: 'floor', floor: 5 },
            ]),
        );
        assert.ok(summary.ok);
        assert.deepEqual(
            summary.floors.map(floor => [floor.floor, floor.resumed, floor.gap]),
            [
                [3, 1, false],
                [5, 0, true],
            ],
        );
    });

    void it('puts commands before any floor marker on floor 0', () => {
        const summary = summarizeSeededInputLog(logOf([{ kind: 'action', type: 'wait' }]));
        assert.ok(summary.ok);
        assert.deepEqual(summary.floors.map(floor => floor.floor), [0]);
    });

    void it('answers why for a log that does not read back', () => {
        const summary = summarizeSeededInputLog({ v: 1, names: [], stream: 'zz', truncated: false });
        assert.equal(summary.ok, false);
    });
});
