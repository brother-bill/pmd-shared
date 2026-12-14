import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import {
    EGG_BOARD_CHANCE,
    EGG_HATCH_SLACK_MINUTES,
    RegisterOriginSchema,
    boardEgg,
    eggHatchDueAt,
    gameDayKey,
    nextGameDayRollover,
} from '../src';

const MINUTE = 60_000;
const HOUR = 60 * MINUTE;

const at = (iso: string) => new Date(iso);
const hoursBetween = (from: Date, to: Date) => (to.getTime() - from.getTime()) / HOUR;

/** True when a daily roll (02:00 New York) falls exactly at `instant`. */
function isRoll(instant: Date): boolean {
    return gameDayKey(new Date(instant.getTime() - 1)) !== gameDayKey(instant);
}

async function runTests(): Promise<void> {
    await describe('eggHatchDueAt (doc 91 §2.1: the first daily roll after about a day)', async () => {
        // January: New York is UTC-5, so the 02:00 roll is 07:00Z.
        await it('hatches an Egg that arrives just after a roll at the next roll, a little under a day on', () => {
            const arrived = at('2026-01-10T07:10:00Z'); // 02:10 New York
            const due = eggHatchDueAt(arrived);
            assert.equal(due.toISOString(), '2026-01-11T07:00:00.000Z');
            assert.equal(hoursBetween(arrived, due), 23 + 50 / 60);
        });

        await it('makes any other arrival wait through the next roll for the one after', () => {
            // 09:00 New York: the next roll is 17 hours on, too soon.
            assert.equal(eggHatchDueAt(at('2026-01-10T14:00:00Z')).toISOString(), '2026-01-12T07:00:00.000Z');
            // 01:30 New York: the roll half an hour away is skipped, 24½ hours on.
            const late = at('2026-01-10T06:30:00Z');
            const due = eggHatchDueAt(late);
            assert.equal(due.toISOString(), '2026-01-11T07:00:00.000Z');
            assert.equal(hoursBetween(late, due), 24.5);
        });

        await it('draws the slack line at the hour after a roll, half open', () => {
            assert.equal(EGG_HATCH_SLACK_MINUTES, 60);
            // At the roll itself: 24 hours.
            assert.equal(eggHatchDueAt(at('2026-01-10T07:00:00Z')).toISOString(), '2026-01-11T07:00:00.000Z');
            // The last millisecond of the slack hour: the next roll.
            assert.equal(eggHatchDueAt(at('2026-01-10T07:59:59.999Z')).toISOString(), '2026-01-11T07:00:00.000Z');
            // 03:00 New York exactly: the roll after the next, 47 hours on.
            const edge = at('2026-01-10T08:00:00Z');
            assert.equal(eggHatchDueAt(edge).toISOString(), '2026-01-12T07:00:00.000Z');
            assert.equal(hoursBetween(edge, eggHatchDueAt(edge)), 47);
        });

        await it('lands on a roll, never earlier than a day less the slack, across both clock changes', () => {
            // A sweep every 7 minutes over the 2026 spring-forward (8 March) and
            // fall-back (1 November) weeks, and a plain summer week.
            for (const startIso of ['2026-03-05T00:00:00Z', '2026-07-01T00:00:00Z', '2026-10-29T00:00:00Z']) {
                const start = at(startIso).getTime();
                for (let t = start; t < start + 6 * 24 * HOUR; t += 7 * MINUTE) {
                    const arrived = new Date(t);
                    const due = eggHatchDueAt(arrived);
                    const waited = hoursBetween(arrived, due);
                    assert.ok(isRoll(due), `${arrived.toISOString()} → ${due.toISOString()} is not a roll`);
                    assert.ok(waited >= 24 - EGG_HATCH_SLACK_MINUTES / 60, `${arrived.toISOString()} waited ${waited}h`);
                    assert.ok(waited < 48, `${arrived.toISOString()} waited ${waited}h`);
                    // The roll before it came too soon (one exactly a day less the slack
                    // on is skipped, as 03:00 is above): no earlier roll met the rule.
                    // (A game day is 23 to 25 hours, so 26 hours back is inside the day
                    // before the one `due` ends.)
                    const rollBefore = nextGameDayRollover(new Date(due.getTime() - 26 * HOUR));
                    assert.ok(
                        hoursBetween(arrived, rollBefore) <= 24 - EGG_HATCH_SLACK_MINUTES / 60,
                        `${arrived.toISOString()} skipped the roll at ${rollBefore.toISOString()}`,
                    );
                }
            }
        });
    });

    await describe('boardEgg (doc 91 §3.1: a daily notice\'s "???")', async () => {
        const ids = Array.from({ length: 20_000 }, (_, i) => `2026-12-14:${i}`);

        await it('is decided by the notice id alone', () => {
            for (const id of ids.slice(0, 200)) {
                assert.equal(boardEgg({ id, kind: 'daily' }), boardEgg({ id, kind: 'daily' }));
            }
        });

        await it(`gives about ${EGG_BOARD_CHANCE * 100}% of daily notices an Egg`, () => {
            const share = ids.filter(id => boardEgg({ id, kind: 'daily' })).length / ids.length;
            assert.ok(Math.abs(share - EGG_BOARD_CHANCE) < 0.006, `share ${share}`);
        });

        await it('never gives a story job or a player rescue one', () => {
            const eggIds = ids.filter(id => boardEgg({ id, kind: 'daily' }));
            assert.ok(eggIds.length > 0);
            for (const id of eggIds) {
                assert.equal(boardEgg({ id, kind: 'story' }), false, id);
                assert.equal(boardEgg({ id, kind: 'player-rescue' }), false, id);
            }
        });
    });

    await describe('the register origin', async () => {
        await it('names a hatch as `egg`', () => {
            assert.equal(RegisterOriginSchema.safeParse('egg').success, true);
        });
    });
}

runTests().catch((error: unknown) => {
    console.error(error);
    process.exitCode = 1;
});
