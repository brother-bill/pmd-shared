import { z } from 'zod';
import { GuildMarkSchema } from './guild-mark';
import { pageOf } from './paging';

/**
 * Home layouts and the player card (design doc 22 §4 / doc 19 §4, §8).
 *
 * A home is decorated offline and lives in the client's `pmdHome` document.
 * The server holds a *copy* so a friend can walk through it while the owner is
 * offline — that is the whole reason this shape is shared. The server is not
 * authoritative for any of it: it validates the shape and the size, stores the
 * blob verbatim, and hands it back. The server validates shape, not value.
 * Friend-plot deeds are paid in local Poké; the server only records
 * `pricePaid` for refunds. Items are never transferred: they are on loan,
 * derived from the deeds. Zosma carries none of this.
 * Nothing here unlocks anything, and a
 * player whose upload never lands still has their house exactly as they left
 * it, because the local document is the real one.
 *
 * Two fields are spelled more loosely than the rest, on purpose:
 *
 *  - `placed[].layer` is a bounded **string**, not an enum. Layer names are
 *    the client's authored vocabulary (which sprite bucket a piece draws in),
 *    the server never reads one, and an enum here would turn "the artist added
 *    a ceiling layer" into a deploy. Bounding the length is what this schema
 *    can honestly assert.
 *  - `placed[].rot` is quarter-turns, `0..3`. That IS an assertion, because a
 *    rotation has a finite domain whatever the art does. Since doc 73 it is
 *    the FALLBACK of `heading`, kept so a reader that predates `heading`
 *    still draws the nearest quarter-turn.
 *
 * Coordinates are room-local tiles, continuous since doc 73 (pmd-online
 * `docs/design/73-continuous-coordinates.md`): `x: 3.5` is half a tile right
 * of cell 3, and every integer layout uploaded before it means what it
 * always meant. The `[0, 256)` ceiling is not a description of any authored
 * room — it is here so one upload cannot carry a placement at x = 2^53,
 * which is the only thing the bound is defending against. Precision is the
 * client's to quantize (doc 73 §3); this schema asserts only the range.
 */

/**
 * Size ceilings, shared so the client can refuse before the server has to.
 *
 * `maxPlaced` is the one that matters: this blob is stored whole and sent
 * whole to every visitor, so it is the request body AND the response body of
 * a route a friend polls. Four hundred pieces is far past any decorated home
 * and still small enough to be uninteresting on the wire.
 */
export const HOME_LIMITS = {
    /** Rooms a home can have at its highest tier (doc 22 §4). */
    maxRooms: 4,
    /** Furniture placements across the whole home. */
    maxPlaced: 400,
    /** Roster ids shown living here — a cast, not the roster. */
    maxResidents: 32,
    /** Highest buildable tier; one tier per room, hence the same number. */
    maxTier: 4,
    /**
     * The tier-0 tent's interior, the ceiling a visitor `tent` room may claim.
     * Mirrors the client's `BALANCE.homeTentSize`; change the two together.
     */
    tentSize: { w: 8, h: 6 },
    /**
     * The widest or tallest a saved visitor room (`main`, `ext`, `yard`) may
     * claim, in tiles. The yard sets it: players buy yard upgrades up to 19x19
     * (#6142), and 24 is headroom past that so the next upgrade is not another
     * coordinated deploy. Bought yard sides are odd so the door keeps a center
     * cell; this ceiling does not assert that, the client's yard table does.
     *
     * ⚠️ Raising this is a widening: see the note on `VisitorSavedRoomSchema`
     * for the deploy order it needs.
     */
    maxRoomSide: 24,
    /** Rooms, changed stretches of wall and pieces of the home built of the furniture packs (`HomePackSchema`). */
    packRooms: 8,
    packWays: 64,
    packPieces: 500,
    /**
     * The whole pack home as UTF-8 JSON, for the stored upload and for the
     * copy a live host sends alike. A home of `packPieces` real pieces takes
     * about 30 kB; the server reads 100 kB of a body, which the old rooms and
     * the yard share.
     */
    packBytes: 48 * 1024,
    /** Pieces standing in the yard (`HomeYardSchema`), and the whole yard as UTF-8 JSON. */
    yardPieces: 140,
    yardBytes: 16 * 1024,
    /** How many yard cells from its own place the house or the shop may stand, each way (`HomeSpotsSchema`). */
    cellsAway: 32,
} as const;

/**
 * Who may walk through the house.
 *
 * `friends` is now honoured: accepted mutual friends may visit. Private
 * homes still block visits, including visits by friend-plot deed holders.
 */
export const HomeVisibilitySchema = z.enum(['public', 'friends', 'private']);
export type HomeVisibility = z.infer<typeof HomeVisibilitySchema>;

/**
 * A wallpaper or a floor, in either of its two shapes (design doc 31 §2.2).
 *
 *  - **atlas** — `{ tileset, variant }`: one static tile out of a dungeon
 *    atlas. The original shape, and what every home uploaded before D3
 *    carries.
 *  - **sheet** — `{ sheet, fps, tileset?, variant? }`: an animated
 *    `objects/` strip drawn per cell, at the rate the client's swatch row
 *    states. The optional atlas pair is the STILL FALLBACK the client draws
 *    until the strip lands on the CDN — not a second choice.
 *
 * ⚠️ **api-time must redeploy with the frontend.** This is a widening, and a
 * widening is exactly the change that goes wrong quietly: `z.object` strips
 * unknown keys, so an api-time still running the narrow schema accepts a
 * `PUT /pmd/homes/mine` carrying an animated wallpaper, silently drops
 * `sheet`/`fps`, stores the remainder, and hands every visitor a flat room.
 * The owner sees their own (local, authoritative) home moving and nobody
 * else does, with no error anywhere. Ship the two together.
 *
 * The sheet arm is FIRST in the union for the same reason: the atlas arm
 * would match a sheet object — the fallback pair satisfies it — and strip
 * the animation. Order is load-bearing here, not style.
 */
