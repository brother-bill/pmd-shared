import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import {
    CAFE_DEFAULT_SETTINGS,
    CAFE_LIMITS,
    CAFE_ROOM,
    CAFE_TIMING_MS,
    WORLD_PUBLIC_ROOMS,
    WorldCafeClientFrameSchema,
    WorldCafeServerFrameSchema,
    WorldClientFrameSchema,
    WorldTicketClaimsSchema,
    parseWorldClientFrame,
    parseWorldServerFrame,
} from '../src';

/** #4189: the café's frames, its bounds and the ticket's optional `ca`. */

const settings = {
    name: 'The Berry Bistro',
    menu: ['berry-tart', 'oran-soup'],
    theme: 'seaside',
    open: 1,
};

const everyOp = [
    { t: 'cafe', op: 'volunteer' },
    { t: 'cafe', op: 'withdraw' },
    { t: 'cafe', op: 'accept' },
    { t: 'cafe', op: 'decline' },
    { t: 'cafe', op: 'active' },
    { t: 'cafe', op: 'settings', ...settings },
    { t: 'cafe', op: 'crew', action: 'request' },
    { t: 'cafe', op: 'crew', action: 'leave' },
    { t: 'cafe', op: 'crew', action: 'accept', peer: 'p2' },
    { t: 'cafe', op: 'crew', action: 'remove', peer: 'p2' },
    { t: 'cafe', op: 'order', dish: 'berry-tart' },
    { t: 'cafe', op: 'cancel', order: 'o1' },
    { t: 'cafe', op: 'orderState', order: 'o1', st: 'cooking' },
    { t: 'cafe', op: 'orderState', order: 'o1', st: 'ready' },
    { t: 'cafe', op: 'orderState', order: 'o1', st: 'served' },
    { t: 'cafe', op: 'report', kind: 'name' },
];

const serverFrame = {
    t: 'cafe',
    full: 1,
    status: 'held',
    chef: {
        peer: 'p1',
        since: 1_700_000_000_000,
        tenureEndsAt: 1_700_000_900_000,
        lastOrdersAt: 1_700_000_780_000,
    },
    waitlist: ['p3', 'p4'],
    settings,
    crew: ['p1', 'p2'],
    orders: [{ id: 'o1', from: 'p5', dish: 'berry-tart', st: 'placed' }],
};

function op(frame: Record<string, unknown>): string {
    return JSON.stringify(frame);
}

function filled<T>(n: number, at: (i: number) => T): T[] {
    return Array.from({ length: n }, (_, i) => at(i));
}

