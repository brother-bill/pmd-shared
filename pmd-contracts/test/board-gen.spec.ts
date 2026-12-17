import assert from 'node:assert/strict';
import { readFileSync, writeFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, it } from 'node:test';
import {
    DAILY_BOARD_MAX_MISSIONS, MIN_ESCORT_FLOOR, MissionSchema, MissionTypeSchema, generateDailyBoard, isUnfinishableEscort,
    rollTargetFloor,
} from '../src';
import type { Mission } from '../src';

/**
 * The board's escort floor rule (owner ruling 2026-12-04: an escort to floor
 * 1 cannot be completed, so the board never posts one) and the one golden
 * board that pins what it moved.
 *
 * The golden is 2026-01-04, a day whose notice 3 is an escort that rolled
 * floor 1 before the rule. It now goes to floor 5 and pays 930 money / 93 RP
 * (was 630 / 63, the depth bonus); the other eleven notices are as they were.
 * `UPDATE_GOLDENS=1` rewrites the file from today's generator.
 */
const GOLDEN_DATE = '2026-01-04';
const GOLDEN_PATH = resolve(__dirname, '../../test/goldens/daily-board-2026-01-04.json');

function boardsFor(days: number): Mission[] {
    const start = Date.UTC(2026, 0, 1);
    return Array.from({ length: days }, (_, i) =>
        generateDailyBoard(new Date(start + i * 86_400_000).toISOString().slice(0, 10)),
    ).flat();
}

async function runTests(): Promise<void> {
    await describe('isUnfinishableEscort', async () => {
        await it('names an escort to floor 1 and nothing else', () => {
            assert.equal(MIN_ESCORT_FLOOR, 2);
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

    await describe('rollTargetFloor (one draw per notice)', async () => {
        // Midpoints of 1000 equal cells, so no draw sits on a floor boundary.
        const draws = Array.from({ length: 1000 }, (_, i) => (i + 0.5) / 1000);

        await it('leaves every other type on 1 + floor(u * 5), as the board always rolled', () => {
            for (const type of MissionTypeSchema.options.filter(t => t !== 'escort')) {
                for (const u of draws) assert.equal(rollTargetFloor(u, type), 1 + Math.floor(u * 5), `${type} ${u}`);
            }
        });

        await it('moves only the floor-1 slice of an escort, evenly over floors 2-5', () => {
            const moved: Record<number, number> = {};
            for (const u of draws) {
                const floor = rollTargetFloor(u, 'escort');
                const before = 1 + Math.floor(u * 5);
                if (before >= MIN_ESCORT_FLOOR) {
                    assert.equal(floor, before, `u=${u}`);
                } else {
                    moved[floor] = (moved[floor] ?? 0) + 1;
                }
            }
            // 200 draws in [0, 0.2): 50 to each of floors 2, 3, 4 and 5.
            assert.deepEqual(moved, { 2: 50, 3: 50, 4: 50, 5: 50 });
            // The very top of the slice stays in range.
            assert.equal(rollTargetFloor(0.2 - Number.EPSILON, 'escort'), 5);
            assert.equal(rollTargetFloor(0, 'escort'), MIN_ESCORT_FLOOR);
        });
    });

    await describe('generateDailyBoard: no escort to floor 1', async () => {
        const missions = boardsFor(365);

        await it('posts none across a year of boards, and still posts escorts to every other floor', () => {
            const escorts = missions.filter(m => m.type === 'escort');
            assert.ok(escorts.length > 200, `only ${escorts.length} escorts`);
            assert.equal(escorts.filter(isUnfinishableEscort).length, 0);
            assert.deepEqual([...new Set(escorts.map(m => m.targetFloor))].sort(), [2, 3, 4, 5]);
        });

        await it('still sends the other types to floor 1', () => {
            const shallow = missions.filter(m => m.targetFloor === 1);
            assert.ok(shallow.length > 0);
            assert.ok(shallow.every(m => m.type !== 'escort'));
        });

        await it('keeps every notice inside MissionSchema', () => {
            for (const mission of missions) MissionSchema.parse(mission);
        });

        await it('never posts more than DAILY_BOARD_MAX_MISSIONS notices a day, and reaches it', () => {
            // The save's mission-ledger keeper sizes its daily window with it.
            const start = Date.UTC(2026, 0, 1);
            const sizes = Array.from({ length: 365 }, (_, i) =>
                generateDailyBoard(new Date(start + i * 86_400_000).toISOString().slice(0, 10)).length,
            );
            assert.equal(Math.max(...sizes), DAILY_BOARD_MAX_MISSIONS);
        });

        await it('is the same board every time for a day', () => {
            assert.deepEqual(generateDailyBoard(GOLDEN_DATE), generateDailyBoard(GOLDEN_DATE));
        });

        await it(`pins the ${GOLDEN_DATE} golden (UPDATE_GOLDENS=1 rewrites it)`, () => {
            const board = generateDailyBoard(GOLDEN_DATE);
            if (process.env['UPDATE_GOLDENS'] === '1') {
                writeFileSync(GOLDEN_PATH, `${JSON.stringify(board, null, 4)}\n`);
            }
            const golden = JSON.parse(readFileSync(GOLDEN_PATH, 'utf8')) as Mission[];
            assert.deepEqual(board, golden);
            const moved = board[3];
            assert.equal(moved.type, 'escort');
            assert.equal(moved.targetFloor, 5);
            assert.deepEqual(moved.reward, { money: 930, rp: 93 });
        });
    });
}

runTests().catch((error: unknown) => {
    console.error(error);
    process.exitCode = 1;
});