export const HomeSurfaceSchema = z.union([
    z.object({
        /** `objects/manifest.json` key for the strip. */
        sheet: z.string().min(1).max(64),
        /** Frames per second; the client clamps, this bounds the absurd. */
        fps: z.number().int().min(1).max(60),
        tileset: z.string().min(1).max(64).optional(),
        variant: z.string().min(1).max(64).optional(),
    }),
    z.object({
        tileset: z.string().min(1).max(64),
        variant: z.string().min(1).max(64),
    }),
]);

export const HomeRoomSchema = z.object({
    wallpaper: HomeSurfaceSchema,
    floor: HomeSurfaceSchema,
});

/**
 * The ceiling every placement axis stays under: `[0, 256)` tiles, so the old
 * integer `0..255` and anything between them (doc 73 §2).
 */
export const HOME_COORD_MAX = 256;

/** A piece's height above the floor it stands on, in tiles (doc 73 §2.3). */
export const HOME_ELEVATION_MAX = 16;

/**
 * The ceiling a placement's `rules` stamp stays under. The client's
 * `LAYOUT_RULES_VERSION` is 2 today (pmd-online
 * `shared/lib/home-layout/placement.ts`); the bound is room for the rules to
 * loosen many times over, and stops nothing a real client writes.
 */
export const HOME_LAYOUT_RULES_MAX = 255;

/**
 * A flower's `plantedAt` ceiling: 8.64e15 ms, the largest instant a `Date`
 * can hold (±100,000,000 days from the epoch), so any value that parses is a
 * real instant.
 */
export const FLOWER_PLANTED_AT_MAX_MS = 8.64e15;

/** A flower's `boostMs` ceiling: seven days of growth taken off, in ms. */
export const FLOWER_BOOST_MAX_MS = 7 * 24 * 60 * 60 * 1000;

export const HomePlacementSchema = z.object({
    furnitureId: z.string().min(1).max(64),
    /** Room-local tiles, continuous (doc 73 §2.1): the top-left of the rotated footprint. */
    x: z.number().min(0).lt(HOME_COORD_MAX),
    y: z.number().min(0).lt(HOME_COORD_MAX),
    /**
     * Tiles above the floor (doc 73 §2.3). Absent is on the floor, which is
     * every layout written before doc 73.
     */
    z: z.number().min(0).max(HOME_ELEVATION_MAX).optional(),
    /**
     * Quarter-turns clockwise. With `heading`, its nearest quarter-turn
     * (`round(heading / 90) % 4`), so a reader that predates `heading` still
     * draws the closest picture it has (doc 73 §2.2).
     */
    rot: z.number().int().min(0).max(3),
    /**
     * Degrees clockwise seen from above, in `[0, 360)`, in the same sense as
     * `rot`: `heading = rot * 90` is the same pose (doc 73 §2.2). Absent means
     * `rot * 90`, which is every layout written before doc 73.
     *
     * ⚠️ **api-time must redeploy BEFORE a client writes this, or a float
     * coordinate.** Unlike `state` below, the old schema does not strip a
     * float `x`: its `.int()` refuses the whole upload with a 400. The
     * unknown `heading` key it would strip silently. Either way, ship the
     * contract to api-time first.
     */
    heading: z.number().min(0).lt(360).optional(),
    /** Client-authored draw layer; opaque to the server (see the file header). */
    layer: z.string().min(1).max(16),
    /**
     * The placement rules the piece was laid out under (pmd-online
     * `LAYOUT_RULES_VERSION`, #4859). Absent means 1, the rules of every
     * layout written before decor on tables. A piece on a table's top
     * (`layer: 'surface'` on a small decor row) carries 2, and a client
     * keeps a row stamped above its own rules exactly as stored, so a
     * looser rule a later build wrote is never undone by an older one.
     *
     * Opaque to the server, like `layer`: it validates the shape and hands
     * it back. Until #4876 this schema stripped it, so a visitor's copy and
     * a friend plot's saved layout lost the stamp; a perched row stored then
     * reads back with `layer: 'surface'` and no `rules`, and the client
     * stamps those on read.
     *
     * No deploy order: the client already sends it, and an api-time on the
     * narrow schema strips it as it always has.
     */
    rules: z.number().int().min(1).max(HOME_LAYOUT_RULES_MAX).optional(),
    /** Stable per placement, so a visitor's view can diff between polls. */
    instanceId: z.string().min(1).max(64),
    /**
     * Per-instance state (doc 31 §2.1, D4): today, a flower's genotype, growth
     * stage and the day keys it was born and last watered on.
     *
     * Spelled as loosely as `layer` is, and for the same reason: what a piece
     * REMEMBERS is the client's authored vocabulary, the server never reads a
     * field of it, and an enum here would turn "flowers learned a fifth stage"
     * into a coordinated deploy. What this schema can honestly assert is the
     * SIZE — four short strings, times four hundred placements, is the whole
     * of what an upload may spend on it — so every value is a bounded string
     * and the object is strict, which is what stops a home blob from becoming
     * free server-side storage.
     *
     * ⚠️ **api-time must redeploy with the frontend.** This is a widening, and
     * a widening is the change that goes wrong quietly (the same trap D3's
     * `HomeSurfaceSchema` note describes): `z.object` strips unknown keys, so
     * an api-time still running the narrow schema would accept a
     * `PUT /pmd/homes/mine` carrying a garden, silently drop every `state`,
     * store the remainder, and hand each visitor a yard of stageless flowers
     * — with no error anywhere. The owner's own (local, authoritative) save
     * would be fine, which is exactly what makes it hard to notice. Ship the
     * two together.
     *
     * The real clamp is the client's `sanitizeFlowerState` (shared/lib/home/
     * garden.ts), which every inbound layout passes through before it is
     * drawn. This is the wire bound; that is the meaning.
     *
     * **`plantedAt` and `boostMs` (#4607)** serve one rule: a planted bed grows
     * from a mound to grown over `growHours` of SERVER time (see pmd-online
     * shared/lib/garden). `plantedAt` is the epoch-millisecond instant on the
     * server's clock it was planted at, an integer up to 8.64e15 (the largest
     * instant a `Date` can hold); `boostMs` is the growth time watering or
     * Compost has taken off it, an integer up to seven days. Both are numbers,
     * not strings, because they are arithmetic, and both are bounded, so the
     * size argument above still holds (save-size.spec measures it).
     *
     * ⚠️ **Same order again: api-time ships with this widening BEFORE
     * pmd-online writes either field.** This object is strict, so the failure
     * is louder than the strip described above but no kinder: an api-time on
     * the narrow schema would 400 every `PUT /pmd/homes/mine` and friend-plot
     * layout carrying a bed with `plantedAt`. An older cached client reading a
     * layout with the new fields through its strict copy refuses it too, until
     * it updates.
     */
    state: z
        .strictObject({
            genes: z.string().max(8),
            stage: z.string().max(16),
            wateredDay: z.string().max(10).optional(),
            birthDay: z.string().max(10).optional(),
            plantedAt: z.number().int().min(0).max(FLOWER_PLANTED_AT_MAX_MS).optional(),
            boostMs: z.number().int().min(0).max(FLOWER_BOOST_MAX_MS).optional(),
        })
        .optional(),
});

