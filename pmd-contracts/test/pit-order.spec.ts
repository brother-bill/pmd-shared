import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import {
    ACQUISITION_CATALOG,
    DEFAULT_BOARD_DUNGEONS,
    LEGALITY_TABLE,
    PIT_BOSS_INTERVAL,
    PIT_ORDER_DAILY,
    PIT_ORDER_FIXED,
    PIT_ORDER_VECTORS,
    PIT_PACK_DUNGEONS,
    PIT_RESHUFFLED_DAYS,
    PIT_SEGMENT_FLOORS,
    PIT_WAITING_DUNGEONS,
    PIT_WAITING_FROM_FLOOR,
    acquisitionPitBossIn,
    isPitBossFloor,
    parseDayKey,
    pitDungeonOn,
    pitLapOrder,
} from '../src';

const LAP_FLOORS = 520;
const REGISTRY = DEFAULT_BOARD_DUNGEONS.map(dungeon => dungeon.id);
/** Fixed days, so a sample is the same on every run. */
const DAYS = Array.from({ length: 731 }, (_, i) => new Date(Date.UTC(2027, 0, 1 + i)).toISOString().slice(0, 10));
const daily = (pitDay: string) => ({ pitDay, pitRule: PIT_ORDER_DAILY });
const lastFloorOf = (lap: number, place: number) => lap * LAP_FLOORS + (place + 1) * PIT_SEGMENT_FLOORS;

void describe('the vectors of the Pit\'s order', () => {
    for (const { day, lap, reshuffled, dungeons } of PIT_ORDER_VECTORS.laps) {
        void it(`${day}, lap ${lap}${reshuffled ? ', shuffled again' : ''}`, () => {
            assert.deepEqual(pitLapOrder(day, lap, reshuffled ? [day] : []), dungeons);
        });
    }

    void it('name the dungeon of each floor', () => {
        for (const vector of PIT_ORDER_VECTORS.floors) {
            assert.equal(pitDungeonOn(vector, vector.floor), vector.dungeon, JSON.stringify(vector));
        }
    });
});

void describe('the fixed order', () => {
    void it('is the main quest\'s, five floors each, lap after lap', () => {
        assert.equal(PIT_SEGMENT_FLOORS, LEGALITY_TABLE.pit.segmentFloors);
        assert.equal(PIT_SEGMENT_FLOORS, ACQUISITION_CATALOG.pitSegmentFloors);
        assert.equal(REGISTRY.length * PIT_SEGMENT_FLOORS, LAP_FLOORS);
        for (let floor = 1; floor <= 2 * LAP_FLOORS; floor++) {
            const dungeon = REGISTRY[Math.floor((floor - 1) / 5) % REGISTRY.length];
            assert.equal(pitDungeonOn({}, floor), dungeon, `floor ${floor}`);
            assert.equal(pitDungeonOn({ pitRule: PIT_ORDER_FIXED, pitDay: '2027-01-04' }, floor), dungeon, `floor ${floor}`);
        }
    });
});

