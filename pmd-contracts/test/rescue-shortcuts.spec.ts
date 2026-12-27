import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import {
    RANK_TIER_RP,
    RESCUE_SHORTCUTS,
    RESCUE_SHORTCUT_VECTORS,
    mulberry32,
    rescueShortcutChance,
    rescueShortcutLanding,
    rescueShortcutLength,
    rescueShortcutMaxSkipped,
    rescueShortcuts,
} from '../src';
import type { RescueShortcut } from '../src';

const DEEPEST_TARGET = 99;
const TARGETS = Array.from({ length: DEEPEST_TARGET }, (_, i) => i + 1);
const TIERS = Array.from({ length: RANK_TIER_RP.length }, (_, i) => i + 1);
const DIAMOND = 5;
const GUILDMASTER = 10;

/** Fixed ids, so a sample is the same on every run. */
const rescueIds = (count: number): string[] => Array.from({ length: count }, (_, i) => `player-rescue-${i + 1}`);

interface Taken {
    readonly stairsFloor: number;
    readonly length: number;
    readonly landing: number;
}

/** Walks a rescue down: takes each shortcut met unless `refuses`, with `blocked` floors that may not be passed. */
function walk(
    targetFloor: number,
    shortcuts: readonly RescueShortcut[],
    refuses: () => boolean = () => false,
    blocked: readonly number[] = [],
): Taken[] {
    const taken: Taken[] = [];
    let floor = 1;
    for (const shortcut of shortcuts) {
        if (shortcut.stairsFloor < floor) continue; // Jumped over.
        const length = rescueShortcutLength(targetFloor, shortcut, {
            skippedFloors: taken.reduce((sum, one) => sum + one.length, 0),
            lastLandingFloor: taken.at(-1)?.landing ?? null,
            firstBlockedFloor: blocked.find(one => one > shortcut.stairsFloor) ?? null,
        });
        if (length === 0 || refuses()) continue;
        floor = rescueShortcutLanding(shortcut.stairsFloor, length);
        taken.push({ stairsFloor: shortcut.stairsFloor, length, landing: floor });
    }
    return taken;
}

const skipped = (taken: readonly Taken[]): number => taken.reduce((sum, one) => sum + one.length, 0);

void describe('the shortcuts of a rescue', () => {
    void it('keep every rule at every target and tier, whatever is refused or blocked', () => {
        const rng = mulberry32(105);
        const ids = rescueIds(150);
        let runs = 0;
        let seen = 0;
        let stoppedByABlock = 0;
        for (const targetFloor of TARGETS) {
            for (const rankTier of TIERS) {
                for (const rescueId of ids) {
                    const shortcuts = rescueShortcuts({ rescueId, targetFloor, rankTier });
                    const blocked = Array.from({ length: Math.floor(rng() * 4) }, () => 1 + Math.floor(rng() * targetFloor));
                    blocked.sort((a, b) => a - b);
                    const refusal = rng() * 0.6;
                    const taken = walk(targetFloor, shortcuts, () => rng() < refusal, blocked);
                    const where = JSON.stringify({ rescueId, targetFloor, rankTier, blocked, taken });

                    runs++;
                    seen += taken.length;
                    const allOpen = walk(targetFloor, shortcuts).length;
                    if (walk(targetFloor, shortcuts, undefined, blocked).length < allOpen) stoppedByABlock++;
                    if (targetFloor <= 20 || rankTier < DIAMOND) assert.equal(shortcuts.length, 0, where);
                    assert.ok(skipped(taken) * 2 < targetFloor, where);
                    assert.ok(skipped(taken) <= rescueShortcutMaxSkipped(targetFloor), where);
                    for (const [i, { stairsFloor, length, landing }] of taken.entries()) {
                        assert.ok(Number.isInteger(length) && length >= 10 && length <= 20, where);
                        assert.equal(landing - stairsFloor - 1, length, where);
                        assert.ok(landing <= targetFloor - 2, where);
                        assert.ok(!blocked.some(floor => floor > stairsFloor && floor <= landing), where);
                        // The landing floor and the stairs' own floor are both walked.
                        if (i > 0) assert.ok(stairsFloor - taken[i - 1].landing + 1 >= 5, where);
                    }
                }
            }
        }
        assert.equal(runs, 99 * 10 * 150);
        assert.ok(seen > 10_000, `${seen} shortcuts taken`);
        assert.ok(stoppedByABlock > 1_000, `${stoppedByABlock} runs with a shortcut lost to a blocked floor`);
    });

    void it('stand one to a stretch of the way down, from the top', () => {
        // B98F has 84 stairs to choose from, B2F to B85F: four stretches of 21.
        for (const rescueId of rescueIds(2_000)) {
            const stretches = rescueShortcuts({ rescueId, targetFloor: 98, rankTier: GUILDMASTER }).map(one =>
                Math.floor((one.stairsFloor - 2) / 21),
            );
            assert.deepEqual(stretches, [...new Set(stretches)].sort((a, b) => a - b), rescueId);
            assert.ok(stretches.every(stretch => stretch >= 0 && stretch <= 3), rescueId);
        }
    });

    void it('of a tier contain those of the tier below', () => {
        let added = 0;
        for (const targetFloor of TARGETS) {
            for (const rescueId of rescueIds(100)) {
                let lower: RescueShortcut[] = [];
                for (const rankTier of TIERS) {
                    const own = rescueShortcuts({ rescueId, targetFloor, rankTier });
                    const kept = own.filter(one => lower.some(other => other.stairsFloor === one.stairsFloor));
                    assert.deepEqual(kept, lower, JSON.stringify({ rescueId, targetFloor, rankTier }));
                    if (rankTier > DIAMOND) added += own.length - lower.length;
                    lower = own;
                }
            }
        }
        assert.ok(added > 1_000, `${added} shortcuts added by a higher tier`);
    });

    void it('are the same each time they are asked for, and differ from rescue to rescue', () => {
        const all = rescueIds(50).map(rescueId => rescueShortcuts({ rescueId, targetFloor: 98, rankTier: GUILDMASTER }));
        const again = rescueIds(50).map(rescueId => rescueShortcuts({ rescueId, targetFloor: 98, rankTier: GUILDMASTER }));
        assert.deepEqual(again, all);
        assert.ok(new Set(all.map(one => JSON.stringify(one))).size > 40);
    });
});

