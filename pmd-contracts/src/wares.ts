import { z } from 'zod';
import { parseDayKey } from './daily-gen';
import { GAME_DAY_RULE, gameDayKey, nextGameDayRollover } from './game-day';
import { WARES_CATALOG } from './market-items.generated';
import type { WaresCatalogRow } from './market-items.generated';
import { hashString, mulberry32 } from './rng';

/**
 * Sudowoodo Wares: the day's stock, rolled by the server (#4598).
 *
 * The Wares counter sells furniture, Wardrobe pieces and recipe scrolls.
 * Until now pmd-online rolled the list on the device; from here api-time
 * answers it (`GET /pmd/wares`) and checks a purchase against it
 * (`POST /pmd/wares/check`), so every player sees one list and a purchase
 * the server never offered is refused.
 *
 * Pure, like `importStockForDayKey` in market.ts: nothing here reads
 * Date.now(), the device's zone or its locale. The day key, or the instant,
 * is always an argument, so the client and the server build the same stock
 * from the same key. Which key is "today" is game-day.ts's question (02:00
 * America/New_York).
 *
 * What a day's stock is:
 *
 * - **Furniture**: a weighted draw WITHOUT replacement over the furniture
 *   rows of `WARES_CATALOG` (weight `shopWeight`), `WARES_CONFIG.stockSize`
 *   rows, each with a quantity in `WARES_CONFIG.qty`.
 * - **Set slots** (owner, 2026-11-24; pmd-online's
 *   docs/art/furniture-sets-2026-11, "Set slots in the daily Wares roll"):
 *   after that draw, `WARES_CONFIG.setSlots` more furniture rows, drawn
 *   uniformly WITHOUT replacement from the set pool: every furniture row of
 *   `WARES_CATALOG` flagged `set` (a member of any live furniture set, sold
 *   here rather than crafted), less what the day's draw already holds. Each
 *   pool row is equally likely, so a big set turns up a little more often
 *   than a small one, and any two sets can meet on one day. Same stream as
 *   the draw above, continued after it, so the everyday rows are what they
 *   were before the slots existed; the same quantity rule and price.
 * - **Wardrobe**: per slot, a cycle rotation (as `rotation()` in
 *   pmd-online's shop.config.ts): the slot's catalogue is shuffled once per
 *   cycle, seeded by the cycle, and walked `wardrobePerSlot[slot]` a day, so
 *   every piece is on the shelf at least once a cycle. Quantity 1: a piece is
 *   owned once.
 * - **Scrolls**: the same rotation over every scroll row,
 *   `scrollsPerDay` a day, quantity 1.
 * - **The season**: a ware named in any `WARES_SEASONS` row is out of all
 *   four of the above all year (a seasonal set piece is never a set slot), and on a day inside its window every ware
 *   of that season is added to the stock with `seasonal: true` (furniture
 *   with a rolled quantity, a Wardrobe piece or scroll with 1).
 *
 * The stock no longer grows with rank (the client's `BALANCE.wareStockSize`
 * had a rank term): every player gets one list, which is what lets the
 * server check a purchase without knowing the buyer's rank. What a player
 * already owns or knows is still dropped by the client AFTER the roll, so it
 * never changes what anyone else is offered.
 *
 * Rows are sorted by `itemKey` in UTF-16 code-unit order.
 */

// ─── configuration ──────────────────────────────────────────────────────────

/**
 * The numbers began as the client's own: `BALANCE.wareStockSize` without its
 * rank term, `BALANCE.wardrobeShelf`, the Workshop's 5 scrolls a day, and the
 * `1 + floor(rng × 3)` quantity of `dailyShopStock`. They live only here now:
 * api-time rolls the shelf from them and pmd-online reads them.
 */
export const WARES_CONFIG = {
    /** Everyday furniture rows a day (the set slots and seasonal rows come on top). */
    stockSize: { min: 6, max: 12 },
    /**
     * Furniture rows a day drawn from the set pool after `stockSize`'s draw
     * (owner, 2026-11-24: two slots a day, not a featured set a week). Fewer
     * only when the pool, less that draw, holds fewer.
     */
    setSlots: 2,
    /** Wardrobe pieces a day, per slot. */
    wardrobePerSlot: { hat: 3, face: 2, neck: 2 },
    /**
     * Recipe scrolls a day. 8 since 2026-12-21 (pmd-online's doc 53 §15):
     * raised from 5 once the Workshop shelf paged its tiles, so about 219
     * scroll recipes rotate in about 28 days rather than 44.
     */
    scrollsPerDay: 8,
    /** A furniture row's quantity. A Wardrobe or scroll row is always 1. */
    qty: { min: 1, max: 3 },
} as const;

