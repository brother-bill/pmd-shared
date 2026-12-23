import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import {
    SUPPORTED_WORLD_PROTOCOL_VERSIONS,
    WORLD_PROTOCOL_VERSION,
    WORLD_UNKNOWN_BYE_REASON,
    WORLD_UNKNOWN_REFUSE_REASON,
    WorldClientFrameSchema,
    WorldServerFrameSchema,
    parseWorldClientFrame,
    parseWorldServerFrame,
} from '../src';

/**
 * Audit LIB-32: the relay and the client deploy apart and cached tabs outlive
 * both, so the wire has to tolerate the other side being a version ahead.
 */
async function runTests(): Promise<void> {
    await describe('supported protocol versions', async () => {
        await it('always holds the version the client sends, and never one newer', () => {
            const supported: readonly number[] = SUPPORTED_WORLD_PROTOCOL_VERSIONS;
            assert.ok(supported.includes(WORLD_PROTOCOL_VERSION));
            assert.equal(Math.max(...supported), WORLD_PROTOCOL_VERSION);
        });

        await it('does not take version 1 back (the owner wanted every peer drawing headings)', () => {
            const supported: readonly number[] = SUPPORTED_WORLD_PROTOCOL_VERSIONS;
            assert.equal(supported.includes(1), false);
        });
    });

    await describe('parseWorldServerFrame: strict where it must be', async () => {
        await it('still drops what is not a frame', () => {
            assert.equal(parseWorldServerFrame('not json'), null);
            assert.equal(parseWorldServerFrame(JSON.stringify([])), null);
            assert.equal(parseWorldServerFrame(JSON.stringify({ t: 'brandNew', x: 1 })), null);
            assert.equal(parseWorldServerFrame(JSON.stringify({ t: 'roster', set: 'nope', drop: [] })), null);
            assert.equal(parseWorldServerFrame(JSON.stringify({ t: 'peers', room: 'hub', join: [], leave: 7 })), null);
        });

        await it('drops a peers frame naming a room this build does not know', () => {
            const frame = { t: 'peers', room: 'beach', join: [], leave: [] };
            assert.equal(parseWorldServerFrame(JSON.stringify(frame)), null);
        });

        await it('passes a valid frame through unchanged', () => {
            const frame = {
                t: 'roster',
                full: 1,
                set: [{ id: 'p1', alias: 'Ann', room: 'hub' }],
                drop: ['p2'],
            };
            assert.deepEqual(parseWorldServerFrame(JSON.stringify(frame)), frame);
        });
    });

    await describe('parseWorldServerFrame: lenient where a newer relay may say more', async () => {
        await it('reads an unknown refuse reason as the fallback', () => {
            assert.deepEqual(parseWorldServerFrame(JSON.stringify({ t: 'refuse', reason: 'maintenance' })), {
                t: 'refuse',
                reason: WORLD_UNKNOWN_REFUSE_REASON,
            });
            assert.equal(WORLD_UNKNOWN_REFUSE_REASON, 'version');
            assert.deepEqual(parseWorldServerFrame(JSON.stringify({ t: 'refuse' })), {
                t: 'refuse',
                reason: WORLD_UNKNOWN_REFUSE_REASON,
            });
        });

        await it('reads an unknown bye reason as the fallback, which does not reconnect', () => {
            assert.deepEqual(parseWorldServerFrame(JSON.stringify({ t: 'bye', reason: 'drained' })), {
                t: 'bye',
                reason: WORLD_UNKNOWN_BYE_REASON,
            });
            assert.notEqual(WORLD_UNKNOWN_BYE_REASON, 'restart');
            // A known reason is never rewritten.
            assert.deepEqual(parseWorldServerFrame(JSON.stringify({ t: 'bye', reason: 'restart' })), {
                t: 'bye',
                reason: 'restart',
            });
        });

        await it('keeps the readable roster entries and drops the peers of the unreadable ones', () => {
            const frame = {
                t: 'roster',
                set: [
                    { id: 'p1', alias: 'Ann', room: 'hub' },
                    { id: 'p2', alias: 'Bo', room: 'beach' },
                    { id: 'p3', alias: 'Cy', room: null, away: 'tiny-woods', pt: 'abc' },
                    { id: 'p4', alias: 'Ed', room: 'hub', helper: 1 },
                    // Only 1 means a helper; anything else costs that entry, not the frame.
                    { id: 'p5', alias: 'Fay', room: 'hub', helper: 0 },
                    { id: '!!bad id!!', alias: 'Di', room: 'mall' },
                    'not an entry',
                ],
                drop: ['p9', 42],
            };
            assert.deepEqual(parseWorldServerFrame(JSON.stringify(frame)), {
                t: 'roster',
                set: [
                    { id: 'p1', alias: 'Ann', room: 'hub' },
                    { id: 'p3', alias: 'Cy', room: null, away: 'tiny-woods', pt: 'abc' },
                    { id: 'p4', alias: 'Ed', room: 'hub', helper: 1 },
                ],
                drop: ['p9', 'p2', 'p5'],
            });
        });

        await it('keeps the readable peers.join entries and moves the others to leave', () => {
            const frame = {
                t: 'peers',
                room: 'hub',
                join: [
                    { id: 'p1', d: { name: 'Ann', x: 3 } },
                    { id: 'p2', d: { nested: { no: 1 } } },
                    { id: 'p3' },
                ],
                leave: ['p4'],
            };
            assert.deepEqual(parseWorldServerFrame(JSON.stringify(frame)), {
                t: 'peers',
                room: 'hub',
                join: [{ id: 'p1', d: { name: 'Ann', x: 3 } }],
                leave: ['p4', 'p2', 'p3'],
            });
        });

        await it('applies the readable tick deltas and skips the rest', () => {
            const frame = { t: 'tick', s: { p1: { x: 1 }, p2: { arr: [1, 2] }, 'bad id!': { x: 2 } } };
            assert.deepEqual(parseWorldServerFrame(JSON.stringify(frame)), { t: 'tick', s: { p1: { x: 1 } } });
        });
    });

    await describe('the café frames (#4189)', async () => {
        const settings = { name: 'Bistro', menu: ['berry-tart'], theme: 'seaside', open: 0 };
        const cafe = { t: 'cafe', status: 'vacant', chef: null, waitlist: [], settings, crew: [], orders: [] };

        await it('are members of both unions', () => {
            assert.equal(WorldClientFrameSchema.safeParse({ t: 'cafe', op: 'active' }).success, true);
            assert.equal(WorldServerFrameSchema.safeParse(cafe).success, true);
            assert.deepEqual(parseWorldClientFrame(JSON.stringify({ t: 'cafe', op: 'order', dish: 'berry-tart' })), {
                t: 'cafe',
                op: 'order',
                dish: 'berry-tart',
            });
            assert.deepEqual(parseWorldServerFrame(JSON.stringify(cafe)), cafe);
        });

        await it('strip a key a newer relay adds, as every envelope does', () => {
            assert.deepEqual(parseWorldServerFrame(JSON.stringify({ ...cafe, later: 1 })), cafe);
        });

        await it('are read strictly: a café frame that does not parse is dropped whole', () => {
            assert.equal(parseWorldServerFrame(JSON.stringify({ ...cafe, status: 'renovating' })), null);
            assert.equal(parseWorldServerFrame(JSON.stringify({ ...cafe, crew: ['p1', 'p2', 'p3', 'p4', 'p5'] })), null);
            assert.equal(parseWorldClientFrame(JSON.stringify({ t: 'cafe', op: 'unknown' })), null);
        });
    });

    await describe('the Friends chat frames (doc 84)', async () => {
        const friends = { t: 'friends', token: 'a.b.c', open: 1 };
        const dm = { t: 'dm', to: '8', d: { k: 'q', q: 'hello' } };
        const server = [
            { t: 'dm', from: '7', d: { k: 't', t: 'hi' } },
            { t: 'dmRe', to: '8', r: 'unreachable' },
            { t: 'friendsOnline', ids: ['8'] },
        ];

        await it('are members of both unions', () => {
            for (const frame of [friends, dm]) {
                assert.equal(WorldClientFrameSchema.safeParse(frame).success, true, frame.t);
                assert.deepEqual(parseWorldClientFrame(JSON.stringify(frame)), frame);
            }
            for (const frame of server) {
                assert.equal(WorldServerFrameSchema.safeParse(frame).success, true, frame.t);
                assert.deepEqual(parseWorldServerFrame(JSON.stringify(frame)), frame);
            }
        });

        await it('strip a key a newer side adds, as every envelope does', () => {
            assert.deepEqual(parseWorldClientFrame(JSON.stringify({ ...friends, later: 1 })), friends);
            for (const frame of server) assert.deepEqual(parseWorldServerFrame(JSON.stringify({ ...frame, later: 1 })), frame);
        });

        await it('are not frames the other way: a client never sends dmRe or friendsOnline, nor the relay friends', () => {
            assert.equal(parseWorldClientFrame(JSON.stringify({ t: 'dmRe', to: '8', r: 'unreachable' })), null);
            assert.equal(parseWorldClientFrame(JSON.stringify({ t: 'friendsOnline', ids: [] })), null);
            assert.equal(parseWorldServerFrame(JSON.stringify(friends)), null);
            // A client's dm names a recipient; the relay's names a sender.
            assert.equal(parseWorldServerFrame(JSON.stringify(dm)), null);
        });
    });
}

runTests().catch((error: unknown) => {
    console.error(error);
    process.exitCode = 1;
});
