import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import {
    WORLD_RECENT_CHAT_MAX,
    WORLD_RECENT_CHAT_MAX_AGE_MS,
    WORLD_REPORT_WINDOW_MS,
    WorldRecentFrameSchema,
    parseWorldClientFrame,
    parseWorldServerFrame,
} from '../src';

/**
 * The room's recent chat (owner 2026-12-10, epic #84): the relay replays a
 * room's last few lines to whoever enters it, so a join or a dropped
 * connection does not lose the thread.
 */

const line = (over: Record<string, unknown> = {}) => ({
    from: 'p1',
    alias: 'Brave Mudkip',
    d: { k: 'q', p: 'greet.hello', t: '', ts: 1, seq: 0 },
    ago: 1_000,
    ...over,
});

async function runTests(): Promise<void> {
    await describe('the recent frame', async () => {
        await it('round-trips through the server parser', () => {
            const frame = { t: 'recent', room: 'hub', lines: [line(), line({ from: 'p2', ago: 0 })] };
            assert.deepEqual(WorldRecentFrameSchema.parse(frame), frame);
            assert.deepEqual(parseWorldServerFrame(JSON.stringify(frame)), frame);
        });

        await it('is a server frame only', () => {
            assert.equal(parseWorldClientFrame(JSON.stringify({ t: 'recent', room: 'hub', lines: [] })), null);
        });

        await it('holds at most WORLD_RECENT_CHAT_MAX lines', () => {
            assert.equal(WORLD_RECENT_CHAT_MAX, 20);
            const lines = Array.from({ length: WORLD_RECENT_CHAT_MAX + 1 }, () => line());
            assert.equal(WorldRecentFrameSchema.safeParse({ t: 'recent', room: 'hub', lines }).success, false);
            assert.equal(parseWorldServerFrame(JSON.stringify({ t: 'recent', room: 'hub', lines })), null);
        });

        await it('keeps lines no older than the report window, so each can still be reported', () => {
            assert.equal(WORLD_RECENT_CHAT_MAX_AGE_MS, WORLD_REPORT_WINDOW_MS);
            for (const ago of [-1, WORLD_RECENT_CHAT_MAX_AGE_MS + 1, 1.5, '10', null]) {
                const frame = { t: 'recent', room: 'hub', lines: [line({ ago })] };
                assert.equal(WorldRecentFrameSchema.safeParse(frame).success, false, String(ago));
            }
        });

        await it('skips a line it cannot read and keeps the rest (lenient, audit LIB-32)', () => {
            const frame = {
                t: 'recent',
                room: 'hub',
                lines: [line({ from: 'bad id!' }), line({ alias: '' }), line({ from: 'p3' })],
            };
            const parsed = parseWorldServerFrame(JSON.stringify(frame));
            assert.deepEqual(parsed, { t: 'recent', room: 'hub', lines: [line({ from: 'p3' })] });
        });

        await it('drops the frame for a room this build does not know', () => {
            assert.equal(parseWorldServerFrame(JSON.stringify({ t: 'recent', room: 'moon', lines: [] })), null);
        });
    });
}

runTests().catch((error: unknown) => {
    console.error(error);
    process.exitCode = 1;
});
