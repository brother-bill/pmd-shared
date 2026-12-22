import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { describe, it } from 'node:test';
import {
    ACQUISITION_CATALOG, BOARD_DEEP_FLOORS_FROM_DAY, BOARD_DEEP_HALF_SHARE, BOARD_REWARD_TUNING, BOARD_VARIANTS_FROM_DAY,
    DEFAULT_BOARD_DUNGEONS, MIN_BOARD_TARGET_FLOOR, MISSION_MAX_TARGET_FLOOR, MissionSchema, MissionTypeSchema,
    SAVE_PLAUSIBILITY_RATES, boardDifficultyFor, boardMaxTargetFloor, generateDailyBoard, rollBoardReward,
    rollDeepTargetFloor,
} from '../src';
import type { BoardDifficulty, Mission } from '../src';

/**
 * From `BOARD_DEEP_FLOORS_FROM_DAY` on, a daily notice points at any floor of
 * its own dungeon, two in three of them in the deeper half (owner,
 * 2026-12-19: "there should be larger floor missions that scale with what you
 * unlock"). Every board before that day is as it was served, because api-time
 * regenerates a past board to check a turn-in and an Egg's hatch floor.
 */
const DAY_MS = 86_400_000;
const FIRST_DAY = Date.parse(`${BOARD_DEEP_FLOORS_FROM_DAY}T00:00:00Z`);
const YEAR_START = Date.UTC(2026, 0, 1);
const STARS: readonly BoardDifficulty[] = [1, 2, 3, 4, 5];

const dayKey = (time: number): string => new Date(time).toISOString().slice(0, 10);
const boards = Array.from({ length: 365 }, (_, i) => generateDailyBoard(dayKey(FIRST_DAY + i * DAY_MS)));
const missions = boards.flat();
const floorsOf = new Map(DEFAULT_BOARD_DUNGEONS.map(d => [d.id, d.floors]));
const dungeonFloors = (mission: Mission): number => floorsOf.get(mission.dungeonId) ?? 0;

/** Midpoints of 6000 equal cells, so no draw sits on a floor boundary. */
const DRAWS = Array.from({ length: 6000 }, (_, i) => (i + 0.5) / 6000);