async function runTests(): Promise<void> {
    await describe('café constants', async () => {
        await it('lives in a public room', () => {
            assert.equal(CAFE_ROOM, 'restaurant');
            assert.ok((WORLD_PUBLIC_ROOMS as readonly string[]).includes(CAFE_ROOM));
        });

        await it('holds the agreed bounds and timers', () => {
            assert.deepEqual(CAFE_LIMITS, {
                nameMaxChars: 24,
                menuMax: 6,
                crewMax: 4,
                waitlistMax: 20,
                ordersMax: 12,
                ordersPerVisitor: 1,
            });
            assert.deepEqual(CAFE_TIMING_MS, {
                claimWindow: 5_000,
                offer: 15_000,
                disconnectGrace: 20_000,
                idle: 120_000,
                idlePrompt: 30_000,
                tenure: 900_000,
                lastOrders: 120_000,
                activityMinInterval: 10_000,
                cheflessOrderExpiry: 60_000,
            });
        });
    });

    await describe('client café frames', async () => {
        await it('round-trips every op through parseWorldClientFrame', () => {
            for (const frame of everyOp) {
                assert.deepEqual(parseWorldClientFrame(op(frame)), frame, frame.op);
            }
        });

        await it('is a member of WorldClientFrameSchema', () => {
            assert.equal(
                WorldClientFrameSchema.safeParse({ t: 'cafe', op: 'volunteer' }).success,
                true,
            );
        });

        await it('refuses an unknown op, and a frame with none', () => {
            assert.equal(parseWorldClientFrame(op({ t: 'cafe', op: 'teleport' })), null);
            assert.equal(parseWorldClientFrame(op({ t: 'cafe' })), null);
        });

        await it('bounds the name: length, emptiness and one line', () => {
            const name = (n: string) =>
                parseWorldClientFrame(op({ t: 'cafe', op: 'settings', ...settings, name: n }));
            assert.notEqual(name('x'.repeat(CAFE_LIMITS.nameMaxChars)), null);
            assert.equal(name('x'.repeat(CAFE_LIMITS.nameMaxChars + 1)), null);
            assert.equal(name(''), null);
            assert.equal(name('Two\nlines'), null);
        });

        await it('bounds the menu: size, distinct dishes and the dish pattern', () => {
            const menu = (m: unknown) =>
                parseWorldClientFrame(op({ t: 'cafe', op: 'settings', ...settings, menu: m }));
            assert.notEqual(menu([]), null);
            assert.notEqual(menu(filled(CAFE_LIMITS.menuMax, i => `dish-${i}`)), null);
            assert.equal(menu(filled(CAFE_LIMITS.menuMax + 1, i => `dish-${i}`)), null);
            assert.equal(menu(['berry-tart', 'berry-tart']), null);
            assert.equal(menu(['Berry Tart']), null);
            assert.equal(menu(['x'.repeat(33)]), null);
        });

        await it('holds the theme to its pattern and open to 0/1', () => {
            const set = (patch: Record<string, unknown>) =>
                parseWorldClientFrame(op({ t: 'cafe', op: 'settings', ...settings, ...patch }));
            assert.notEqual(set({ open: 0 }), null);
            assert.equal(set({ open: true }), null);
            assert.equal(set({ open: 2 }), null);
            assert.equal(set({ theme: 'https://example.com' }), null);
            assert.equal(set({ theme: undefined }), null);
        });

        await it('names a peer on crew accept and remove only', () => {
            const crew = (action: string, peer?: string) =>
                WorldCafeClientFrameSchema.safeParse({ t: 'cafe', op: 'crew', action, peer })
                    .success;
            assert.equal(crew('accept'), false);
            assert.equal(crew('remove'), false);
            assert.equal(crew('request', 'p2'), false);
            assert.equal(crew('leave', 'p2'), false);
            assert.equal(crew('promote', 'p2'), false);
        });

        await it('lets a client set only the states after placed', () => {
            assert.equal(
                parseWorldClientFrame(
                    op({ t: 'cafe', op: 'orderState', order: 'o1', st: 'placed' }),
                ),
                null,
            );
            assert.equal(
                parseWorldClientFrame(op({ t: 'cafe', op: 'report', kind: 'menu' })),
                null,
            );
            assert.equal(
                parseWorldClientFrame(op({ t: 'cafe', op: 'order', dish: 'Not A Dish' })),
                null,
            );
        });
    });

    await describe('server café frames', async () => {
        await it('round-trips a full frame through parseWorldServerFrame', () => {
            assert.deepEqual(parseWorldServerFrame(JSON.stringify(serverFrame)), serverFrame);
        });

        await it('parses a vacant café, with no head chef', () => {
            const vacant = {
                t: 'cafe',
                status: 'vacant',
                chef: null,
                waitlist: [],
                settings,
                crew: [],
                orders: [],
            };
            assert.deepEqual(parseWorldServerFrame(JSON.stringify(vacant)), vacant);
        });

        await it('parses claimUntil, an offer, prompt and code', () => {
            const frame = {
                ...serverFrame,
                status: 'offering',
                claimUntil: 1_700_000_005_000,
                offer: { peer: 'p3', until: 1_700_000_015_000 },
                prompt: { until: 1_700_000_030_000 },
                requests: ['p6'],
                code: 'kitchen-a1B2',
            };
            assert.deepEqual(parseWorldServerFrame(JSON.stringify(frame)), frame);
        });

        await it('parses a vacant café with the default settings', () => {
            const vacant = {
                t: 'cafe',
                status: 'vacant',
                chef: null,
                waitlist: [],
                settings: CAFE_DEFAULT_SETTINGS,
                crew: [],
                orders: [],
            };
            assert.deepEqual(parseWorldServerFrame(JSON.stringify(vacant)), vacant);
            assert.equal(CAFE_DEFAULT_SETTINGS.open, 0);
        });

        await it('refuses an unknown status', () => {
            assert.equal(
                parseWorldServerFrame(JSON.stringify({ ...serverFrame, status: 'closed' })),
                null,
            );
        });

        await it('bounds its lists by CAFE_LIMITS', () => {
            const peers = (n: number) => filled(n, i => `p${i}`);
            const order = (i: number) => ({
                id: `o${i}`,
                from: `p${i}`,
                dish: 'berry-tart',
                st: 'placed',
            });
            const parses = (patch: Record<string, unknown>) =>
                WorldCafeServerFrameSchema.safeParse({ ...serverFrame, ...patch }).success;
            assert.equal(parses({ waitlist: peers(CAFE_LIMITS.waitlistMax) }), true);
            assert.equal(parses({ waitlist: peers(CAFE_LIMITS.waitlistMax + 1) }), false);
            assert.equal(parses({ crew: peers(CAFE_LIMITS.crewMax) }), true);
            assert.equal(parses({ crew: peers(CAFE_LIMITS.crewMax + 1) }), false);
            assert.equal(parses({ requests: peers(CAFE_LIMITS.waitlistMax) }), true);
            assert.equal(parses({ requests: peers(CAFE_LIMITS.waitlistMax + 1) }), false);
            assert.equal(parses({ orders: filled(CAFE_LIMITS.ordersMax, order) }), true);
            assert.equal(parses({ orders: filled(CAFE_LIMITS.ordersMax + 1, order) }), false);
            assert.equal(
                parses({
                    settings: { ...settings, menu: filled(CAFE_LIMITS.menuMax + 1, i => `d${i}`) },
                }),
                false,
            );
        });
    });

    await describe('world ticket claims: ca', async () => {
        const claims = {
            sub: 'account-1',
            alias: 'Brave Pichu',
            aud: 'pmd-world',
            iat: 1_700_000_000,
            exp: 1_700_000_060,
            jti: 'abcdefgh1234',
        };

        await it('parses a ticket without ca, as older api-times mint', () => {
            assert.equal(WorldTicketClaimsSchema.parse(claims).ca, undefined);
        });

        await it('parses a ticket with ca, and keeps it', () => {
            assert.equal(WorldTicketClaimsSchema.parse({ ...claims, ca: 1_600_000_000 }).ca, 1_600_000_000);
        });

        await it('refuses a negative or fractional ca', () => {
            assert.equal(WorldTicketClaimsSchema.safeParse({ ...claims, ca: -1 }).success, false);
            assert.equal(WorldTicketClaimsSchema.safeParse({ ...claims, ca: 1.5 }).success, false);
        });
    });
}

runTests().catch((error: unknown) => {
    console.error(error);
    process.exitCode = 1;
});
