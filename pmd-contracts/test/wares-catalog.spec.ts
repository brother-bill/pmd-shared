import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { WARES_CATALOG } from '../src';
import type { WaresCatalogRow } from '../src';

const KINDS: readonly WaresCatalogRow['kind'][] = ['furniture', 'wardrobe', 'scroll'];
const SLOTS: readonly string[] = ['hat', 'face', 'neck'];

const isWhole = (value: number): boolean => Number.isInteger(value) && value >= 0;

async function runTests(): Promise<void> {
    await describe('WARES_CATALOG (market-items.generated.ts, what api-time rolls the Wares day stock from)', async () => {
        await it('has unique ids in UTF-16 code-unit order', () => {
            for (let i = 1; i < WARES_CATALOG.length; i++) {
                const [prev, next] = [WARES_CATALOG[i - 1].id, WARES_CATALOG[i].id];
                // Strictly increasing proves both: sorted, and no id twice.
                assert.ok(prev < next, `${prev} must sort before ${next}`);
            }
        });

        await it('prices every row in whole, non-negative Poké, with a buy price above zero', () => {
            for (const row of WARES_CATALOG) {
                assert.ok(isWhole(row.buyPrice) && row.buyPrice > 0, `${row.id} buyPrice ${row.buyPrice}`);
                assert.ok(isWhole(row.sellPrice), `${row.id} sellPrice ${row.sellPrice}`);
                assert.ok(isWhole(row.shopWeight) && row.shopWeight > 0, `${row.id} shopWeight ${row.shopWeight}`);
            }
        });

        await it('gives a slot to wardrobe rows and only wardrobe rows', () => {
            for (const row of WARES_CATALOG) {
                if (row.kind === 'wardrobe') {
                    assert.ok(row.slot !== undefined && SLOTS.includes(row.slot), `${row.id} slot ${row.slot}`);
                } else {
                    assert.equal(Object.prototype.hasOwnProperty.call(row, 'slot'), false, `${row.id} carries a slot`);
                }
            }
        });

        await it('flags set members as `set: true` on furniture rows only, and carries no `set: false`', () => {
            for (const row of WARES_CATALOG) {
                if (!Object.prototype.hasOwnProperty.call(row, 'set')) continue;
                assert.equal(row.set, true, `${row.id} set ${String(row.set)}`);
                assert.equal(row.kind, 'furniture', `${row.id} is a ${row.kind} with a set flag`);
            }
            assert.ok(WARES_CATALOG.some(row => row.set === true), 'no set rows: the set slots would draw nothing');
        });

        await it('carries all three kinds, each behind its own id prefix and shelf', () => {
            for (const kind of KINDS) {
                assert.ok(WARES_CATALOG.some(row => row.kind === kind), `no ${kind} rows`);
            }
            for (const row of WARES_CATALOG) {
                if (row.kind === 'wardrobe') {
                    assert.ok(row.id.startsWith('wardrobe:'), row.id);
                    assert.equal(row.shelf, 'wardrobe', row.id);
                } else if (row.kind === 'scroll') {
                    assert.ok(row.id.startsWith('scroll:'), row.id);
                    assert.equal(row.shelf, 'workshop', row.id);
                } else {
                    assert.ok(!row.id.includes(':'), row.id);
                }
            }
        });

        await it('is frozen, rows included', () => {
            assert.ok(Object.isFrozen(WARES_CATALOG));
            for (const row of WARES_CATALOG) assert.ok(Object.isFrozen(row), row.id);
        });
    });
}

runTests().catch((error: unknown) => {
    console.error(error);
    process.exitCode = 1;
});
