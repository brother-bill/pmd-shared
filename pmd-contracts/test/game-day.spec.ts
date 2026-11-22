import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import {
    DailyResponseSchema,
    GAME_DAY_RULE,
    RaidResponseSchema,
    gameCivilMinutes,
    gameDayKey,
    gameDayStart,
    gameWeekKey,
    healGameDayStamp,
    nextGameDayRollover,
    parseDayKey,
} from '../src';

const MINUTE = 60_000;
const HOUR = 60 * MINUTE;

const at = (iso: string) => new Date(iso);

/** The instant game day `key` begins, found from an instant inside the day before. */
function startOf(key: string): Date {
    const date = parseDayKey(key);
    assert.ok(date, `bad key ${key}`);
    // 12:00Z on the previous calendar date is always inside the previous game day.
    return nextGameDayRollover(new Date(date.getTime() - 12 * HOUR));
}

function lengthHours(key: string): number {
    const start = startOf(key);
    assert.equal(gameDayKey(start), key);
    return (nextGameDayRollover(start).getTime() - start.getTime()) / HOUR;
}

/** Asserts `key` runs exactly [startIso, endIso). */
function assertDaySpan(key: string, startIso: string, endIso: string) {
    const start = at(startIso);
    const end = at(endIso);
    assert.equal(gameDayKey(new Date(start.getTime() - 1)), previousKey(key), `just before ${startIso}`);
    assert.equal(gameDayKey(start), key, `at ${startIso}`);
    assert.equal(gameDayKey(new Date(end.getTime() - 1)), key, `just before ${endIso}`);
    assert.notEqual(gameDayKey(end), key, `at ${endIso}`);
    assert.equal(nextGameDayRollover(new Date(start.getTime() - MINUTE)).toISOString(), start.toISOString());
    assert.equal(nextGameDayRollover(start).toISOString(), end.toISOString());
}

function nextKey(key: string): string {
    const date = parseDayKey(key);
    assert.ok(date);
    return new Date(date.getTime() + 24 * HOUR).toISOString().slice(0, 10);
}

function previousKey(key: string): string {
    const date = parseDayKey(key);
    assert.ok(date);
    return new Date(date.getTime() - 24 * HOUR).toISOString().slice(0, 10);
}