/**
 * The camp a base stands on, and the structure standing on it (design doc 33
 * §3, W5a).
 *
 * Bounded strings, not enums, and for the third time in this file the same
 * reason: which camps exist is the CLIENT's authored vocabulary — seven
 * today, an eighth the day the operator authors collision for `peak` — the
 * server never reads one, and an enum here would turn "the artist finished a
 * map" into a coordinated deploy. Both ids are only ever used to pick a row
 * out of a table client-side (`terrain-registry.ts` / `house-registry.ts`),
 * never to build a path or a URL, and an unknown value clamps to the default.
 *
 * ⚠️⚠️ **api-time MUST redeploy with the frontend.** ⚠️⚠️ This is a widening,
 * and a widening is the change that goes wrong quietly — the same trap D3's
 * `HomeSurfaceSchema` note and D4's `state` note describe, and this one is
 * worse than both. `z.object` strips unknown keys, so an api-time still
 * running the narrow schema will happily accept a `PUT /pmd/homes/mine`
 * carrying `terrain: 'snow'`, silently drop it, store the rest, and hand
 * every async visitor a snowfield base rendered as a forest one. The owner's
 * own (local, authoritative) save is fine, so nothing anywhere errors and the
 * only symptom is "my friends say my base is in the wrong place". Ship the
 * two together.
 */
export const HomeTerrainSchema = z.string().min(1).max(32);
export const HomeStructureSchema = z.string().min(1).max(32);

/** The `pmdHome` document, as the client stores it and the server mirrors it. */
const LegacyPmdHomeSchema = z.object({
    tier: z.number().int().min(1).max(HOME_LIMITS.maxTier),
    visibility: HomeVisibilitySchema,
    /**
     * Optional because every home uploaded before W5a has neither, and a
     * required field here would 400 every one of those on their next publish.
     * The client fills both from its own registries on read.
     */
    terrain: HomeTerrainSchema.optional(),
    house: HomeStructureSchema.optional(),
    rooms: z.array(HomeRoomSchema.extend({
        // A malformed visitor room must not fall through this legacy arm and
        // silently lose its drawable dimensions or furniture.
        id: z.never().optional(), w: z.never().optional(), h: z.never().optional(), placed: z.never().optional(),
    })).min(1).max(HOME_LIMITS.maxRooms),
    placed: z.array(HomePlacementSchema).max(HOME_LIMITS.maxPlaced),
    /** Roster ids of the Pokémon shown at home. */
    residents: z.array(z.string().min(1).max(64)).max(HOME_LIMITS.maxResidents),
    /** An ISO timestamp (24 characters); bounded as the save's stamps are (`SAVE_LIMITS.stampMax`). */
    updatedAt: z.string().max(64),
});
/**
 * Render-only visitor layout. Rooms carry their own local geometry/furniture;
 * residents carry species pictures, never private roster identifiers. Surface
 * absence means the client's authored default. Keep this arm FIRST: an older
 * surface-only shape must never strip an otherwise valid visitor room.
 *
 * ⚠️⚠️ **api-time MUST deploy this BEFORE pmd-online sells a yard over 16.**
 * ⚠️⚠️ The side ceiling went from 16 to `HOME_LIMITS.maxRoomSide` (24) for
 * the bought yard upgrades (#6142), and this widening fails loudly rather
 * than quietly: `w` and `h` are bounded numbers, not unknown keys, so an
 * api-time still on the old schema REFUSES (400) every `PUT /pmd/homes/mine`
 * whose yard is 17 or wider, and the owner's home stops publishing to
 * visitors at all. Deploy api-time first, then ship the pmd-online build that
 * sells a 17x17 or 19x19 yard. An older cached client reading a visited yard
 * over 16 through its strict copy refuses to draw it too, until it updates.
 */
