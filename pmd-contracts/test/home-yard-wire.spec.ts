import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { HOME_LIMITS, HomePackSchema, HomeYardSchema, PutHomeRequestSchema, VisitHomeResponseSchema } from '../src';

const looks = { left: 269, back: 269, right: 269, front: 269 };
const pack = {
    rooms: [{ id: 1, x: 0, z: 0, w: 6, d: 5.5, kind: 'livingRoom', floor: 164, looks }],
    ways: {},
    pieces: [{ f: 10, n: 'R10_Table_1', x: -2.125, z: 1.5, t: 90 }],
};
/** A bench with a cup on it, and a tree: `f` 9999 is a nature model. */
const yard = {
    pieces: [
        { f: 10, n: 'R10_Bench_1', x: -7.25, z: 3.5, t: 90 },
        { f: 10, n: 'R10_Cup_1', c: 3, x: -7.2, y: 0.45, z: 3.5, o: 0 },
        { f: 9999, n: 'BirchTree_1', x: 8, z: -6.5 },
    ],
};
const home = {
    tier: 1, visibility: 'public', rooms: [{ id: 'main', w: 8, h: 6, placed: [] }], residents: [],
    teamName: 'Team Bidoof', leaderSpecies: 'Bidoof', badge: '', rankTier: 1, updatedAt: '',
};
const camp = { ...home, tier: 0, rooms: [{ id: 'tent', ...HOME_LIMITS.tentSize, placed: [] }] };
const owner = { userId: 42, teamName: 'Team Bidoof', alias: 'Brave Bidoof #42', aliasAvatar: 'Bidoof', leaderSpecies: 'Bidoof', rankTier: 1 };
const legacy = { tier: 1, visibility: 'public', rooms: [{ wallpaper: { tileset: 'wood', variant: 'oak' }, floor: { tileset: 'stone', variant: 'grey' } }], placed: [], residents: [], updatedAt: '' };
const takes = (pieces: unknown) => {
    const taken = HomeYardSchema.safeParse({ pieces }).success;
    assert.equal(PutHomeRequestSchema.safeParse({ ...home, yard: { pieces } }).success, taken, 'the home and its yard agree');
    return taken;
};

void describe('the yard of a home on the wire', () => {
    void it('comes to a visitor as it was uploaded, alone and beside a pack', () => {
        for (const layout of [{ ...home, yard }, { ...camp, yard }, { ...home, pack, yard }]) {
            const stored = PutHomeRequestSchema.parse(JSON.parse(JSON.stringify(layout)));
            assert.deepEqual(stored, layout);
            assert.deepEqual(VisitHomeResponseSchema.parse({ owner, layout: stored, updatedAt: '' }).layout, layout);
        }
    });

    void it('is no part of the pack, and the old form of a home drops it', () => {
        assert.equal(HomePackSchema.safeParse({ ...pack, yard }).success, false);
        assert.deepEqual(PutHomeRequestSchema.parse({ ...legacy, yard }), legacy);
    });

    void it('refuses what is no piece, and anything beside the pieces', () => {
        const [bench] = yard.pieces;
        for (const bad of [{ ...bench, x: 65 }, { ...bench, z: -65 }, { ...bench, t: 360 }, { ...bench, f: 10_000 }, { ...bench, n: '' }, { ...bench, n: 'x'.repeat(49) }, { ...bench, owned: 1 }]) {
            assert.equal(takes([bad]), false, JSON.stringify(bad));
        }
        for (const bad of [{ ...yard, owned: { '10/R10_Bench_1': 1 } }, {}, null]) {
            assert.equal(PutHomeRequestSchema.safeParse({ ...home, yard: bad }).success, false, JSON.stringify(bad));
        }
    });

    void it('holds from 1 piece to 140', () => {
        assert.equal(HOME_LIMITS.yardPieces, 140);
        // Every key there is, to the centimeter as they are sent: a full yard of these fits its bytes.
        const piece = { f: 1000, n: 'R10_Coffee_Bag_12', c: 12, x: -11.12, y: 1.12, z: -8.12, t: 187 };
        const pieces = Array.from({ length: HOME_LIMITS.yardPieces }, (_, i) => (i ? { ...piece, o: i - 1 } : piece));
        assert.equal(takes(pieces), true, `${Buffer.byteLength(JSON.stringify({ pieces }))} bytes`);
        assert.equal(takes([...pieces, piece]), false);
        assert.equal(takes([]), false);
    });

    void it('is no larger than 16 KiB of UTF-8, however few letters that is', () => {
        assert.equal(HOME_LIMITS.yardBytes, 16 * 1024);
        const fill = (bytes: number) => {
            const pieces = Array.from({ length: 110 }, () => ({ f: 1, n: 'ル'.repeat(38), x: 0, z: 0 }));
            let left = bytes - Buffer.byteLength(JSON.stringify({ pieces }));
            for (let i = 0; left > 0; i++) {
                const take = Math.min(left, 10);
                pieces[i].n += 'x'.repeat(take);
                left -= take;
            }
            return pieces;
        };
        for (const [bytes, fits] of [[HOME_LIMITS.yardBytes, true], [HOME_LIMITS.yardBytes + 1, false]] as const) {
            const pieces = fill(bytes);
            const text = JSON.stringify({ pieces });
            assert.equal(Buffer.byteLength(text), bytes);
            assert.ok(text.length < HOME_LIMITS.yardBytes);
            assert.equal(takes(pieces), fits, `${bytes} bytes`);
        }
    });

    void it('counts `o` within its own list, down to a piece on the ground', () => {
        const at = (o?: number) => ({ f: 1, n: 'Box', x: 0, z: 0, ...(o !== undefined && { o }) });
        for (const bad of [[at(0)], [at(), at(2)], [at(1), at(0)], [at(), at(-1)], [at(), at(0.5)]]) assert.equal(takes(bad), false, JSON.stringify(bad));
        for (const good of [[at()], [at(), at(0), at(0)], [at(1), at(2), at()]]) assert.equal(takes(good), true, JSON.stringify(good));
        // The pack's pieces are not the yard's to stand on.
        const pieces = Array.from({ length: 5 }, () => at());
        assert.equal(PutHomeRequestSchema.safeParse({ ...home, pack: { ...pack, pieces }, yard: { pieces: [at(), at(4)] } }).success, false);
    });
});