/** Every refusal `POST /pmd/wares/check` answers with. */
export const WARES_ERROR_CODES = ['stale-day', 'not-in-stock', 'price-mismatch', 'over-stock'] as const;
export type WaresErrorCode = (typeof WARES_ERROR_CODES)[number];

/**
 * The HTTP status of each refusal: 409 when the client's picture of the day
 * is out of date (refetch and retry), 400 when the request names what the
 * day never offered.
 */
export const WARES_ERRORS: Readonly<Record<WaresErrorCode, 400 | 409>> = Object.freeze({
    /** The request's `dayKey` is not the server's game day: the stock rotated. */
    'stale-day': 409,
    /** The item is not in that day's stock. */
    'not-in-stock': 400,
    /** `buyPrice` is not the row's list price (before any Haggler discount). */
    'price-mismatch': 409,
    /** `qty` is above the row's `qty`. */
    'over-stock': 400,
});

// ─── the weekday ────────────────────────────────────────────────────────────

/** Calendar weekdays, Monday first (ISO order). */
export const WARES_WEEKDAYS = [
    'monday',
    'tuesday',
    'wednesday',
    'thursday',
    'friday',
    'saturday',
    'sunday',
] as const;
export type WaresWeekday = (typeof WARES_WEEKDAYS)[number];

/**
 * The calendar weekday a game day is labelled with (null for a malformed
 * key). The game day keyed `2026-11-23` is that Monday, even in its first
 * hours past midnight UTC: the key is the label, not the instant.
 */
export function waresWeekdayForDayKey(dayKey: string): WaresWeekday | null {
    const date = parseDayKey(dayKey);
    if (!date) return null;
    // getUTCDay: 0 = Sunday … 6 = Saturday; shift to Monday = 0.
    return WARES_WEEKDAYS[(date.getUTCDay() + 6) % 7];
}

// ─── seasons ────────────────────────────────────────────────────────────────

/**
 * Every seasonal window the Wares counter knows. Not every one is in
 * `WARES_SEASONS` yet: a window with fewer than two buyable wares is left out
 * of the table until its art exists (see the comments there). The ids are
 * listed whole so adding a row changes no schema.
 */
export const WARES_SEASON_IDS = [
    'new-year',
    'valentines',
    'spring',
    'summer',
    'halloween',
    'harvest',
    'winter-holidays',
] as const;
export type WaresSeasonId = (typeof WARES_SEASON_IDS)[number];

export interface WaresSeason {
    id: WaresSeasonId;
    /** First day of the window, `MM-DD`, inclusive. */
    from: string;
    /** Last day of the window, `MM-DD`, inclusive. Before `from` when it wraps the year. */
    to: string;
    /** `WARES_CATALOG` ids, and only those. */
    wares: readonly string[];
}

/**
 * The seasonal windows, at most one active on any day (the spec fails on an
 * overlap). Only `WARES_CATALOG` ids may be listed: many themed pieces are
 * crafted, not bought, and so absent from it (spooky_gravestone,
 * festival_daruma, festival_lantern_stand, festival_wind_chime,
 * beach_sandcastle, picnic_blanket, garden_scarecrow; the flower-crown,
 * bloom-crown, knit-beanie, leaf-hat and ribbon-bow hats).
 *
 * No in-game festival has a calendar date (Jirachi's Week and its Lantern
 * Festival are story days), so the buyable festival_* pieces sit in summer.
 *
 * Left out, each with fewer than two buyable wares until art is drawn for it:
 *
 * - new-year (`12-29`–`01-04`): none.
 * - valentines (`02-07`–`02-15`): none.
 * - spring, for Easter (`03-22`–`04-25`, the span Easter Sunday can fall
 *   in): wardrobe:bunny-ears only.
 * - harvest, for Thanksgiving (`11-15`–`11-30`): none.
 *
 * Changing a row reshapes every day inside its window and every day's
 * everyday roll, for every player at once; the furniture draw and both
 * rotations are seeded by the day, so their pools are part of the seed.
 */
