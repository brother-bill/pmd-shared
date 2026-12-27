import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { UNLOCK_FLAG_REASONS, UnlockPrereqSnapshotSchema, UnlockRunRefSchema, checkUnlockLedger } from '../src';
import type { UnlockLedgerRow, UnlockRunRef } from '../src';

const BASE_AT = Date.parse('2026-12-01T10:00:00.000Z');
const at = (minutes: number) => new Date(BASE_AT + minutes * 60_000).toISOString();

function row(minutes: number, kind: UnlockLedgerRow['kind'], unlockId: string, snapshot: object = {}): UnlockLedgerRow {
    return {
        eventId: `${kind}-${unlockId}-${minutes}`, kind, unlockId, occurredAt: at(minutes), receivedAt: at(minutes),
        snapshot: UnlockPrereqSnapshotSchema.parse(snapshot),
    };
}

/** A save whose only open dungeon is Tiny Woods. */
const baseline = row(0, 'baseline', 'baseline', { unlockedIds: ['tiny-woods'] });

const RUN: UnlockRunRef = { dungeonId: 'mt-steel', floor: 9, seed: '7' };

/** Mt. Steel cleared, a dungeon this save has not opened. */
function clear(minutes: number, run: UnlockRunRef | null, clearedIds: string[] = []): UnlockLedgerRow {
    return row(minutes, 'dungeon-clear', 'mt-steel', { unlockedIds: ['tiny-woods'], clearedIds, run });
}

const reasons = (rows: UnlockLedgerRow[]) => checkUnlockLedger(rows).map(verdict => verdict.flaggedReason);

void describe('checkUnlockLedger: a clear in a dungeon the save never opened', () => {
    void it('solo is clear-without-unlock, said outright or by an older client that sends no flag', () => {
        assert.deepEqual(reasons([baseline, clear(1, { ...RUN, party: false })]), [null, UNLOCK_FLAG_REASONS.clearWithoutUnlock]);
        assert.deepEqual(reasons([baseline, clear(1, RUN)]), [null, UNLOCK_FLAG_REASONS.clearWithoutUnlock]);
    });

    void it('in a party needs no earlier unlock', () => {
        assert.deepEqual(reasons([baseline, clear(1, { ...RUN, party: true })]), [null, null]);
    });

    void it('solo after an unlock is fine', () => {
        const unlock = row(1, 'dungeon-unlock', 'mt-steel', { unlockedIds: ['tiny-woods'] });
        assert.deepEqual(reasons([baseline, unlock, clear(2, RUN)]), [null, null, null]);
    });

    void it('a party clear opens no door: a later solo clear still needs its unlock', () => {
        const rows = [baseline, clear(1, { ...RUN, party: true }), clear(2, RUN, ['mt-steel'])];
        assert.deepEqual(reasons(rows), [null, null, UNLOCK_FLAG_REASONS.clearWithoutUnlock]);
    });

    void it('a flagged solo clear is flagged once, not on every revisit', () => {
        const rows = [baseline, clear(1, RUN), clear(2, RUN, ['mt-steel'])];
        assert.deepEqual(reasons(rows), [null, UNLOCK_FLAG_REASONS.clearWithoutUnlock, null]);
    });

    void it('a party clear is excused the unlock and nothing else', () => {
        assert.deepEqual(reasons([baseline, clear(1, { ...RUN, floor: 0, party: true })]), [null, UNLOCK_FLAG_REASONS.clearWithoutRun]);
        assert.deepEqual(reasons([baseline, clear(1, { ...RUN, party: true }, ['sky-tower'])]), [null, UNLOCK_FLAG_REASONS.snapshotUnsupported]);
    });
});

void describe('UnlockRunRefSchema.party', () => {
    void it('is optional, and kept when sent', () => {
        assert.deepEqual(UnlockRunRefSchema.parse(RUN), RUN);
        assert.deepEqual(UnlockRunRefSchema.parse({ ...RUN, party: true }), { ...RUN, party: true });
        assert.equal(UnlockRunRefSchema.safeParse({ ...RUN, party: 'yes' }).success, false);
    });
});

void describe('the Pit order on a run\'s record', () => {
    const PIT_RUN: UnlockRunRef = { dungeonId: 'the-pit', floor: 100, seed: '7' };

    void it('is optional, and carries the day and the rule, a newer rule included', () => {
        assert.deepEqual(UnlockRunRefSchema.parse(PIT_RUN), PIT_RUN);
        for (const order of [{ pitDay: '2027-01-04', pitRule: 1 }, { pitRule: 0 }, { pitDay: '2027-01-04', pitRule: 9 }]) {
            assert.deepEqual(UnlockRunRefSchema.parse({ ...PIT_RUN, ...order }), { ...PIT_RUN, ...order });
        }
    });

    void it('is a day key and a whole number', () => {
        for (const order of [{ pitDay: 'today' }, { pitDay: '2027-1-4' }, { pitRule: -1 }, { pitRule: 1.5 }]) {
            assert.equal(UnlockRunRefSchema.safeParse({ ...PIT_RUN, ...order }).success, false, JSON.stringify(order));
        }
    });
});
