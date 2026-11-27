import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import {
    RAID_SCHEDULE,
    RAID_SOURCE_DUNGEON_IDS,
    RaidOverrideWeekSchema,
    RaidWeekSchema,
    addRaidWeeks,
    gameWeekKey,
    raidForWeekKey,
    resolveRaidWeek,
} from '../src';

void describe('the raid rotation', () => {
    void it('is unchanged: the boss of every week from 2026-W40 to 2027-W10', () => {
        // Pinned literals: an edit that inserts into, reorders or reindexes the
        // schedule changes a week players have already been told about.
        const expected: Record<string, string> = {
            '2026-W40': 'Palkia', '2026-W41': 'Darkrai', '2026-W42': 'Groudon', '2026-W43': 'Lugia',
            '2026-W44': 'Deoxys', '2026-W45': 'Arceus', '2026-W46': 'Rayquaza', '2026-W47': 'Mewtwo',
            '2026-W48': 'Dialga', '2026-W49': 'Kyogre', '2026-W50': 'Giratina', '2026-W51': 'Ho-Oh',
            '2026-W52': 'Palkia', '2026-W53': 'Darkrai', '2027-W01': 'Groudon', '2027-W02': 'Lugia',
            '2027-W03': 'Deoxys', '2027-W04': 'Arceus', '2027-W05': 'Rayquaza', '2027-W06': 'Mewtwo',
            '2027-W07': 'Dialga', '2027-W08': 'Kyogre', '2027-W09': 'Giratina', '2027-W10': 'Ho-Oh',
        };
        const seen: Record<string, string> = {};
        for (let week = '2026-W40'; week <= '2027-W10'; ) {
            seen[week] = raidForWeekKey(week)?.boss ?? 'none';
            const next = addRaidWeeks(week, 1);
            assert.ok(next !== null);
            week = next;
        }
        assert.deepEqual(seen, expected);
    });

    void it('keeps its first twelve rows in order', () => {
        assert.deepEqual(
            RAID_SCHEDULE.slice(0, 12).map(week => `${week.boss}:${week.dexNo}:${week.sourceDungeonId}`),
            [
                'Rayquaza:384:sky-tower',
                'Mewtwo:150:western-cave',
                'Dialga:483:temporal-tower',
                'Kyogre:382:stormy-sea',
                'Giratina:487:world-abyss',
                'Ho-Oh:250:mt-faraway',
                'Palkia:484:spacial-rift',
                'Darkrai:491:dark-crater',
                'Groudon:383:magma-cavern',
                'Lugia:249:surrounded-sea',
                'Deoxys:386:meteor-cave',
                'Arceus:493:hidden-land',
            ],
        );
    });
});

void describe('RAID_SOURCE_DUNGEON_IDS', () => {
    void it('is every scheduled dungeon once, in schedule order', () => {
        const ids = [...new Set(RAID_SCHEDULE.map(week => week.sourceDungeonId))];
        assert.deepEqual([...RAID_SOURCE_DUNGEON_IDS], ids);
        assert.equal(new Set(RAID_SOURCE_DUNGEON_IDS).size, RAID_SOURCE_DUNGEON_IDS.length);
        assert.ok(Object.isFrozen(RAID_SOURCE_DUNGEON_IDS));
    });
});

void describe('RaidOverrideWeekSchema', () => {
    void it('is a raid week whose dungeon the schedule uses', () => {
        const week = { boss: 'Zapdos', dexNo: 145, sourceDungeonId: 'sky-tower' };
        assert.deepEqual(RaidOverrideWeekSchema.parse(week), week);
        for (const id of RAID_SOURCE_DUNGEON_IDS) {
            assert.equal(RaidOverrideWeekSchema.safeParse({ ...week, sourceDungeonId: id }).success, true, id);
        }
        assert.equal(RaidWeekSchema.safeParse({ ...week, sourceDungeonId: 'beach-cave' }).success, true);
        for (const sourceDungeonId of ['beach-cave', 'Sky-Tower', '']) {
            assert.equal(RaidOverrideWeekSchema.safeParse({ ...week, sourceDungeonId }).success, false, sourceDungeonId);
        }
        assert.equal(RaidOverrideWeekSchema.safeParse({ ...week, dexNo: 0 }).success, false);
        assert.equal(RaidOverrideWeekSchema.safeParse({ ...week, dexNo: 1026 }).success, false);
        assert.notEqual(RaidOverrideWeekSchema, RaidWeekSchema, 'its own component');
    });
});

