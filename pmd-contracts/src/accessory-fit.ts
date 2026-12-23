/**
 * A player's cosmetic nudge (pmd-online parent #7316): how far a worn piece
 * is moved, turned and layered off the catalog's own seat, per slot.
 *
 * Where it lives. The look is ONE string, `profile.settings["accessories:<rosterId>"]`
 * in the save and `accessories` in presence: catalog ids joined with commas
 * (`straw-hat,gold-pendant`). A nudge rides the same list as one more entry
 * per nudged slot (`straw-hat,hat_2_-1_b_r15`), so it adds no settings key
 * per Pokémon (doc 93 §3.2: settings keys are the save's binding limit) and
 * no presence key (the relay's `WORLD_ACCESSORIES_RE` already takes it, so the
 * relay needs no deploy). A catalog id never holds `_` and a token always
 * does, so an older client's id reader skips the tokens as unknown ids.
 *
 * One nudge per slot, plus single facings. `x`, `y`, `rotation` and `layer`
 * on `AccessorySlotFit` are the slot's "all directions" nudge. `facings` may
 * hold a nudge of its own for any of the 8 facings (owner, 2026-12-23: the
 * hat higher on the diagonals, lower looking straight on). A facing with none
 * uses the "all directions" one. `accessoryFitForFacing` picks between them.
 *
 * Plain token, for a slot with no facing of its own:
 * `<slot>_<x>_<y>[_f|_b][_r<deg>]`.
 *  - slot: `hat`, `face` or `neck`;
 *  - x, y: whole body-cell pixels, x as seen from the front (below);
 *  - `f` / `b`: drawn in front of or behind the body; absent is `auto`, the
 *    catalog's own layer for each facing;
 *  - `r<deg>`: clockwise degrees; absent is 0.
 * The longest is `neck_-6_-8_b_r-30`, 17 characters.
 *
 * Packed token, for a slot with at least one facing of its own:
 * `<slot>_<9 cells>`, each cell three base-36 characters. The first cell is
 * the "all directions" nudge, the other eight are `ACCESSORY_FIT_FACINGS` in
 * order, and `000` is no value (`packNudge`). It is written INSTEAD of the
 * plain token, never beside it, because a look list holds 8 entries and three
 * ids with three tokens use 6. It is 32 characters at most (`face`, `neck`),
 * all that an entry may be, so a further field needs another encoding.
 *
 * Every token of either kind is a valid `WORLD_ACCESSORIES_RE` id
 * (`[a-z0-9][a-z0-9_-]{0,31}`).
 *
 * Older clients. One from before the packed token skips it, as it skips any
 * entry it does not know, and draws the piece on its usual seat: it shows
 * neither the facings' nudges nor the "all directions" one. If the player
 * saves that Pokémon's look there, the slot's nudge is gone from the save.
 *
 * The mirroring rule, which `accessoryFitForFacing` owns. An "all directions"
 * `x` is stored as seen from the front: `ACCESSORY_FIT_RULES.facingsAsStored`
 * draw it as stored and `facingsMirrored` draw it negated, so in profile it
 * moves the piece forward or back along the snout. A facing's OWN `x` is
 * stored as drawn in that facing (positive is right on the screen) and is
 * never mirrored.
 *
 * What callers keep (the client's `formatAccessoryLook`): swapping to another
 * piece in a slot keeps that slot's nudge, facings included; emptying the slot
 * clears it.
 */

/**
 * Every number and set the nudge uses, in one place for the owner to change
 * (decided 2026-12-20, option A). The limits hold for the "all directions" nudge
 * and for each facing's own alike. They may move freely inside what a packed
 * token holds (`PACKED`); a limit or a rotation step outside it needs a new
 * token, and the spec fails until there is one.
 */
