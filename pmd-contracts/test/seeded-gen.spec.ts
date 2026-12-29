import assert from 'node:assert/strict';
import { readFileSync, writeFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, it } from 'node:test';
import {
    DEFAULT_BOARD_DUNGEONS,
    SEEDED_GENERATOR_PINS,
    SEEDED_RUN_FLOORS_BY_MODE,
    SEEDED_RUN_MAX_FLOORS,
    SEEDED_SEGMENT_FLOORS,
    SEEDED_WEEKLY_MODIFIERS,
    SEEDED_WEEKLY_SCHEDULE,
    SPECIES_CATALOG,
    TRADE_RULES,
    addRaidWeeks,
    gameDayKey,
    gameWeekKey,
    parseDayKey,
    raidWeekMonday,
    seededGeneratorVersionFor,
    seededModifierForWeekKey,
    seededPresetForWeekKey,
    seededRunFor,
    seededSegmentAt,
    seededSegmentCount,
    seededWeekFor,
} from '../src';
import type { SeededRun, SeededWeek } from '../src';

/**
 * Seeded runs, phase 1 (pmd-online doc 87 §4.1 and §4.2, ticket SR-1).
 *
 * The goldens are the cross-side contract: the client and api-time must
 * build the same run from the same key, so a change that moves any of them
 * moves a run players were already told about. `UPDATE_GOLDENS=1` rewrites
 * the file from today's generator; do that only for a change that is meant
 * to play from the next game day (doc 87 §4.3).
 */
const GOLDEN_PATH = resolve(__dirname, '../../test/goldens/seeded-runs.json');
/** Launch day, a New Year's Day, and the spring-forward Sunday (a 23-hour game day). */
const GOLDEN_DAYS = ['2026-12-12', '2027-01-01', '2027-03-14'] as const;
/** Launch week, and the 53rd week of 2026 (the year boundary). */
const GOLDEN_WEEKS = ['2026-W50', '2026-W53'] as const;

interface Goldens {
    daily: Record<string, SeededRun>;
    weekly: Record<string, SeededWeek>;
}

function build(): Goldens {
    const goldens: Goldens = { daily: {}, weekly: {} };
    for (const day of GOLDEN_DAYS) {
        const run = seededRunFor(day);
        assert.ok(run, day);
        goldens.daily[day] = run;
    }
    for (const week of GOLDEN_WEEKS) {
        const run = seededWeekFor(week);
        assert.ok(run, week);
        goldens.weekly[week] = run;
    }
    return goldens;
}

/** The run's segments as `dungeonId` per segment, for compact literals. */
const order = (run: SeededRun) => run.segments.map(segment => segment.dungeonId);

const indexOf = new Map(DEFAULT_BOARD_DUNGEONS.map(dungeon => [dungeon.id, dungeon.index]));