const SEASON_ROWS: WaresSeason[] = [
    {
        id: 'summer',
        from: '06-21',
        to: '08-31',
        wares: [
            'beach_ball',
            'beach_lifebuoy',
            'beach_shell_lamp',
            'beach_surfboard',
            'beach_tiki_torch',
            'festival_drum',
            'festival_fan',
            'festival_koi_flag',
            'wardrobe:sailor-hat',
            'wardrobe:visor',
        ],
    },
    {
        id: 'halloween',
        from: '10-01',
        to: '10-31',
        wares: [
            'spooky_candelabra',
            'spooky_cauldron',
            'spooky_crystal_ball',
            'spooky_ghost_lamp',
            'spooky_pumpkin',
            'wardrobe:witch-hat',
        ],
    },
    {
        id: 'winter-holidays',
        from: '12-01',
        to: '12-26',
        wares: [
            'winter_candy_cane',
            'winter_cocoa',
            'winter_pine',
            'winter_present',
            'winter_snowman',
            'winter_stocking',
            'wardrobe:santa-hat',
        ],
    },
];

/** The windows above, frozen rows and lists included. */
export const WARES_SEASONS: readonly WaresSeason[] = Object.freeze(
    SEASON_ROWS.map(season => Object.freeze({ ...season, wares: Object.freeze([...season.wares]) })),
);

/** Every ware named in any season: out of the everyday roll all year. */
const SEASONAL_WARE_IDS: ReadonlySet<string> = new Set(WARES_SEASONS.flatMap(season => season.wares));

const inWindow = (monthDay: string, season: WaresSeason): boolean =>
    season.from <= season.to
        ? monthDay >= season.from && monthDay <= season.to
        : monthDay >= season.from || monthDay <= season.to;

/** The season active on a game day, or null (none, or a malformed key). */
export function seasonForDayKey(dayKey: string): WaresSeason | null {
    if (!parseDayKey(dayKey)) return null;
    const monthDay = dayKey.slice(5);
    return WARES_SEASONS.find(season => inWindow(monthDay, season)) ?? null;
}

/** The last day key of the window `season` is active in on `dayKey`. */
function seasonEndsDayKey(dayKey: string, season: WaresSeason): string {
    const year = Number(dayKey.slice(0, 4));
    // A window that wraps the year, read from its December side, ends next year.
    const wrapsAhead = season.from > season.to && dayKey.slice(5) >= season.from;
    return `${String(wrapsAhead ? year + 1 : year).padStart(4, '0')}-${season.to}`;
}

// ─── the roll ───────────────────────────────────────────────────────────────

/** One row of a day's Wares stock. */
export interface WaresStockRow {
    /** A `WARES_CATALOG` id. */
    itemKey: string;
    shelf: string;
    /** The list price, before any Haggler discount. */
    buyPrice: number;
    qty: number;
    /** True for a ware of the active season. */
    seasonal: boolean;
}

const MS_PER_DAY = 86_400_000;

const rollQty = (rng: () => number): number =>
    WARES_CONFIG.qty.min + Math.floor(rng() * (WARES_CONFIG.qty.max - WARES_CONFIG.qty.min + 1));

/** Fisher–Yates, one draw per position, as pmd-online's `shuffleInPlace`. */
function shuffleInPlace<T>(list: T[], rng: () => number): void {
    for (let i = list.length - 1; i > 0; i--) {
        const j = Math.floor(rng() * (i + 1));
        [list[i], list[j]] = [list[j], list[i]];
    }
}

/**
 * Walk a catalogue a day's worth at a time: shuffled once per cycle, seeded
 * by the cycle so everyone shares it, so every entry is shown at least once a
 * cycle. The cycle's last day wraps onto its first entries rather than
 * showing fewer. pmd-online's `rotation()`, on a copy of `pool`.
 */
function rotation<T>(pool: readonly T[], count: number, day: number, seedFor: (cycle: number) => string): T[] {
    if (count <= 0 || pool.length === 0) return [];
    const shuffled = [...pool];
    const cycleDays = Math.ceil(shuffled.length / count);
    const cycle = Math.floor(day / cycleDays);
    shuffleInPlace(shuffled, mulberry32(hashString(seedFor(cycle))));
    const start = (day % cycleDays) * count;
    return Array.from({ length: Math.min(count, shuffled.length) }, (_, i) => shuffled[(start + i) % shuffled.length]);
}

/** Weighted draw without replacement, by `shopWeight`. */
function drawWeighted(pool: readonly WaresCatalogRow[], count: number, rng: () => number): WaresCatalogRow[] {
    const left = [...pool];
    const drawn: WaresCatalogRow[] = [];
    while (drawn.length < count && left.length > 0) {
        const total = left.reduce((sum, row) => sum + row.shopWeight, 0);
        let roll = rng() * total;
        // The last row is the fallback should float error leave `roll` a hair above 0.
        let index = left.length - 1;
        for (let i = 0; i < left.length; i++) {
            roll -= left[i].shopWeight;
            if (roll < 0) {
                index = i;
                break;
            }
        }
        drawn.push(left.splice(index, 1)[0]);
    }
    return drawn;
}

