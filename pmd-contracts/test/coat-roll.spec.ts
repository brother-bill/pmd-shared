import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import {
    ACQUISITION_CATALOG,
    COAT_ROLL_VECTORS,
    bossCoatRoll,
    isShinyRoll,
    mixSeed,
    mulberry32,
    wildCoatRoll,
} from '../src';

void describe('the coat formulas', () => {
    void it('reproduce every wild roll of the game', () => {
        for (const vector of COAT_ROLL_VECTORS.wild) {
            const roll = wildCoatRoll(vector, vector.floor, vector.draw);
            assert.equal(roll, vector.roll, JSON.stringify(vector));
            assert.equal(isShinyRoll(roll, COAT_ROLL_VECTORS.odds.wild), vector.shiny);
        }
    });

    void it('reproduce every boss roll of the game', () => {
        for (const vector of COAT_ROLL_VECTORS.boss) {
            const roll = bossCoatRoll(vector, vector.floor, vector.slot);
            assert.equal(roll, vector.roll, JSON.stringify(vector));
            assert.equal(isShinyRoll(roll, COAT_ROLL_VECTORS.odds.boss), vector.shiny);
        }
    });

    void it('are held to shiny and plain rolls, at the odds the catalog carries', () => {
        for (const list of [COAT_ROLL_VECTORS.wild, COAT_ROLL_VECTORS.boss]) {
            assert.ok(list.some(vector => vector.shiny));
            assert.ok(list.some(vector => !vector.shiny));
        }
        assert.deepEqual(COAT_ROLL_VECTORS.odds, {
            wild: ACQUISITION_CATALOG.coatOdds?.wild,
            boss: ACQUISITION_CATALOG.coatOdds?.boss,
        });
    });

    void it('give the nth draw of the floor\'s one stream', () => {
        const run = { layoutSeed: 3285923094, coatNumber: 11037 };
        const stream = mulberry32(mixSeed(mixSeed(mixSeed(run.layoutSeed, 7), run.coatNumber), 0x5a1e7c));
        for (let draw = 0; draw < 300; draw++) assert.equal(wildCoatRoll(run, 7, draw), stream(), `draw ${draw}`);
    });

    void it('read a layout seed signed or unsigned alike', () => {
        const signed = { layoutSeed: 3285923094 | 0, coatNumber: 5 };
        const unsigned = { layoutSeed: 3285923094, coatNumber: 5 };
        assert.equal(wildCoatRoll(signed, 2, 3), wildCoatRoll(unsigned, 2, 3));
        assert.equal(bossCoatRoll(signed, 2, 1), bossCoatRoll(unsigned, 2, 1));
    });

    void it('compare strictly: a roll equal to the odds is plain', () => {
        assert.equal(isShinyRoll(0, 1 / 256), true);
        assert.equal(isShinyRoll(1 / 256, 1 / 256), false);
    });
});