void describe('seeded-gen goldens', () => {
    void it('pins three days and two weeks (UPDATE_GOLDENS=1 rewrites them)', () => {
        const runs = build();
        if (process.env['UPDATE_GOLDENS'] === '1') {
            writeFileSync(GOLDEN_PATH, `${JSON.stringify(runs, null, 4)}\n`);
        }
        const golden = JSON.parse(readFileSync(GOLDEN_PATH, 'utf8')) as Goldens;
        assert.deepEqual(runs, golden);
    });

    void it('pins each seed as a literal too, so a golden rewritten in passing still shows', () => {
        assert.deepEqual(
            Object.fromEntries(GOLDEN_DAYS.map(day => [day, seededRunFor(day)?.seed])),
            { '2026-12-12': 2397962979, '2027-01-01': 1087824844, '2027-03-14': 2191796172 },
        );
        assert.deepEqual(
            Object.fromEntries(GOLDEN_WEEKS.map(week => [week, seededWeekFor(week)?.seed])),
            { '2026-W50': 4118749608, '2026-W53': 4169082465 },
        );
        assert.deepEqual(
            GOLDEN_WEEKS.map(week => seededWeekFor(week)?.preset.id),
            ['guild-apprentices', 'rough-scales'],
        );
    });

    void it('is the same run every call, from the key alone', () => {
        for (const day of GOLDEN_DAYS) assert.deepEqual(seededRunFor(day), seededRunFor(day));
        for (const week of GOLDEN_WEEKS) assert.deepEqual(seededWeekFor(week), seededWeekFor(week));
        // The keys a client gets from the game day and week reach the same run.
        const instant = new Date('2026-12-12T07:00:00.000Z'); // 02:00 New York, the day's first instant
        assert.deepEqual(seededRunFor(gameDayKey(instant)), seededRunFor('2026-12-12'));
        assert.deepEqual(seededWeekFor(gameWeekKey(instant)), seededWeekFor('2026-W50'));
        // One millisecond earlier is still the day before.
        assert.equal(seededRunFor(gameDayKey(new Date(instant.getTime() - 1)))?.key, '2026-12-11');
    });

    void it('reads no clock and no locale', () => {
        const source = readFileSync(resolve(__dirname, '../../src/seeded-gen.ts'), 'utf8')
            .replace(/\/\*[\s\S]*?\*\//g, '')
            .replace(/\/\/.*$/gm, '');
        assert.doesNotMatch(source, /\bDate\b|\bIntl\b|toLocale|performance\.now|Math\.random/);
    });
});

void describe('seededRunFor', () => {
    void it('refuses a key that is not a real date', () => {
        for (const key of ['', '2026-02-30', '2026-13-01', '2026-1-01', 'today', '2026-W50']) {
            assert.equal(seededRunFor(key), null, key);
        }
    });

    void it('is a daily run: 50 floors, contents rerolled, a uint32 seed', () => {
        const run = seededRunFor('2026-12-12');
        assert.ok(run);
        assert.equal(run.mode, 'daily');
        assert.equal(run.key, '2026-12-12');
        assert.equal(run.floors, 50);
        assert.equal(run.floors, SEEDED_RUN_FLOORS_BY_MODE.daily);
        assert.equal(run.contents, 'rerolled');
        assert.equal(run.seed >>> 0, run.seed);
    });

    void it('gives every day its own seed and its own segments', () => {
        const seeds = new Set<number>();
        const orders = new Set<string>();
        for (let i = 0; i < 60; i++) {
            const day = new Date(Date.UTC(2026, 11, 12 + i)).toISOString().slice(0, 10);
            const run = seededRunFor(day);
            assert.ok(run, day);
            seeds.add(run.seed);
            orders.add(order(run).join(','));
        }
        assert.equal(seeds.size, 60);
        assert.equal(orders.size, 60);
    });
});

void describe('the run length by mode (owner, 2026-12-17)', () => {
    void it('is 50 floors for the daily and 99 for the weekly, on every day', () => {
        assert.deepEqual(SEEDED_RUN_FLOORS_BY_MODE, { daily: 50, weekly: 99 });
        assert.equal(SEEDED_RUN_MAX_FLOORS, Math.max(...Object.values(SEEDED_RUN_FLOORS_BY_MODE)));
        // No date switch: production had played no seeded run when the daily was cut.
        for (const day of ['2026-12-12', '2026-12-16', '2026-12-17', '2027-03-14']) assert.equal(seededRunFor(day)?.floors, 50, day);
        for (const week of ['2026-W50', '2026-W51', '2026-W53']) assert.equal(seededWeekFor(week)?.floors, 99, week);
    });

    void it('cuts a run into one segment per 5 floors, the last maybe short', () => {
        assert.equal(seededSegmentCount(50), 10);
        assert.equal(seededSegmentCount(99), 20);
        assert.equal(seededSegmentCount(5), 1);
        assert.equal(seededSegmentCount(6), 2);
    });
});

void describe('the segments (the Pit shape, order drawn)', () => {
    const dailies: SeededRun[] = [];
    for (let i = 0; i < 120; i++) {
        const day = new Date(Date.UTC(2026, 11, 12 + i)).toISOString().slice(0, 10);
        const run = seededRunFor(day);
        assert.ok(run);
        dailies.push(run);
    }
    const weeklies: SeededRun[] = [];
    for (let week = '2026-W50'; week <= '2027-W10'; ) {
        const run = seededWeekFor(week);
        assert.ok(run);
        weeklies.push(run);
        const next = addRaidWeeks(week, 1);
        assert.ok(next);
        week = next;
    }
    const runs = [...dailies, ...weeklies];

    void it('cover floors 1 to the run\'s last in 5-floor stretches, the last one short', () => {
        assert.equal(SEEDED_SEGMENT_FLOORS, 5);
        for (const run of runs) {
            assert.equal(run.segments.length, seededSegmentCount(run.floors), run.key);
            let next = 1;
            for (const segment of run.segments) {
                assert.equal(segment.fromFloor, next, run.key);
                assert.ok(segment.toFloor >= segment.fromFloor);
                assert.ok(segment.toFloor - segment.fromFloor < SEEDED_SEGMENT_FLOORS);
                next = segment.toFloor + 1;
            }
            assert.equal(next - 1, run.floors, run.key);
        }
    });

    void it('give the daily 10 segments, the last floors 46 to 50', () => {
        for (const run of dailies) {
            assert.equal(run.floors, 50, run.key);
            assert.equal(run.segments.length, 10, run.key);
            assert.deepEqual(run.segments.at(-1), { ...run.segments.at(-1)!, fromFloor: 46, toFloor: 50 });
        }
    });

    void it('give the weekly 20 segments, the last floors 96 to 99', () => {
        for (const run of weeklies) {
            assert.equal(run.floors, 99, run.key);
            assert.equal(run.segments.length, 20, run.key);
            assert.deepEqual(run.segments.at(-1), { ...run.segments.at(-1)!, fromFloor: 96, toFloor: 99 });
        }
    });

    void it('climb the registry: every segment from its own band of the run\'s count, so none repeats', () => {
        const n = DEFAULT_BOARD_DUNGEONS.length;
        for (const run of runs) {
            const count = run.segments.length;
            run.segments.forEach((segment, k) => {
                const index = indexOf.get(segment.dungeonId);
                assert.ok(index !== undefined, `${run.key}: ${segment.dungeonId} is a registry dungeon`);
                // DEFAULT_BOARD_DUNGEONS is in index order from 1, so position = index - 1.
                assert.ok(index - 1 >= Math.floor((k * n) / count), `${run.key} segment ${k}`);
                assert.ok(index - 1 < Math.floor(((k + 1) * n) / count), `${run.key} segment ${k}`);
            });
            assert.equal(new Set(order(run)).size, count, run.key);
        }
    });

    void it('end the daily in the registry\'s last band, as the weekly does', () => {
        const lastBand = new Set(DEFAULT_BOARD_DUNGEONS.slice(Math.floor((9 * DEFAULT_BOARD_DUNGEONS.length) / 10)).map(dungeon => dungeon.id));
        for (const run of dailies) {
            const atFifty = seededSegmentAt(run, 50);
            assert.ok(atFifty !== null && lastBand.has(atFifty), `${run.key}: floor 50 is ${atFifty}`);
        }
    });

    void it('reach every dungeon of a band over a season, not one favorite', () => {
        assert.equal(new Set(dailies.flatMap(order)).size, DEFAULT_BOARD_DUNGEONS.length);
    });

    void it('name the dungeon of any floor (seededSegmentAt)', () => {
        const run = seededRunFor('2026-12-12');
        assert.ok(run);
        assert.equal(seededSegmentAt(run, 1), run.segments[0].dungeonId);
        assert.equal(seededSegmentAt(run, 5), run.segments[0].dungeonId);
        assert.equal(seededSegmentAt(run, 6), run.segments[1].dungeonId);
        assert.equal(seededSegmentAt(run, 50), run.segments[9].dungeonId);
        for (const floor of [0, -1, 51, 99, 100, 1.5, Number.NaN, Number.POSITIVE_INFINITY]) assert.equal(seededSegmentAt(run, floor), null, String(floor));
        const week = seededWeekFor('2026-W50');
        assert.ok(week);
        assert.equal(seededSegmentAt(week, 99), week.segments[19].dungeonId);
        assert.equal(seededSegmentAt(week, 100), null);
    });
});

void describe('the generator pin (doc 87 §4.3)', () => {
    void it('is a table of real days in order, versions only rising', () => {
        assert.ok(SEEDED_GENERATOR_PINS.length >= 1);
        SEEDED_GENERATOR_PINS.forEach((pin, i) => {
            assert.ok(parseDayKey(pin.fromDay), pin.fromDay);
            assert.ok(Number.isInteger(pin.version) && pin.version >= 1);
            if (i > 0) {
                assert.ok(pin.fromDay > SEEDED_GENERATOR_PINS[i - 1].fromDay, pin.fromDay);
                assert.ok(pin.version > SEEDED_GENERATOR_PINS[i - 1].version, pin.fromDay);
            }
        });
    });

    void it('keeps its first row: seeded runs launched on generator 15', () => {
        assert.deepEqual(SEEDED_GENERATOR_PINS[0], { fromDay: '2026-12-12', version: 15 });
        assert.equal(seededGeneratorVersionFor('2026-12-12'), 15);
        // A day before seeded runs existed takes the first pin.
        assert.equal(seededGeneratorVersionFor('2026-01-01'), 15);
        assert.equal(seededGeneratorVersionFor('2026-02-30'), null);
    });

    void it('plays generator 16 from 2026-12-14, the day after its row landed', () => {
        assert.deepEqual(SEEDED_GENERATOR_PINS[1], { fromDay: '2026-12-14', version: 16 });
        assert.equal(seededGeneratorVersionFor('2026-12-13'), 15);
        assert.equal(seededGeneratorVersionFor('2026-12-14'), 16);
        assert.equal(seededGeneratorVersionFor('2026-12-14'), 16);
    });

    void it('plays generator 17 (the layout salt) from 2026-12-15', () => {
        assert.deepEqual(SEEDED_GENERATOR_PINS[2], { fromDay: '2026-12-15', version: 17 });
        assert.equal(seededGeneratorVersionFor('2026-12-14'), 16);
        assert.equal(seededGeneratorVersionFor('2026-12-15'), 17);
    });

    void it('plays generator 19 (Monster Houses and the lookalikes; 18 never played) from 2026-12-17', () => {
        // Owner, 2026-12-17: the day its deploy lands, since no seeded run had been played.
        assert.deepEqual(SEEDED_GENERATOR_PINS[3], { fromDay: '2026-12-17', version: 19 });
        assert.equal(seededGeneratorVersionFor('2026-12-16'), 17);
        assert.equal(seededGeneratorVersionFor('2026-12-17'), 19);
        assert.equal(seededRunFor('2026-12-16')?.generatorVersion, 17);
        assert.equal(seededRunFor('2026-12-17')?.generatorVersion, 19);
        assert.equal(seededGeneratorVersionFor('2026-12-18'), 19);
        assert.equal(seededGeneratorVersionFor('2026-12-20'), 19);
    });

    void it('never plays generator 20, which shipped but whose day was never reached (#7345)', () => {
        // Its row (2026-12-23) was dropped before that day: a client plays only
        // its own GENERATOR_VERSION, so the generator-21 build would refuse it.
        assert.ok(!SEEDED_GENERATOR_PINS.some(pin => pin.version === 20));
        for (const day of ['2026-12-20', '2026-12-21', '2026-12-22', '2026-12-23', '2026-12-24']) {
            assert.notEqual(seededGeneratorVersionFor(day), 20, day);
        }
    });

    void it('plays generator 21 (at most two traps in a Monster House, one trap a floor on DL 9-11, Ghosts over chasms) from 2026-12-22', () => {
        // Operator, 2026-12-20 (#7345): the game day after the owner's deploy
        // on the evening of 2026-12-21. Never a day already served on 19.
        const v21 = SEEDED_GENERATOR_PINS.find(pin => pin.version === 21);
        assert.ok(v21, 'the v21 pin');
        assert.equal(v21.fromDay, '2026-12-22');
        const dayBefore = '2026-12-21';
        assert.equal(seededGeneratorVersionFor(dayBefore), 19);
        assert.equal(seededRunFor(dayBefore)?.generatorVersion, 19);
        assert.equal(seededGeneratorVersionFor('2026-12-20'), 19);
        assert.equal(seededGeneratorVersionFor(v21.fromDay), 21);
        assert.equal(seededRunFor(v21.fromDay)?.generatorVersion, 21);
        assert.equal(seededGeneratorVersionFor('2026-12-26'), 21);
        // A week plays its Monday's pin: 2026-W52 (Monday 2026-12-21) is 19.
        assert.equal(seededWeekFor('2026-W52')?.generatorVersion, 19);
    });

    void it('plays generator 22 (Monster House and Kecleon Shop chances by floor, deeper loot) from 2026-12-27', () => {
        // The game day after the owner's deploy on 2026-12-26.
        const v22 = SEEDED_GENERATOR_PINS.find(pin => pin.version === 22);
        assert.ok(v22);
        assert.deepEqual(v22, { fromDay: '2026-12-27', version: 22 });
        assert.equal(seededRunFor('2026-12-26')?.generatorVersion, 21);
        assert.equal(seededRunFor(v22.fromDay)?.generatorVersion, 22);
        assert.equal(seededGeneratorVersionFor('2026-12-30'), 22);
        // No week ever plays 21: 2026-W53 (Monday 2026-12-28) is already 22.
        assert.equal(seededWeekFor('2026-W53')?.generatorVersion, 22);
    });

    void it('plays generator 23 (the Galarian, Hisuian and Paldean wave) from 2026-12-31', () => {
        // The game day after a deploy on 2026-12-30, a Wednesday.
        const v23 = SEEDED_GENERATOR_PINS.at(-1);
        assert.ok(v23);
        assert.deepEqual(v23, { fromDay: '2026-12-31', version: 23 });
        assert.equal(SEEDED_GENERATOR_PINS.length, 7);
        assert.equal(seededRunFor('2026-12-30')?.generatorVersion, 22);
        assert.equal(seededRunFor(v23.fromDay)?.generatorVersion, 23);
        assert.equal(seededGeneratorVersionFor('2027-03-14'), 23);
        // A week plays its Monday's generator: the week the deploy lands in stays on 22.
        assert.equal(seededWeekFor('2026-W53')?.generatorVersion, 22);
        assert.equal(seededWeekFor('2027-W01')?.generatorVersion, 23);
    });

    void it('is carried by every run, the weekly pinned to its Monday', () => {
        for (const day of GOLDEN_DAYS) {
            assert.equal(seededRunFor(day)?.generatorVersion, seededGeneratorVersionFor(day), day);
        }
        for (const week of GOLDEN_WEEKS) {
            const monday = raidWeekMonday(week);
            assert.ok(monday);
            assert.equal(seededWeekFor(week)?.generatorVersion, seededGeneratorVersionFor(monday), week);
        }
    });
});

void describe('raidWeekMonday', () => {
    void it('is the game day each ISO week opens on', () => {
        assert.equal(raidWeekMonday('2026-W50'), '2026-12-07');
        assert.equal(raidWeekMonday('2026-W01'), '2025-12-29');
        assert.equal(raidWeekMonday('2026-W53'), '2026-12-28');
        assert.equal(raidWeekMonday('2027-W01'), '2027-01-04');
        assert.equal(raidWeekMonday('2025-W53'), null);
        assert.equal(raidWeekMonday('2026-W54'), null);
        assert.equal(raidWeekMonday('2026-12-07'), null);
    });

    void it('agrees with gameWeekKey on the Monday it names', () => {
        for (let week = '2026-W40'; week <= '2027-W10'; ) {
            const monday = raidWeekMonday(week);
            assert.ok(monday, week);
            assert.equal(new Date(`${monday}T00:00:00.000Z`).getUTCDay(), 1, week);
            // Noon New York on that Monday is inside its game day.
            assert.equal(gameWeekKey(new Date(`${monday}T17:00:00.000Z`)), week);
            const next = addRaidWeeks(week, 1);
            assert.ok(next);
            week = next;
        }
    });
});

void describe('seededWeekFor and the weekly schedule (doc 87 Q5)', () => {
    void it('refuses a malformed week or one its year lacks', () => {
        for (const key of ['', '2026-W00', '2026-W54', '2025-W53', '2026-12-12', '2026W50']) {
            assert.equal(seededWeekFor(key), null, key);
            assert.equal(seededPresetForWeekKey(key), null, key);
        }
    });

    void it('is a weekly run: 99 floors, contents pinned, the preset attached', () => {
        const week = seededWeekFor('2026-W50');
        assert.ok(week);
        assert.equal(week.mode, 'weekly');
        assert.equal(week.contents, 'pinned');
        assert.equal(week.floors, 99);
        assert.equal(week.floors, SEEDED_RUN_FLOORS_BY_MODE.weekly);
        assert.equal(week.preset, seededPresetForWeekKey('2026-W50'));
    });

    void it('keeps its first eight rows in order (append only)', () => {
        assert.deepEqual(SEEDED_WEEKLY_SCHEDULE.slice(0, 8).map(preset => preset.id), [
            'kanto-starters',
            'johto-starters',
            'hoenn-starters',
            'sinnoh-starters',
            'guild-apprentices',
            'fighting-spirit',
            'after-dark',
            'rough-scales',
        ]);
    });

    void it('rotates one row a week and never repeats a preset two weeks running', () => {
        const n = SEEDED_WEEKLY_SCHEDULE.length;
        let week = '2026-W50';
        const ids: string[] = [];
        for (let i = 0; i < 3 * n; i++) {
            const preset = seededPresetForWeekKey(week);
            assert.ok(preset, week);
            ids.push(preset.id);
            const next = addRaidWeeks(week, 1);
            assert.ok(next);
            week = next;
        }
        for (let i = 1; i < ids.length; i++) assert.notEqual(ids[i], ids[i - 1], `week ${i}`);
        assert.equal(new Set(ids).size, n);
    });

    void it('authors every row like a dojo bout, against the shared catalogs', () => {
        const species = new Map(SPECIES_CATALOG.map(entry => [entry.name, entry]));
        const ids = new Set<string>();
        for (const preset of SEEDED_WEEKLY_SCHEDULE) {
            assert.match(preset.id, /^[a-z]+(-[a-z]+)*$/, preset.id);
            assert.ok(!ids.has(preset.id), `${preset.id} is unique`);
            ids.add(preset.id);

            assert.equal(preset.team.length, 3, `${preset.id}: leader and two partners`);
            for (const member of preset.team) {
                const where = `${preset.id}: ${member.species}`;
                const entry = species.get(member.species);
                assert.ok(entry, `${where} is in SPECIES_CATALOG`);
                assert.equal(entry.dexNo, member.dexNo, where);
                assert.equal(entry.battleOnly, false, where);
                assert.ok(Number.isInteger(member.level) && member.level >= 1 && member.level <= 100, where);
                assert.ok(member.moves.length >= 1 && member.moves.length <= 4, where);
                assert.equal(new Set(member.moves).size, member.moves.length, `${where}: no move twice`);
                if (member.heldItem !== null) {
                    assert.ok(Object.hasOwn(TRADE_RULES, member.heldItem), `${where}: ${member.heldItem} is a registry item`);
                    assert.equal(TRADE_RULES[member.heldItem].category, 'held', `${where} holds ${member.heldItem}`);
                }
            }

            const bagIds = preset.bag.map(stack => stack.itemId);
            assert.equal(new Set(bagIds).size, bagIds.length, `${preset.id}: one stack per item`);
            for (const stack of preset.bag) {
                assert.ok(Object.hasOwn(TRADE_RULES, stack.itemId), `${preset.id}: ${stack.itemId} is a registry item`);
                assert.ok(Number.isInteger(stack.qty) && stack.qty >= 1, `${preset.id}: ${stack.itemId}`);
            }
            // A one-way descent: an Escape Orb would only end the attempt.
            assert.ok(!bagIds.includes('escape_orb'), preset.id);
        }
    });
});

void describe('the week\'s omen (pmd-online doc 95 §1.3, ticket RM-1)', () => {
    /**
     * The golden vectors: the week before `fromWeek` has none, `fromWeek` is
     * Trawl (owner, 2026-12-21: Trawl first), the week after Hallucination,
     * then the two alternate, across 2027 into 2028 and over a 53-week year.
     */
    const GOLDEN_OMENS: Readonly<Record<string, string | null>> = {
        '2026-W50': null,
        '2026-W52': null,
        '2026-W53': null,
        '2027-W01': null,
        '2027-W02': 'trawl',
        '2027-W03': 'hallucination',
        '2027-W04': 'trawl',
        '2027-W05': 'hallucination',
        '2027-W51': 'hallucination',
        '2027-W52': 'trawl',
        '2028-W01': 'hallucination',
        '2028-W02': 'trawl',
        // 2032 has 53 ISO weeks: W53 and 2033-W01 still alternate.
        '2032-W52': 'trawl',
        '2032-W53': 'hallucination',
        '2033-W01': 'trawl',
    };

    void it('deals the golden vectors, on seededWeekFor and on its own', () => {
        for (const [week, omen] of Object.entries(GOLDEN_OMENS)) {
            assert.equal(seededModifierForWeekKey(week), omen, week);
            assert.equal(seededWeekFor(week)?.modifier, omen, week);
        }
    });

    void it('keeps its rotation: Trawl first, then Hallucination (append only)', () => {
        assert.deepEqual(SEEDED_WEEKLY_MODIFIERS.ids.slice(0, 2), ['trawl', 'hallucination']);
        assert.equal(new Set(SEEDED_WEEKLY_MODIFIERS.ids).size, SEEDED_WEEKLY_MODIFIERS.ids.length);
        assert.ok(Object.isFrozen(SEEDED_WEEKLY_MODIFIERS));
        assert.ok(Object.isFrozen(SEEDED_WEEKLY_MODIFIERS.ids));
    });

    void it('starts in a week after the one it shipped in, so no week in progress gains one', () => {
        const { fromWeek } = SEEDED_WEEKLY_MODIFIERS;
        assert.equal(fromWeek, '2027-W02');
        assert.ok(raidWeekMonday(fromWeek), 'fromWeek is a real game week');
        // Written in 2026-W52; it may move later before its Monday, never earlier.
        const firstMonday = raidWeekMonday(fromWeek);
        assert.ok(firstMonday !== null && firstMonday > '2026-12-27', firstMonday ?? 'null');
        const before = addRaidWeeks(fromWeek, -1);
        assert.ok(before);
        assert.equal(seededModifierForWeekKey(before), null);
        assert.equal(seededModifierForWeekKey(fromWeek), SEEDED_WEEKLY_MODIFIERS.ids[0]);
    });

    void it('moves one id a week, every week, for three years from fromWeek', () => {
        const { ids, fromWeek } = SEEDED_WEEKLY_MODIFIERS;
        let week: string = fromWeek;
        for (let i = 0; i < 3 * 53; i++) {
            assert.equal(seededModifierForWeekKey(week), ids[i % ids.length], week);
            const next = addRaidWeeks(week, 1);
            assert.ok(next);
            week = next;
        }
    });

    void it('is null for a malformed week or one its year lacks', () => {
        for (const key of ['', '2027-W00', '2027-W54', '2025-W53', '2027-01-11', '2027W02']) {
            assert.equal(seededModifierForWeekKey(key), null, key);
        }
    });

    void it('never rides on the Daily Descent', () => {
        for (const day of [...GOLDEN_DAYS, '2027-01-11', '2027-01-18', '2028-01-03']) {
            const run = seededRunFor(day);
            assert.ok(run, day);
            assert.ok(!('modifier' in run), day);
        }
    });

    void it('is the same omen for every key of the week the client can reach', () => {
        // Noon New York on each day of 2027-W02 is inside that game week.
        for (let day = 11; day <= 17; day++) {
            const key = gameWeekKey(new Date(`2027-01-${day}T17:00:00.000Z`));
            assert.equal(key, '2027-W02');
            assert.equal(seededWeekFor(key)?.modifier, 'trawl');
        }
    });
});