void describe('addRaidWeeks', () => {
    void it('steps one week at a time across W52, W53 and year ends', () => {
        // 2026 has 53 ISO weeks (it starts on a Thursday); 2025 and 2027 have 52.
        assert.equal(addRaidWeeks('2026-W52', 1), '2026-W53');
        assert.equal(addRaidWeeks('2026-W53', 1), '2027-W01');
        assert.equal(addRaidWeeks('2026-W52', 2), '2027-W01');
        assert.equal(addRaidWeeks('2025-W52', 1), '2026-W01');
        assert.equal(addRaidWeeks('2027-W52', 1), '2028-W01');
        assert.equal(addRaidWeeks('2020-W53', 1), '2021-W01');
        assert.equal(addRaidWeeks('2026-W49', 1), '2026-W50');
        assert.equal(addRaidWeeks('2026-W09', 1), '2026-W10');
    });

    void it('steps backwards across year ends', () => {
        assert.equal(addRaidWeeks('2027-W01', -1), '2026-W53');
        assert.equal(addRaidWeeks('2026-W01', -1), '2025-W52');
        assert.equal(addRaidWeeks('2021-W01', -1), '2020-W53');
        assert.equal(addRaidWeeks('2026-W10', -1), '2026-W09');
    });

    void it('steps many weeks, and zero is the week itself', () => {
        assert.equal(addRaidWeeks('2026-W49', 0), '2026-W49');
        assert.equal(addRaidWeeks('2026-W01', 53), '2027-W01');
        assert.equal(addRaidWeeks('2025-W01', 52), '2026-W01');
        assert.equal(addRaidWeeks('2025-W01', 52 + 53), '2027-W01');
        assert.equal(addRaidWeeks('2027-W01', -(52 + 53)), '2025-W01');
        for (const [start, n] of [['2026-W49', 17], ['2019-W30', 400], ['2030-W01', -333]] as const) {
            const forward = addRaidWeeks(start, n);
            assert.ok(forward !== null);
            assert.equal(addRaidWeeks(forward, -n), start, `${start} ± ${n}`);
        }
    });

    void it('agrees with gameWeekKey, week after week, for two years', () => {
        // Each Wednesday noon UTC is mid-game-week whatever New York's offset.
        let instant = Date.UTC(2025, 11, 31, 12);
        let week = gameWeekKey(new Date(instant));
        for (let i = 0; i < 104; i++) {
            instant += 7 * 86_400_000;
            const next = gameWeekKey(new Date(instant));
            assert.equal(addRaidWeeks(week, 1), next, `after ${week}`);
            week = next;
        }
    });

    void it('is null for a malformed key or a week its year lacks', () => {
        for (const key of ['2025-W53', '2027-W53', '2026-W00', '2026-W54', '2026-W9', 'W49', '', '2026-w49']) {
            assert.equal(addRaidWeeks(key, 1), null, key);
        }
    });

    void it('throws on a fractional or unsafe step', () => {
        for (const n of [0.5, Number.NaN, Number.POSITIVE_INFINITY, 2 ** 53]) {
            assert.throws(() => addRaidWeeks('2026-W49', n), RangeError, String(n));
        }
    });
});

void describe('resolveRaidWeek', () => {
    const override = { boss: 'Zapdos', dexNo: 145, sourceDungeonId: 'sky-tower' };

    void it('is the override when there is one', () => {
        assert.deepEqual(resolveRaidWeek('2026-W49', override), override);
    });

    void it('is the rotation when there is none', () => {
        assert.deepEqual(resolveRaidWeek('2026-W49', null), raidForWeekKey('2026-W49'));
        assert.equal(resolveRaidWeek('2026-W49', null)?.boss, 'Kyogre');
    });

    void it('is null for a malformed key, override or not', () => {
        assert.equal(resolveRaidWeek('2026-W99', null), null);
        assert.equal(resolveRaidWeek('nope', override), null);
    });
});