const VisitorSavedRoomSchema = z.object({
    id: z.enum(['main', 'ext', 'yard']),
    w: z.number().int().min(1).max(HOME_LIMITS.maxRoomSide),
    h: z.number().int().min(1).max(HOME_LIMITS.maxRoomSide),
    wallpaper: HomeSurfaceSchema.optional(),
    floor: HomeSurfaceSchema.optional(),
    placed: z.array(HomePlacementSchema).max(HOME_LIMITS.maxPlaced),
}).superRefine((room, ctx) => {
    room.placed.forEach((piece, index) => {
        if (piece.x >= room.w || piece.y >= room.h) {
            ctx.addIssue({ code: 'custom', path: ['placed', index], message: 'Placement lies outside its room' });
        }
    });
});
/**
 * The tier-0 campsite's interior (doc 22 §3.3). A tier-0 save has no editable
 * room, so this is the client's transient geometry (`tentRoom()`), sent as it
 * is rather than dressed up as a saved `main`: no surfaces, nothing placed.
 */
const VisitorTentRoomSchema = z.object({
    id: z.literal('tent'),
    w: z.number().int().min(1).max(HOME_LIMITS.tentSize.w),
    h: z.number().int().min(1).max(HOME_LIMITS.tentSize.h),
    placed: z.array(HomePlacementSchema).max(0),
});
const VisitorRoomSchema = z.discriminatedUnion('id', [VisitorSavedRoomSchema, VisitorTentRoomSchema]);
/** How far from the middle anything of a pack home reaches, in meters: past the ground a home covers (24 x 18). */
const PACK_REACH = 64;
const packMeters = z.number().min(-PACK_REACH).max(PACK_REACH);
const packWhole = z.number().int().min(0).max(9999);

/** One piece of a pack home, or of its yard. */
const HomePackPieceSchema = z.strictObject({
    /** The pack's room file it is from, and its name there. */
    f: packWhole,
    n: z.string().min(1).max(48),
    /** Which one of its name it is; absent for the first. */
    c: packWhole.optional(),
    /** The middle of its underside; `y` is absent on the floor. */
    x: packMeters,
    y: packMeters.optional(),
    z: packMeters,
    /** Degrees; absent as the pack stood it. */
    t: z.number().min(0).lt(360).optional(),
    /** Which piece of this list it stands on. */
    o: packWhole.optional(),
});

/** Refuses a list in which a piece stands on none of it, or pieces hold each other up. */
function checkPiecesStand({ pieces }: { pieces: z.infer<typeof HomePackPieceSchema>[] }, ctx: z.RefinementCtx): void {
    /** The pieces known to stand on the floor in the end. */
    const held = new Set<number>();
    pieces.forEach((_, index) => {
        const way: number[] = [];
        const met = new Set<number>();
        let at: number | undefined = index;
        // `o` may be no place in a list at all (-1, 0.5): its own bounds are reported, but this still runs.
        while (at !== undefined && at in pieces && !held.has(at) && !met.has(at)) {
            way.push(at);
            met.add(at);
            at = pieces[at].o;
        }
        if (at !== undefined && !held.has(at)) {
            ctx.addIssue({ code: 'custom', path: ['pieces', index, 'o'], message: 'A piece stands on another of the list, and the last of them on the floor' });
        } else for (const each of way) held.add(each);
    });
}

const jsonBytes = (value: unknown): number => new TextEncoder().encode(JSON.stringify(value)).length;

/**
 * The home built of the furniture packs, as a visitor is given it: its rooms
 * and what stands in them. Never what the owner has, wants or designed.
 *
 * It says what is drawn and where, by the packs' own names, so it is bounded
 * and not checked against a list: which pieces exist is the client's to know,
 * and a name it does not have draws nothing. The client also re-checks that
 * the rooms fit together, which a schema cannot say.
 *
 * `f` is a room file's own number in its pack, not a place in a list, and
 * saves and homes keep it: a number once given to a file is never given to
 * another, and a file taken away leaves its number unused. A client that has
 * no such file, or no such name in it, leaves that piece out and shows the
 * rest; it never turns the home away for it.
 *
 * A piece has short keys and leaves out what is usual, because there may be
 * `HOME_LIMITS.packPieces` of them in a body a visitor waits for. A client
 * sends whole centimeters and whole degrees, finer than a visitor can see.
 *
 * ⚠️ **api-time ships this before pmd-online sends it.** The visitor home
 * drops keys it does not know, so nothing is refused in the other order, but
 * every visitor would be shown the old rooms with no error anywhere.
 */
