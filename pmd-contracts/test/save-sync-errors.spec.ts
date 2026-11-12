import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { REGISTER_SYNC_ERRORS, SAVE_ERRORS, SAVE_SYNC_ERRORS } from '../src';

void describe('SAVE_SYNC_ERRORS (moved from api-time, audit APIPERF-17)', () => {
    void it('keeps the wire keys api-time answered with before the move', () => {
        // A client already maps these keys to `story.*` strings: a renamed one
        // would fall through to its generic error.
        assert.deepEqual(SAVE_SYNC_ERRORS, {
            stale: 'save.sync.stale',
            unreadableSavedAt: 'save.sync.unreadable-saved-at',
        });
    });

    void it('shares no key with the other save and register codes', () => {
        const others = new Set<string>([...Object.values(SAVE_ERRORS), ...Object.values(REGISTER_SYNC_ERRORS)]);
        for (const code of Object.values(SAVE_SYNC_ERRORS)) assert.equal(others.has(code), false, code);
    });
});
