import assert from 'node:assert/strict';
import { z } from 'zod';
import { describe, it } from 'node:test';
import { HOME_LIMITS, PutHomeRequestSchema, VisitHomeResponseSchema } from '../src';

const piece = { furnitureId: 'crate', x: 1, y: 1, rot: 0, layer: 'object', instanceId: 'crate-1' };
const room = { id: 'main', w: 8, h: 6, placed: [piece] };
const snapshot = {
    tier: 1, terrain: 'cavestop', house: 'house', visibility: 'public',
    rooms: [room, { id: 'yard', w: 5, h: 5, placed: [] }],
    residents: [{ species: 'Bidoof', shiny: false }], teamName: 'Team Bidoof',
    leaderSpecies: 'Bidoof', badge: '', rankTier: 1, updatedAt: '',
};
const owner = { userId: 42, teamName: 'Team Bidoof', alias: 'Brave Bidoof #42', aliasAvatar: 'Bidoof', leaderSpecies: 'Bidoof', rankTier: 1 };
const legacy = { tier: 1, visibility: 'public', rooms: [{ wallpaper: { tileset: 'wood', variant: 'oak' }, floor: { tileset: 'stone', variant: 'grey' } }], placed: [piece], residents: ['legacy-mon'], updatedAt: '' };

void describe('home visitor wire geometry', () => {
    void it('preserves room geometry, furniture and species-only pictures through the actual request/visit schemas', () => {
        const request = PutHomeRequestSchema.parse(JSON.parse(JSON.stringify(snapshot)));
        assert.deepEqual(request, snapshot);
        const visit = VisitHomeResponseSchema.parse(JSON.parse(JSON.stringify({ owner, layout: request, updatedAt: '' })));
        assert.deepEqual(visit.layout, snapshot);
        assert.deepEqual(visit.owner, owner);
    });
    void it('emits genuine input and output JSON schemas with native geometry and furniture', () => {
        for (const schema of [PutHomeRequestSchema, VisitHomeResponseSchema]) {
            for (const io of ['input', 'output'] as const) {
                const document = z.toJSONSchema(schema, { io });
                const text = JSON.stringify(document);
                assert.ok(text.includes('"w"'));
                assert.ok(text.includes('"h"'));
                assert.ok(text.includes('"instanceId"'));
                assert.ok(text.includes('"species"'));
                assert.ok(text.includes('"maximum":16'));
            }
        }
    });
    void it('keeps the legacy canonical arm without inventing room assignments', () => {
        assert.deepEqual(PutHomeRequestSchema.parse(legacy), legacy);
    });
    void it('preserves actual optional static and animated surface vocabulary', () => {
        const surface = { sheet: 'water', fps: 6, tileset: 'stone', variant: 'grey' };
        const input = { ...snapshot, rooms: [{ ...room, floor: surface, wallpaper: { tileset: 'wood', variant: 'oak' } }] };
        assert.deepEqual(PutHomeRequestSchema.parse(input), input);
    });
    void it('preserves exact furniture state, instance, layer and rotation without save fields', () => {
        const state = { genes: 'RrYyWw', stage: 'bloom', birthDay: '2026-10-14', wateredDay: '2026-10-14' };
        const placement = { ...piece, furnitureId: 'flower_red', rot: 3, layer: 'flower', state };
        const input = { ...snapshot, rooms: [{ ...room, placed: [placement] }] };
        assert.deepEqual(PutHomeRequestSchema.parse(input), input);
        assert.equal(PutHomeRequestSchema.safeParse({ ...input, rooms: [{ ...room, placed: [{ ...placement, state: { ...state, token: 'private' } }] }] }).success, false);
    });
    void it('refuses bad dimensions, identities, placement coordinates, and mixed-format fallback', () => {
        for (const rooms of [
            [{ ...room, w: 0 }], [{ ...room, h: 17 }], [{ ...room, w: 1.5 }], [{ ...room, w: Infinity }],
            [{ ...room, id: 'unknown' }], [{ ...room, id: 'yard' }], [room, room],
            [{ ...room, placed: [{ ...piece, x: 8 }] }], [{ ...room, placed: [{ ...piece, rot: 4 }] }],
        ]) {
            assert.equal(PutHomeRequestSchema.safeParse({ ...snapshot, rooms }).success, false);
            assert.equal(PutHomeRequestSchema.safeParse({ ...snapshot, rooms, placed: [], residents: [] }).success, false);
        }
    });
    void it('enforces the aggregate placement limit across rooms', () => {
        const entries = Array.from({ length: HOME_LIMITS.maxPlaced / 2 }, (_, i) => ({ ...piece, instanceId: `piece-${i}` }));
        const atCap = { ...snapshot, rooms: [{ ...room, placed: entries }, { ...room, id: 'yard', placed: entries }] };
        assert.equal(PutHomeRequestSchema.safeParse(atCap).success, true);
        assert.equal(PutHomeRequestSchema.safeParse({ ...atCap, rooms: [{ ...room, placed: [...entries, piece] }, atCap.rooms[1]] }).success, false);
    });
    void it('refuses roster identifiers and save fields in resident pictures, excessive data and the unsupported envelope', () => {
        for (const residents of [['private-mon-id'], [{ species: 'Bidoof', shiny: false, id: 'private-mon-id' }], Array.from({ length: HOME_LIMITS.maxResidents + 1 }, () => ({ species: 'Bidoof', shiny: false }))]) {
            assert.equal(PutHomeRequestSchema.safeParse({ ...snapshot, residents }).success, false);
        }
        assert.equal(PutHomeRequestSchema.safeParse({ ...snapshot, teamName: 'x'.repeat(33) }).success, false);
        assert.equal(PutHomeRequestSchema.safeParse({ layout: snapshot, visibility: 'public' }).success, false);
        const safe = PutHomeRequestSchema.parse({ ...snapshot, money: 1000, token: 'private', roster: [{ id: 'private' }] });
        assert.deepEqual(safe, snapshot);
    });
});
