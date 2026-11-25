import assert from 'node:assert/strict';
import { it } from 'node:test';
import {
    FRIEND_PLOT_CONFIG,
    FRIEND_PLOT_ERROR_CODES,
    FriendPlotSlotSchema,
    FriendPlotSchema,
    FriendPlotsResponseSchema,
    HomePlacementSchema,
    MyDeedsResponseSchema,
    PutFriendPlotLayoutRequestSchema,
    SetPlotPermissionRequestSchema,
} from '../src';

const card = {
    userId: 1, teamName: 'Lampkeepers', alias: 'Brave Charizard #4821',
    aliasAvatar: 'charizard', leaderSpecies: null, rankTier: 1,
};
const piece = {
    furnitureId: 'flower', x: 0, y: 31, rot: 3, layer: 'object', instanceId: 'flower-1',
    state: { genes: 'abcd', stage: 'bloom', birthDay: '2026-10-14' },
};
const plot = { slot: 0, owner: card, mayDecorate: false, placed: [piece], version: 0, updatedAt: '2026-10-14T12:00:00Z' };
const deed = { host: card, slot: 0, mayDecorate: false, placed: [piece], version: 0 };
const viewer = { isFriend: true, canBuy: true, ownedSlot: null };

async function runTests(): Promise<void> {
    await it('fixes deed limits and the cheapest Persian tier price', () => {
        assert.deepEqual(FRIEND_PLOT_CONFIG, {
            maxPlotsPerHome: 3, maxDeedsPerPlayer: 3, maxDeedsPerHostPerPlayer: 1,
            maxPlacedPerPlot: 40, plotSize: 32, deedPrice: 800,
        });
        assert.equal(new Set(FRIEND_PLOT_ERROR_CODES).size, FRIEND_PLOT_ERROR_CODES.length);
        assert.ok(FRIEND_PLOT_ERROR_CODES.includes('version-conflict'));
    });
    await it('allows exactly integer slots 0..2 in plots, deeds and viewer state', () => {
        for (const slot of [0, 1, 2]) assert.equal(FriendPlotSlotSchema.parse(slot), slot);
        for (const slot of [-1, 3, 0.5, '0', null]) {
            assert.equal(FriendPlotSlotSchema.safeParse(slot).success, false);
            assert.equal(FriendPlotSchema.safeParse({ ...plot, slot }).success, false);
            assert.equal(MyDeedsResponseSchema.safeParse({ deeds: [{ ...deed, slot }], refunds: [] }).success, false);
        }
    });
    await it('round-trips placed item state and empty unsold slots', () => {
        assert.deepEqual(FriendPlotSchema.parse(plot), plot);
        const plots = [plot, { ...plot, slot: 1, owner: null, placed: [] }, { ...plot, slot: 2, owner: null, placed: [] }];
        assert.deepEqual(FriendPlotsResponseSchema.parse({ plots, viewer }), { plots, viewer });
        for (const invalidPlots of [plots.slice(0, 2), [...plots, plot], [plot, plot, plot]]) {
            assert.equal(FriendPlotsResponseSchema.safeParse({ plots: invalidPlots, viewer }).success, false);
        }
        assert.equal(FriendPlotsResponseSchema.safeParse({ plots, viewer: { ...viewer, ownedSlot: 3 } }).success, false);
        assert.equal(FriendPlotsResponseSchema.safeParse({ plots, viewer: { ...viewer, ownedSlot: 2 } }).success, true);
    });
    await it('carries a bed\'s plantedAt and boostMs through the extended plot placement (#4607)', () => {
        const growing = { ...piece, state: { ...piece.state, stage: 'mound', plantedAt: 1_795_000_000_000, boostMs: 3_600_000 } };
        const grownPlot = { ...plot, placed: [growing] };
        assert.deepEqual(FriendPlotSchema.parse(grownPlot), grownPlot);
        assert.deepEqual(PutFriendPlotLayoutRequestSchema.parse({ placed: [growing], baseVersion: 0 }), { placed: [growing], baseVersion: 0 });
        assert.equal(MyDeedsResponseSchema.safeParse({ deeds: [{ ...deed, placed: [growing] }], refunds: [] }).success, true);
        for (const bad of [{ plantedAt: -1 }, { boostMs: 7 * 24 * 3_600_000 + 1 }, { extra: 1 }]) {
            const placed = [{ ...growing, state: { ...growing.state, ...bad } }];
            assert.equal(FriendPlotSchema.safeParse({ ...plot, placed }).success, false, JSON.stringify(bad));
            assert.equal(PutFriendPlotLayoutRequestSchema.safeParse({ placed, baseVersion: 0 }).success, false, JSON.stringify(bad));
        }
    });
    await it('carries a perched piece\'s layout rules stamp through a plot save, its read and the deeds (#4876)', () => {
        // A vase on a plank table's top, as a plot holder's editor writes it.
        const perched = { furnitureId: 'clay_vase', x: 3, y: 4, rot: 0, layer: 'surface', instanceId: 'clay_vase-1', rules: 2 };
        const saved = PutFriendPlotLayoutRequestSchema.parse({ placed: [piece, perched], baseVersion: 0 });
        assert.deepEqual(saved.placed[1], perched);
        // What api-time stores is what it hands back to the holder and the host.
        const stored = JSON.parse(JSON.stringify(saved.placed)) as unknown;
        assert.deepEqual(FriendPlotSchema.parse({ ...plot, placed: stored }).placed[1], perched);
        assert.deepEqual(MyDeedsResponseSchema.parse({ deeds: [{ ...deed, placed: stored }], refunds: [] }).deeds[0]!.placed[1], perched);
        for (const rules of [0, 1.5, 256, '2']) {
            assert.equal(PutFriendPlotLayoutRequestSchema.safeParse({ placed: [{ ...perched, rules }], baseVersion: 0 }).success, false, String(rules));
        }
    });
    await it('accepts 40 pieces and refuses 41 in reads, writes and deeds', () => {
        for (const length of [40, 41]) {
            const placed = Array.from({ length }, (_, i) => ({ ...piece, instanceId: `flower-${i}` }));
            assert.equal(FriendPlotSchema.safeParse({ ...plot, placed }).success, length === 40);
            assert.equal(PutFriendPlotLayoutRequestSchema.safeParse({ placed, baseVersion: 0 }).success, length === 40);
            assert.equal(MyDeedsResponseSchema.safeParse({ deeds: [{ ...deed, placed }], refunds: [] }).success, length === 40);
        }
    });
    await it('refuses plot coordinates outside [0, 32) without narrowing home coordinates', () => {
        for (const axis of ['x', 'y']) {
            for (const coordinate of [-1, -0.5, 32, 32.25, 255]) {
                const placed = [{ ...piece, [axis]: coordinate }];
                assert.equal(FriendPlotSchema.safeParse({ ...plot, placed }).success, false);
                assert.equal(PutFriendPlotLayoutRequestSchema.safeParse({ placed, baseVersion: 0 }).success, false);
                assert.equal(MyDeedsResponseSchema.safeParse({ deeds: [{ ...deed, placed }], refunds: [] }).success, false);
            }
            // Continuous since doc 73: anywhere inside the plot, integer or not.
            for (const coordinate of [0, 0.5, 31, 31.9375]) {
                assert.equal(FriendPlotSchema.safeParse({ ...plot, placed: [{ ...piece, [axis]: coordinate }] }).success, true);
            }
        }
        assert.equal(HomePlacementSchema.safeParse({ ...piece, x: 255, y: 255 }).success, true);
    });
    await it('requires nonnegative integer versions and boolean permission', () => {
        assert.deepEqual(PutFriendPlotLayoutRequestSchema.parse({ placed: [], baseVersion: 0 }), { placed: [], baseVersion: 0 });
        for (const version of [-1, 0.5, '0']) {
            assert.equal(FriendPlotSchema.safeParse({ ...plot, version }).success, false);
            assert.equal(PutFriendPlotLayoutRequestSchema.safeParse({ placed: [], baseVersion: version }).success, false);
        }
        assert.equal(PutFriendPlotLayoutRequestSchema.safeParse({ placed: [] }).success, false);
        for (const mayDecorate of [true, false]) {
            assert.deepEqual(SetPlotPermissionRequestSchema.parse({ mayDecorate }), { mayDecorate });
        }
        assert.equal(SetPlotPermissionRequestSchema.safeParse({ mayDecorate: 'yes' }).success, false);
    });
    await it('caps deeds at three and carries host-caused refunds only', () => {
        assert.deepEqual(MyDeedsResponseSchema.parse({ deeds: [], refunds: [] }), { deeds: [], refunds: [] });
        for (const length of [3, 4]) {
            assert.equal(MyDeedsResponseSchema.safeParse({ deeds: Array.from({ length }, () => deed), refunds: [] }).success, length === 3);
        }
        for (const reason of ['evicted', 'unfriended']) {
            const response = { deeds: [deed], refunds: [{ id: 1, host: card, amount: 800, reason }] };
            assert.deepEqual(MyDeedsResponseSchema.parse(response), response);
        }
        for (const refund of [{ amount: -1, reason: 'evicted' }, { amount: 0.5, reason: 'evicted' }, { amount: 800, reason: 'voluntary' }]) {
            assert.equal(MyDeedsResponseSchema.safeParse({ deeds: [], refunds: [{ id: 1, host: card, ...refund }] }).success, false);
        }
    });
}

runTests().catch((error: unknown) => {
    console.error(error);
    process.exitCode = 1;
});