export const ACCESSORY_FIT_RULES = {
    /** The slots a nudge is kept for, in the order the wardrobe lists them. */
    slots: ['hat', 'face', 'neck'],
    /** Whole body-cell pixels, as seen from the front, clamped to ±6. */
    x: { min: -6, max: 6, step: 1 },
    /** Whole body-cell pixels, positive down, clamped to ±8. */
    y: { min: -8, max: 8, step: 1 },
    /** Clockwise degrees, snapped to 5° and clamped to ±30. */
    rotation: { min: -30, max: 30, step: 5 },
    /** `auto` is the catalog's per-facing layer; `front` and `behind` hold in every facing. */
    layers: ['auto', 'front', 'behind'],
    /** Facings that draw an "all directions" `x` as stored: the right side, and straight down. */
    facingsAsStored: ['down', 'down-right', 'right', 'up-right'],
    /** Facings that draw an "all directions" `x` as `-x`: the left side, and straight up. */
    facingsMirrored: ['up', 'up-left', 'left', 'down-left'],
} as const;

/** Every slot a nudge is kept for (`ACCESSORY_FIT_RULES.slots`). */
export const ACCESSORY_FIT_SLOTS = ACCESSORY_FIT_RULES.slots;

export type AccessoryFitSlot = (typeof ACCESSORY_FIT_SLOTS)[number];
export type AccessoryFitLayer = (typeof ACCESSORY_FIT_RULES.layers)[number];
export type AccessoryFitFacing =
    | (typeof ACCESSORY_FIT_RULES.facingsAsStored)[number]
    | (typeof ACCESSORY_FIT_RULES.facingsMirrored)[number];

/**
 * Every facing, down first, then around the body as a sprite sheet's rows go.
 * A packed token's cells are in this order: never reorder it.
 */
export const ACCESSORY_FIT_FACINGS = [
    'down',
    'down-right',
    'right',
    'up-right',
    'up',
    'up-left',
    'left',
    'down-left',
] as const satisfies readonly AccessoryFitFacing[];

/** One nudge: how far a piece is moved, turned and layered. */
export interface AccessoryNudge {
    /** Body-cell pixels. Which way is right depends on whose nudge it is (the mirroring rule, above). */
    readonly x: number;
    /** Body-cell pixels, positive down. */
    readonly y: number;
    /** Clockwise degrees. */
    readonly rotation: number;
    readonly layer: AccessoryFitLayer;
}

/** One slot's nudge: the "all directions" one, and any facing's own. */
export interface AccessorySlotFit extends AccessoryNudge {
    /**
     * The facings with a nudge of their own, each used whole in place of the
     * "all directions" one. One that moves nothing still counts: it holds that
     * facing on the usual seat. Absent when no facing has one.
     */
    readonly facings?: Readonly<Partial<Record<AccessoryFitFacing, AccessoryNudge>>>;
}

/** A look's nudges by slot; a slot left out has the default nudge. */
export type AccessoryFit = Partial<Record<AccessoryFitSlot, AccessorySlotFit>>;

/** No nudge: the catalog's own seat and layer. */
export const DEFAULT_ACCESSORY_SLOT_FIT: AccessorySlotFit = Object.freeze({
    x: 0,
    y: 0,
    rotation: 0,
    layer: 'auto',
});

const LAYER_CODES = { front: 'f', behind: 'b' } as const;

const SLOT_NAMES = ACCESSORY_FIT_SLOTS.join('|');

const TOKEN_RE = new RegExp(
    `^(${SLOT_NAMES})_(-?\\d{1,3})_(-?\\d{1,3})(?:_([fb]))?(?:_r(-?\\d{1,3}))?$`,
);

/**
 * What a packed cell can hold: `x` and `y` in pixels and `turns` of
 * `degrees`, each either side of 0, and a layer. These are the wire's own
 * numbers, wider than `ACCESSORY_FIT_RULES` and independent of it, so a
 * changed limit there re-reads every saved token right (clamped, as a plain
 * token is). Changing one HERE misreads every packed token already saved.
 */
const PACKED = { x: 10, y: 12, turns: 12, degrees: 5, layers: ['auto', 'front', 'behind'] } as const;
const PACKED_X = 2 * PACKED.x + 1;
const PACKED_Y = 2 * PACKED.y + 1;
const PACKED_TURNS = 2 * PACKED.turns + 1;
/** 39,375 nudges, which with "no value" fit in three base-36 characters (46,656). */
const PACKED_NUDGES = PACKED_X * PACKED_Y * PACKED_TURNS * PACKED.layers.length;
const CELL_CHARS = 3;
const NO_VALUE = '0'.repeat(CELL_CHARS);

