import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import {
    LEGALITY_TABLE,
    PIT_BOSS_INTERVAL,
    PIT_MINI_BOSS_INTERVAL,
    PIT_REGISTERED_PRIZE_INTERVAL,
    guardianSourcesOf,
    isLegalLegendary,
    isPitBossFloor,
    isPitMiniBossFloor,
    isPitRegisteredPrizeFloor,
    PIT_ORDER_DAILY,
    PIT_ORDER_VECTORS,
    pitDungeonOn,
    pitMiniBossesDrawn,
    pitMiniBossesOn,
} from '../src';
import { FORMER_PIT_MINI_BOSSES } from '../src/legality-table.generated';

/** The Pit's floors and guardians repeat together after this many (pmd-online doc 103 §4). */
const CYCLE = 2600;
const floorsTo = (last: number): number[] => Array.from({ length: last }, (_, i) => i + 1);

/** The guardian of the segment `floor` is in, by the table. */
function guardianOn(floor: number): string {
    const { guardians, pit } = LEGALITY_TABLE;
    return guardians[Math.floor((floor - 1) / pit.segmentFloors) % guardians.length].species;
}

void describe('the Pit\'s floor rules', () => {
    void it('names what stands on each floor: a mini boss, a trial, a trial with a registered prize', () => {
        const rows: [floor: number, miniBoss: boolean, trial: boolean, registered: boolean][] = [
            [10, true, false, false],
            [50, false, true, false],
            [100, false, true, true],
            [300, false, true, true],
            [400, false, true, true],
            [1000, false, true, true],
            [2500, false, true, true],
        ];
        for (const [floor, miniBoss, trial, registered] of rows) {
            assert.deepEqual(
                [isPitMiniBossFloor(floor), isPitBossFloor(floor), isPitRegisteredPrizeFloor(floor)],
                [miniBoss, trial, registered],
                `floor ${floor}`,
            );
        }
        assert.deepEqual(floorsTo(120).filter(isPitMiniBossFloor), [10, 20, 30, 40, 60, 70, 80, 90, 110, 120]);
    });

    void it('has no deepest floor: every 100 floors hold eight mini bosses, two trials and one registered prize', () => {
        for (const above of [0, 300, 2500, 1_000_000]) {
            const hundred = floorsTo(100).map(floor => above + floor);
            assert.equal(hundred.filter(isPitMiniBossFloor).length, 8, `below ${above}`);
            assert.deepEqual(hundred.filter(isPitBossFloor), [above + 50, above + 100]);
            assert.deepEqual(hundred.filter(isPitRegisteredPrizeFloor), [above + 100]);
        }
    });

    void it('is false for anything that is no floor', () => {
        for (const floor of [0, -10, -50, -100, 10.5, NaN, Infinity]) {
            assert.ok(!isPitMiniBossFloor(floor) && !isPitBossFloor(floor) && !isPitRegisteredPrizeFloor(floor), `${floor}`);
        }
    });

    void it('keeps the intervals in step: a registered prize is a trial\'s, a mini boss is on its segment\'s last floor', () => {
        assert.equal(PIT_REGISTERED_PRIZE_INTERVAL % PIT_BOSS_INTERVAL, 0);
        assert.equal(PIT_BOSS_INTERVAL % PIT_MINI_BOSS_INTERVAL, 0);
        // `pit.miniBosses` lists the last floor of each segment only.
        assert.equal(PIT_MINI_BOSS_INTERVAL % LEGALITY_TABLE.pit.segmentFloors, 0);
        assert.equal(LEGALITY_TABLE.pit.miniBosses.length, LEGALITY_TABLE.guardians.length);
    });
});

