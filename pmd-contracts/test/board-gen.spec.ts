import assert from 'node:assert/strict';
import { readFileSync, writeFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, it } from 'node:test';
import {
    BOARD_DEEP_FLOORS_FROM_DAY, BOARD_FLOOR_RULE_FROM_DAY, DAILY_BOARD_MAX_MISSIONS, MIN_BOARD_TARGET_FLOOR, MIN_ESCORT_FLOOR, MissionSchema,
    MissionTypeSchema, generateDailyBoard, isUnfinishableEscort, minTargetFloorFor, rollTargetFloor,
} from '../src';
import type { Mission } from '../src';

/**
 * The board's floor rule: no escort to floor 1 on any board (owner ruling
 * 2026-12-04: it cannot be completed), and no notice of any type on floor 1
 * from `BOARD_FLOOR_RULE_FROM_DAY` on (owner, 2026-12-19: a daily rescue on
 * the first floor "shouldn't be possible"). Boards before that day are left
 * as they were served, because api-time regenerates a past board to check a
 * turn-in and an Egg's hatch floor. board-deep-floors.spec.ts has the floors a
 * notice takes from `BOARD_DEEP_FLOORS_FROM_DAY` on.
 *
 * Two golden days pin it:
 * - 2026-01-04, before the rule day: its notice 3 is an escort that rolled
 *   floor 1 before the escort rule, now floor 5 paying 930 money / 93 RP (was
 *   630 / 63, the depth bonus); notice 4 is a deliver-item that keeps floor 1.
 * - 2026-12-23, the rule day: notice 2 is a defeat-outlaw that rolled floor 1
 *   (`daily-board-2026-12-23.before-floor-rule.json`, the generator before
 *   the rule, never rewritten) and now goes to floor 2.
 * `UPDATE_GOLDENS=1` rewrites the two current goldens from today's generator.
 */
const GOLDEN_DATE = '2026-01-04';
const GOLDENS = resolve(__dirname, '../../test/goldens');
const RULE_GOLDEN_PATH = resolve(GOLDENS, `daily-board-${BOARD_FLOOR_RULE_FROM_DAY}.json`);
const RULE_BEFORE_PATH = resolve(GOLDENS, `daily-board-${BOARD_FLOOR_RULE_FROM_DAY}.before-floor-rule.json`);

function dayKey(start: number, offset: number): string {
    return new Date(start + offset * 86_400_000).toISOString().slice(0, 10);
}

function boardsFrom(start: number, days: number): Mission[] {
    return Array.from({ length: days }, (_, i) => generateDailyBoard(dayKey(start, i))).flat();
}

/** Every board before the rule day this year, and a year of boards from it. */
const YEAR_START = Date.UTC(2026, 0, 1);
const RULE_START = Date.parse(`${BOARD_FLOOR_RULE_FROM_DAY}T00:00:00Z`);
const DAYS_BEFORE_RULE = Math.round((RULE_START - YEAR_START) / 86_400_000);
/** This year's boards on floors 1 to 5, before the deep floors. */
const DAYS_BEFORE_DEEP = Math.round((Date.parse(`${BOARD_DEEP_FLOORS_FROM_DAY}T00:00:00Z`) - YEAR_START) / 86_400_000);

function pinGolden(path: string, board: Mission[]): Mission[] {
    if (process.env['UPDATE_GOLDENS'] === '1') writeFileSync(path, `${JSON.stringify(board, null, 4)}\n`);
    return JSON.parse(readFileSync(path, 'utf8')) as Mission[];
}

