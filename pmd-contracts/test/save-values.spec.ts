import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import {
    PmdRosterEntrySchema,
    ROSTER_IQ_MAX,
    STAT_BOOST_KEYS,
    SaveClampSchema,
    holdBackValues,
    isStatBoostInRange,
    levelForXp,
    pmdXpForLevel,
    statBoostMax,
} from '../src';
import type { PmdSaveBlob } from '../src';

type Entry = PmdSaveBlob['roster'][number];

function mon(overrides: Partial<Entry> = {}): Entry {
    return {
        id: 'hero', species: 'Riolu', dexNo: 447, level: 7, xp: 353, moves: ['Quick Attack'], heldItem: null,
        partySlot: 0, isBossRecruit: false, recruitedAt: '2026-12-01T10:00:00.000Z', ...overrides,
    };
}

void describe('statBoostMax', () => {
    void it('is what the total leaves above the natural stat, and 0 for Speed', () => {
        assert.equal(statBoostMax('atk', 130), 320);
        assert.equal(statBoostMax('spAtk', 130), 320);
        assert.equal(statBoostMax('def', 130), 420);
        assert.equal(statBoostMax('spDef', 130), 420);
        assert.equal(statBoostMax('maxHp', 265), 734);
        assert.equal(statBoostMax('speed', 130), 0);
        assert.equal(statBoostMax('atk', 500), 0);
    });

    void it('without a natural stat, is at or above every species\' limit', () => {
        for (const stat of STAT_BOOST_KEYS) {
            for (const natural of [1, 30, 105, 265, 520]) assert.ok(statBoostMax(stat) >= statBoostMax(stat, natural));
        }
        assert.ok(isStatBoostInRange('atk', 300));
        assert.ok(!isStatBoostInRange('atk', 300, 200));
    });
});

void it('levelForXp: the floor of each level gives it, one less gives the level below', () => {
    for (let level = 2; level <= 100; level++) {
        assert.equal(levelForXp(pmdXpForLevel(level)), level);
        assert.equal(levelForXp(pmdXpForLevel(level) - 1), level - 1);
    }
    assert.equal(levelForXp(0), 1);
    assert.equal(levelForXp(9_999_999), 100);
});

void describe('holdBackValues', () => {
    void it('never changes an in-range value, whatever is held', () => {
        const helds = [null, mon(), mon({ iq: 5000, statBoosts: { atk: 999, def: -4, speed: 9, maxHp: 1 } })];
        const sents = [
            mon(), mon({ iq: 0, statBoosts: {} }), mon({ iq: ROSTER_IQ_MAX }),
            ...STAT_BOOST_KEYS.flatMap(stat => [0, 1, 255, statBoostMax(stat)]
                .filter(boost => isStatBoostInRange(stat, boost)).map(boost => mon({ statBoosts: { [stat]: boost } }))),
        ];
        for (const held of helds) {
            for (const sent of sents) {
                const { entry, heldBack } = holdBackValues(sent, held);
                assert.equal(entry, sent);
                assert.deepEqual(heldBack, []);
            }
        }
    });

    void it('keeps the held value, and passes everything else', () => {
        const held = mon({ iq: 40, statBoosts: { atk: 12, speed: 3 } });
        const sent = mon({ level: 60, xp: 1, moves: ['Tackle'], iq: 4000, statBoosts: { atk: 999, def: 20, speed: 999 } });
        const { entry, heldBack } = holdBackValues(sent, held, 'roster.3');
        assert.deepEqual(entry, { ...sent, iq: 40, statBoosts: { atk: 12, def: 20, speed: 3 } });
        assert.deepEqual(heldBack, [
            { path: 'roster.3.iq', before: 4000, after: 40 },
            { path: 'roster.3.statBoosts.atk', before: 999, after: 12 },
            { path: 'roster.3.statBoosts.speed', before: 999, after: 3 },
        ]);
        PmdRosterEntrySchema.parse(entry);
        for (const clamp of heldBack) SaveClampSchema.parse(clamp);
    });

    void it('keeps none where none was held', () => {
        const sent = mon({ iq: 4000, statBoosts: { atk: -1 } });
        for (const held of [null, mon()]) {
            const { entry, heldBack } = holdBackValues(sent, held);
            assert.deepEqual(entry, mon());
            assert.deepEqual(heldBack, [
                { path: 'iq', before: 4000, after: null },
                { path: 'statBoosts.atk', before: -1, after: null },
            ]);
        }
        assert.deepEqual(holdBackValues(mon({ statBoosts: { atk: 5, speed: 1 } }), null).entry, mon({ statBoosts: { atk: 5 } }));
    });

    void it('an out-of-range value already held stays, and is not reported', () => {
        const held = mon({ iq: 4000, statBoosts: { atk: 999, speed: 4 } });
        const { entry, heldBack } = holdBackValues(mon({ iq: 4000, statBoosts: { atk: 999, speed: 4 } }), held);
        assert.deepEqual(entry, held);
        assert.deepEqual(heldBack, []);
    });

    void it('never changes its inputs', () => {
        const sent = mon({ iq: 4000, statBoosts: { atk: 999 } });
        const held = mon({ iq: 1, statBoosts: { atk: 2 } });
        const before = structuredClone([sent, held]);
        holdBackValues(sent, held);
        assert.deepEqual([sent, held], before);
    });
});
