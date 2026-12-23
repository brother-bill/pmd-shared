import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import {
    BOARD_DEEP_FLOORS_FROM_DAY, BOARD_MAX_TARGET_FLOOR, MISSION_MAX_TARGET_FLOOR, MissionSchema, generateDailyBoard, rollBoardReward,
} from '../src';
import type { Mission } from '../src';

/**
 * A mission's target floor may be as deep as a dungeon goes (player report
 * 2026-12-15: every rescue was held to B5, however deep the team fell; owner
 * 2026-12-16: "90floor rescues are meant to exist, with rewards that scale
 * with it"). The daily board rolled 1 to `BOARD_MAX_TARGET_FLOOR` until
 * `BOARD_DEEP_FLOORS_FROM_DAY`; board-deep-floors.spec.ts has it from then on.
 */
const rescue = (targetFloor: number): Mission => ({
    id: 'rescue-1',
    kind: 'player-rescue',
    type: 'rescue',
    dungeonId: 'silent-chasm',
    targetFloor,
    client: 'Team Deep',
    target: 'Pikachu',
    difficulty: 5,
    reward: { money: 0, rp: 30 },
});

async function runTests(): Promise<void> {
    await describe('MissionSchema targetFloor', async () => {
        await it('is capped at the deepest floor a dungeon has (99), not the board\'s 5', () => {
            assert.equal(MISSION_MAX_TARGET_FLOOR, 99);
            assert.equal(MissionSchema.shape.targetFloor.maxValue, MISSION_MAX_TARGET_FLOOR);
            assert.equal(MissionSchema.shape.targetFloor.minValue, 1);
        });

        await it('takes a rescue on floor 23 and on floor 90, and every floor from 1 to the cap', () => {
            assert.equal(MissionSchema.parse(rescue(23)).targetFloor, 23);
            assert.equal(MissionSchema.parse(rescue(90)).targetFloor, 90);
            for (let floor = 1; floor <= MISSION_MAX_TARGET_FLOOR; floor++) {
                assert.ok(MissionSchema.safeParse(rescue(floor)).success, `B${floor}F`);
            }
        });

        await it('refuses floor 0, a floor past the cap and a floor that is not a whole number', () => {
            for (const floor of [0, -1, MISSION_MAX_TARGET_FLOOR + 1, 2.5, 23.0001, Number.NaN, Number.POSITIVE_INFINITY]) {
                assert.equal(MissionSchema.safeParse(rescue(floor)).success, false, String(floor));
            }
        });
    });

    await describe('the daily board keeps its own floor range', async () => {
        await it('rolls 1 to BOARD_MAX_TARGET_FLOOR (5) on every 2026 board before the deep floors', () => {
            assert.equal(BOARD_MAX_TARGET_FLOOR, 5);
            const start = Date.UTC(2026, 0, 1);
            const days = Math.round((Date.parse(`${BOARD_DEEP_FLOORS_FROM_DAY}T00:00:00Z`) - start) / 86_400_000);
            const floors = new Set(
                Array.from({ length: days }, (_, i) =>
                    generateDailyBoard(new Date(start + i * 86_400_000).toISOString().slice(0, 10)),
                ).flat().map(m => m.targetFloor),
            );
            assert.deepEqual([...floors].sort((a, b) => a - b), [1, 2, 3, 4, 5]);
        });

        await it('keeps the depth bonus scaling past floor 5 (rollBoardReward has no floor cap)', () => {
            const middle = (): number => 0.5;
            const b5 = rollBoardReward(middle, 5, BOARD_MAX_TARGET_FLOOR);
            const b90 = rollBoardReward(middle, 5, 90);
            assert.ok(b90.rp > b5.rp, `${b90.rp} > ${b5.rp}`);
            assert.ok(b90.money > b5.money, `${b90.money} > ${b5.money}`);
        });
    });
}

runTests().catch((error: unknown) => {
    console.error(error);
    process.exitCode = 1;
});
