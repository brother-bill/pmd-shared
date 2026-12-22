import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import {
    WARES_CATALOG,
    WARES_CONFIG,
    WARES_ERRORS,
    WARES_ERROR_CODES,
    WARES_SEASONS,
    WARES_SEASON_IDS,
    WaresPurchaseCheckRequestSchema,
    WaresPurchaseCheckResponseSchema,
    WaresStockResponseSchema,
    nextGameDayRollover,
    parseDayKey,
    seasonForDayKey,
    waresPurchaseVerdict,
    waresStockForDayKey,
    waresStockResponseFor,
    waresWeekdayForDayKey,
} from '../src';
import type { WaresErrorCode, WaresSeason, WaresStockRow } from '../src';

const DAY = 86_400_000;
const CATALOG = new Map(WARES_CATALOG.map(row => [row.id, row]));
const SEASONAL = new Map(WARES_SEASONS.flatMap(season => season.wares.map(id => [id, season.id] as const)));

function stock(dayKey: string): WaresStockRow[] {
    const rows = waresStockForDayKey(dayKey);
    assert.ok(rows, `no stock for ${dayKey}`);
    return rows;
}

/** Every day key from `from` for `count` days. */
function days(from: string, count: number): string[] {
    const start = parseDayKey(from);
    assert.ok(start);
    return Array.from({ length: count }, (_, i) => new Date(start.getTime() + i * DAY).toISOString().slice(0, 10));
}

/** The `MM-DD` days a window covers, walked over a leap year. */
function windowDays(season: WaresSeason): Set<string> {
    const covered = new Set<string>();
    for (const key of days('2028-01-01', 366)) {
        const monthDay = key.slice(5);
        const inside = season.from <= season.to
            ? monthDay >= season.from && monthDay <= season.to
            : monthDay >= season.from || monthDay <= season.to;
        if (inside) covered.add(monthDay);
    }
    return covered;
}

const kindOf = (row: WaresStockRow) => CATALOG.get(row.itemKey)?.kind;

/** The set slots' pool: every everyday furniture row flagged as a set member. */
const SET_POOL = WARES_CATALOG.filter(row => row.kind === 'furniture' && row.set === true && !SEASONAL.has(row.id));

/**
 * The everyday furniture rows (id:qty) of three days: the roll with
 * `setSlots` at 0, over today's catalog. The slots continue the day's
 * stream after this draw, so the slots alone must never move it. A new
 * everyday Wares row does move it (the draw is weighted over the whole
 * catalog), so it is re-recorded with the row's catalog: first before the
 * set slots (2026-11-24), then with Hearthside Kitchen's eight Wares rows
 * (2026-11-24), then with Brookstone Washroom's six (2026-11-24), then
 * with Chartroom Study's five (2026-11-24), then with Snug Burrow's five
 * (2026-11-25), then with Emberglow Parlor's five (2026-11-25), then with
 * the two diaries (2026-12-21).
 */
const BEFORE_SET_SLOTS: Readonly<Record<string, readonly string[]>> = {
    '2026-11-24': [
        'cafe_herb_pot:3',
        'chart_ship_lantern:2',
        'extra_mirror_gold:3',
        'pokeball_bin:2',
        'pokeball_stool:3',
        'storage_box:3',
        'wall_mirror:2',
    ],
    '2027-03-15': [
        'cafe_cake_stand:3',
        'chart_ship_lantern:1',
        'cottage_fern:3',
        'cottage_mushroom_stool:3',
        'extra_mirror_gold:1',
        'flowerpot_white:2',
        'flowers_rose_1:1',
        'flowers_town_4:1',
        'logs_large:2',
    ],
    '2027-07-04': [
        'cottage_honey_pot:1',
        'cottage_log_stool:1',
        'crystal_glow_shroom:1',
        'ember_sconce:1',
        'extra_globe_blue:3',
        'extra_side_table_lamp:1',
        'storage_box:2',
        'table:2',
        'tech_pc:3',
    ],
};

