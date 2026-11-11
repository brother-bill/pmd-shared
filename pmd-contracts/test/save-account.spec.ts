import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import {
    PutSaveRequestSchema,
    SAVE_ERRORS,
    SAVE_SCHEMA_VERSION,
    SaveAccountIdSchema,
    SaveResponseSchema,
} from '../src';

const stamp = '2026-11-11T12:00:00.000Z';
const blob = {
    profile: { id: 'main', teamName: 'Team', money: 0, rankPoints: 0, storyFlags: {}, updatedAt: stamp },
    roster: [], bag: [], storage: [], missions: [], savedAt: stamp, schemaVersion: SAVE_SCHEMA_VERSION,
    progress: { id: 'main', highestUnlockedIndex: 1, clearedIds: [], updatedAt: stamp },
};

void describe('save account binding (ticket #4061)', () => {
    void it('a PUT may name the account it is for, and need not', () => {
        assert.equal(PutSaveRequestSchema.parse({ ...blob, expectedAccountId: 7 }).expectedAccountId, 7);
        // A client from before the field still parses: absent means unchecked.
        assert.equal(PutSaveRequestSchema.parse(blob).expectedAccountId, undefined);
    });

    void it('refuses an account id that is not a positive whole number', () => {
        for (const bad of [0, -1, 1.5, '7', null]) {
            assert.equal(PutSaveRequestSchema.safeParse({ ...blob, expectedAccountId: bad }).success, false, String(bad));
            assert.equal(SaveAccountIdSchema.safeParse(bad).success, false, String(bad));
        }
    });

    void it('a response says whose save it is, and an old response without it still parses', () => {
        const answered = { savedAt: null, schemaVersion: null, blob: null, revision: 0, slot: 1 };
        assert.equal(SaveResponseSchema.parse({ ...answered, accountId: 42 }).accountId, 42);
        assert.equal(SaveResponseSchema.parse(answered).accountId, undefined);
    });

    void it('the mismatch refusal has its own code, distinct from the revision one', () => {
        assert.equal(SAVE_ERRORS.accountMismatch, 'save.accountMismatch');
        assert.notEqual(SAVE_ERRORS.accountMismatch, SAVE_ERRORS.superseded);
    });
});