void describe('how far (the table of doc 105 §4)', () => {
    const ROWS = [
        { targetFloor: 20, most: 0, walked: 20, shortcuts: 0, stairs: null },
        { targetFloor: 21, most: 10, walked: 11, shortcuts: 1, stairs: [2, 8] },
        { targetFloor: 30, most: 14, walked: 16, shortcuts: 1, stairs: [2, 17] },
        { targetFloor: 40, most: 19, walked: 21, shortcuts: 1, stairs: [2, 27] },
        { targetFloor: 50, most: 24, walked: 26, shortcuts: 2, stairs: [2, 37] },
        { targetFloor: 60, most: 29, walked: 31, shortcuts: 2, stairs: [2, 47] },
        { targetFloor: 80, most: 39, walked: 41, shortcuts: 3, stairs: [2, 67] },
        { targetFloor: 98, most: 48, walked: 50, shortcuts: 4, stairs: [2, 85] },
    ] as const;

    for (const row of ROWS) {
        void it(`B${row.targetFloor}F`, () => {
            assert.equal(rescueShortcutMaxSkipped(row.targetFloor), row.most);
            assert.equal(row.targetFloor - row.most, row.walked);

            const rescues = rescueIds(5_000).map(rescueId =>
                rescueShortcuts({ rescueId, targetFloor: row.targetFloor, rankTier: GUILDMASTER }),
            );
            assert.equal(Math.max(...rescues.map(one => one.length)), row.shortcuts);
            assert.equal(Math.max(...rescues.map(one => skipped(walk(row.targetFloor, one)))), row.most);
            const stairs = [...new Set(rescues.flat().map(one => one.stairsFloor))].sort((a, b) => a - b);
            if (row.stairs === null) {
                assert.deepEqual(stairs, []);
                return;
            }
            // Every floor of the range comes up, and none outside it.
            const [first, last] = row.stairs;
            assert.deepEqual(stairs, Array.from({ length: last - first + 1 }, (_, i) => first + i));
        });
    }

    void it('nothing can be skipped on the way to B20F or less', () => {
        for (const targetFloor of TARGETS) {
            const most = rescueShortcutMaxSkipped(targetFloor);
            if (targetFloor <= 20) assert.equal(most, 0, `B${targetFloor}F`);
            else assert.ok(most >= 10 && most * 2 < targetFloor && (most + 1) * 2 >= targetFloor, `B${targetFloor}F`);
        }
    });

    void it('a length of 10 at B14F lands on B25F', () => {
        assert.equal(rescueShortcutLanding(14, 10), 25);
    });
});

