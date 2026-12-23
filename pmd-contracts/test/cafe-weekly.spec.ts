import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import {
    CAFE_WEEKLY_ERRORS,
    CAFE_WEEKLY_ERROR_CODES,
    CAFE_WEEKLY_ERROR_STATUS,
    CAFE_WEEKLY_LIMITS,
    CafeWeeklyBestSchema,
    CafeWeeklyBoardResponseSchema,
    CafeWeeklyBoardRowSchema,
    CafeWeeklyResultRequestSchema,
    FRIEND_LIMITS,
    gameWeekKey,
    pmdSchemas,
} from '../src';

const RESULT = { weekKey: '2026-W52', takings: 628, served: 13 };
const ROW = { rank: 1, userId: 7, you: true, alias: 'Brave Charizard #4821', aliasAvatar: 'charizard', takings: 628, served: 13 };
/** What the wire must never carry: both would show a friend the player's patience setting. */
const REVEALING = { assists: { patience: 'relaxed' }, stars: 3 };

void describe('the café Weekly Shift: a result', () => {
    void it('names the week, the takings and the dishes served, and takes the key gameWeekKey writes', () => {
        assert.deepEqual(CafeWeeklyResultRequestSchema.parse(RESULT), RESULT);
        const weekKey = gameWeekKey(new Date('2026-12-23T12:00:00.000Z'));
        assert.equal(CafeWeeklyResultRequestSchema.parse({ ...RESULT, weekKey }).weekKey, '2026-W52');
        for (const key of ['weekKey', 'takings', 'served'] as const) {
            assert.equal(CafeWeeklyResultRequestSchema.safeParse({ ...RESULT, [key]: undefined }).success, false, key);
        }
        for (const bad of ['2026-12-23', '2026-W5', '2026-W052', '']) {
            assert.equal(CafeWeeklyResultRequestSchema.safeParse({ ...RESULT, weekKey: bad }).success, false, bad);
        }
    });

    void it('holds takings and dishes to whole numbers within the limits', () => {
        assert.equal(CAFE_WEEKLY_LIMITS.maxTakings, 10_000);
        for (const [field, max] of [['takings', CAFE_WEEKLY_LIMITS.maxTakings], ['served', CAFE_WEEKLY_LIMITS.maxServed]] as const) {
            for (const good of [0, max]) assert.equal(CafeWeeklyResultRequestSchema.safeParse({ ...RESULT, [field]: good }).success, true, `${field} ${good}`);
            for (const bad of [-1, max + 1, 1.5, '12', null]) {
                assert.equal(CafeWeeklyResultRequestSchema.safeParse({ ...RESULT, [field]: bad }).success, false, `${field} ${String(bad)}`);
            }
        }
    });

    void it('carries no assists and no stars, and neither does the best it answers', () => {
        for (const schema of [CafeWeeklyResultRequestSchema, CafeWeeklyBestSchema]) {
            assert.deepEqual(Object.keys(schema.shape).sort(), ['served', 'takings', 'weekKey']);
            assert.deepEqual(schema.parse({ ...RESULT, ...REVEALING }), RESULT);
        }
    });

    void it('is refused cafe.week-closed at 409, the one keyed refusal', () => {
        assert.deepEqual(CAFE_WEEKLY_ERROR_CODES, ['cafe.week-closed']);
        assert.equal(CAFE_WEEKLY_ERROR_STATUS[CAFE_WEEKLY_ERRORS.weekClosed], 409);
    });
});

void describe('the café Weekly Shift: the friends board', () => {
    void it('has a row of exactly rank, player, takings and dishes: no assists, no stars', () => {
        assert.deepEqual(Object.keys(CafeWeeklyBoardRowSchema.shape).sort(), ['alias', 'aliasAvatar', 'rank', 'served', 'takings', 'userId', 'you']);
        const board = CafeWeeklyBoardResponseSchema.parse({ key: '2026-W52', rows: [{ ...ROW, ...REVEALING }] });
        assert.deepEqual(board, { key: '2026-W52', rows: [ROW] });
    });

    void it('takes shared ranks, an empty week, and one row past a full friends list at most', () => {
        const board = (rows: unknown[]) => CafeWeeklyBoardResponseSchema.safeParse({ key: '2026-W52', rows }).success;
        assert.equal(board([]), true);
        assert.equal(board([ROW, { ...ROW, userId: 8, you: false }, { ...ROW, rank: 3, userId: 9, you: false, takings: 500 }]), true);
        assert.equal(CAFE_WEEKLY_LIMITS.maxRows, FRIEND_LIMITS.maxFriends + 1);
        assert.equal(board(Array.from({ length: CAFE_WEEKLY_LIMITS.maxRows }, () => ROW)), true);
        assert.equal(board(Array.from({ length: CAFE_WEEKLY_LIMITS.maxRows + 1 }, () => ROW)), false);
    });

    void it('publishes its schemas as Pmd components', () => {
        assert.equal(pmdSchemas.PmdCafeWeeklyResultRequest, CafeWeeklyResultRequestSchema);
        assert.equal(pmdSchemas.PmdCafeWeeklyBest, CafeWeeklyBestSchema);
        assert.equal(pmdSchemas.PmdCafeWeeklyBoardResponse, CafeWeeklyBoardResponseSchema);
    });
});