void describe('deep floors on the daily board', async () => {
    await it('starts on the day of the special jobs, on a constant of its own', () => {
        assert.equal(BOARD_DEEP_FLOORS_FROM_DAY, '2026-12-28');
        assert.equal(BOARD_DEEP_FLOORS_FROM_DAY, BOARD_VARIANTS_FROM_DAY);
    });

    await it('leaves every 2026 board before that day as it was served', () => {
        // The digest was taken with the generator before the deep floors (pmd-shared
        // be35fc7). The reward's item is left out: its pool grows with every new item.
        const hash = createHash('sha256');
        let days = 0;
        for (let time = YEAR_START; time < Date.parse('2026-12-28T00:00:00Z'); time += DAY_MS) {
            const board = generateDailyBoard(dayKey(time)).map(mission => {
                const { item: _item, ...reward } = mission.reward;
                return { ...mission, reward };
            });
            hash.update(JSON.stringify(board));
            days++;
        }
        assert.equal(days, 361);
        assert.equal(hash.digest('hex'), '0dd7019ea3991ff9ff2186ec6547170d0a44a5f9cb69812d33d93d0e8cbcacd0');
    });

    await it('carries the dungeon lengths of the acquisition catalog, which pmd-online also generates', () => {
        for (const { id, floors } of DEFAULT_BOARD_DUNGEONS) {
            assert.equal(floors, ACQUISITION_CATALOG.dungeons[id].floors, id);
            assert.ok(floors >= MIN_BOARD_TARGET_FLOOR && floors < MISSION_MAX_TARGET_FLOOR, id);
        }
    });

    await describe('rollDeepTargetFloor (one draw per notice)', async () => {
        await it('reaches every floor from 2 to the last of a dungeon of any length, and no other', () => {
            for (const floors of new Set(floorsOf.values())) {
                const seen = new Set(DRAWS.map(u => rollDeepTargetFloor(u, 'rescue', floors)));
                const want = Array.from({ length: floors - 1 }, (_, i) => i + MIN_BOARD_TARGET_FLOOR);
                assert.deepEqual([...seen].sort((a, b) => a - b), want, `${floors} floors`);
            }
        });

        await it('puts two draws in three in the deeper half, each half even', () => {
            const counts = new Map<number, number>();
            for (const u of DRAWS) {
                const floor = rollDeepTargetFloor(u, 'rescue', 40);
                counts.set(floor, (counts.get(floor) ?? 0) + 1);
            }
            // 40 floors: 19 shallow ones (2-20) share a third, 20 deep ones (21-40) two thirds.
            for (const [floor, count] of counts) {
                const want = floor <= 20 ? 6000 * (1 - BOARD_DEEP_HALF_SHARE) / 19 : 6000 * BOARD_DEEP_HALF_SHARE / 20;
                assert.ok(Math.abs(count - want) <= 1, `B${floor}F: ${count}, want ${want.toFixed(1)}`);
            }
        });

        await it('stays in range at the ends of the draw, for every type and length', () => {
            for (const type of MissionTypeSchema.options) {
                for (let floors = 1; floors <= MISSION_MAX_TARGET_FLOOR; floors++) {
                    const min = Math.min(MIN_BOARD_TARGET_FLOOR, floors);
                    assert.equal(rollDeepTargetFloor(0, type, floors), min, `${type} ${floors}`);
                    assert.equal(rollDeepTargetFloor(1 - 2 ** -32, type, floors), floors, `${type} ${floors}`);
                }
            }
        });
    });

    await describe('a year of boards from the first day', async () => {
        await it('never points past its dungeon, nor at floor 1, and stays inside MissionSchema', () => {
            for (const mission of missions) {
                MissionSchema.parse(mission);
                assert.ok(mission.targetFloor >= MIN_BOARD_TARGET_FLOOR, mission.id);
                assert.ok(mission.targetFloor <= dungeonFloors(mission), `${mission.id} B${mission.targetFloor}F`);
            }
        });

        await it('sends a 40-floor dungeon’s notices past floor 5, for every type of job', () => {
            const forty = missions.filter(m => dungeonFloors(m) === 40);
            assert.ok(forty.length > 30, `only ${forty.length}`);
            assert.ok(forty.filter(m => m.targetFloor > 5).length / forty.length > 0.8);
            assert.ok(forty.some(m => m.targetFloor > 35));
            for (const type of MissionTypeSchema.options) {
                assert.ok(missions.some(m => m.type === type && m.targetFloor > 40), type);
            }
        });

        await it('points two notices in three at the deeper half', () => {
            const deep = missions.filter(m => m.targetFloor > Math.floor(dungeonFloors(m) / 2)).length;
            assert.ok(Math.abs(deep / missions.length - BOARD_DEEP_HALF_SHARE) < 0.03, String(deep / missions.length));
        });

        await it('goes deeper the further along the chain the dungeon is', () => {
            const mean = (star: BoardDifficulty): number => {
                const rows = missions.filter(m => m.difficulty === star);
                return rows.reduce((sum, m) => sum + m.targetFloor, 0) / rows.length;
            };
            for (const star of STARS.slice(1)) assert.ok(mean(star) > mean((star - 1) as BoardDifficulty), `${star}★`);
        });
    });

    await describe('what a deep notice pays', async () => {
        /** The base payout: the middle draw picks the +0% step. */
        const pay = (star: BoardDifficulty, floor: number): { money: number; rp: number } => {
            const { money, rp } = rollBoardReward(() => 2.5 / BOARD_REWARD_TUNING.jitterSteps.length, star, floor);
            return { money, rp };
        };

        await it('grows with every floor, and pays less for each floor walked the deeper it is', () => {
            for (const star of STARS) {
                for (let floor = MIN_BOARD_TARGET_FLOOR + 1; floor <= boardMaxTargetFloor(star); floor++) {
                    assert.ok(pay(star, floor).money > pay(star, floor - 1).money, `${star}★ B${floor}F`);
                }
            }
            const perFloor = [5, 20, 40, 60, 98].map(floor => pay(5, floor).rp / floor);
            for (let i = 1; i < perFloor.length; i++) assert.ok(perFloor[i] < perFloor[i - 1]);
        });

        await it('is these numbers, before the random change', () => {
            assert.deepEqual(pay(1, 5), { money: 150, rp: 15 });
            assert.deepEqual(pay(1, 10), { money: 210, rp: 21 });
            assert.deepEqual(pay(2, 20), { money: 820, rp: 82 });
            assert.deepEqual(pay(4, 40), { money: 5110, rp: 511 });
            assert.deepEqual(pay(5, 60), { money: 12120, rp: 1212 });
            assert.deepEqual(pay(5, 98), { money: 18960, rp: 1896 });
        });

        await it('knows the deepest floor each star reaches', () => {
            assert.deepEqual(STARS.map(star => boardMaxTargetFloor(star)), [10, 24, 28, 52, 98]);
            for (const star of STARS) {
                const deepest = Math.max(...DEFAULT_BOARD_DUNGEONS.filter(d => boardDifficultyFor(d.index) === star).map(d => d.floors));
                assert.equal(boardMaxTargetFloor(star), deepest);
            }
        });

        await it('is never more than a full board the save check allows in one sitting', () => {
            const best = Math.max(...missions.map(m => m.reward.money));
            // 8 accepted jobs (GAME_COPY.maxAcceptedMissions) of the best notice, plus a 200,000 casino win.
            assert.ok(8 * best <= SAVE_PLAUSIBILITY_RATES.money.burst - 200_000, String(best));
            assert.equal(SAVE_PLAUSIBILITY_RATES.money.burst, 8 * 23_700 + 200_000);
        });
    });
});
