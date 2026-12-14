import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import {
    ACQUISITION_CONFIG,
    EndSeededAttemptRequestSchema,
    OpenSeededAttemptRequestSchema,
    SEEDED_ATTEMPT_CONFIG,
    SEEDED_ATTEMPT_ERRORS,
    SEEDED_ATTEMPT_ERROR_CODES,
    SEEDED_ATTEMPT_ERROR_STATUS,
    SEEDED_ATTEMPT_MODES,
    SEEDED_ATTEMPT_OUTCOMES,
    SEEDED_RUN_FLOORS,
    SeededAttemptResultSchema,
    SeededAttemptTicketSchema,
    SeededCheckpointRequestSchema,
    SeededTodayResponseSchema,
    pmdSchemas,
} from '../src';

const KEY = '123e4567-e89b-42d3-a456-426614174000'; // gitleaks:allow
const AT = '2026-12-15T07:00:00.000Z';

void describe('seeded attempts: the rules', () => {
    void it('are one daily a day, at the acquisition run\'s pace', () => {
        assert.equal(SEEDED_ATTEMPT_CONFIG.dailyAttemptsPerDay, 1);
        assert.equal(SEEDED_ATTEMPT_CONFIG.paceMsPerFloor, ACQUISITION_CONFIG.paceMsPerFloor);
        // 98 floors after the first, at 15 s each: a clear in under 24.5 minutes is refused.
        assert.equal((SEEDED_RUN_FLOORS - 1) * SEEDED_ATTEMPT_CONFIG.paceMsPerFloor, 24.5 * 60_000);
    });

    void it('name the client\'s modes and ends', () => {
        assert.deepEqual([...SEEDED_ATTEMPT_MODES], ['daily', 'weekly']);
        // pmd-online seeded-records.ts's `SeededEnd`.
        assert.deepEqual([...SEEDED_ATTEMPT_OUTCOMES], ['cleared', 'fainted', 'gave-up']);
    });

    void it('give every keyed refusal a seeded.* code and a status', () => {
        assert.deepEqual(SEEDED_ATTEMPT_ERROR_CODES, Object.values(SEEDED_ATTEMPT_ERRORS));
        assert.equal(new Set(SEEDED_ATTEMPT_ERROR_CODES).size, SEEDED_ATTEMPT_ERROR_CODES.length);
        for (const code of SEEDED_ATTEMPT_ERROR_CODES) {
            assert.match(code, /^seeded\.[a-z-]+$/);
            assert.ok([400, 404, 409, 410].includes(SEEDED_ATTEMPT_ERROR_STATUS[code]), code);
        }
        assert.deepEqual(Object.keys(SEEDED_ATTEMPT_ERROR_STATUS).sort(), [...SEEDED_ATTEMPT_ERROR_CODES].sort());
        assert.equal(SEEDED_ATTEMPT_ERROR_STATUS[SEEDED_ATTEMPT_ERRORS.dailySpent], 409);
        assert.equal(SEEDED_ATTEMPT_ERROR_STATUS[SEEDED_ATTEMPT_ERRORS.pace], 409);
        assert.ok(Object.isFrozen(SEEDED_ATTEMPT_ERROR_STATUS));
    });
});

void describe('seeded attempts: the wire', () => {
    void it('open with a mode and the client\'s generator, never a day, a time or a seed', () => {
        assert.deepEqual(
            OpenSeededAttemptRequestSchema.parse({ mode: 'daily', generator: 17, key: '2026-12-16', seed: 1, startedAt: AT }),
            { mode: 'daily', generator: 17 },
        );
        for (const bad of [{ mode: 'pit', generator: 17 }, { mode: 'daily', generator: 0 }, { mode: 'weekly', generator: 256 }, { mode: 'daily' }]) {
            assert.equal(OpenSeededAttemptRequestSchema.safeParse(bad).success, false, JSON.stringify(bad));
        }
    });

    void it('take a checkpoint on floors 1 to 99 only, and no time', () => {
        assert.deepEqual(SeededCheckpointRequestSchema.parse({ floor: 1, receivedAt: AT }), { floor: 1 });
        assert.deepEqual(SeededCheckpointRequestSchema.parse({ floor: SEEDED_RUN_FLOORS }), { floor: 99 });
        for (const floor of [0, 100, 1.5, -1]) {
            assert.equal(SeededCheckpointRequestSchema.safeParse({ floor }).success, false, String(floor));
        }
    });

    void it('end with a floor, bounded turns and one of the client\'s outcomes', () => {
        assert.deepEqual(
            EndSeededAttemptRequestSchema.parse({ floor: 47, turns: 3120, outcome: 'fainted', elapsedMs: 1 }),
            { floor: 47, turns: 3120, outcome: 'fainted' },
        );
        for (const bad of [
            { floor: 47, turns: -1, outcome: 'fainted' },
            { floor: 47, turns: SEEDED_ATTEMPT_CONFIG.maxTurns + 1, outcome: 'fainted' },
            { floor: 47, turns: 10, outcome: 'won' },
        ]) {
            assert.equal(EndSeededAttemptRequestSchema.safeParse(bad).success, false, JSON.stringify(bad));
        }
    });

    void it('answer the server\'s keys, seeds and times', () => {
        const release = { mode: 'daily', key: '2026-12-15', generatorVersion: 17, seed: 0xffff_ffff, releasedAt: AT };
        assert.deepEqual(
            SeededTodayResponseSchema.parse({ daily: release, weekly: { ...release, mode: 'weekly', key: '2026-W51' }, nextDayAt: AT }).daily,
            release,
        );
        assert.equal(SeededTodayResponseSchema.safeParse({ daily: { ...release, seed: -1 }, weekly: release, nextDayAt: AT }).success, false);
        const ticket = { attemptKey: KEY, mode: 'daily', key: '2026-12-15', generatorVersion: 17, seed: 5, startedAt: AT, closesAt: AT };
        assert.deepEqual(SeededAttemptTicketSchema.parse(ticket), ticket);
        const result = { ...ticket, floor: 99, turns: 0, outcome: 'cleared', floorAt: AT, endedAt: AT };
        delete (result as Partial<typeof result>).seed;
        delete (result as Partial<typeof result>).closesAt;
        assert.deepEqual(SeededAttemptResultSchema.parse(result), result);
    });

    void it('are components of the document', () => {
        assert.equal(pmdSchemas.PmdSeededTodayResponse, SeededTodayResponseSchema);
        assert.equal(pmdSchemas.PmdSeededAttemptTicket, SeededAttemptTicketSchema);
        assert.equal(pmdSchemas.PmdOpenSeededAttemptRequest, OpenSeededAttemptRequestSchema);
        assert.equal(pmdSchemas.PmdEndSeededAttemptRequest, EndSeededAttemptRequestSchema);
    });
});