export const HomePackSchema = z.strictObject({
    rooms: z.array(z.strictObject({
        id: packWhole,
        x: packMeters,
        z: packMeters,
        w: z.number().positive().max(PACK_REACH),
        d: z.number().positive().max(PACK_REACH),
        /** What it is furnished as, a word of the client's. */
        kind: z.string().min(1).max(24),
        floor: packWhole,
        /** Its walls as seen from inside. */
        looks: z.strictObject({ left: packWhole, back: packWhole, right: packWhole, front: packWhole }),
    })).min(1).max(HOME_LIMITS.packRooms),
    /** The stretches of wall that are not as they come: a door, an arch, a window. */
    ways: z.record(z.string().min(1).max(24), z.strictObject({
        kind: z.string().min(1).max(8),
        at: packMeters,
        window: z.string().max(16),
    })).refine(ways => Object.keys(ways).length <= HOME_LIMITS.packWays, 'Too many stretches of wall'),
    pieces: z.array(HomePackPieceSchema).max(HOME_LIMITS.packPieces),
}).superRefine((home, ctx) => {
    checkPiecesStand(home, ctx);
    if (jsonBytes(home) > HOME_LIMITS.packBytes) {
        ctx.addIssue({ code: 'custom', message: 'The home is too large to send' });
    }
});
export type HomePack = z.infer<typeof HomePackSchema>;

/**
 * What stands in the yard of a home, as a visitor is given it. Never what the
 * owner has or tracks.
 *
 * The pieces are a pack home's own, with two differences: `x` and `z` are
 * meters from the middle of the yard, and `f` 9999 is no room file but the
 * nature models, `n` being the model's name. `o` counts within this list,
 * never into the pack's.
 *
 * It stands beside `pack` and not inside it, because `HomePackSchema` is
 * strict: an older reader would refuse the whole home over a key it does not
 * know. A yard needs no pack. One with nothing in it is left out.
 *
 * ⚠️ **api-time ships this before pmd-online sends it.** An api-time or a
 * client without it drops the key and shows the camp without these pieces,
 * with no error anywhere.
 */
export const HomeYardSchema = z.strictObject({
    pieces: z.array(HomePackPieceSchema).min(1).max(HOME_LIMITS.yardPieces),
}).superRefine((yard, ctx) => {
    checkPiecesStand(yard, ctx);
    if (jsonBytes(yard) > HOME_LIMITS.yardBytes) {
        ctx.addIssue({ code: 'custom', message: 'The yard is too large to send' });
    }
});
export type HomeYard = z.infer<typeof HomeYardSchema>;

/**
 * So many yard cells right of and below where the camp itself puts something,
 * also between two cells: a reader rounds to a hundredth.
 *
 * ⚠️ **api-time ships this before pmd-online sends less than a cell.** Until
 * 2026-12-29 it was whole cells only, and an api-time from before refuses the
 * whole home over one that is not.
 */
const CellsAwaySchema = z.strictObject({
    x: z.number().min(-HOME_LIMITS.cellsAway).max(HOME_LIMITS.cellsAway),
    y: z.number().min(-HOME_LIMITS.cellsAway).max(HOME_LIMITS.cellsAway),
});

/**
 * Where the owner moved their house and Sudowoodo's shop on the home's
 * `terrain`. A reader checks both against its own map of that camp before it
 * stands anything there, and falls back to the camp's own places: nothing
 * here promises that they fit. A home with neither moved leaves it out.
 *
 * ⚠️ **api-time ships this before pmd-online sends it.** An api-time or a
 * client without it drops the key and shows the house in the middle of the
 * yard, with no error anywhere.
 */
export const HomeSpotsSchema = z.strictObject({
    house: CellsAwaySchema.optional(),
    shop: CellsAwaySchema.optional(),
});
export type HomeSpots = z.infer<typeof HomeSpotsSchema>;

const VisitorPmdHomeSchema = z.object({
    /** 0 is the free campsite: its one room is the tent (see superRefine). */
    tier: z.number().int().min(0).max(HOME_LIMITS.maxTier),
    visibility: HomeVisibilitySchema,
    terrain: HomeTerrainSchema.optional(),
    house: HomeStructureSchema.optional(),
    // Actual buildable tiers have at most main + ext + yard; largest
    // native room is 12x8 (client placement.ts). The largest yard is now a
    // bought upgrade, up to 19x19 at first (#6142), under
    // HOME_LIMITS.maxRoomSide. Tier 0 has the tent alone.
    rooms: z.array(VisitorRoomSchema).min(1).max(3),
    // Forbidden rather than ignored: no mixed legacy/visitor room assignment.
    placed: z.never().optional(),
    residents: z.array(z.strictObject({
        species: z.string().min(1).max(32), shiny: z.boolean(),
    })).max(HOME_LIMITS.maxResidents),
    teamName: z.string().max(32),
    leaderSpecies: z.string().max(32),
    badge: z.string().max(16),
    rankTier: z.number().int().min(0).max(10),
    updatedAt: z.string().max(32),
    /** The home of the furniture packs, when there is one: shown in place of `rooms` by a client that can. */
    pack: HomePackSchema.optional(),
    /** What stands in its yard, with or without a `pack`. */
    yard: HomeYardSchema.optional(),
    /** Where its house and Sudowoodo's shop stand, when the owner moved either. */
    spots: HomeSpotsSchema.optional(),
}).superRefine((home, ctx) => {
    const ids = home.rooms.map(room => room.id);
    if (home.tier === 0) {
        if (ids.length !== 1 || ids[0] !== 'tent') {
            ctx.addIssue({ code: 'custom', path: ['rooms'], message: 'A tier-0 home is exactly its tent' });
        }
    } else if (!ids.includes('main') || ids.includes('tent') || new Set(ids).size !== ids.length) {
        ctx.addIssue({ code: 'custom', path: ['rooms'], message: 'A home needs one main room, no tent and unique room identities' });
    }
    if (home.rooms.reduce((total, room) => total + room.placed.length, 0) > HOME_LIMITS.maxPlaced) {
        ctx.addIssue({ code: 'custom', path: ['rooms'], message: 'Total home placements exceed the shared limit' });
    }
});

