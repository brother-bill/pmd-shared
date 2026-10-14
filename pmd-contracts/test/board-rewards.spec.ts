import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { BOARD_REWARD_POOLS, TRADE_RULES } from '../src';
import type { TradeBand, TradeRule } from '../src';
import { buildBoardRewardPools } from '../src/board-rewards';

const BANDS: TradeBand[] = ['common', 'uncommon', 'rare', 'unique'];

/**
 * A `TRADE_RULES` row in every band, vault-eligible, so the only thing that
 * can keep it out of a pool is its category. Ids sort before and after real
 * ones (`aaa_`, `zzz_`) so a leak would also show up as a reordered pool.
 */
function syntheticRows(category: string): Record<string, TradeRule> {
    const rows: Record<string, TradeRule> = {};
    for (const band of BANDS) {
        for (const prefix of ['aaa', 'zzz']) {
            const id = `${prefix}_${category}_${band}`;
            rows[id] = { id, category, refBuy: 50, refSell: 10, vaultEligible: true, band };
        }
    }
    return rows;
}

async function runTests(): Promise<void> {
    await describe('board reward pools (board-rewards.ts, shared with api-time)', async () => {
        for (const category of ['material', 'tool']) {
            await it(`never puts a ${category} row in a pool (doc 53 §9)`, () => {
                const pools = buildBoardRewardPools(syntheticRows(category));
                for (const band of BANDS) assert.deepEqual(pools[band], [], band);
            });

            await it(`leaves today's pools byte-identical when ${category} rows appear`, () => {
                // The pool order is the determinism contract: the board indexes
                // these arrays with a seeded draw, so one extra id anywhere would
                // change which item every later notice pays.
                const pools = buildBoardRewardPools({ ...TRADE_RULES, ...syntheticRows(category) });
                assert.equal(JSON.stringify(pools), JSON.stringify(BOARD_REWARD_POOLS));
            });
        }

        await it('still admits an ordinary category, so the two specs above are not vacuous', () => {
            const pools = buildBoardRewardPools(syntheticRows('berry'));
            for (const band of BANDS) {
                assert.deepEqual(pools[band], [`aaa_berry_${band}`, `zzz_berry_${band}`], band);
            }
        });

        await it('builds BOARD_REWARD_POOLS from TRADE_RULES with no crafting row in it', () => {
            assert.deepEqual(buildBoardRewardPools(TRADE_RULES), BOARD_REWARD_POOLS);
            for (const band of BANDS) {
                for (const id of BOARD_REWARD_POOLS[band]) {
                    assert.ok(!['material', 'tool'].includes(TRADE_RULES[id].category), id);
                }
            }
        });
    });
}

runTests().catch((error: unknown) => {
    console.error(error);
    process.exitCode = 1;
});