async function runTests(): Promise<void> {
    await describe('GAME_DAY_RULE', async () => {
        await it('states version 1: 02:00 America/New_York', () => {
            assert.deepEqual(GAME_DAY_RULE, { version: 1, timeZone: 'America/New_York', startHour: 2 });
        });
    });

    await describe('gameDayKey', async () => {
        await it('rolls an ordinary EDT day at 06:00Z, a minute either side', () => {
            assert.equal(gameDayKey(at('2026-07-15T05:59:00Z')), '2026-07-14');
            assert.equal(gameDayKey(at('2026-07-15T06:00:00Z')), '2026-07-15');
            assert.equal(gameDayKey(at('2026-07-15T06:01:00Z')), '2026-07-15');
            assertDaySpan('2026-07-15', '2026-07-15T06:00:00Z', '2026-07-16T06:00:00Z');
        });

        await it('rolls an ordinary EST day at 07:00Z, a minute either side', () => {
            assert.equal(gameDayKey(at('2026-01-15T06:59:00Z')), '2026-01-14');
            assert.equal(gameDayKey(at('2026-01-15T07:00:00Z')), '2026-01-15');
            assert.equal(gameDayKey(at('2026-01-15T07:01:00Z')), '2026-01-15');
            assertDaySpan('2026-01-15', '2026-01-15T07:00:00Z', '2026-01-16T07:00:00Z');
        });

        await it('keeps the New York date between 02:00 and midnight, even once UTC has moved on', () => {
            // 23:30 EDT on the 15th is 03:30Z on the 16th.
            assert.equal(gameDayKey(at('2026-07-16T03:30:00Z')), '2026-07-15');
        });

        await it('spring forward 2026-03-08: the day keyed that Sunday is 23h, 07:00Z → 06:00Z', () => {
            assertDaySpan('2026-03-08', '2026-03-08T07:00:00Z', '2026-03-09T06:00:00Z');
            assert.equal(lengthHours('2026-03-08'), 23);
            // The day before is a whole EST day.
            assert.equal(lengthHours('2026-03-07'), 24);
        });

        await it('spring forward 2027-03-14: 23h, 07:00Z → 06:00Z', () => {
            assertDaySpan('2027-03-14', '2027-03-14T07:00:00Z', '2027-03-15T06:00:00Z');
            assert.equal(lengthHours('2027-03-14'), 23);
        });

        await it('fall back 2026-11-01: the day keyed the Saturday is 25h, 06:00Z → 07:00Z', () => {
            assertDaySpan('2026-10-31', '2026-10-31T06:00:00Z', '2026-11-01T07:00:00Z');
            assert.equal(lengthHours('2026-10-31'), 25);
            // Both readings of 01:30 belong to the Saturday.
            assert.equal(gameDayKey(at('2026-11-01T05:30:00Z')), '2026-10-31'); // 01:30 EDT
            assert.equal(gameDayKey(at('2026-11-01T06:30:00Z')), '2026-10-31'); // 01:30 EST
            assert.equal(lengthHours('2026-11-01'), 24);
        });

        await it('fall back 2027-11-07: the day keyed 2027-11-06 is 25h, 06:00Z → 07:00Z', () => {
            assertDaySpan('2027-11-06', '2027-11-06T06:00:00Z', '2027-11-07T07:00:00Z');
            assert.equal(lengthHours('2027-11-06'), 25);
        });

        await it('crosses the year boundary: 2027-01-01 starts at 2027-01-01 07:00Z', () => {
            assert.equal(gameDayKey(at('2027-01-01T05:00:00Z')), '2026-12-31'); // 00:00 EST, Jan 1
            assertDaySpan('2027-01-01', '2027-01-01T07:00:00Z', '2027-01-02T07:00:00Z');
        });

        await it('ignores milliseconds: the boundary instant is exact', () => {
            assert.equal(gameDayKey(at('2026-01-15T06:59:59.999Z')), '2026-01-14');
            assert.equal(nextGameDayRollover(at('2026-01-15T06:59:59.999Z')).toISOString(), '2026-01-15T07:00:00.000Z');
        });
    });

    await describe('a minute-step sweep of 2026–2027', async () => {
        await it('gives every day 23, 24 or 25 hours, consecutive keys, and rollovers on every change', () => {
            const from = at('2026-01-01T07:00:00Z').getTime(); // 2026-01-01 starts
            const to = at('2028-01-01T07:00:00Z').getTime(); // 2028-01-01 starts
            const lengths = new Map<number, number>();
            let key = gameDayKey(new Date(from));
            assert.equal(key, '2026-01-01');
            let dayStart = from;
            let expectedNext = nextGameDayRollover(new Date(from)).getTime();
            let days = 0;

            for (let t = from + MINUTE; t <= to; t += MINUTE) {
                const k = gameDayKey(new Date(t));
                if (k === key) {
                    assert.ok(t < expectedNext, `${key} outlived its rollover at ${new Date(t).toISOString()}`);
                    continue;
                }
                assert.equal(t, expectedNext, `${key} → ${k} at ${new Date(t).toISOString()}`);
                assert.equal(previousKey(k), key, `keys skipped at ${new Date(t).toISOString()}`);
                // Exact to the millisecond, not just to the minute.
                assert.equal(gameDayKey(new Date(t - 1)), key);
                const hours = (t - dayStart) / HOUR;
                assert.ok(hours === 23 || hours === 24 || hours === 25, `${key} is ${hours}h`);
                lengths.set(hours, (lengths.get(hours) ?? 0) + 1);
                // From anywhere inside the day, the rollover is this change.
                assert.equal(nextGameDayRollover(new Date(t - 7 * HOUR - 13 * MINUTE)).getTime(), t);
                key = k;
                dayStart = t;
                expectedNext = nextGameDayRollover(new Date(t)).getTime();
                days++;
            }

            assert.equal(key, '2028-01-01');
            assert.equal(days, 730);
            // One spring-forward and one fall-back a year.
            assert.equal(lengths.get(23), 2);
            assert.equal(lengths.get(25), 2);
            assert.equal(lengths.get(24), 726);
        });
    });

    await describe('gameDayStart', async () => {
        const startIso = (key: string) => gameDayStart(key)?.toISOString();

        await it('starts an ordinary day at 02:00 New York: 07:00Z in EST, 06:00Z in EDT', () => {
            assert.equal(startIso('2026-01-15'), '2026-01-15T07:00:00.000Z');
            assert.equal(startIso('2026-07-04'), '2026-07-04T06:00:00.000Z');
            assert.equal(startIso('2027-01-01'), '2027-01-01T07:00:00.000Z');
        });

        await it('spring forward 2026-03-08: the Sunday starts at 03:00 EDT (07:00Z), the Monday at 06:00Z', () => {
            assert.equal(startIso('2026-03-07'), '2026-03-07T07:00:00.000Z');
            assert.equal(startIso('2026-03-08'), '2026-03-08T07:00:00.000Z');
            assert.equal(startIso('2026-03-09'), '2026-03-09T06:00:00.000Z');
        });

        await it('fall back 2026-11-01: the Saturday starts at 06:00Z, the Sunday at 02:00 EST (07:00Z)', () => {
            assert.equal(startIso('2026-10-31'), '2026-10-31T06:00:00.000Z');
            assert.equal(startIso('2026-11-01'), '2026-11-01T07:00:00.000Z');
            assert.equal(startIso('2026-11-02'), '2026-11-02T07:00:00.000Z');
        });

        await it('is the inverse of gameDayKey across both 2026 and 2027 DST changes, to the millisecond', () => {
            // Every day from 2026-03-01 to 2027-11-30: both springs and both falls.
            const from = parseDayKey('2026-03-01');
            assert.ok(from);
            let previousStart: Date | undefined;
            for (let t = from.getTime(); t <= at('2027-11-30T00:00:00Z').getTime(); t += 24 * HOUR) {
                const key = new Date(t).toISOString().slice(0, 10);
                const start = gameDayStart(key);
                assert.ok(start, key);
                assert.equal(gameDayKey(start), key, `gameDayKey(gameDayStart(${key}))`);
                assert.equal(gameDayKey(new Date(start.getTime() - 1)), previousKey(key), `the ms before ${key}`);
                // …and the other way round: any instant inside the day maps back to its start.
                assert.equal(gameDayStart(gameDayKey(new Date(start.getTime() + 13 * HOUR)))?.getTime(), start.getTime());
                if (previousStart) {
                    const hours = (start.getTime() - previousStart.getTime()) / HOUR;
                    assert.ok(hours === 23 || hours === 24 || hours === 25, `${previousKey(key)} is ${hours}h`);
                }
                previousStart = start;
            }
        });

        await it('agrees with nextGameDayRollover: a day ends where the next one starts', () => {
            for (const key of ['2026-03-08', '2026-10-31', '2027-03-14', '2027-11-06']) {
                const start = gameDayStart(key);
                assert.ok(start);
                assert.equal(nextGameDayRollover(start).toISOString(), startIso(nextKey(key)));
            }
        });

        await it('refuses an invalid key with null', () => {
            for (const key of ['', '2026-02-31', '2026-13-01', '2026-1-01', '2026-01-01T00:00', ' 2026-01-01', 'today', '20260101']) {
                assert.equal(gameDayStart(key), null, JSON.stringify(key));
            }
        });
    });

    await describe('gameCivilMinutes', async () => {
        await it('reads the New York wall clock, with fractions', () => {
            assert.equal(gameCivilMinutes(at('2026-07-01T16:00:00Z')), 12 * 60); // 12:00 EDT
            assert.equal(gameCivilMinutes(at('2026-01-01T17:00:00Z')), 12 * 60); // 12:00 EST
            assert.equal(gameCivilMinutes(at('2026-07-01T16:00:30.500Z')), 12 * 60 + 30.5 / 60);
            assert.equal(gameCivilMinutes(at('2026-07-01T04:00:00Z')), 0); // midnight EDT
            assert.equal(gameCivilMinutes(at('2026-07-01T03:59:59.999Z')), 24 * 60 - 1 / 60_000);
        });

        await it('jumps 02:00 → 03:00 on spring forward', () => {
            assert.equal(gameCivilMinutes(at('2026-03-08T06:59:00Z')), 119); // 01:59 EST
            assert.equal(gameCivilMinutes(at('2026-03-08T06:59:30Z')), 119.5);
            assert.equal(gameCivilMinutes(at('2026-03-08T07:00:00Z')), 180); // 03:00 EDT
            assert.equal(gameCivilMinutes(at('2027-03-14T07:00:00Z')), 180);
        });

        await it('repeats 01:00–01:59 on fall back', () => {
            assert.equal(gameCivilMinutes(at('2026-11-01T05:59:00Z')), 119); // 01:59 EDT
            assert.equal(gameCivilMinutes(at('2026-11-01T06:00:00Z')), 60); // 01:00 EST
            assert.equal(gameCivilMinutes(at('2026-11-01T06:59:00Z')), 119); // 01:59 EST
            assert.equal(gameCivilMinutes(at('2026-11-01T07:00:00Z')), 120); // 02:00 EST
            assert.equal(gameCivilMinutes(at('2027-11-07T06:00:00Z')), 60);
        });
    });

    await describe('gameWeekKey', async () => {
        await it('rolls the week on Monday at 02:00 EST (07:00Z), not at 00:00 UTC', () => {
            // Monday 2026-01-05.
            assert.equal(gameWeekKey(at('2026-01-05T00:00:00Z')), '2026-W01'); // Sunday 19:00 EST
            assert.equal(gameWeekKey(at('2026-01-05T06:59:00Z')), '2026-W01');
            assert.equal(gameWeekKey(at('2026-01-05T07:00:00Z')), '2026-W02');
            // Monday 2026-11-02, the first Monday after fall back.
            assert.equal(gameWeekKey(at('2026-11-02T06:59:00Z')), '2026-W44');
            assert.equal(gameWeekKey(at('2026-11-02T07:00:00Z')), '2026-W45');
        });

        await it('rolls on Monday at 02:00 EDT (06:00Z) in summer', () => {
            // Monday 2026-10-12.
            assert.equal(gameWeekKey(at('2026-10-12T05:59:00Z')), '2026-W41');
            assert.equal(gameWeekKey(at('2026-10-12T06:00:00Z')), '2026-W42');
        });

        await it('numbers by ISO week-year across New Year', () => {
            // Friday 2027-01-01 belongs to 2026-W53.
            assert.equal(gameWeekKey(at('2027-01-01T12:00:00Z')), '2026-W53');
            assert.equal(gameWeekKey(at('2027-01-04T07:00:00Z')), '2027-W01');
        });
    });

    await describe('healGameDayStamp', async () => {
        const today = '2026-10-04';

        await it('clamps a stamp from the future to today', () => {
            assert.equal(healGameDayStamp('2026-10-05', today), today);
            assert.equal(healGameDayStamp('2027-01-01', today), today);
        });

        await it('keeps today and past stamps as they are', () => {
            assert.equal(healGameDayStamp(today, today), today);
            assert.equal(healGameDayStamp('2026-10-03', today), '2026-10-03');
        });

        await it('keeps a missing stamp missing', () => {
            assert.equal(healGameDayStamp(undefined, today), undefined);
            assert.equal(healGameDayStamp('', today), '');
        });
    });

    await describe('dayRule on the wire', async () => {
        const daily = {
            dayKey: '2026-10-04',
            serverTime: '2026-10-04T12:00:00.000Z',
            visitor: { species: 'Pikachu', dexNo: 25, shiny: false },
            coinPrize: { itemId: 'oran_berry', money: 300 },
        };
        const raid = {
            weekKey: '2026-W40',
            serverTime: '2026-10-04T12:00:00.000Z',
            raid: { boss: 'Rayquaza', dexNo: 384, sourceDungeonId: 'sky-tower' },
            floors: 20,
        };

        await it('parses an old UTC server that omits it', () => {
            assert.equal(DailyResponseSchema.parse(daily).dayRule, undefined);
            assert.equal(RaidResponseSchema.parse(raid).dayRule, undefined);
        });

        await it('parses a game-day server that sends GAME_DAY_RULE.version', () => {
            assert.equal(DailyResponseSchema.parse({ ...daily, dayRule: GAME_DAY_RULE.version }).dayRule, 1);
            assert.equal(RaidResponseSchema.parse({ ...raid, dayRule: GAME_DAY_RULE.version }).dayRule, 1);
        });

        await it('rejects a rule version this client does not know', () => {
            assert.equal(DailyResponseSchema.safeParse({ ...daily, dayRule: 2 }).success, false);
            assert.equal(RaidResponseSchema.safeParse({ ...raid, dayRule: 2 }).success, false);
        });
    });
}

runTests().catch((error: unknown) => {
    console.error(error);
    process.exitCode = 1;
});