/**
 * A bounded object output supports both Nest DTO class declarations and Zod's
 * JSON-schema producer. The FIRST input union above enforces correlated native
 * or legacy shapes; this output describes their fields independently and does
 * not assert that every field combination is valid input. No field is added,
 * defaulted or transformed. Runtime input validation remains authoritative for
 * cross-field/aggregate rules that JSON Schema cannot represent here.
 */
const HomeWireOutputSchema = z.object({
    tier: VisitorPmdHomeSchema.shape.tier,
    visibility: HomeVisibilitySchema,
    terrain: HomeTerrainSchema.optional(),
    house: HomeStructureSchema.optional(),
    rooms: z.union([VisitorPmdHomeSchema.shape.rooms, LegacyPmdHomeSchema.shape.rooms]),
    placed: LegacyPmdHomeSchema.shape.placed.optional(),
    residents: z.union([VisitorPmdHomeSchema.shape.residents, LegacyPmdHomeSchema.shape.residents]),
    teamName: VisitorPmdHomeSchema.shape.teamName.optional(),
    leaderSpecies: VisitorPmdHomeSchema.shape.leaderSpecies.optional(),
    badge: VisitorPmdHomeSchema.shape.badge.optional(),
    rankTier: VisitorPmdHomeSchema.shape.rankTier.optional(),
    updatedAt: LegacyPmdHomeSchema.shape.updatedAt,
    pack: VisitorPmdHomeSchema.shape.pack,
    yard: VisitorPmdHomeSchema.shape.yard,
    spots: VisitorPmdHomeSchema.shape.spots,
});
export const PmdHomeSchema = z.union([VisitorPmdHomeSchema, LegacyPmdHomeSchema])
    // Zod's pipe type requires the fieldwise object input. This exact identity
    // stage has an inferred output shape, no cast and no independent wire use;
    // JSON Schema sees the first validated union as input and last object as
    // output, never an unrepresentable transform as the endpoint.
    .transform((layout): z.input<typeof HomeWireOutputSchema> => layout)
    .pipe(HomeWireOutputSchema);
export type PmdHome = z.infer<typeof PmdHomeSchema>;

/** `PUT /pmd/homes/mine` request body. */
export const PutHomeRequestSchema = PmdHomeSchema;

/**
 * The player card (doc 19 §4).
 *
 * A read-only **projection** of the latest synced save — there is no player
 * card table and there must not be one, because every field here is already
 * authoritative somewhere else and a second copy would only ever disagree with
 * the first. A player who has never synced projects to an empty team name, no
 * leader and tier 1, which is the honest reading of "the server has not seen
 * this account play" and is exactly what the attestation says about them too.
 *
 * `alias` is the one field that is NOT a projection of the save: it is the
 * name the player chose (`player-name.ts`, `PUT /pmd/players/me/name`) or,
 * when they have chosen none, the account's pseudonym (`pseudonym.ts`),
 * derived from the user id. It is what a surface shows when `teamName` is
 * empty — a player who has never synced still has a name other players can
 * say. It is also how the client learns its OWN name (`GET /pmd/players/me`):
 * everywhere else it is other people's.
 */
/**
 * The badges a client knows how to show on a player card (#6137), in the order
 * to show them. Each is a standing the account holds, only reported here:
 *
 * - `sos-rescuer`: holds the SOS Rescuers role (#6026), the players who answer
 *   other players' SOS rescue requests.
 * - `helper`: a Helper, granted by the owner or held through the Helper role
 *   on Discord (the same standing as `MyPlayerCardSchema.helper`).
 * - `playtester`: a PMD Playtester.
 * - `rescue-regular`: 25 rescues, of 15 different players.
 * - `board-regular`: a board notice turned in on 30 different game days.
 * - `raid-veteran`: the raid cleared in ten different raid weeks.
 * - `trial-explorer`, `trial-expert`, `trial-master`: a rewarded Weekly
 *   Trial attempt reached seal II (B25F), seal III (B50F) or seal V (a
 *   clear) (pmd-online doc 87 §10.2, `SEEDED_WEEKLY_REWARD`). api-time puts
 *   only the deepest held on a card.
 * - `trial-veteran`: ten different game weeks whose rewarded attempt reached
 *   seal II (`SEEDED_WEEKLY_REWARD.veteranWeeks`).
 *
 * The three before the trial badges are service badges (pmd-online doc 100
 * §6). The server counts those and the trial badges from its own rows, and a
 * save cannot claim one.
 *
 * Append only: a client's list and its views are matched by id.
 *
 * The wire is wider than this list on purpose: `PlayerCardSchema.badges`
 * accepts any well-formed id, so a badge added later (achievement badges, say)
 * never fails an older client's parse. A client shows only the ids in this
 * list (`isPlayerBadge`) and ignores the rest.
 */