async function runTests(): Promise<void> {
    await describe('isUnfinishableEscort', async () => {
        await it('names an escort to floor 1 and nothing else', () => {
            assert.equal(MIN_ESCORT_FLOOR, 2);
            assert.equal(MIN_BOARD_TARGET_FLOOR, MIN_ESCORT_FLOOR);
            assert.equal(isUnfinishableEscort({ type: 'escort', targetFloor: 1 }), true);
            for (let floor = MIN_ESCORT_FLOOR; floor <= 5; floor++) {
                assert.equal(isUnfinishableEscort({ type: 'escort', targetFloor: floor }), false, `B${floor}F`);
            }
            for (const type of MissionTypeSchema.options.filter(t => t !== 'escort')) {
                assert.equal(isUnfinishableEscort({ type, targetFloor: 1 }), false, type);
            }
        });

        await it('takes a whole mission as well as the two fields it reads', () => {
            const [mission] = generateDailyBoard(GOLDEN_DATE);
            assert.equal(isUnfinishableEscort({ ...mission, type: 'escort', targetFloor: 1 }), true);
        });
    });

    await describe('minTargetFloorFor', async () => {
        const dayBefore = dayKey(RULE_START, -1);

        await it('holds an escort to floor 2 on every board', () => {
            for (const day of [undefined, '2026-01-04', dayBefore, BOARD_FLOOR_RULE_FROM_DAY, '2027-06-01']) {
                assert.equal(minTargetFloorFor('escort', day), MIN_ESCORT_FLOOR, String(day));
            }
        });

        await it('holds every other type to floor 2 from the rule day on, and to floor 1 before it', () => {
            for (const type of MissionTypeSchema.options.filter(t => t !== 'escort')) {
                assert.equal(minTargetFloorFor(type, dayBefore), 1, `${type} ${dayBefore}`);
                assert.equal(minTargetFloorFor(type, BOARD_FLOOR_RULE_FROM_DAY), MIN_BOARD_TARGET_FLOOR, type);
                assert.equal(minTargetFloorFor(type, '2027-06-01'), MIN_BOARD_TARGET_FLOOR, type);
                assert.equal(minTargetFloorFor(type), MIN_BOARD_TARGET_FLOOR, `${type} (today's rule)`);
            }
        });
    });

    await describe('rollTargetFloor (one draw per notice)', async () => {
        // Midpoints of 1000 equal cells, so no draw sits on a floor boundary.
        const draws = Array.from({ length: 1000 }, (_, i) => (i + 0.5) / 1000);

        /** Where the shallow slice of the draw goes; asserts the rest of it stays put. */
        function movedSlice(type: Mission['type'], day?: string): Record<number, number> {
            const moved: Record<number, number> = {};
            for (const u of draws) {
                const floor = rollTargetFloor(u, type, day);
                const before = 1 + Math.floor(u * 5);
                if (before >= MIN_BOARD_TARGET_FLOOR) {
                    assert.equal(floor, before, `${type} ${String(day)} u=${u}`);
                } else {
                    moved[floor] = (moved[floor] ?? 0) + 1;
                }
            }
            return moved;
        }

        await it('leaves every other type on 1 + floor(u * 5) on a board before the rule day', () => {
            const day = dayKey(RULE_START, -1);
            for (const type of MissionTypeSchema.options.filter(t => t !== 'escort')) {
                for (const u of draws) assert.equal(rollTargetFloor(u, type, day), 1 + Math.floor(u * 5), `${type} ${u}`);
            }
        });

        await it('moves only the floor-1 slice, evenly over floors 2-5, for every type under the rule', () => {
            // 200 draws in [0, 0.2): 50 to each of floors 2, 3, 4 and 5.
            const even = { 2: 50, 3: 50, 4: 50, 5: 50 };
            for (const type of MissionTypeSchema.options) {
                assert.deepEqual(movedSlice(type, BOARD_FLOOR_RULE_FROM_DAY), even, type);
                assert.deepEqual(movedSlice(type), even, `${type} (today's rule)`);
                // The very top of the slice stays in range.
                assert.equal(rollTargetFloor(0.2 - Number.EPSILON, type), 5, type);
                assert.equal(rollTargetFloor(0, type), MIN_BOARD_TARGET_FLOOR, type);
            }
            // An escort moves the same way on a board before the rule day.
            assert.deepEqual(movedSlice('escort', GOLDEN_DATE), even);
        });
    });

    await describe('generateDailyBoard: no escort to floor 1 on any board', async () => {
        const missions = boardsFrom(YEAR_START, 365);

        await it('posts none across a year of boards, and still posts escorts to every other floor', () => {
            const escorts = missions.filter(m => m.type === 'escort');
            assert.ok(escorts.length > 200, `only ${escorts.length} escorts`);
            assert.equal(escorts.filter(isUnfinishableEscort).length, 0);
            const shallow = boardsFrom(YEAR_START, DAYS_BEFORE_DEEP).filter(m => m.type === 'escort');
            assert.deepEqual([...new Set(shallow.map(m => m.targetFloor))].sort(), [2, 3, 4, 5]);
        });

        await it('keeps every notice inside MissionSchema', () => {
            for (const mission of missions) MissionSchema.parse(mission);
        });

        await it('never posts more than DAILY_BOARD_MAX_MISSIONS notices a day, and reaches it', () => {
            // The save's mission-ledger keeper sizes its daily window with it.
            const sizes = Array.from({ length: 365 }, (_, i) => generateDailyBoard(dayKey(YEAR_START, i)).length);
            assert.equal(Math.max(...sizes), DAILY_BOARD_MAX_MISSIONS);
        });

        await it('is the same board every time for a day', () => {
            assert.deepEqual(generateDailyBoard(GOLDEN_DATE), generateDailyBoard(GOLDEN_DATE));
        });

        await it(`pins the ${GOLDEN_DATE} golden (UPDATE_GOLDENS=1 rewrites it)`, () => {
            const board = generateDailyBoard(GOLDEN_DATE);
            assert.deepEqual(board, pinGolden(resolve(GOLDENS, `daily-board-${GOLDEN_DATE}.json`), board));
            const moved = board[3];
            assert.equal(moved.type, 'escort');
            assert.equal(moved.targetFloor, 5);
            assert.deepEqual(moved.reward, { money: 930, rp: 93 });
            // A board before the rule day keeps its other floor-1 notices.
            assert.equal(board[4].type, 'deliver-item');
            assert.equal(board[4].targetFloor, 1);
        });
    });

    await describe(`generateDailyBoard: no notice of any type on floor 1 from ${BOARD_FLOOR_RULE_FROM_DAY}`, async () => {
        const missions = boardsFrom(RULE_START, 365);

        await it('posts none across a year of boards, of any type, and reaches floors 2-5 with each', () => {
            assert.equal(missions.filter(m => m.targetFloor === 1).length, 0);
            for (const type of MissionTypeSchema.options) {
                const floors = new Set(missions.filter(m => m.type === type).map(m => m.targetFloor));
                for (const floor of [2, 3, 4, 5]) assert.ok(floors.has(floor), `${type} B${floor}F`);
            }
        });

        await it('keeps every notice inside MissionSchema', () => {
            for (const mission of missions) MissionSchema.parse(mission);
        });

        await it('leaves the boards before the rule day sending the other types to floor 1, as they were served', () => {
            const before = boardsFrom(YEAR_START, DAYS_BEFORE_RULE);
            assert.equal(dayKey(YEAR_START, DAYS_BEFORE_RULE), BOARD_FLOOR_RULE_FROM_DAY);
            const shallow = before.filter(m => m.targetFloor === 1);
            assert.ok(shallow.length > 100, `only ${shallow.length} floor-1 notices`);
            assert.ok(shallow.every(m => m.type !== 'escort'));
        });

        await it(`pins the ${BOARD_FLOOR_RULE_FROM_DAY} golden against the board before the rule`, () => {
            const board = generateDailyBoard(BOARD_FLOOR_RULE_FROM_DAY);
            assert.deepEqual(board, pinGolden(RULE_GOLDEN_PATH, board));

            // The generator before the rule, for the same day: one draw per
            // notice, so only a floor-1 notice's floor and the pay that reads
            // it may differ, and every one of those moved.
            const old = JSON.parse(readFileSync(RULE_BEFORE_PATH, 'utf8')) as Mission[];
            assert.equal(board.length, old.length);
            const moved: number[] = [];
            board.forEach((notice, i) => {
                const was = old[i];
                const { targetFloor, reward, ...rest } = notice;
                const { targetFloor: wasFloor, reward: wasReward, ...wasRest } = was;
                assert.deepEqual(rest, wasRest, `notice ${i}`);
                if (wasFloor === 1) {
                    moved.push(i);
                    assert.ok(targetFloor >= MIN_BOARD_TARGET_FLOOR, `notice ${i}`);
                    assert.ok(reward.money > wasReward.money && reward.rp > wasReward.rp, `notice ${i} pays deeper`);
                } else {
                    assert.equal(targetFloor, wasFloor, `notice ${i}`);
                    // Pay only: the item is drawn from the market's pool, which grows with
                    // every new item, and the old board is never rewritten. The current
                    // golden above pins today's items.
                    assert.equal(reward.money, wasReward.money, `notice ${i} money`);
                    assert.equal(reward.rp, wasReward.rp, `notice ${i} rp`);
                }
            });
            assert.deepEqual(moved, [2]);
            assert.equal(board[2].type, 'defeat-outlaw');
            assert.equal(board[2].targetFloor, 2);
        });
    });
}

runTests().catch((error: unknown) => {
    console.error(error);
    process.exitCode = 1;
});
