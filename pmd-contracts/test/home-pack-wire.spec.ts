import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { HOME_LIMITS, HomePackSchema, PutHomeRequestSchema, VisitHomeResponseSchema } from '../src';

const looks = { left: 269, back: 269, right: 269, front: 269 };
const room = { id: 1, x: 0, z: 0, w: 6, d: 5.5, kind: 'livingRoom', floor: 164, looks };
const pack = {
    rooms: [room, { ...room, id: 2, x: 6, w: 4, kind: 'kitchen' }],
    ways: { '2.left.1': { kind: 'arch', at: 0.3, window: '256_1' } },
    pieces: [{ f: 10, n: 'R10_Table_1', x: -2.125, z: 1.5, t: 90 }, { f: 10, n: 'R10_Cup_1', c: 3, x: -2.1, y: 0.78, z: 1.5, o: 0 }],
};
const home = {
    tier: 1, visibility: 'public', rooms: [{ id: 'main', w: 8, h: 6, placed: [] }], residents: [],
    teamName: 'Team Bidoof', leaderSpecies: 'Bidoof', badge: '', rankTier: 1, updatedAt: '',
};
const owner = { userId: 42, teamName: 'Team Bidoof', alias: 'Brave Bidoof #42', aliasAvatar: 'Bidoof', leaderSpecies: 'Bidoof', rankTier: 1 };
const legacy = { tier: 1, visibility: 'public', rooms: [{ wallpaper: { tileset: 'wood', variant: 'oak' }, floor: { tileset: 'stone', variant: 'grey' } }], placed: [], residents: [], updatedAt: '' };

void describe('the home of the furniture packs on the wire', () => {
    void it('comes to a visitor as it was uploaded, and a home without one as before', () => {
        for (const layout of [{ ...home, pack }, home]) {
            const stored = PutHomeRequestSchema.parse(JSON.parse(JSON.stringify(layout)));
            assert.deepEqual(stored, layout);
            assert.deepEqual(VisitHomeResponseSchema.parse({ owner, layout: stored, updatedAt: '' }).layout, layout);
        }
    });

    void it('refuses what is no home, and does not let it through as an old one', () => {
        const [table, cup] = pack.pieces;
        for (const bad of [
            { ...pack, rooms: [] }, { ...pack, rooms: Array.from({ length: HOME_LIMITS.packRooms + 1 }, () => room) },
            { ...pack, rooms: [{ ...room, x: 65 }] }, { ...pack, rooms: [{ ...room, w: 0 }] }, { ...pack, rooms: [{ ...room, d: NaN }] },
            { ...pack, ways: Object.fromEntries(Array.from({ length: HOME_LIMITS.packWays + 1 }, (_, i) => [`${i}`, pack.ways['2.left.1']])) },
            { ...pack, pieces: Array.from({ length: HOME_LIMITS.packPieces + 1 }, () => table) },
            { ...pack, pieces: [{ ...table, t: 360 }] }, { ...pack, pieces: [{ ...table, y: Infinity }] }, { ...pack, pieces: [{ ...table, n: 'x'.repeat(49) }] },
            { ...pack, pieces: [table, { ...cup, o: 2 }] }, { ...pack, pieces: [{ ...table, o: 0 }] }, { ...pack, pieces: [{ ...table, state: {} }] },
            { ...pack, owned: { '10/R10_Table_1': 1 } },
        ]) {
            assert.equal(HomePackSchema.safeParse(bad).success, false, JSON.stringify(bad).slice(0, 80));
            assert.equal(PutHomeRequestSchema.safeParse({ ...home, pack: bad }).success, false);
        }
    });

    void it('is only a visitor home\'s: the old form drops it', () => {
        assert.deepEqual(PutHomeRequestSchema.parse({ ...legacy, pack }), legacy);
    });

    void it('holds as many of everything as it says, and not one more', () => {
        // Every key there is, to the centimeter as they are sent. The middle one of the packs' 9,187 names has 13 letters, the longest 33.
        const piece = { f: 1000, n: 'R10_Coffee_Bag_12', c: 12, x: -11.12, y: 1.12, z: -8.12, t: 187 };
        const pieces = Array.from({ length: HOME_LIMITS.packPieces }, (_, i) => (i ? { ...piece, o: i - 1 } : piece));
        const rooms = Array.from({ length: HOME_LIMITS.packRooms }, (_, id) => ({ ...room, id }));
        const ways = Object.fromEntries(Array.from({ length: HOME_LIMITS.packWays }, (_, i) => [`${i}.left.1`, pack.ways['2.left.1']]));
        const full = { rooms, ways, pieces };
        assert.equal(PutHomeRequestSchema.safeParse({ ...home, pack: full }).success, true, `${Buffer.byteLength(JSON.stringify(full))} bytes`);
        for (const over of [{ ...full, rooms: [...rooms, room] }, { ...full, ways: { ...ways, one: pack.ways['2.left.1'] } }, { ...full, pieces: [...pieces, piece] }]) {
            assert.equal(HomePackSchema.safeParse(over).success, false);
        }
    });

    void it('is no larger than its limit in bytes, however few letters that is', () => {
        const letter = 'ル';
        const wide = { ...pack, pieces: Array.from({ length: 400 }, () => ({ f: 1, n: letter.repeat(48), x: 0, z: 0 })) };
        assert.ok(JSON.stringify(wide).length < HOME_LIMITS.packBytes);
        assert.equal(HomePackSchema.safeParse(wide).success, false);
        const fill = (bytes: number) => {
            const pieces = Array.from({ length: 330 }, () => ({ f: 1, n: letter.repeat(38), x: 0, z: 0 }));
            const home = { ...pack, pieces };
            let left = bytes - Buffer.byteLength(JSON.stringify(home));
            for (let i = 0; left > 0; i++) {
                const take = Math.min(left, 10);
                pieces[i] = { ...pieces[i], n: pieces[i].n + 'x'.repeat(take) };
                left -= take;
            }
            return home;
        };
        for (const [bytes, fits] of [[HOME_LIMITS.packBytes, true], [HOME_LIMITS.packBytes + 1, false]] as const) {
            const home = fill(bytes);
            assert.equal(Buffer.byteLength(JSON.stringify(home)), bytes);
            assert.equal(HomePackSchema.safeParse(home).success, fits, `${bytes} bytes`);
        }
    });

    void it('refuses pieces that hold each other up, and takes a tall pile in any order', () => {
        const at = (o?: number) => ({ f: 1, n: 'Box', x: 0, z: 0, ...(o !== undefined && { o }) });
        for (const bad of [[at(1), at(0)], [at(), at(2), at(3), at(1)], [at(0)], [at(1)], [at(), at(-1)], [at(), at(0.5)]]) assert.equal(HomePackSchema.safeParse({ ...pack, pieces: bad }).success, false, JSON.stringify(bad));
        for (const good of [[at(1), at(2), at()], [at(), at(0), at(0), at(2)], []]) assert.equal(HomePackSchema.safeParse({ ...pack, pieces: good }).success, true, JSON.stringify(good));
    });
});
