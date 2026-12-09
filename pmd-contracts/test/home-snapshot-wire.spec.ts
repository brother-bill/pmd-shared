import assert from 'node:assert/strict';
import { z } from 'zod';
import { describe, it } from 'node:test';
import { HOME_LAYOUT_RULES_MAX, HOME_LIMITS, HomeDirectoryEntrySchema, PutHomeRequestSchema, VisitHomeResponseSchema } from '../src';

const piece = { furnitureId: 'crate', x: 1, y: 1, rot: 0, layer: 'object', instanceId: 'crate-1' };
const room = { id: 'main', w: 8, h: 6, placed: [piece] };
const snapshot = {
    tier: 1, terrain: 'cavestop', house: 'house', visibility: 'public',
    rooms: [room, { id: 'yard', w: 5, h: 5, placed: [] }],
    residents: [{ species: 'Bidoof', shiny: false }], teamName: 'Team Bidoof',
    leaderSpecies: 'Bidoof', badge: '', rankTier: 1, updatedAt: '',
};
const owner = { userId: 42, teamName: 'Team Bidoof', alias: 'Brave Bidoof #42', aliasAvatar: 'Bidoof', leaderSpecies: 'Bidoof', rankTier: 1 };
const tent = { id: 'tent', ...HOME_LIMITS.tentSize, placed: [] };
const campsite = { ...snapshot, tier: 0, house: 'tent_pikachu', rooms: [tent] };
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
                assert.ok(text.includes(`"maximum":${HOME_LIMITS.maxRoomSide}`));
                assert.ok(text.includes('"maximum":24'));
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
    void it('carries a bed\'s server-clock plantedAt and boostMs, bounded and still strict (#4607)', () => {
        const state = {
            genes: 'RrYyWw', stage: 'mound', birthDay: '2026-11-22', wateredDay: '2026-11-22',
            plantedAt: 1_795_000_000_000, boostMs: 2 * 3_600_000,
        };
        const placement = { ...piece, furnitureId: 'flower_red', layer: 'flower', state };
        const withState = (s: object) => ({ ...snapshot, rooms: [{ ...room, placed: [{ ...placement, state: s }] }] });
        const input = withState(state);
        assert.deepEqual(PutHomeRequestSchema.parse(input), input);
        const visit = VisitHomeResponseSchema.parse(JSON.parse(JSON.stringify({ owner, layout: input, updatedAt: '' })));
        assert.deepEqual(visit.layout, input);
        // Either field alone, and both at their ceilings and floors.
        for (const edge of [
            { plantedAt: 0 }, { boostMs: 0 }, { plantedAt: 8.64e15, boostMs: 7 * 24 * 3_600_000 },
        ]) {
            assert.equal(PutHomeRequestSchema.safeParse(withState({ genes: 'RrYyWw', stage: 'mound', ...edge })).success, true, JSON.stringify(edge));
        }
        for (const bad of [
            { plantedAt: -1 }, { plantedAt: 8.64e15 + 1 }, { plantedAt: 1.5 }, { plantedAt: '1795000000000' },
            { plantedAt: Infinity }, { plantedAt: NaN },
            { boostMs: -1 }, { boostMs: 7 * 24 * 3_600_000 + 1 }, { boostMs: 0.5 }, { boostMs: '0' },
            { growHours: 24 },
        ]) {
            const refused = withState({ ...state, ...bad });
            assert.equal(PutHomeRequestSchema.safeParse(refused).success, false, JSON.stringify(bad));
            assert.equal(VisitHomeResponseSchema.safeParse({ owner, layout: refused, updatedAt: '' }).success, false, JSON.stringify(bad));
        }
    });
    void it('refuses bad dimensions, identities, placement coordinates, and mixed-format fallback', () => {
        for (const rooms of [
            [{ ...room, w: 0 }], [{ ...room, h: 25 }], [{ ...room, w: 25 }], [{ ...room, w: 1.5 }], [{ ...room, w: Infinity }],
            [{ ...room, id: 'unknown' }], [{ ...room, id: 'yard' }], [room, room],
            [{ ...room, placed: [{ ...piece, x: 8 }] }], [{ ...room, placed: [{ ...piece, rot: 4 }] }],
        ]) {
            assert.equal(PutHomeRequestSchema.safeParse({ ...snapshot, rooms }).success, false);
            assert.equal(PutHomeRequestSchema.safeParse({ ...snapshot, rooms, placed: [], residents: [] }).success, false);
        }
    });
    void it('accepts a bought yard up to HOME_LIMITS.maxRoomSide (24) and refuses 25 (#6142)', () => {
        assert.equal(HOME_LIMITS.maxRoomSide, 24);
        const yard = (w: number, h: number, placed: object[] = []) => ({ ...snapshot, rooms: [room, { id: 'yard', w, h, placed }] });
        for (const [w, h] of [[17, 17], [19, 19], [24, 24], [24, 1], [1, 24]]) {
            const input = yard(w, h, [{ ...piece, x: w - 1, y: h - 1 }]);
            assert.deepEqual(PutHomeRequestSchema.parse(input), input, `${w}x${h}`);
            const visit = VisitHomeResponseSchema.parse(JSON.parse(JSON.stringify({ owner, layout: input, updatedAt: '' })));
            assert.deepEqual(visit.layout, input, `${w}x${h}`);
        }
        for (const [w, h] of [[25, 25], [25, 19], [19, 25]]) {
            assert.equal(PutHomeRequestSchema.safeParse(yard(w, h)).success, false, `${w}x${h}`);
            assert.equal(VisitHomeResponseSchema.safeParse({ owner, layout: yard(w, h), updatedAt: '' }).success, false, `${w}x${h}`);
        }
        // A 24-wide room still keeps every anchor inside it.
        const outside = PutHomeRequestSchema.safeParse(yard(24, 24, [{ ...piece, x: 24 }]));
        assert.equal(outside.success, false);
        assert.ok(JSON.stringify(outside.error).includes('Placement lies outside its room'));
        assert.equal(PutHomeRequestSchema.safeParse(yard(24, 24, [{ ...piece, x: 23.99 }])).success, true);
    });
    void it('carries continuous coordinates, elevation and heading beside the integer layouts they widen (doc 73)', () => {
        const free = { ...piece, x: 2.5, y: 0.0625, z: 1.25, rot: 1, heading: 112.5 };
        const input = { ...snapshot, rooms: [{ ...room, placed: [piece, free] }] };
        assert.deepEqual(PutHomeRequestSchema.parse(input), input);
        const visit = VisitHomeResponseSchema.parse(JSON.parse(JSON.stringify({ owner, layout: input, updatedAt: '' })));
        assert.deepEqual(visit.layout, input);
        // An integer layout from before doc 73 is still exactly itself: no z, no heading invented.
        assert.deepEqual(PutHomeRequestSchema.parse(snapshot), snapshot);
        assert.deepEqual(PutHomeRequestSchema.parse({ ...legacy, placed: [free] }), { ...legacy, placed: [free] });
    });
    void it('bounds continuous coordinates, elevation and heading (doc 73)', () => {
        const fits = (placement: object): boolean =>
            PutHomeRequestSchema.safeParse({ ...snapshot, rooms: [{ ...room, w: 16, h: 16, placed: [placement] }] }).success;
        for (const ok of [{ x: 7.9375 }, { y: 15.5 }, { z: 0 }, { z: 16 }, { heading: 0 }, { heading: 359.9 }]) {
            assert.equal(fits({ ...piece, ...ok }), true, JSON.stringify(ok));
        }
        for (const bad of [
            { x: -0.5 }, { y: 16 }, { x: Infinity }, { z: -1 }, { z: 16.5 },
            { heading: -1 }, { heading: 360 }, { heading: '90' }, { rot: 1.5 },
        ]) {
            assert.equal(fits({ ...piece, ...bad }), false, JSON.stringify(bad));
        }
        // The anchor must lie inside its room, as before: 7.99 fits an 8-wide room, 8 does not.
        assert.equal(PutHomeRequestSchema.safeParse({ ...snapshot, rooms: [{ ...room, placed: [{ ...piece, x: 7.99 }] }] }).success, true);
        assert.equal(PutHomeRequestSchema.safeParse({ ...snapshot, rooms: [{ ...room, placed: [{ ...piece, x: 8 }] }] }).success, false);
    });
    void it('carries a perched piece\'s layout rules stamp through the upload and the visit (#4876)', () => {
        // A doll on a table's top: the surface layer and the rules it was laid out under.
        const perched = { ...piece, furnitureId: 'doll_pikachu', layer: 'surface', instanceId: 'doll-1', rules: 2 };
        const input = { ...snapshot, rooms: [{ ...room, placed: [piece, perched] }] };
        assert.deepEqual(PutHomeRequestSchema.parse(input), input);
        const visit = VisitHomeResponseSchema.parse(JSON.parse(JSON.stringify({ owner, layout: PutHomeRequestSchema.parse(input), updatedAt: '' })));
        assert.deepEqual(visit.layout, input);
        assert.deepEqual(PutHomeRequestSchema.parse({ ...legacy, placed: [perched] }), { ...legacy, placed: [perched] });
        // A row with no stamp gets none invented.
        assert.equal(JSON.stringify(PutHomeRequestSchema.parse(snapshot)).includes('"rules"'), false);
    });
    void it('bounds the layout rules stamp to a whole number from 1 to HOME_LAYOUT_RULES_MAX (#4876)', () => {
        const fits = (rules: unknown): boolean =>
            PutHomeRequestSchema.safeParse({ ...snapshot, rooms: [{ ...room, placed: [{ ...piece, rules }] }] }).success
            && VisitHomeResponseSchema.safeParse({ owner, layout: { ...snapshot, rooms: [{ ...room, placed: [{ ...piece, rules }] }] }, updatedAt: '' }).success;
        for (const ok of [1, 2, HOME_LAYOUT_RULES_MAX]) assert.equal(fits(ok), true, String(ok));
        for (const bad of [0, -1, 1.5, HOME_LAYOUT_RULES_MAX + 1, '2', null, Infinity, NaN]) {
            assert.equal(fits(bad), false, String(bad));
        }
    });
    void it('accepts a tier-0 home as its tent alone, and keeps every tier-1 rule', () => {
        const cases: [string, unknown, boolean][] = [
            ['tier 0, tent', campsite, true],
            ['tier 0, smaller tent', { ...campsite, rooms: [{ ...tent, w: 1, h: 1 }] }, true],
            ['tier 0, main room', { ...campsite, rooms: [room] }, false],
            ['tier 0, tent and main', { ...campsite, rooms: [tent, room] }, false],
            ['tier 0, two tents', { ...campsite, rooms: [tent, tent] }, false],
            ['tier 0, no rooms', { ...campsite, rooms: [] }, false],
            ['tier 0, tent wider than authored', { ...campsite, rooms: [{ ...tent, w: HOME_LIMITS.tentSize.w + 1 }] }, false],
            ['tier 0, tent taller than authored', { ...campsite, rooms: [{ ...tent, h: HOME_LIMITS.tentSize.h + 1 }] }, false],
            ['tier 0, furnished tent', { ...campsite, rooms: [{ ...tent, placed: [piece] }] }, false],
            ['tier 0, legacy shape', { ...legacy, tier: 0 }, false],
            ['tier -1, tent', { ...campsite, tier: -1 }, false],
            ['tier 1, main and yard', snapshot, true],
            ['tier 1, tent', { ...snapshot, rooms: [tent] }, false],
            ['tier 1, main and tent', { ...snapshot, rooms: [room, tent] }, false],
            ['tier 1, legacy shape', legacy, true],
        ];
        for (const [label, input, ok] of cases) {
            assert.equal(PutHomeRequestSchema.safeParse(input).success, ok, label);
        }
    });
    void it('round-trips a tier-0 tent through the request, visit and directory schemas unchanged', () => {
        const request = PutHomeRequestSchema.parse(JSON.parse(JSON.stringify(campsite)));
        assert.deepEqual(request, campsite);
        const visit = VisitHomeResponseSchema.parse(JSON.parse(JSON.stringify({ owner, layout: request, updatedAt: '' })));
        assert.deepEqual(visit.layout, campsite);
        assert.deepEqual(HomeDirectoryEntrySchema.parse({ owner, tier: 0, updatedAt: '' }), { owner, tier: 0, updatedAt: '' });
        assert.equal(HomeDirectoryEntrySchema.safeParse({ owner, tier: -1, updatedAt: '' }).success, false);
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
