import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import {
    WORLD_NOTICE_KINDS,
    WORLD_RESTART_NOTICE_MAX_MS,
    WorldClientFrameSchema,
    WorldNoticeFrameSchema,
    WorldServerFrameSchema,
    parseWorldClientFrame,
    parseWorldServerFrame,
} from '../src';

/**
 * The restart notice: the relay tells everyone seated that Zosma restarts in
 * `ms`, before `bye{restart}`.
 */

async function runTests(): Promise<void> {
    await describe('the notice frame', async () => {
        await it('round-trips through the server parser', () => {
            for (const ms of [0, 30_000, WORLD_RESTART_NOTICE_MAX_MS]) {
                const notice = { t: 'notice', kind: 'restart', ms };
                assert.deepEqual(WorldNoticeFrameSchema.parse(notice), notice);
                assert.deepEqual(parseWorldServerFrame(JSON.stringify(notice)), notice);
            }
        });

        await it('is a server frame only', () => {
            assert.ok((WorldServerFrameSchema.options as readonly unknown[]).includes(WorldNoticeFrameSchema));
            assert.ok(!(WorldClientFrameSchema.options as readonly unknown[]).includes(WorldNoticeFrameSchema));
            assert.equal(parseWorldClientFrame(JSON.stringify({ t: 'notice', kind: 'restart', ms: 30_000 })), null);
        });

        await it('knows only restart', () => {
            assert.deepEqual(WORLD_NOTICE_KINDS, ['restart']);
            assert.equal(parseWorldServerFrame(JSON.stringify({ t: 'notice', kind: 'maintenance', ms: 30_000 })), null);
        });

        await it('refuses an ms that is not a whole number from 0 to the maximum', () => {
            const notice = (ms: unknown) => ({ t: 'notice', kind: 'restart', ms });
            assert.equal(WORLD_RESTART_NOTICE_MAX_MS, 120_000);
            for (const ms of [-1, WORLD_RESTART_NOTICE_MAX_MS + 1, 1.5, '30000', null, Number.NaN]) {
                assert.equal(WorldNoticeFrameSchema.safeParse(notice(ms)).success, false, String(ms));
            }
            assert.equal(parseWorldServerFrame(JSON.stringify({ t: 'notice', kind: 'restart' })), null);
        });
    });
}

runTests().catch((error: unknown) => {
    console.error(error);
    process.exitCode = 1;
});