export const PLAYER_BADGES = [
    'sos-rescuer',
    'helper',
    'playtester',
    'rescue-regular',
    'board-regular',
    'raid-veteran',
    'trial-explorer',
    'trial-expert',
    'trial-master',
    'trial-veteran',
] as const;
export type PlayerBadge = (typeof PLAYER_BADGES)[number];

/** True for a badge id this client knows how to show (`PLAYER_BADGES`). */
export function isPlayerBadge(id: string): id is PlayerBadge {
    return (PLAYER_BADGES as readonly string[]).includes(id);
}

/** One badge id on the wire: lowercase kebab-case, at most 32 characters. */
export const PlayerBadgeIdSchema = z.string().regex(/^[a-z][a-z0-9-]{0,31}$/);

/** At most this many badge ids on one card. */
export const PLAYER_BADGES_MAX = 16;

export const PlayerCardSchema = z.object({
    userId: z.number().int(),
    teamName: z.string(),
    /**
     * The player's chosen name, else their pseudonym (`"Brave Charizard #4821"`).
     * Never the Google account name.
     */
    alias: z.string(),
    /** Species portrait: the pseudonym's, whether or not `alias` is a chosen name. */
    aliasAvatar: z.string(),
    /** Party leader's species; null when the save carries no party leader. */
    leaderSpecies: z.string().nullable(),
    rankTier: z.number().int().min(1),
    /**
     * Badge ids the account holds, in the order to show them. Absent means
     * none (and is what an api-time that predates badges sends). Any
     * well-formed id parses, so a badge added later never fails an older
     * client: a client shows only the ids in `PLAYER_BADGES` and ignores the
     * rest. Every surface built on this card carries it: my card, friends,
     * homes, visits and the world card.
     */
    badges: z.array(PlayerBadgeIdSchema).max(PLAYER_BADGES_MAX).optional(),
    /**
     * The guild the player wears (pmd-online doc 102 §4, idea 5). api-time
     * puts it on the world card (`pmdGetWorldPlayerCard`) only. Absent for a
     * player who is in no guild and for one who hides their mark, with
     * nothing to tell the two apart, and from an older api-time. One this
     * build cannot read (an emblem part added later) costs the mark, never
     * the card.
     */
    guild: GuildMarkSchema.optional().catch(undefined),
});
export type PlayerCard = z.infer<typeof PlayerCardSchema>;

/** Which of my names api-time shows other players something else for (`UnfitNameSchema`). */
export const UNFIT_NAME_KINDS = ['team', 'display'] as const;
export const UnfitNameKindSchema = z.enum(UNFIT_NAME_KINDS);
export type UnfitNameKind = z.infer<typeof UnfitNameKindSchema>;

/**
 * A name of mine that api-time will not show to other players (owner,
 * 2026-12-29). Nothing is refused and nothing in the save changes: where
 * others would read it they read a stand-in, `DEFAULT_TEAM_NAME` for `team`
 * and the pseudonym for `display`, and the game asks me for a new one.
 *
 * `name` is the name as api-time holds it, so a client that has renamed since
 * its last push can tell the answer is about the old name. The rule and its
 * word list are api-time's own and are not published here.
 */
export const UnfitNameSchema = z.object({
    kind: UnfitNameKindSchema,
    name: z.string(),
});
export type UnfitName = z.infer<typeof UnfitNameSchema>;

/**
 * The name of a rescue team nobody has named: what the game stamps on a new
 * save, and what api-time shows in place of an unfit team name.
 */
export const DEFAULT_TEAM_NAME = 'Rescue Team';

/**
 * `GET /pmd/players/me`: my own card, plus what only I am told about my
 * account. Every other surface that shows a card (friends, homes, visits, the
 * world card) reuses `PlayerCardSchema`, without these.
 */
export const MyPlayerCardSchema = PlayerCardSchema.extend({
    /**
     * True when this account is a Helper: granted by the owner, or held
     * through the Helper role on Discord. Absent from an api-time that
     * predates it, which reads as false. Other players see the same standing
     * as the `helper` id in `badges`; this flag is what my own client acts on.
     */
    helper: z.boolean().optional(),
    /**
     * My names that other players are shown something else for. Absent when
     * there are none, and from an api-time that predates it. An entry this
     * build cannot read (a kind added later) costs the list, never the card.
     */
    unfitNames: z.array(UnfitNameSchema).optional().catch(undefined),
});
export type MyPlayerCard = z.infer<typeof MyPlayerCardSchema>;

/**
 * `GET`/`PUT /pmd/homes/mine`.
 *
 * `layout: null` rather than a 404 for a player who has never uploaded: asking
 * for your own house is not a lookup that can miss, and a client that has to
 * tell "no home yet" apart from "the request failed" would be one status code
 * away from showing an error dialog over an empty room (doc 19 §7).
 */