const PACKED_TOKEN_RE = new RegExp(
    `^(${SLOT_NAMES})_([0-9a-z]{${CELL_CHARS * (1 + ACCESSORY_FIT_FACINGS.length)}})$`,
);

const MIRRORED_FACINGS: ReadonlySet<AccessoryFitFacing> = new Set(ACCESSORY_FIT_RULES.facingsMirrored);

interface Range {
    readonly min: number;
    readonly max: number;
    readonly step: number;
}

/** Snapped to the step (half away from zero, so ± agree), then clamped; NaN is 0. */
function fitValue(value: number, range: Range): number {
    if (!Number.isFinite(value)) return 0;
    const snapped = Math.sign(value) * Math.round(Math.abs(value) / range.step) * range.step;
    // `+ 0` folds -0 into 0, so a mirrored zero never spells `-0`.
    return Math.min(range.max, Math.max(range.min, snapped)) + 0;
}

function isLayer(value: unknown): value is AccessoryFitLayer {
    return (ACCESSORY_FIT_RULES.layers as readonly unknown[]).includes(value);
}

function normalizeNudge(nudge: Partial<AccessoryNudge>): AccessoryNudge {
    return {
        x: fitValue(nudge.x ?? 0, ACCESSORY_FIT_RULES.x),
        y: fitValue(nudge.y ?? 0, ACCESSORY_FIT_RULES.y),
        rotation: fitValue(nudge.rotation ?? 0, ACCESSORY_FIT_RULES.rotation),
        layer: isLayer(nudge.layer) ? nudge.layer : 'auto',
    };
}

/**
 * A slot's nudge inside the rules, each facing's own included: clamped,
 * snapped, an unknown layer `auto`. `facings` is left out when none is held.
 */
export function normalizeAccessorySlotFit(fit: Partial<AccessorySlotFit>): AccessorySlotFit {
    const facings: Partial<Record<AccessoryFitFacing, AccessoryNudge>> = {};
    for (const facing of ACCESSORY_FIT_FACINGS) {
        const own = fit.facings?.[facing];
        if (own) facings[facing] = normalizeNudge(own);
    }
    return { ...normalizeNudge(fit), ...(Object.keys(facings).length > 0 ? { facings } : {}) };
}

/** Whether a nudge (normalized first) is no nudge at all. A slot with a facing of its own is one. */
export function isDefaultAccessorySlotFit(fit: Partial<AccessorySlotFit>): boolean {
    const n = normalizeAccessorySlotFit(fit);
    return n.x === 0 && n.y === 0 && n.rotation === 0 && n.layer === 'auto' && !n.facings;
}

/**
 * The nudge to DRAW in `facing`: add its `x` and `y` to the piece's place on
 * the screen as they are. A facing's own nudge comes back as stored; the
 * "all directions" one with its `x` mirrored for the left side and straight
 * up. This is the only place that mirrors, so a caller never does.
 */
export function accessoryFitForFacing(slotFit: AccessorySlotFit, facing: AccessoryFitFacing): AccessoryNudge {
    const own = slotFit.facings?.[facing];
    if (own) return own;
    const { x, y, rotation, layer } = slotFit;
    // `0 - x`, not `-x`: a nudge of 0 mirrors to 0, never -0.
    return { x: MIRRORED_FACINGS.has(facing) ? 0 - x : x, y, rotation, layer };
}

/** A normalized nudge as a packed cell; `undefined` is `000`. */
function packNudge(nudge: AccessoryNudge | undefined): string {
    if (!nudge) return NO_VALUE;
    let index: number = PACKED.layers.indexOf(nudge.layer);
    index = index * PACKED_TURNS + nudge.rotation / PACKED.degrees + PACKED.turns;
    index = index * PACKED_Y + nudge.y + PACKED.y;
    index = index * PACKED_X + nudge.x + PACKED.x;
    return (index + 1).toString(36).padStart(CELL_CHARS, '0');
}

