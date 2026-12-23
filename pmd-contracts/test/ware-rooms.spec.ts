import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import {
    WARE_BANDS,
    WARE_PRICES,
    WARE_SHOWROOMS,
    WaresPurchaseCheckRequestSchema,
    daysUntilWareRoom,
    warePriceOf,
    wareRoomVerdict,
    wareRoomsForDayKey,
} from '../src';
import type { WareRoom } from '../src';
import { WARE_ROOM_TABLE } from '../src/ware-rooms.generated';

const ROOMS = WARE_ROOM_TABLE.rooms;
const dayKey = (n: number): string => new Date(Date.UTC(2026, 11, 21 + n)).toISOString().slice(0, 10);
const on = (n: number, rooms: readonly WareRoom[] = ROOMS): number[] => wareRoomsForDayKey(rooms, dayKey(n));
const PINNED = [[106,211,369,157,257],[15,261,9,212,318],[155,417,412,11,365]];
const TODAY = dayKey(0);
/** A ware of a room, and its price. */
function wareOf(file: number): { itemKey: string; buyPrice: number } {
    const { wares } = ROOMS.find(room => room.file === file)!;
    const band = WARE_BANDS.find(each => wares[each]?.length)!;
    return { itemKey: `${file}/${wares[band]![0]}`, buyPrice: WARE_PRICES[band] };
}
const ask = (request: Partial<{ dayKey: string; itemKey: string; qty: number; buyPrice: number }>) =>
    wareRoomVerdict(WARE_ROOM_TABLE, TODAY, { dayKey: TODAY, qty: 1, ...wareOf(on(0)[0]), ...request });

void describe('which rooms stand in the walk-in shop', () => {
    void it('is the same for everyone, whatever order the list is in, and changes with the day', () => {
        assert.deepEqual(on(0, [...ROOMS].reverse()), on(0));
        assert.notDeepEqual(on(0), on(1));
    });

    void it('is pinned: another answer for a day is another shop for everyone', () => {
        assert.deepEqual([on(0), on(1), on(100)], PINNED);
    });

    void it('fills every showroom', () => {
        for (let n = 0; n < 60; n++) assert.equal(new Set(on(n)).size, WARE_SHOWROOMS, `day ${n}`);
    });

    void it('has had every room within two cycles', () => {
        const cycle = Math.ceil(ROOMS.length / WARE_SHOWROOMS);
        assert.equal(new Set(Array.from({ length: cycle * 2 - 1 }, (_, n) => on(n)).flat()).size, ROOMS.length);
    });

    void it('says when a room is back', () => {
        assert.equal(daysUntilWareRoom(ROOMS, on(0)[0], TODAY), 0);
        for (const { file } of ROOMS.filter(room => !on(0).includes(room.file)).slice(0, 12)) {
            const wait = daysUntilWareRoom(ROOMS, file, TODAY)!;
            assert.ok(on(wait).includes(file));
            assert.ok(!on(wait - 1).includes(file));
        }
        assert.equal(daysUntilWareRoom(ROOMS, 9999, TODAY), null);
    });

    void it('has no rooms on a day that is none, or of an empty list', () => {
        assert.deepEqual(wareRoomsForDayKey(ROOMS, 'tomorrow'), []);
        assert.deepEqual(wareRoomsForDayKey([], TODAY), []);
    });
});

void describe('what is sold there', () => {
    void it('names each room and each piece once, and every ware fits the request', () => {
        assert.equal(new Set(ROOMS.map(({ file }) => file)).size, ROOMS.length);
        for (const { file, wares } of ROOMS) {
            const names = WARE_BANDS.flatMap(band => wares[band] ?? []);
            assert.ok(names.length, `room ${file} is empty`);
            assert.equal(new Set(names).size, names.length, `room ${file}`);
            for (const name of names) assert.ok(WaresPurchaseCheckRequestSchema.safeParse({ dayKey: TODAY, itemKey: `${file}/${name}`, qty: 1, buyPrice: 1 }).success, name);
        }
    });

    void it('prices a piece by its band and a look by the look', () => {
        for (const file of on(0)) assert.equal(warePriceOf(WARE_ROOM_TABLE, wareOf(file).itemKey), wareOf(file).buyPrice);
        assert.equal(warePriceOf(WARE_ROOM_TABLE, `Wall/${WARE_ROOM_TABLE.walls[0]}`), WARE_PRICES.look);
        assert.equal(warePriceOf(WARE_ROOM_TABLE, `Floor/${WARE_ROOM_TABLE.floors[0]}`), WARE_PRICES.look);
        for (const ware of ['', 'chair_wood', 'Wall/9999', 'Wall/1/x', '1', '1/nothing', `/1/x`]) assert.equal(warePriceOf(WARE_ROOM_TABLE, ware), null, ware);
    });
});

void describe('the check of a purchase', () => {
    void it('takes what stands in the shop, and a wall or a floor on any day', () => {
        for (const file of on(0)) assert.deepEqual(ask(wareOf(file)), { ok: true });
        assert.deepEqual(ask({ itemKey: `Floor/${WARE_ROOM_TABLE.floors[0]}`, buyPrice: WARE_PRICES.look }), { ok: true });
    });

    void it('refuses another day, a room that is not in, another price, and a second roll', () => {
        const away = ROOMS.find(({ file }) => !on(0).includes(file))!.file;
        assert.deepEqual(ask({ dayKey: dayKey(1) }), { ok: false, code: 'stale-day' });
        assert.deepEqual(ask(wareOf(away)), { ok: false, code: 'not-in-stock' });
        assert.deepEqual(ask({ itemKey: `${on(0)[0]}/nothing` }), { ok: false, code: 'not-in-stock' });
        assert.deepEqual(ask({ buyPrice: 1 }), { ok: false, code: 'price-mismatch' });
        assert.deepEqual(ask({ itemKey: `Wall/${WARE_ROOM_TABLE.walls[0]}`, buyPrice: WARE_PRICES.look, qty: 2 }), { ok: false, code: 'over-stock' });
    });
});