/** Uniform draw without replacement: each row equally likely, one draw per pick. */
function drawUniform(pool: readonly WaresCatalogRow[], count: number, rng: () => number): WaresCatalogRow[] {
    const left = [...pool];
    const drawn: WaresCatalogRow[] = [];
    while (drawn.length < count && left.length > 0) {
        // min(): mulberry32 never yields 1, but an index past the end must never be read.
        const index = Math.min(left.length - 1, Math.floor(rng() * left.length));
        drawn.push(left.splice(index, 1)[0]);
    }
    return drawn;
}

const everyday = (kind: WaresCatalogRow['kind']): WaresCatalogRow[] =>
    WARES_CATALOG.filter(row => row.kind === kind && !SEASONAL_WARE_IDS.has(row.id));

const FURNITURE_POOL: readonly WaresCatalogRow[] = everyday('furniture');
/** The set slots' pool: everyday furniture that is a member of a live set. */
const SET_POOL: readonly WaresCatalogRow[] = FURNITURE_POOL.filter(row => row.set === true);
const SCROLL_POOL: readonly WaresCatalogRow[] = everyday('scroll');
const WARDROBE_SLOTS = ['hat', 'face', 'neck'] as const;
const WARDROBE_POOLS: Readonly<Record<(typeof WARDROBE_SLOTS)[number], readonly WaresCatalogRow[]>> = {
    hat: everyday('wardrobe').filter(row => row.slot === 'hat'),
    face: everyday('wardrobe').filter(row => row.slot === 'face'),
    neck: everyday('wardrobe').filter(row => row.slot === 'neck'),
};
const CATALOG_BY_ID: ReadonlyMap<string, WaresCatalogRow> = new Map(WARES_CATALOG.map(row => [row.id, row]));

/**
 * The day's Wares stock, rolled from the day key alone (null for a malformed
 * key), so every player sees one list and the server can rebuild it after a
 * restart without storing a seed.
 */
export function waresStockForDayKey(dayKey: string): WaresStockRow[] | null {
    const date = parseDayKey(dayKey);
    if (!date) return null;
    const day = Math.floor(date.getTime() / MS_PER_DAY);
    const rows: WaresStockRow[] = [];
    const row = (ware: WaresCatalogRow, qty: number, seasonal: boolean): WaresStockRow => ({
        itemKey: ware.id,
        shelf: ware.shelf,
        buyPrice: ware.buyPrice,
        qty,
        seasonal,
    });

    const rng = mulberry32(hashString(`wares:${dayKey}`));
    const { min, max } = WARES_CONFIG.stockSize;
    const size = min + Math.floor(rng() * (max - min + 1));
    const drawn = drawWeighted(FURNITURE_POOL, size, rng);
    for (const ware of drawn) rows.push(row(ware, rollQty(rng), false));
    // The set slots: the same stream, continued, so the draw above is unchanged.
    const held = new Set(drawn.map(ware => ware.id));
    const setPool = SET_POOL.filter(ware => !held.has(ware.id));
    for (const ware of drawUniform(setPool, WARES_CONFIG.setSlots, rng)) rows.push(row(ware, rollQty(rng), false));

    for (const slot of WARDROBE_SLOTS) {
        const pieces = rotation(WARDROBE_POOLS[slot], WARES_CONFIG.wardrobePerSlot[slot], day, cycle => `wares-wardrobe-${slot}-${cycle}`);
        for (const ware of pieces) rows.push(row(ware, 1, false));
    }
    const scrolls = rotation(SCROLL_POOL, WARES_CONFIG.scrollsPerDay, day, cycle => `wares-scrolls-${cycle}`);
    for (const ware of scrolls) rows.push(row(ware, 1, false));

    const season = seasonForDayKey(dayKey);
    if (season) {
        // Its own stream, so a season starting never reshuffles the everyday roll.
        const seasonRng = mulberry32(hashString(`wares-season:${season.id}:${dayKey}`));
        for (const id of season.wares) {
            const ware = CATALOG_BY_ID.get(id);
            // The spec holds every seasonal id to the catalogue; a regenerated
            // catalogue that dropped one drops its row, never invents one.
            if (!ware) continue;
            rows.push(row(ware, ware.kind === 'furniture' ? rollQty(seasonRng) : 1, true));
        }
    }

    rows.sort((a, b) => (a.itemKey < b.itemKey ? -1 : a.itemKey > b.itemKey ? 1 : 0));
    return rows;
}