/** The nudge in a packed cell, normalized; `undefined` for `000` and for a number no nudge has. */
function unpackNudge(cell: string): AccessoryNudge | undefined {
    let index = parseInt(cell, 36) - 1;
    if (index < 0 || index >= PACKED_NUDGES) return undefined;
    const x = (index % PACKED_X) - PACKED.x;
    index = Math.floor(index / PACKED_X);
    const y = (index % PACKED_Y) - PACKED.y;
    index = Math.floor(index / PACKED_Y);
    const rotation = ((index % PACKED_TURNS) - PACKED.turns) * PACKED.degrees;
    return normalizeNudge({ x, y, rotation, layer: PACKED.layers[Math.floor(index / PACKED_TURNS)] });
}

/** A slot's nudge from a packed token's cells: the "all directions" one, then each facing's. */
function unpackSlotFit(cells: string): AccessorySlotFit {
    const at = (cell: number) => unpackNudge(cells.slice(cell * CELL_CHARS, (cell + 1) * CELL_CHARS));
    const facings: Partial<Record<AccessoryFitFacing, AccessoryNudge>> = {};
    ACCESSORY_FIT_FACINGS.forEach((facing, index) => {
        facings[facing] = at(index + 1);
    });
    return normalizeAccessorySlotFit({ ...at(0), facings });
}

/**
 * The look-list entries for `fit`, one per nudged slot in slot order. A slot
 * whose nudge is the default (after clamping and snapping) writes nothing, and
 * one with a facing of its own writes its packed token instead of the plain one.
 */
export function formatAccessoryFitTokens(fit: AccessoryFit): string[] {
    const tokens: string[] = [];
    for (const slot of ACCESSORY_FIT_SLOTS) {
        const raw = fit[slot];
        if (!raw) continue;
        const n = normalizeAccessorySlotFit(raw);
        if (isDefaultAccessorySlotFit(n)) continue;
        const { facings } = n;
        if (facings) {
            const cells = [n, ...ACCESSORY_FIT_FACINGS.map(facing => facings[facing])];
            tokens.push(`${slot}_${cells.map(packNudge).join('')}`);
            continue;
        }
        let token = `${slot}_${n.x}_${n.y}`;
        if (n.layer !== 'auto') token += `_${LAYER_CODES[n.layer]}`;
        if (n.rotation !== 0) token += `_r${n.rotation}`;
        tokens.push(token);
    }
    return tokens;
}

/** A slot's nudge from a plain token's match. */
function plainSlotFit(match: RegExpExecArray): AccessorySlotFit {
    // An optional group left out is undefined; one present is never empty.
    const [, , x, y, layer, rotation] = match;
    return normalizeAccessorySlotFit({
        x: Number(x),
        y: Number(y),
        layer: layer === 'f' ? 'front' : layer === 'b' ? 'behind' : 'auto',
        rotation: rotation ? Number(rotation) : 0,
    });
}

/**
 * The nudges in a look's entries. Lenient, as the wire is: an entry that is
 * not a token (a catalog id, junk) is skipped, values are clamped and
 * snapped, and the first token for a slot wins, plain or packed. A packed cell
 * no nudge has reads as no value. A default nudge is left out.
 */
export function parseAccessoryFitTokens(entries: readonly unknown[]): AccessoryFit {
    const fit: AccessoryFit = {};
    const seen = new Set<AccessoryFitSlot>();
    for (const entry of entries) {
        if (typeof entry !== 'string') continue;
        const plain = TOKEN_RE.exec(entry);
        const match = plain ?? PACKED_TOKEN_RE.exec(entry);
        if (!match) continue;
        const slot = match[1] as AccessoryFitSlot;
        if (seen.has(slot)) continue;
        seen.add(slot);
        const n = plain ? plainSlotFit(plain) : unpackSlotFit(match[2]);
        if (!isDefaultAccessorySlotFit(n)) fit[slot] = n;
    }
    return fit;
}