void describe('who a mini boss can be', () => {
    void it('is the floor\'s strongest wild Pokémon, and nobody on a trial or an ordinary floor', () => {
        // pmd-online doc 103 §2.2.
        assert.deepEqual(pitMiniBossesOn(10), ['Deerling', 'Dwebble', 'Litleo']);
        assert.deepEqual(pitMiniBossesOn(20), ['Archen', 'Gligar', 'Yanma']);
        assert.deepEqual(pitMiniBossesOn(120), ['Ninjask', 'Rhydon', 'Tyranitar']);
        // Crobat ties Porygon-Z for third.
        assert.deepEqual(pitMiniBossesOn(130), ['Crobat', 'Metagross', 'Porygon-Z', 'Salamence']);
        for (const floor of [0, 9, 11, 50, 100, 300, 400, 1000, 2500]) assert.deepEqual(pitMiniBossesOn(floor), [], `floor ${floor}`);
    });

    void it('is at least three on every mini boss floor, never a legendary, however deep', () => {
        for (const floor of floorsTo(CYCLE).filter(isPitMiniBossFloor)) {
            const species = pitMiniBossesOn(floor);
            assert.ok(species.length >= 3, `floor ${floor}`);
            assert.deepEqual(species.filter(isLegalLegendary), [], `floor ${floor}`);
            assert.deepEqual(pitMiniBossesOn(floor + CYCLE), species, `floor ${floor + CYCLE}`);
        }
    });

    void it('follows the run\'s own order, and is nobody under one that names no dungeon', () => {
        const { guardians, pit } = LEGALITY_TABLE;
        const { day, dungeons } = PIT_ORDER_VECTORS.laps.find(({ lap, reshuffled }) => lap === 0 && !reshuffled)!;
        const order = { pitDay: day, pitRule: PIT_ORDER_DAILY };
        for (const floor of floorsTo(520).filter(isPitMiniBossFloor)) {
            const row = guardians.findIndex(({ dungeon }) => dungeon === dungeons[floor / 5 - 1]);
            const { dungeon } = guardians[row];
            const former = Object.hasOwn(FORMER_PIT_MINI_BOSSES, dungeon) ? FORMER_PIT_MINI_BOSSES[dungeon].miniBosses : [];
            assert.deepEqual(pitMiniBossesOn(floor, order), [...pit.miniBosses[row], ...former], `floor ${floor}`);
            assert.deepEqual(pitMiniBossesOn(floor, { pitDay: day }), pitMiniBossesOn(floor), `floor ${floor}, fixed`);
        }
        for (const none of [{ pitRule: PIT_ORDER_DAILY }, { ...order, pitRule: 1_000 }]) {
            assert.deepEqual(pitMiniBossesOn(10, none), []);
            assert.deepEqual(pitMiniBossesDrawn(7, 10, none), []);
        }
    });

    void it('is the one the game draws from the run\'s seed', () => {
        // Computed by the game's own `pitMiniBossSpecies` over its spawn tables (2026-12-26).
        const drawn: [layoutSeed: number, floor: number, species: string][] = [
            [7, 10, 'Litleo'],
            [7, 20, 'Archen'],
            [7, 60, 'Larvesta'],
            [0, 30, 'Misdreavus'],
            [3285923094, 10, 'Dwebble'],
            [3285923094, 130, 'Salamence'],
            [4294967295, 40, 'Growlithe'],
            [123456789, 110, 'Arctibax'],
            [123456789, 99990, 'Nidoqueen'],
        ];
        for (const [seed, floor, species] of drawn) {
            assert.deepEqual(pitMiniBossesDrawn(seed, floor), [species], `${seed}, floor ${floor}`);
            assert.deepEqual(pitMiniBossesDrawn(seed | 0, floor), [species], `${seed | 0}, floor ${floor}`);
        }
        for (const floor of [0, 9, 50, 100]) assert.deepEqual(pitMiniBossesDrawn(7, floor), [], `floor ${floor}`);
    });

    void it('is drawn from those it can be, and everyone in the draw comes up', () => {
        const { guardians, pit } = LEGALITY_TABLE;
        assert.equal(pit.miniBossDraws.length, guardians.length);
        pit.miniBossDraws.forEach((draws, row) => {
            for (const species of draws.flat()) assert.ok(pit.miniBosses[row].includes(species), `${species}, ${guardians[row].dungeon}`);
        });
        const met = new Set(floorsTo(100).flatMap(seed => pitMiniBossesDrawn(seed, 10)));
        assert.equal(pitDungeonOn({}, 10), 'frosty-forest');
        assert.deepEqual([...met].sort(), ['Deerling', 'Dwebble', 'Litleo']);
    });

    void it('has a source in the table for every dungeon it is strongest in, with the Pit\'s gate', () => {
        const { guardians, opens, pit } = LEGALITY_TABLE;
        // Frosty Forest is on floor 10 in the fixed order; Tiny Woods is on a mini boss's floor on some days only.
        assert.deepEqual(guardianSourcesOf('Deerling')[0], { kind: 'pit-mini-boss', dungeon: 'frosty-forest', floor: 10, joins: 'any', gate: opens.pit });
        assert.deepEqual(guardianSourcesOf('Skiddo')[0], { kind: 'pit-mini-boss', dungeon: 'tiny-woods', joins: 'any', gate: opens.pit });
        guardians.forEach(({ dungeon }, segment) => {
            for (const species of pit.miniBosses[segment]) {
                assert.ok(guardianSourcesOf(species).some(source => source.kind === 'pit-mini-boss' && source.dungeon === dungeon), `${species}, ${dungeon}`);
            }
        });
        for (const floor of floorsTo(CYCLE).filter(isPitMiniBossFloor)) {
            for (const species of pitMiniBossesOn(floor)) {
                const sources = guardianSourcesOf(species).filter(source => source.kind === 'pit-mini-boss');
                assert.ok(sources.some(source => source.floor !== undefined && source.floor <= floor && isPitMiniBossFloor(source.floor)), `${species}, floor ${floor}`);
            }
        }
    });
});