export const MyHomeResponseSchema = z.object({
    layout: PmdHomeSchema.nullable(),
    visibility: HomeVisibilitySchema.nullable(),
    updatedAt: z.string().nullable(),
});
export type MyHomeResponse = z.infer<typeof MyHomeResponseSchema>;

/** `GET /pmd/homes/:userId` — a home someone else is allowed to walk through. */
export const VisitHomeResponseSchema = z.object({
    owner: PlayerCardSchema,
    layout: PmdHomeSchema,
    updatedAt: z.string(),
});
export type VisitHomeResponse = z.infer<typeof VisitHomeResponseSchema>;

/**
 * One row of the directory. The card rides along so the list renders without
 * a fan-out of per-player lookups; the layout does not, because a directory
 * page of fifty 400-piece homes is a payload nobody asked for.
 */
export const HomeDirectoryEntrySchema = z.object({
    owner: PlayerCardSchema,
    tier: VisitorPmdHomeSchema.shape.tier,
    updatedAt: z.string(),
});
export type HomeDirectoryEntry = z.infer<typeof HomeDirectoryEntrySchema>;

/** `GET /pmd/homes?cursor&limit` — public homes only, newest-updated first. */
export const HomeDirectoryPageSchema = pageOf(HomeDirectoryEntrySchema);

/** Friend-plot ceilings (doc 22 §6.4); consumers share these exact bounds. */
export const FRIEND_PLOT_CONFIG = {
    maxPlotsPerHome: 3,
    maxDeedsPerPlayer: 3,
    maxDeedsPerHostPerPlayer: 1,
    maxPlacedPerPlot: 40,
    /** Tile coordinates are `[0, plotSize)`, continuous (doc 73); the client clamps to the authored footprint. */
    plotSize: 32,
    /** Local Poké: the cheapest Persian tier deed (doc 22 §1.1, §9). */
    deedPrice: 800,
} as const;

export const FriendPlotSlotSchema = z.number().int().min(0)
    .max(FRIEND_PLOT_CONFIG.maxPlotsPerHome - 1);

/** Home placement vocabulary, bounded to plot-local tiles (`[0, plotSize)`, continuous) rather than room tiles. */
const FriendPlotPlacementSchema = HomePlacementSchema.extend({
    x: z.number().min(0).lt(FRIEND_PLOT_CONFIG.plotSize),
    y: z.number().min(0).lt(FRIEND_PLOT_CONFIG.plotSize),
});
const FriendPlotPlacedSchema = z.array(FriendPlotPlacementSchema)
    .max(FRIEND_PLOT_CONFIG.maxPlacedPerPlot);

export const FriendPlotSchema = z.object({
    slot: FriendPlotSlotSchema,
    /** Unsold slots have no owner. */
    owner: PlayerCardSchema.nullable(),
    mayDecorate: z.boolean(),
    placed: FriendPlotPlacedSchema,
    version: z.number().int().nonnegative(),
    updatedAt: z.string(),
});
export type FriendPlot = z.infer<typeof FriendPlotSchema>;

/** GET /pmd/homes/:userId/plots; every slot is present, including unsold slots. */
export const FriendPlotsResponseSchema = z.object({
    plots: z.array(FriendPlotSchema).length(FRIEND_PLOT_CONFIG.maxPlotsPerHome)
        .refine(plots => new Set(plots.map(plot => plot.slot)).size === plots.length, {
            error: 'each friend-plot slot appears exactly once',
        }),
    viewer: z.object({
        isFriend: z.boolean(),
        canBuy: z.boolean(),
        ownedSlot: FriendPlotSlotSchema.nullable(),
    }),
});
export type FriendPlotsResponse = z.infer<typeof FriendPlotsResponseSchema>;

/** Optimistic concurrency: the server refuses a stale baseVersion. */
export const PutFriendPlotLayoutRequestSchema = z.object({
    placed: FriendPlotPlacedSchema,
    baseVersion: z.number().int().nonnegative(),
});
export type PutFriendPlotLayoutRequest = z.infer<typeof PutFriendPlotLayoutRequestSchema>;

/** Permission starts off; only the host grants it. */
export const SetPlotPermissionRequestSchema = z.object({ mayDecorate: z.boolean() });

/** Pack up and give up remain available even when the host's home is private. */
export const MyDeedsResponseSchema = z.object({
    deeds: z.array(z.object({
        host: PlayerCardSchema,
        slot: FriendPlotSlotSchema,
        mayDecorate: z.boolean(),
        placed: FriendPlotPlacedSchema,
        version: z.number().int().nonnegative(),
    })).max(FRIEND_PLOT_CONFIG.maxDeedsPerPlayer),
    /** Only host-caused eviction refunds pricePaid; voluntary departure does not. */
    refunds: z.array(z.object({
        id: z.number().int(),
        host: PlayerCardSchema,
        amount: z.number().int().nonnegative(),
        reason: z.enum(['evicted', 'unfriended']),
    })),
});
export type MyDeedsResponse = z.infer<typeof MyDeedsResponseSchema>;

export const FRIEND_PLOT_ERROR_CODES = [
    'not-friends',
    'own-home',
    'home-gone',
    'plot-gone',
    'slot-taken',
    'deed-limit',
    'already-owns-plot',
    'not-plot-owner',
    'not-home-owner',
    'decoration-forbidden',
    'version-conflict',
    'rate-limited',
] as const;
export type FriendPlotErrorCode = (typeof FRIEND_PLOT_ERROR_CODES)[number];
