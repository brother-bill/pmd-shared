import { parseDayKey } from './daily-gen';
import { hashString, mulberry32 } from './rng';
import type { WaresErrorCode, WaresPurchaseCheckRequest } from './wares';

/**
 * Sudowoodo's walk-in furniture shop: which furnished rooms stand in it on a
 * game day, and what a piece costs. Everything in those rooms is for sale,
 * walls and floors always are, and no other furniture is (owner 2026-12-22).
 *
 * As the counter's stock (`wares.ts`): rolled from the day key alone, so
 * every player and the server have the same rooms with nothing stored. The
 * rooms are lined up kind by kind and cut into as many parts as the shop has
 * showrooms. Each part is shuffled once a cycle and gives a room a day, so a
 * day has rooms of different kinds and a cycle has them all.
 *
 * The rooms themselves are `WARE_ROOM_TABLE`, a module of its own
 * (`@singularity/pmd-contracts/ware-rooms`): the client reads the pack's own
 * list, and must not carry this one from its first load. Adding or removing a
 * room moves every later day for everyone, so the client and the server have
 * to ship the same table.
 */

/** A furnished room, as far as the day's roll goes. */
export interface WareRoom {
    readonly file: number;
    /** What kind of room it is: living room, kitchen. */
    readonly kind: string;
}

/** What a piece costs, by its size. */
export const WARE_BANDS = ['decor', 'small', 'medium', 'large'] as const;
export type WareBand = (typeof WARE_BANDS)[number];

/** A room with what is sold in it, by price band; a piece is `<file>/<its name>`. */
export interface WareRoomRow extends WareRoom {
    readonly wares: Readonly<Partial<Record<WareBand, readonly string[]>>>;
}

export interface WareRoomTable {
    readonly rooms: readonly WareRoomRow[];
    readonly walls: readonly number[];
    readonly floors: readonly number[];
}

/** As many showrooms as the shop has round its hall. */
export const WARE_SHOWROOMS = 5;

/** pmd-online's `BALANCE.furniturePriceBand` and `BALANCE.wallpaperPrice`; a spec there holds the two equal. */
export const WARE_PRICES: Readonly<Record<WareBand | 'look', number>> = Object.freeze({ decor: 50, small: 260, medium: 850, large: 2_400, look: 300 });

const MS_PER_DAY = 86_400_000;

function dayOf(dayKey: string): number | null {
    const date = parseDayKey(dayKey);
    return date && Math.floor(date.getTime() / MS_PER_DAY);
}

/** The rooms in the one order every machine has them in, cut into the showrooms' parts. By code unit, never by locale. */
function parts(rooms: readonly WareRoom[], showrooms: number): number[][] {
    const files = [...rooms].sort((a, b) => (a.kind < b.kind ? -1 : a.kind > b.kind ? 1 : a.file - b.file)).map(({ file }) => file);
    const at = (i: number): number => Math.floor((i * files.length) / showrooms);
    return Array.from({ length: showrooms }, (_, i) => files.slice(at(i), at(i + 1))).filter(part => part.length);
}

/** One room a day of a part that is shuffled anew each cycle. */
function pick(part: readonly number[], index: number, day: number): number {
    const random = mulberry32(hashString(`wares-rooms:${index}:${Math.floor(day / part.length)}`));
    const order = [...part];
    for (let i = order.length - 1; i > 0; i--) {
        const j = Math.floor(random() * (i + 1));
        [order[i], order[j]] = [order[j], order[i]];
    }
    return order[day % part.length];
}

/** The files of the rooms in the shop on a game day; none on a key that is no day. */
export function wareRoomsForDayKey(rooms: readonly WareRoom[], dayKey: string, showrooms: number = WARE_SHOWROOMS): number[] {
    const day = dayOf(dayKey);
    return day === null ? [] : parts(rooms, showrooms).map((part, i) => pick(part, i, day));
}

/** In how many days a room stands in the shop next, 0 for today; null for one that never does. */
export function daysUntilWareRoom(rooms: readonly WareRoom[], file: number, dayKey: string, showrooms: number = WARE_SHOWROOMS): number | null {
    const day = dayOf(dayKey);
    const all = parts(rooms, showrooms);
    const index = all.findIndex(part => part.includes(file));
    if (day === null || index < 0) return null;
    // The end of the next cycle at the latest.
    for (let wait = 0; wait < all[index].length * 2; wait++) if (pick(all[index], index, day + wait) === file) return wait;
    return null;
}

/** What one of a ware costs, in a room of the shop or not; null for what nobody sells. `Wall/<file>` and `Floor/<file>` are looks. */
export function warePriceOf(table: WareRoomTable, ware: string): number | null {
    // A group that did not take part in the match is undefined.
    const groups: readonly (string | undefined)[] = /^(?:(Wall|Floor)\/)?(\d+)(?:\/(.+))?$/.exec(ware) ?? [];
    const [, kind, number, name] = groups;
    const file = Number(number);
    if (kind) return !name && (kind === 'Wall' ? table.walls : table.floors).includes(file) ? WARE_PRICES.look : null;
    const wares = table.rooms.find(room => room.file === file)?.wares;
    // A ware that names no file (`12`) leaves `name` undefined, which no list includes.
    const band = WARE_BANDS.find(each => wares?.[each]?.includes(name));
    return band ? WARE_PRICES[band] : null;
}

export type WareRoomVerdict = { ok: true } | { ok: false; code: WaresErrorCode };

/**
 * Whether a purchase in the walk-in shop is one the server's game day
 * offers, for the request `POST /pmd/wares/check` already takes (`itemKey`
 * is the ware). Checked in this order: the day, the ware, the price, and for
 * a wall or a floor, which is bought once, the quantity. Writes nothing.
 */
export function wareRoomVerdict(table: WareRoomTable, dayKey: string, request: WaresPurchaseCheckRequest): WareRoomVerdict {
    if (request.dayKey !== dayKey) return { ok: false, code: 'stale-day' };
    const price = warePriceOf(table, request.itemKey);
    const look = /^(Wall|Floor)\//.test(request.itemKey);
    if (price === null || (!look && !wareRoomsForDayKey(table.rooms, dayKey).includes(parseInt(request.itemKey, 10)))) return { ok: false, code: 'not-in-stock' };
    if (request.buyPrice !== price) return { ok: false, code: 'price-mismatch' };
    return look && request.qty > 1 ? { ok: false, code: 'over-stock' } : { ok: true };
}
