import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import {
    MARKET_CONFIG,
    MARKET_ERROR_CODES,
    listingFeeFor,
    parcelPokeFeeFor,
    pmdMarket,
    pokeConservationHolds,
} from '../src';

/** The stall's unit limit and the parcel fee (pmd-online doc 100 §4.7). */

void describe('market limits: the numbers', () => {
    void it('are doc 100 §4.7', () => {
        assert.equal(MARKET_CONFIG.importUnitsPerItemPerDay, 3);
        assert.equal(MARKET_CONFIG.parcelPokeFeeRate, 0.05);
    });

    void it('unit-cap is an error code of its own, beside cap-reached', () => {
        assert.ok(MARKET_ERROR_CODES.includes('unit-cap'));
        assert.ok(MARKET_ERROR_CODES.includes('cap-reached'));
        assert.equal(new Set(MARKET_ERROR_CODES).size, MARKET_ERROR_CODES.length);
        assert.match(pmdMarket.pmdBuyFromImportStall.responses[409].description, /`unit-cap`/);
    });
});

void describe('market limits: the fee on a parcel\'s Poké', () => {
    void it('is 5%, rounded down', () => {
        const fees: readonly (readonly [poke: number, fee: number])[] = [
            [0, 0],
            [1, 0],
            [19, 0],
            [20, 1],
            [39, 1],
            [40, 2],
            [999, 49],
            [1_000, 50],
            [MARKET_CONFIG.maxPrice, 49_999],
        ];
        for (const [poke, fee] of fees) assert.equal(parcelPokeFeeFor(poke), fee, `${poke}`);
    });

    void it('is exactly one in twenty at every amount a parcel can carry', () => {
        // Integer division has no rounding error; the rate is a binary fraction that does.
        for (let poke = 0; poke <= MARKET_CONFIG.maxPrice; poke++) {
            const exact = (poke - (poke % 20)) / 20;
            if (parcelPokeFeeFor(poke) !== exact) assert.fail(`${poke}: ${parcelPokeFeeFor(poke)}, not ${exact}`);
        }
    });

    void it('is what listing the same amount for sale costs', () => {
        for (const poke of [1, 19, 20, 777, 1_000, 123_456]) {
            assert.equal(parcelPokeFeeFor(poke), listingFeeFor(poke, 1), `${poke}`);
        }
    });

    void it('leaves the economy balanced: what the recipient does not get is destroyed', () => {
        const sent = 1_000;
        const fee = parcelPokeFeeFor(sent);
        assert.equal(sent - fee, 950);
        assert.ok(
            pokeConservationHolds({
                wallets: sent - fee,
                feesDestroyed: fee,
                importTakings: 0,
                escrowedInParcels: 0,
                withdrawn: 0,
                minted: sent,
            }),
        );
    });
});