async function runTests(): Promise<void> {
    await describe('waresStockForDayKey', async () => {
        await it('gives the same key the same stock', () => {
            assert.deepEqual(stock('2026-11-22'), stock('2026-11-22'));
            assert.deepEqual(stock('2026-12-10'), stock('2026-12-10'));
        });

        await it('gives different days different stock', () => {
            const keys = days('2026-11-01', 30);
            const lists = new Set(keys.map(key => JSON.stringify(stock(key))));
            assert.equal(lists.size, keys.length);
        });

        await it('refuses a malformed key', () => {
            assert.equal(waresStockForDayKey('2026-02-31'), null);
            assert.equal(waresStockForDayKey('tomorrow'), null);
        });

        await it('keeps each shelf inside its bounds, every row from the catalogue at its list price', () => {
            for (const key of days('2026-01-01', 400)) {
                const rows = stock(key);
                const everyday = rows.filter(row => !row.seasonal);
                const furniture = everyday.filter(row => kindOf(row) === 'furniture');
                const { min, max } = WARES_CONFIG.stockSize;
                const slots = WARES_CONFIG.setSlots;
                assert.ok(
                    furniture.length >= min + slots && furniture.length <= max + slots,
                    `${key}: ${furniture.length} furniture rows`,
                );
                const setRows = furniture.filter(row => CATALOG.get(row.itemKey)?.set === true);
                assert.ok(setRows.length >= slots, `${key}: ${setRows.length} set rows`);
                for (const slot of ['hat', 'face', 'neck'] as const) {
                    const pieces = everyday.filter(row => CATALOG.get(row.itemKey)?.slot === slot);
                    assert.equal(pieces.length, WARES_CONFIG.wardrobePerSlot[slot], `${key} ${slot}`);
                }
                assert.equal(everyday.filter(row => kindOf(row) === 'scroll').length, WARES_CONFIG.scrollsPerDay, `${key} scrolls`);
                for (const row of rows) {
                    const ware = CATALOG.get(row.itemKey);
                    assert.ok(ware, `${key}: ${row.itemKey} is not in WARES_CATALOG`);
                    assert.equal(row.buyPrice, ware.buyPrice, row.itemKey);
                    assert.equal(row.shelf, ware.shelf, row.itemKey);
                    if (ware.kind === 'furniture') {
                        assert.ok(row.qty >= WARES_CONFIG.qty.min && row.qty <= WARES_CONFIG.qty.max, `${row.itemKey} qty ${row.qty}`);
                    } else {
                        assert.equal(row.qty, 1, row.itemKey);
                    }
                }
                const ids = rows.map(row => row.itemKey);
                assert.equal(new Set(ids).size, ids.length, `${key}: a ware twice`);
                assert.deepEqual(ids, [...ids].sort(), `${key}: rows sorted by id`);
            }
        });

        await it('shows every everyday Wardrobe piece within one cycle', () => {
            const hats = WARES_CATALOG.filter(row => row.slot === 'hat' && !SEASONAL.has(row.id)).map(row => row.id);
            const seen = new Set(days('2026-03-01', 2 * Math.ceil(hats.length / WARES_CONFIG.wardrobePerSlot.hat))
                .flatMap(key => stock(key).map(row => row.itemKey)));
            for (const hat of hats) assert.ok(seen.has(hat), `${hat} never on the shelf`);
        });
    });

    await describe('the set slots', async () => {
        await it('are two a day, and the pool can always fill them', () => {
            assert.equal(WARES_CONFIG.setSlots, 2);
            // The draw holds at most stockSize.max rows, so a pool this wide is never emptied by it.
            assert.ok(SET_POOL.length >= WARES_CONFIG.stockSize.max + WARES_CONFIG.setSlots, `${SET_POOL.length} set rows`);
        });

        await it('leave the day\'s everyday draw as it was, and add exactly two set rows to it', () => {
            for (const [key, before] of Object.entries(BEFORE_SET_SLOTS)) {
                const furniture = stock(key).filter(row => kindOf(row) === 'furniture' && !row.seasonal);
                const now = new Map(furniture.map(row => [row.itemKey, row.qty]));
                for (const entry of before) {
                    const [id, qty] = entry.split(':');
                    assert.equal(now.get(id), Number(qty), `${key}: ${entry}`);
                }
                const added = furniture.filter(row => !before.some(entry => entry.startsWith(`${row.itemKey}:`)));
                assert.equal(added.length, WARES_CONFIG.setSlots, `${key}: added ${added.map(row => row.itemKey).join(', ')}`);
                for (const row of added) assert.equal(CATALOG.get(row.itemKey)?.set, true, `${key}: ${row.itemKey} is not a set piece`);
            }
        });

        await it('never stock a seasonal set piece outside its window', () => {
            for (const key of days('2027-01-01', 365)) {
                const season = seasonForDayKey(key);
                for (const row of stock(key)) {
                    if (SEASONAL.has(row.itemKey)) assert.equal(SEASONAL.get(row.itemKey), season?.id, `${key}: ${row.itemKey}`);
                }
            }
        });

        await it('reach every set piece of the pool, and mix sets, over a year', () => {
            const seen = new Set<string>();
            let mixed = 0;
            for (const key of days('2027-01-01', 365)) {
                const setRows = stock(key).filter(row => CATALOG.get(row.itemKey)?.set === true && !row.seasonal);
                for (const row of setRows) seen.add(row.itemKey);
                const prefixes = new Set(setRows.map(row => row.itemKey.split('_')[0]));
                if (prefixes.size > 1) mixed++;
            }
            for (const ware of SET_POOL) assert.ok(seen.has(ware.id), `${ware.id} never on the shelf`);
            assert.ok(mixed > 0, 'no day put two sets on the shelf');
        });
    });

    await describe('the GET stock and the purchase check, over a year of game days', async () => {
        await it('agree: every row offered passes the check at its price and quantity, and one more is over-stock', () => {
            const disagree: string[] = [];
            let checked = 0;
            for (const key of days('2027-01-01', 365)) {
                // Noon in New York is well inside the game day the key names.
                const response = waresStockResponseFor(new Date(`${key}T17:00:00.000Z`));
                assert.equal(response.dayKey, key);
                for (const row of response.rows) {
                    checked++;
                    const request = { dayKey: key, itemKey: row.itemKey, qty: row.qty, buyPrice: row.buyPrice };
                    const verdict = waresPurchaseVerdict(response.dayKey, request);
                    if (!verdict.ok) disagree.push(`${key} ${row.itemKey}: ${verdict.code}`);
                    const more = waresPurchaseVerdict(response.dayKey, { ...request, qty: row.qty + 1 });
                    if (more.ok || more.code !== 'over-stock') disagree.push(`${key} ${row.itemKey}: qty + 1 passed`);
                }
            }
            assert.deepEqual(disagree, []);
            assert.ok(checked > 365 * (WARES_CONFIG.stockSize.min + WARES_CONFIG.setSlots));
        });
    });

    await describe('waresWeekdayForDayKey', async () => {
        await it('labels a known week, Monday 2026-11-23 to Sunday 2026-11-29', () => {
            assert.deepEqual(
                days('2026-11-23', 7).map(waresWeekdayForDayKey),
                ['monday', 'tuesday', 'wednesday', 'thursday', 'friday', 'saturday', 'sunday'],
            );
            assert.equal(waresWeekdayForDayKey('2026-11-22'), 'sunday');
            assert.equal(waresWeekdayForDayKey('2026-13-01'), null);
        });
    });

    await describe('WARES_SEASONS', async () => {
        await it('uses known ids, real MM-DD dates and at least two wares a window', () => {
            const ids = WARES_SEASONS.map(season => season.id);
            assert.equal(new Set(ids).size, ids.length);
            for (const season of WARES_SEASONS) {
                assert.ok((WARES_SEASON_IDS as readonly string[]).includes(season.id), season.id);
                for (const monthDay of [season.from, season.to]) {
                    assert.ok(parseDayKey(`2028-${monthDay}`), `${season.id}: ${monthDay}`);
                }
                assert.ok(season.wares.length >= 2, `${season.id} has ${season.wares.length} wares`);
            }
        });

        await it('never overlap', () => {
            const owner = new Map<string, string>();
            for (const season of WARES_SEASONS) {
                for (const monthDay of windowDays(season)) {
                    assert.equal(owner.get(monthDay), undefined, `${monthDay}: ${owner.get(monthDay)} and ${season.id}`);
                    owner.set(monthDay, season.id);
                }
            }
        });

        await it('name only WARES_CATALOG ids, each in one season', () => {
            const named = WARES_SEASONS.flatMap(season => season.wares);
            assert.equal(new Set(named).size, named.length);
            for (const id of named) assert.ok(CATALOG.has(id), `${id} is not in WARES_CATALOG`);
        });

        await it('are picked by seasonForDayKey, wrapping windows included', () => {
            assert.equal(seasonForDayKey('2026-10-31')?.id, 'halloween');
            assert.equal(seasonForDayKey('2026-11-01'), null);
            assert.equal(seasonForDayKey('2026-12-01')?.id, 'winter-holidays');
            assert.equal(seasonForDayKey('2026-07-04')?.id, 'summer');
            assert.equal(seasonForDayKey('bad'), null);
        });

        await it('keep a seasonal ware out of the stock outside its window, and put every one in inside it', () => {
            for (const key of days('2026-01-01', 366)) {
                const season = seasonForDayKey(key);
                const rows = stock(key);
                const seasonal = rows.filter(row => SEASONAL.has(row.itemKey));
                for (const row of seasonal) {
                    assert.equal(SEASONAL.get(row.itemKey), season?.id, `${key}: ${row.itemKey} outside its window`);
                    assert.equal(row.seasonal, true, `${key}: ${row.itemKey}`);
                }
                for (const row of rows) assert.equal(row.seasonal, SEASONAL.has(row.itemKey), `${key}: ${row.itemKey}`);
                assert.deepEqual(seasonal.map(row => row.itemKey), [...(season?.wares ?? [])].sort(), key);
            }
        });
    });

    await describe('waresPurchaseVerdict', async () => {
        const dayKey = '2026-11-22';
        const rows = stock(dayKey);
        const furniture = rows.find(row => kindOf(row) === 'furniture');
        const piece = rows.find(row => kindOf(row) === 'wardrobe');
        assert.ok(furniture && piece);
        const missing = WARES_CATALOG.find(ware => !rows.some(row => row.itemKey === ware.id));
        assert.ok(missing);

        await it('passes a purchase the day offers, up to its row\'s quantity', () => {
            const verdict = waresPurchaseVerdict(dayKey, { dayKey, itemKey: furniture.itemKey, qty: furniture.qty, buyPrice: furniture.buyPrice });
            assert.deepEqual(verdict, { ok: true, row: furniture });
        });

        await it('answers each refusal code, with its status', () => {
            const refusal = (request: Parameters<typeof waresPurchaseVerdict>[1]) => {
                const verdict = waresPurchaseVerdict(dayKey, request);
                return verdict.ok ? null : verdict.code;
            };
            const cases: Record<WaresErrorCode, Parameters<typeof waresPurchaseVerdict>[1]> = {
                'stale-day': { dayKey: '2026-11-21', itemKey: furniture.itemKey, qty: 1, buyPrice: furniture.buyPrice },
                'not-in-stock': { dayKey, itemKey: missing.id, qty: 1, buyPrice: missing.buyPrice },
                'price-mismatch': { dayKey, itemKey: furniture.itemKey, qty: 1, buyPrice: furniture.buyPrice - 1 },
                'over-stock': { dayKey, itemKey: piece.itemKey, qty: 2, buyPrice: piece.buyPrice },
            };
            for (const code of WARES_ERROR_CODES) assert.equal(refusal(cases[code]), code);
            assert.deepEqual(
                WARES_ERROR_CODES.map(code => WARES_ERRORS[code]),
                [409, 400, 409, 400],
            );
        });
    });

    await describe('waresStockResponseFor', async () => {
        await it('keys 01:59 and 02:00 New York time as two different days', () => {
            // 2026-11-22 is EST (UTC-5): 01:59 is 06:59Z, 02:00 is 07:00Z.
            const before = waresStockResponseFor(new Date('2026-11-22T06:59:00.000Z'));
            const after = waresStockResponseFor(new Date('2026-11-22T07:00:00.000Z'));
            assert.equal(before.dayKey, '2026-11-21');
            assert.equal(after.dayKey, '2026-11-22');
            assert.equal(before.weekday, 'saturday');
            assert.equal(after.weekday, 'sunday');
            assert.equal(before.nextRotationAt, '2026-11-22T07:00:00.000Z');
            assert.notDeepEqual(before.rows, after.rows);
        });

        await it('parses, and names the season and its last day', () => {
            const now = new Date('2026-12-10T15:00:00.000Z');
            const response = waresStockResponseFor(now);
            assert.deepEqual(WaresStockResponseSchema.parse(response), response);
            assert.equal(response.dayRule, 1);
            assert.equal(response.serverTime, now.toISOString());
            assert.equal(response.nextRotationAt, nextGameDayRollover(now).toISOString());
            assert.deepEqual(response.season, { id: 'winter-holidays', endsDayKey: '2026-12-26' });
            assert.deepEqual(response.rows, stock('2026-12-10'));
            assert.equal(waresStockResponseFor(new Date('2026-11-22T15:00:00.000Z')).season, null);
        });
    });

    await describe('the purchase-check schemas', async () => {
        await it('take a well-formed request and refuse a bad one', () => {
            const good = { dayKey: '2026-11-22', itemKey: 'barrel', qty: 1, buyPrice: 260 };
            assert.ok(WaresPurchaseCheckRequestSchema.safeParse(good).success);
            assert.equal(WaresPurchaseCheckRequestSchema.safeParse({ ...good, qty: 0 }).success, false);
            assert.equal(WaresPurchaseCheckRequestSchema.safeParse({ ...good, dayKey: '22/11/2026' }).success, false);
            assert.ok(WaresPurchaseCheckResponseSchema.safeParse({ ok: true, dayKey: '2026-11-22' }).success);
            assert.equal(WaresPurchaseCheckResponseSchema.safeParse({ ok: false, dayKey: '2026-11-22' }).success, false);
        });
    });
}

runTests().catch((error: unknown) => {
    console.error(error);
    process.exitCode = 1;
});
