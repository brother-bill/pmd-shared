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
    SEEDED_LIVE_GENERATOR_PATH,
    SEEDED_RUN_FLOORS_BY_MODE,
    SEEDED_RUN_MAX_FLOORS,
    SEEDED_TEAM_VERDICTS,
    SeededAttemptResultSchema,
    SeededAttemptTicketSchema,
    SeededBoardResponseSchema,
    SeededBoardRowSchema,
    SeededCheckpointRequestSchema,
    SeededLiveGeneratorSchema,
    SeededPublicBoardResponseSchema,
    SeededTodayResponseSchema,
    pmdSchemas,
} from '../src';

const KEY = '123e4567-e89b-42d3-a456-426614174000'; // gitleaks:allow
const AT = '2026-12-15T07:00:00.000Z';

void describe('seeded attempts: the rules', () => {
    void it('are one daily a day, at the acquisition run\'s pace', () => {
        assert.equal(SEEDED_ATTEMPT_CONFIG.dailyAttemptsPerDay, 1);
        assert.equal(SEEDED_ATTEMPT_CONFIG.paceMsPerFloor, ACQUISITION_CONFIG.paceMsPerFloor);
        // 49 floors after the first, at 15 s each: a daily cleared in under 12.25 minutes is refused.
        assert.equal((SEEDED_RUN_FLOORS_BY_MODE.daily - 1) * SEEDED_ATTEMPT_CONFIG.paceMsPerFloor, 12.25 * 60_000);
        // 98 floors after the first: a weekly cleared in under 24.5 minutes is refused.
        assert.equal((SEEDED_RUN_FLOORS_BY_MODE.weekly - 1) * SEEDED_ATTEMPT_CONFIG.paceMsPerFloor, 24.5 * 60_000);
    });

    void it('bound turns per mode at the 1,000-turn floor limit, the wire at the longest run', () => {
        assert.deepEqual(SEEDED_ATTEMPT_CONFIG.maxTurnsByMode, { daily: 50_000, weekly: 100_000 });
        for (const mode of SEEDED_ATTEMPT_MODES) {
            assert.ok(SEEDED_ATTEMPT_CONFIG.maxTurnsByMode[mode] >= SEEDED_RUN_FLOORS_BY_MODE[mode] * 1_000, mode);
            assert.ok(SEEDED_ATTEMPT_CONFIG.maxTurnsByMode[mode] <= SEEDED_ATTEMPT_CONFIG.maxTurns, mode);
        }
        assert.equal(SEEDED_ATTEMPT_CONFIG.maxTurns, 100_000);
        assert.equal(SEEDED_ATTEMPT_CONFIG.maxTurns, Math.max(...Object.values(SEEDED_ATTEMPT_CONFIG.maxTurnsByMode)));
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
        assert.equal(SEEDED_ATTEMPT_ERRORS.rewardSpent, 'seeded.reward-spent');
        assert.equal(SEEDED_ATTEMPT_ERROR_STATUS[SEEDED_ATTEMPT_ERRORS.rewardSpent], 409);
        assert.equal(SEEDED_ATTEMPT_ERRORS.attemptRestarted, 'seeded.attempt-restarted');
        assert.equal(SEEDED_ATTEMPT_ERROR_STATUS[SEEDED_ATTEMPT_ERRORS.attemptRestarted], 410);
        assert.ok(Object.isFrozen(SEEDED_ATTEMPT_ERROR_STATUS));
    });

    void it('read the live game\'s generator from its own site, in the wire\'s bounds', () => {
        assert.equal(SEEDED_LIVE_GENERATOR_PATH, '/generator.json');
        assert.deepEqual(SeededLiveGeneratorSchema.parse({ generator: 23, note: 'x' }), { generator: 23 });
        for (const bad of [{}, { generator: 0 }, { generator: 256 }, { generator: '23' }, null, '<!doctype html>']) {
            assert.equal(SeededLiveGeneratorSchema.safeParse(bad).success, false, JSON.stringify(bad));
        }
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

    void it('name the save a daily brought as a world ticket does, or none (SR-8)', () => {
        const save = { slot: 2, revision: 14, blobHash: 'a'.repeat(64) };
        assert.deepEqual(OpenSeededAttemptRequestSchema.parse({ mode: 'daily', generator: 17, save }), { mode: 'daily', generator: 17, save });
        for (const bad of [
            { ...save, slot: 3 },
            { ...save, revision: -1 },
            { ...save, blobHash: 'A'.repeat(64) },
            { ...save, blobHash: 'a'.repeat(63) },
            { slot: 1, revision: 1 },
        ]) {
            assert.equal(OpenSeededAttemptRequestSchema.safeParse({ mode: 'daily', generator: 17, save: bad }).success, false, JSON.stringify(bad));
        }
    });

    void it('answer a team verdict on a daily, null on a weekly, one of the named ones (SR-8)', () => {
        assert.deepEqual([...SEEDED_TEAM_VERDICTS], ['held', 'unnamed', 'out-of-sync', 'unscanned', 'lineage', 'team-flag']);
        const ticket = { attemptKey: KEY, mode: 'daily', key: '2026-12-15', generatorVersion: 17, seed: 5, startedAt: AT, closesAt: AT };
        for (const team of [...SEEDED_TEAM_VERDICTS, null]) assert.ok(SeededAttemptTicketSchema.safeParse({ ...ticket, team }).success, String(team));
        assert.equal(SeededAttemptTicketSchema.safeParse({ ...ticket, team: 'clean' }).success, false);
        assert.equal(SeededAttemptTicketSchema.safeParse(ticket).success, false, 'team is always answered');
    });

    void it('say when a day or week started again, and when its reward was already paid (doc 87 §12)', () => {
        const release = { mode: 'weekly', key: '2026-W53', generatorVersion: 23, seed: 5, releasedAt: AT };
        const today = (weekly: object) => SeededTodayResponseSchema.parse({ daily: { ...release, mode: 'daily', key: '2026-12-29' }, weekly, nextDayAt: AT });
        assert.equal(today({ ...release, restartedAt: AT }).weekly.restartedAt, AT);
        assert.equal('restartedAt' in today(release).weekly, false);
        assert.equal(SeededBoardResponseSchema.parse({ mode: 'weekly', key: '2026-W53', rows: [], restartedAt: AT }).restartedAt, AT);
        assert.equal(
            SeededPublicBoardResponseSchema.parse({ mode: 'daily', key: '2026-12-29', heldRows: 10, rows: [], own: null, restartedAt: AT }).restartedAt,
            AT,
        );
        const ticket = { attemptKey: KEY, mode: 'weekly', key: '2026-W53', generatorVersion: 23, seed: 5, startedAt: AT, closesAt: AT, team: null, rewarded: true };
        assert.equal(SeededAttemptTicketSchema.parse({ ...ticket, paidBefore: true }).paidBefore, true);
        assert.equal(SeededAttemptTicketSchema.safeParse({ ...ticket, paidBefore: false }).success, false, 'absent, never false');
    });

    void it('mark the weekly\'s rewarded attempt at the open, and refuse the mark on a daily', () => {
        for (const rewarded of [true, false]) {
            assert.deepEqual(OpenSeededAttemptRequestSchema.parse({ mode: 'weekly', generator: 17, rewarded }), { mode: 'weekly', generator: 17, rewarded });
        }
        // Absent is a practice attempt, as every open before the weekly reward.
        assert.deepEqual(OpenSeededAttemptRequestSchema.parse({ mode: 'weekly', generator: 17 }), { mode: 'weekly', generator: 17 });
        // The daily refuses the field, whatever its value: its one attempt is already the only one.
        for (const rewarded of [true, false]) {
            assert.equal(OpenSeededAttemptRequestSchema.safeParse({ mode: 'daily', generator: 17, rewarded }).success, false, String(rewarded));
        }
        assert.equal(OpenSeededAttemptRequestSchema.safeParse({ mode: 'weekly', generator: 17, rewarded: 'yes' }).success, false);
    });

    void it('take a checkpoint on floors 1 to 99 only, and no time', () => {
        assert.deepEqual(SeededCheckpointRequestSchema.parse({ floor: 1, receivedAt: AT }), { floor: 1 });
        // A checkpoint carries no mode, so the wire stays at the weekly's 99;
        // api-time refuses a floor past the attempt's own run.
        assert.equal(SEEDED_RUN_MAX_FLOORS, 99);
        assert.deepEqual(SeededCheckpointRequestSchema.parse({ floor: 99 }), { floor: 99 });
        assert.deepEqual(SeededCheckpointRequestSchema.parse({ floor: SEEDED_RUN_FLOORS_BY_MODE.daily + 1 }), { floor: 51 });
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
        const ticket = { attemptKey: KEY, mode: 'daily', key: '2026-12-15', generatorVersion: 17, seed: 5, startedAt: AT, closesAt: AT, team: 'held' };
        assert.deepEqual(SeededAttemptTicketSchema.parse(ticket), ticket);
        const result = { ...ticket, floor: 99, turns: 0, outcome: 'cleared', floorAt: AT, endedAt: AT };
        delete (result as Partial<typeof result>).seed;
        delete (result as Partial<typeof result>).closesAt;
        assert.deepEqual(SeededAttemptResultSchema.parse(result), result);
    });

    void it('say on the ticket whether the attempt is the rewarded one, and carry its grant on the result', () => {
        const ticket = { attemptKey: KEY, mode: 'weekly', key: '2026-W52', generatorVersion: 20, seed: 5, startedAt: AT, closesAt: AT, team: null };
        for (const rewarded of [true, false]) {
            assert.deepEqual(SeededAttemptTicketSchema.parse({ ...ticket, rewarded }), { ...ticket, rewarded });
        }
        // An api-time older than the weekly reward sends no mark: absent reads as not rewarded.
        assert.equal(SeededAttemptTicketSchema.parse(ticket).rewarded, undefined);

        const result = { attemptKey: KEY, mode: 'weekly', key: '2026-W52', generatorVersion: 20, floor: 60, turns: 4000, outcome: 'fainted', startedAt: AT, floorAt: AT, endedAt: AT, team: null };
        const reward = { seal: 3, vaultPoke: 1_500, items: [{ itemId: 'joy_seed', qty: 1 }], badges: ['trial-explorer', 'trial-expert'], eggSteps: true };
        assert.deepEqual(SeededAttemptResultSchema.parse({ ...result, reward }), { ...result, reward });
        assert.equal('reward' in SeededAttemptResultSchema.parse(result), false);
        assert.equal(SeededAttemptResultSchema.safeParse({ ...result, reward: { ...reward, seal: 6 } }).success, false);
    });

    void it('show a weekly board row\'s seal, 0 to 5, and none on the daily\'s', () => {
        const row = { rank: 1, userId: 7, you: true, alias: 'Brave Charizard #4821', aliasAvatar: 'charizard', floor: 60, outcome: 'fainted', timeMs: 900_000 };
        assert.equal('seal' in SeededBoardRowSchema.parse(row), false);
        for (const seal of [0, 3, 5]) assert.equal(SeededBoardRowSchema.parse({ ...row, seal }).seal, seal);
        for (const seal of [-1, 6, 2.5]) assert.equal(SeededBoardRowSchema.safeParse({ ...row, seal }).success, false, String(seal));
    });

    void it('are components of the document', () => {
        assert.equal(pmdSchemas.PmdSeededTodayResponse, SeededTodayResponseSchema);
        assert.equal(pmdSchemas.PmdSeededAttemptTicket, SeededAttemptTicketSchema);
        assert.equal(pmdSchemas.PmdOpenSeededAttemptRequest, OpenSeededAttemptRequestSchema);
        assert.equal(pmdSchemas.PmdEndSeededAttemptRequest, EndSeededAttemptRequestSchema);
    });
});