void describe('how often (the table of doc 105 §4)', () => {
    /** Percent of rescues with any shortcut to B30F, B50F and B98F. */
    const ROWS = [
        { rankTier: 5, chance: 0.25, any: [25, 44, 68] },
        { rankTier: 6, chance: 0.3, any: [30, 51, 76] },
        { rankTier: 7, chance: 0.35, any: [35, 58, 82] },
        { rankTier: 8, chance: 0.4, any: [40, 64, 87] },
        { rankTier: 9, chance: 0.45, any: [45, 70, 91] },
        { rankTier: 10, chance: 0.5, any: [50, 75, 94] },
    ] as const;
    const DEPTHS = [30, 50, 98] as const;
    const SAMPLE = rescueIds(20_000);

    void it('starts at Diamond, and nobody does better than Guildmaster', () => {
        for (const rankTier of [0, 1, 2, 3, 4]) assert.equal(rescueShortcutChance(rankTier), 0);
        assert.equal(RESCUE_SHORTCUTS.lastRankTier, RANK_TIER_RP.length);
        assert.equal(RANK_TIER_RP[RESCUE_SHORTCUTS.firstRankTier - 1], 2_000);
        assert.equal(rescueShortcutChance(GUILDMASTER + 1), 0.5);
    });

    for (const row of ROWS) {
        void it(`tier ${row.rankTier}`, () => {
            assert.equal(rescueShortcutChance(row.rankTier), row.chance);
            for (const [i, targetFloor] of DEPTHS.entries()) {
                const found = SAMPLE.filter(
                    rescueId => rescueShortcuts({ rescueId, targetFloor, rankTier: row.rankTier }).length > 0,
                ).length;
                const percent = (100 * found) / SAMPLE.length;
                assert.ok(Math.abs(percent - row.any[i]) < 1.5, `B${targetFloor}F: ${percent}%, not ${row.any[i]}%`);
            }
        });
    }

    void it('skips as many floors on average as the design says, with all taken', () => {
        const AVERAGES = [
            { targetFloor: 30, diamond: 3, guildmaster: 6 },
            { targetFloor: 50, diamond: 6, guildmaster: 12 },
            { targetFloor: 98, diamond: 13, guildmaster: 24 },
        ];
        for (const { targetFloor, diamond, guildmaster } of AVERAGES) {
            for (const [rankTier, expected] of [[DIAMOND, diamond], [GUILDMASTER, guildmaster]]) {
                const total = SAMPLE.reduce(
                    (sum, rescueId) => sum + skipped(walk(targetFloor, rescueShortcuts({ rescueId, targetFloor, rankTier }))),
                    0,
                );
                const average = total / SAMPLE.length;
                assert.ok(Math.abs(average - expected) < 1, `B${targetFloor}F, tier ${rankTier}: ${average}, not ${expected}`);
            }
        }
    });
});

void describe('the length at one staircase', () => {
    const fresh = { skippedFloors: 0, lastLandingFloor: null, firstBlockedFloor: null };

    void it('spreads the roll evenly over the lengths allowed', () => {
        // At B14F on the way to B30F: 10 to 13.
        const lengths = [0, 0.24, 0.25, 0.5, 0.75, 0.999999].map(lengthRoll =>
            rescueShortcutLength(30, { stairsFloor: 14, lengthRoll }, fresh),
        );
        assert.deepEqual(lengths, [10, 10, 11, 12, 13, 13]);
    });

    void it('lands above a floor that may not be passed, or is not there', () => {
        const shortcut = { stairsFloor: 14, lengthRoll: 0.999 };
        assert.equal(rescueShortcutLength(98, shortcut, { ...fresh, firstBlockedFloor: 27 }), 11);
        assert.equal(rescueShortcutLength(98, shortcut, { ...fresh, firstBlockedFloor: 26 }), 10);
        assert.equal(rescueShortcutLength(98, shortcut, { ...fresh, firstBlockedFloor: 25 }), 0);
        assert.equal(rescueShortcutLength(98, shortcut, { ...fresh, firstBlockedFloor: 15 }), 0);
    });

    void it('needs 5 floors walked since the last landing, both ends counted', () => {
        const shortcut = { stairsFloor: 50, lengthRoll: 0 };
        assert.equal(rescueShortcutLength(98, shortcut, { ...fresh, skippedFloors: 10, lastLandingFloor: 46 }), 10);
        assert.equal(rescueShortcutLength(98, shortcut, { ...fresh, skippedFloors: 10, lastLandingFloor: 47 }), 0);
    });

    void it('counts what the run has skipped already', () => {
        const shortcut = { stairsFloor: 50, lengthRoll: 0.999 };
        assert.equal(rescueShortcutLength(98, shortcut, { ...fresh, skippedFloors: 30 }), 18);
        assert.equal(rescueShortcutLength(98, shortcut, { ...fresh, skippedFloors: 38 }), 10);
        assert.equal(rescueShortcutLength(98, shortcut, { ...fresh, skippedFloors: 39 }), 0);
    });
});

void describe('the shortcut vectors', () => {
    void it('are reproduced, every rescue', () => {
        for (const vector of RESCUE_SHORTCUT_VECTORS.rescues) {
            assert.deepEqual(rescueShortcuts(vector), vector.shortcuts, JSON.stringify(vector));
        }
    });

    void it('are reproduced, every length', () => {
        for (const vector of RESCUE_SHORTCUT_VECTORS.lengths) {
            assert.equal(rescueShortcutLength(vector.targetFloor, vector, vector), vector.length, JSON.stringify(vector));
        }
    });

    void it('hold rescues and stairs with and without a shortcut', () => {
        const { rescues, lengths } = RESCUE_SHORTCUT_VECTORS;
        for (const count of [0, 1, 2, 3, 4]) assert.ok(rescues.some(one => one.shortcuts.length === count), `${count}`);
        for (const length of [0, 10, 20]) assert.ok(lengths.some(one => one.length === length), `${length}`);
    });
});