void describe('the order of the day', () => {
    void it('has every dungeon once a lap, each where it may stand, on every day of two years', () => {
        const all = [...REGISTRY].sort();
        for (const day of DAYS) {
            for (const reshuffled of [[], [day]]) {
                for (const lap of [0, 1]) {
                    const order = pitLapOrder(day, lap, reshuffled)!;
                    assert.deepEqual([...order].sort(), all, `${day}, lap ${lap}`);
                    order.forEach((dungeon, place) => {
                        const last = lastFloorOf(lap, place);
                        if (PIT_WAITING_DUNGEONS.includes(dungeon)) assert.ok(last > PIT_WAITING_FROM_FLOOR, `${day}: ${dungeon} on ${last}`);
                        if (PIT_PACK_DUNGEONS.includes(dungeon)) assert.ok(!isPitBossFloor(last), `${day}: ${dungeon} on ${last}`);
                    });
                }
            }
        }
    });

    void it('differs from day to day, from lap to lap, and once a day is shuffled again', () => {
        const orders = DAYS.flatMap(day => [
            pitLapOrder(day, 0, [])!.join(),
            pitLapOrder(day, 1, [])!.join(),
            pitLapOrder(day, 0, [day])!.join(),
        ]);
        assert.equal(new Set(orders).size, orders.length);
    });

    void it('lays a run out by its laps', () => {
        const run = daily('2027-01-04');
        for (const lap of [0, 1, 2]) {
            pitLapOrder(run.pitDay, lap)!.forEach((dungeon, place) => {
                const last = lastFloorOf(lap, place);
                assert.equal(pitDungeonOn(run, last), dungeon, `floor ${last}`);
                assert.equal(pitDungeonOn(run, last - PIT_SEGMENT_FLOORS + 1), dungeon, `floor ${last - PIT_SEGMENT_FLOORS + 1}`);
            });
        }
    });

    void it('brings each dungeon to the top and to the first two trials about as often as any other', () => {
        // Expected counts for 731 days: 7.6 on floor 1 (96 dungeons), 7.8 on a trial (94).
        for (const [place, dungeons] of [[0, 96], [9, 94], [19, 94]]) {
            const met = new Map<string, number>();
            for (const day of DAYS) {
                const dungeon = pitLapOrder(day, 0, [])![place];
                met.set(dungeon, (met.get(dungeon) ?? 0) + 1);
            }
            assert.equal(met.size, dungeons, `stretch ${place}`);
            assert.ok(Math.max(...met.values()) <= 24, `stretch ${place}`);
        }
    });

    void it('has no order for a day or a lap that is none', () => {
        for (const day of ['', '2027-1-4', '2027-02-29', '2027-W01']) assert.equal(pitLapOrder(day, 0), null, day);
        for (const lap of [-1, 0.5, Number.NaN]) assert.equal(pitLapOrder('2027-01-04', lap), null, String(lap));
    });

    void it('lists real days to shuffle again, each once', () => {
        assert.deepEqual(PIT_RESHUFFLED_DAYS.filter(day => !parseDayKey(day)), []);
        assert.equal(new Set(PIT_RESHUFFLED_DAYS).size, PIT_RESHUFFLED_DAYS.length);
    });
});

void describe('the guardian of a trial', () => {
    void it('is the day\'s dungeon\'s, one Pokémon alone, and all 102 of them come', () => {
        const alone = ACQUISITION_CATALOG.bosses!.filter(boss => boss.count === 1).map(boss => boss.species);
        assert.equal(alone.length, 102);
        const met = new Set<string>();
        for (const day of DAYS) {
            for (let floor = PIT_BOSS_INTERVAL; floor <= 2 * LAP_FLOORS; floor += PIT_BOSS_INTERVAL) {
                const boss = acquisitionPitBossIn(ACQUISITION_CATALOG, floor, daily(day))!;
                assert.equal(boss.count, 1, `${day}, floor ${floor}`);
                met.add(boss.species);
            }
        }
        assert.deepEqual([...met].sort(), [...alone].sort());
        const run = daily('2027-01-04');
        assert.equal(acquisitionPitBossIn(ACQUISITION_CATALOG, 100, run)?.dungeonId, pitDungeonOn(run, 100));
    });

    void it('is the fixed order\'s for a run without a rule, and nobody for a rule or a day that is none', () => {
        for (const order of [undefined, {}, { pitRule: PIT_ORDER_FIXED }, { pitDay: '2027-01-04' }]) {
            assert.equal(acquisitionPitBossIn(ACQUISITION_CATALOG, 100, order)?.species, 'Rayquaza');
        }
        for (const order of [{ pitRule: PIT_ORDER_DAILY }, { pitRule: 2, pitDay: '2027-01-04' }]) {
            assert.equal(acquisitionPitBossIn(ACQUISITION_CATALOG, 100, order), undefined);
        }
        assert.equal(acquisitionPitBossIn(ACQUISITION_CATALOG, 99, daily('2027-01-04')), undefined);
    });
});
