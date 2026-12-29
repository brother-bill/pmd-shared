import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { HOME_LIMITS, HomePackSchema, PutHomeRequestSchema, VisitHomeResponseSchema } from '../src';

const home = {
    tier: 1, visibility: 'public', terrain: 'forest', rooms: [{ id: 'main', w: 8, h: 6, placed: [] }], residents: [],
    teamName: 'Team Bidoof', leaderSpecies: 'Bidoof', badge: '', rankTier: 1, updatedAt: '',
};
const owner = { userId: 42, teamName: 'Team Bidoof', alias: 'Brave Bidoof #42', aliasAvatar: 'Bidoof', leaderSpecies: 'Bidoof', rankTier: 1 };
const legacy = { tier: 1, visibility: 'public', rooms: [{ wallpaper: { tileset: 'wood', variant: 'oak' }, floor: { tileset: 'stone', variant: 'grey' } }], placed: [], residents: [], updatedAt: '' };
const takes = (spots: unknown): boolean => PutHomeRequestSchema.safeParse({ ...home, spots }).success;

void describe('where a home’s house and shop stand, on the wire', () => {
    void it('comes to a visitor as it was uploaded', () => {
        for (const spots of [{ house: { x: 3, y: -2 } }, { shop: { x: 0, y: 1 } }, { house: { x: -32, y: 32 }, shop: { x: 1, y: 1 } }, { house: { x: 2.3, y: -0.07 }, shop: { x: -31.99, y: 0.5 } }]) {
            const layout = { ...home, spots };
            const stored = PutHomeRequestSchema.parse(JSON.parse(JSON.stringify(layout)));
            assert.deepEqual(stored, layout);
            assert.deepEqual(VisitHomeResponseSchema.parse({ owner, layout: stored, updatedAt: '' }).layout, layout);
        }
    });

    void it('refuses what is no number, too far, and anything beside', () => {
        const far = HOME_LIMITS.cellsAway + 1;
        for (const bad of [{ house: { x: '2', y: 0 } }, { house: { x: Number.NaN, y: 0 } }, { house: { x: HOME_LIMITS.cellsAway + 0.01, y: 0 } }, { house: { x: far, y: 0 } }, { shop: { x: 0, y: -far } }, { house: { x: 1 } }, { house: { x: 1, y: 0, fine: 0.3 } }, { camp: 'forest' }, null]) assert.equal(takes(bad), false, JSON.stringify(bad));
    });

    void it('is no part of the pack, and the old form of a home drops it', () => {
        assert.equal(HomePackSchema.safeParse({ spots: {} }).success, false);
        assert.deepEqual(PutHomeRequestSchema.parse({ ...legacy, spots: { house: { x: 1, y: 1 } } }), legacy);
    });
});