void describe('the mini bosses of earlier tables', () => {
    /** `dungeon`'s mini boss floor in the fixed order. */
    const floorWith = (dungeon: string) =>
        floorsTo(CYCLE).filter(isPitMiniBossFloor).find(floor => pitDungeonOn({}, floor) === dungeon);

    void it('stay accepted beside the new ones, for a game older than the table', () => {
        // pmd-online doc 115: a Paradox Pokémon took the third place of Ice Maze from Glaceon.
        const floor = floorWith('ice-maze')!;
        assert.deepEqual(pitMiniBossesOn(floor), ['Iron Bundle', 'Lapras', 'Walrein', 'Glaceon']);
        // The same roll over each list: the new game's pick first, then the older game's.
        const pairs = new Set(floorsTo(200).map(seed => pitMiniBossesDrawn(seed, floor).join()));
        assert.deepEqual([...pairs].sort(), ['Iron Bundle,Lapras', 'Lapras,Walrein', 'Walrein,Glaceon']);
    });

    void it('are each drawn, and each a source in either coat once the Pit opens', () => {
        const { guardians, opens, pit } = LEGALITY_TABLE;
        for (const [dungeon, { miniBosses, miniBossDraws }] of Object.entries(FORMER_PIT_MINI_BOSSES)) {
            const row = guardians.findIndex(guardian => guardian.dungeon === dungeon);
            assert.ok(row >= 0, dungeon);
            assert.deepEqual(miniBosses.filter(species => pit.miniBosses[row].includes(species)), [], `${dungeon}: listed twice`);
            assert.deepEqual(miniBosses.filter(isLegalLegendary), [], dungeon);
            for (const species of miniBosses) {
                const source = guardianSourcesOf(species).find(({ kind, dungeon: at }) => kind === 'pit-mini-boss' && at === dungeon);
                assert.deepEqual([source?.joins, source?.gate], ['any', opens.pit], `${species}, ${dungeon}`);
            }
            const floor = floorWith(dungeon);
            if (floor === undefined) continue;
            const met = new Set(floorsTo(200).flatMap(seed => pitMiniBossesDrawn(seed, floor)));
            for (const species of miniBossDraws.flat()) assert.ok(met.has(species), `${species}, ${dungeon}`);
        }
    });
});

void describe('who a trial can hold', () => {
    void it('is every guardian that fights alone, shiny, and no pack', () => {
        const { guardians, opens } = LEGALITY_TABLE;
        const alone = guardians.filter(guardian => guardian.joins === 'any');
        assert.equal(alone.length, 102);
        for (const { dungeon, species, joins } of guardians) {
            const trials = guardianSourcesOf(species).filter(source => source.kind === 'pit');
            if (joins === 'shiny') {
                assert.deepEqual(trials, [], species);
                continue;
            }
            assert.equal(trials.length, 1, species);
            const { floor, ...source } = trials[0];
            assert.deepEqual(source, { kind: 'pit', dungeon, joins: 'shiny', gate: opens.pit });
            if (floor !== undefined) assert.equal(guardianOn(floor), species);
        }
        // The fixed order has a trial for 52 of them.
        const fixed = alone.filter(({ species }) => guardianSourcesOf(species).some(source => source.kind === 'pit' && source.floor !== undefined));
        assert.equal(fixed.length, 52);
    });
});

void describe('the prize of every 100th floor in the fixed order', () => {
    void it('is the same legendary on every run (pmd-online doc 103 §4)', () => {
        const prizes = { 100: 'Rayquaza', 200: 'Virizion', 300: 'Cosmog', 400: 'Melmetal', 500: 'Munkidori', 600: 'Latias', 700: 'Arceus' };
        for (const [floor, species] of Object.entries(prizes)) {
            assert.equal(guardianOn(Number(floor)), species);
            assert.ok(guardianSourcesOf(species).some(source => source.kind === 'pit'), species);
        }
    });

    void it('is a trial\'s source in the table on every floor of the cycle, 1000 and 2500 included', () => {
        const registered = floorsTo(CYCLE).filter(isPitRegisteredPrizeFloor);
        assert.ok(registered.includes(1000) && registered.includes(2500));
        for (const floor of registered) {
            assert.ok(guardianSourcesOf(guardianOn(floor)).some(source => source.kind === 'pit'), `floor ${floor}`);
        }
        assert.equal(new Set(registered.map(guardianOn)).size, 26);
    });
});