// ─── wire shapes ────────────────────────────────────────────────────────────

/** A day key as the services read it: `YYYY-MM-DD`. */
const DayKeySchema = z.string().regex(/^\d{4}-\d{2}-\d{2}$/).max(10);

/**
 * One row of the day's stock. `itemKey` is a plain string, never an enum of
 * catalogue ids: the catalogue is regenerated from pmd-online's registries,
 * and an id in a schema would stale the published document at every bump.
 */
export const WaresStockRowSchema = z.object({
    itemKey: z.string(),
    shelf: z.string(),
    /** The list price, before any Haggler discount. */
    buyPrice: z.number().int().positive(),
    qty: z.number().int().positive(),
    seasonal: z.boolean(),
});

/** The active season in a stock response. */
export const WaresActiveSeasonSchema = z.object({
    id: z.enum(WARES_SEASON_IDS),
    /** The window's last game day, inclusive. */
    endsDayKey: z.string(),
});

/** GET /pmd/wares: the live game day's stock, on the server's clock. */
export const WaresStockResponseSchema = z.object({
    /** `GAME_DAY_RULE.version`: `dayKey` is a game day (02:00 New York). */
    dayRule: z.literal(GAME_DAY_RULE.version),
    dayKey: z.string(),
    weekday: z.enum(WARES_WEEKDAYS),
    /** The instant that produced it, so a client can measure its own skew. */
    serverTime: z.iso.datetime(),
    /** When the stock next rotates: the next game-day rollover. */
    nextRotationAt: z.iso.datetime(),
    season: WaresActiveSeasonSchema.nullable(),
    rows: z.array(WaresStockRowSchema),
});
export type WaresStockResponse = z.infer<typeof WaresStockResponseSchema>;

/**
 * POST /pmd/wares/check: is this purchase in today's stock at this price?
 * `buyPrice` is the row's list price, before any Haggler discount the client
 * applies at the till.
 */
export const WaresPurchaseCheckRequestSchema = z.object({
    dayKey: DayKeySchema,
    itemKey: z.string().max(64),
    qty: z.number().int().min(1).max(99),
    buyPrice: z.number().int().min(1).max(999_999),
});
export type WaresPurchaseCheckRequest = z.infer<typeof WaresPurchaseCheckRequestSchema>;

export const WaresPurchaseCheckResponseSchema = z.object({
    ok: z.literal(true),
    dayKey: z.string(),
});
export type WaresPurchaseCheckResponse = z.infer<typeof WaresPurchaseCheckResponseSchema>;

/** The `GET /pmd/wares` answer for an instant (the server passes its clock). */
export function waresStockResponseFor(now: Date): WaresStockResponse {
    const dayKey = gameDayKey(now);
    const season = seasonForDayKey(dayKey);
    return {
        dayRule: GAME_DAY_RULE.version,
        dayKey,
        // gameDayKey always yields a real calendar date, so neither is null.
        weekday: waresWeekdayForDayKey(dayKey) as WaresWeekday,
        serverTime: now.toISOString(),
        nextRotationAt: nextGameDayRollover(now).toISOString(),
        season: season ? { id: season.id, endsDayKey: seasonEndsDayKey(dayKey, season) } : null,
        rows: waresStockForDayKey(dayKey) ?? [],
    };
}

export type WaresPurchaseVerdict = { ok: true; row: WaresStockRow } | { ok: false; code: WaresErrorCode };

/**
 * Whether a purchase matches the stock of `dayKey`, the server's current game
 * day. Checked in this order: the day, the item, the price, the quantity;
 * the first failure is the answer. Writes nothing and counts nothing: it is
 * a check, not a sale, so a replay is harmless.
 */
export function waresPurchaseVerdict(dayKey: string, request: WaresPurchaseCheckRequest): WaresPurchaseVerdict {
    if (request.dayKey !== dayKey) return { ok: false, code: 'stale-day' };
    const row = waresStockForDayKey(dayKey)?.find(candidate => candidate.itemKey === request.itemKey);
    if (!row) return { ok: false, code: 'not-in-stock' };
    if (request.buyPrice !== row.buyPrice) return { ok: false, code: 'price-mismatch' };
    if (request.qty > row.qty) return { ok: false, code: 'over-stock' };
    return { ok: true, row };
}
