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
 * Two sizes of nudge. One that stays inside `x` ±6 and `y` ±8 is written in the
 * slot's own token, plain or packed. One that goes further, up to
 * `ACCESSORY_FIT_REACH` (owner, 2026-12-30: a piece may sit anywhere inside the
 * sprite), is written in the wide tokens. How far a given Pokémon's piece may
 * go is the game's call, because only the game knows the sprite's own frame:
 * it passes that limit to `normalizeAccessorySlotFit`, for its own player's
 * nudges and again for a peer's, which nothing on the way has checked. A caller
 * that names no limit gets ±6 and ±8, on write as well.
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
 * Wide tokens, for every slot with a nudge (the "all directions" one or a
 * facing's own) past the old tokens' ±6 and ±8. All such slots share ONE
 * number, `wideDigits` says of what, written in base 36 and cut into pieces of
 * 31 digits: `<31 digits>_` for a piece with more to come, and `<digit>_<up to
 * 30 digits>` for the last. Three slots of nine nudges are 135 digits, which
 * is the five entries a list has left beside three ids: whole characters for
 * each nudge would also take the worst honest save past half of
 * `SAVE_LIMITS.maxBodyBytes` (`test/save-size.spec.ts`). A slot is in the wide
 * tokens or in one of the others, never both. The wide ones come last and in
 * order, so an older reader that keeps only the first few entries still gets
 * the tokens it knows.
 *
 * Every token of any kind is a valid `WORLD_ACCESSORIES_RE` id
 * (`[a-z0-9][a-z0-9_-]{0,31}`).
 *
 * Older clients. One from before the packed token skips it, as it skips any
 * entry it does not know, and draws the piece on its usual seat: it shows
 * neither the facings' nudges nor the "all directions" one. If the player
 * saves that Pokémon's look there, the slot's nudge is gone from the save.
 * One from before the wide tokens does the same with them: a slot nudged past
 * ±6 or ±8 anywhere sits on its usual seat in all 8 facings, and the look's
 * other slots draw as they always did.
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
 * and for each facing's own alike.
 *
 * `x` and `y` here are the limits a caller gets when it names none
 * (`normalizeAccessorySlotFit`, `formatAccessoryFitTokens`). They are not what a
 * look can hold, which is `ACCESSORY_FIT_REACH`, and no token is read by them.
 * `rotation` holds for every token: it may move freely inside what they carry
 * (`TURNS`), and the spec fails past that.
 */
export const ACCESSORY_FIT_RULES = {
    /** The slots a nudge is kept for, in the order the wardrobe lists them. */
    slots: ['hat', 'face', 'neck'],
    /** Whole body-cell pixels, as seen from the front. */
    x: { min: -6, max: 6, step: 1 },
    /** Whole body-cell pixels, positive down. */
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

/** One number's limits: `min` and `max` whole steps of `step` from 0. */
export interface AccessoryFitRange {
    readonly min: number;
    readonly max: number;
    readonly step: number;
}

/** How far a nudge may move a piece, in body-cell pixels. */
export interface AccessoryFitReach {
    readonly x: AccessoryFitRange;
    readonly y: AccessoryFitRange;
}

/**
 * How far a look can hold a piece from its seat, either way: the width and the
 * height of the largest sprite cell the game draws, so a piece can go from any
 * place in any cell to any other. Measured 2026-12-30 over the 56,247
 * animations in the CDN's 988 sprite manifests: the widest cell is 264 px (a
 * Zygarde form's SpAttack, 264x184) and the tallest 328 px (a Skarmory form's
 * Special0, 40x328). Most are far smaller, so this is no limit to offer a
 * player: the game offers the sprite's own frame.
 *
 * The wide tokens count in these numbers. Changing one misreads every wide
 * token already saved, so a larger cell needs a new token.
 */
export const ACCESSORY_FIT_REACH = {
    x: { min: -264, max: 264, step: 1 },
    y: { min: -328, max: 328, step: 1 },
} as const satisfies AccessoryFitReach;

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
 * What the plain and packed tokens say, now and for ever: every one is read
 * clamped to this, whatever it spells, so a saved look never changes its
 * meaning. It is not `ACCESSORY_FIT_RULES`, so a limit changed there re-reads
 * no token. A nudge past it is written wide.
 */
const NEAR_REACH = {
    x: { min: -6, max: 6, step: 1 },
    y: { min: -8, max: 8, step: 1 },
} as const satisfies AccessoryFitReach;

/** The turns a packed or wide nudge can hold, either side of 0. */
const TURNS = { max: 12, degrees: 5 } as const;
const TURN_COUNT = 2 * TURNS.max + 1;
/** The layers in the order those nudges count them. */
const TOKEN_LAYERS = ['auto', 'front', 'behind'] as const satisfies readonly AccessoryFitLayer[];

/**
 * What a packed cell can hold: `x` and `y` in pixels either side of 0, with the
 * turns and the layer. These are the wire's own numbers, wider than the limits
 * and independent of them. Changing one misreads every packed token already
 * saved.
 */
const PACKED = { x: 10, y: 12 } as const;
const PACKED_X = 2 * PACKED.x + 1;
const PACKED_Y = 2 * PACKED.y + 1;
/** 39,375 nudges, which with "no value" fit in three base-36 characters (46,656). */
const PACKED_NUDGES = PACKED_X * PACKED_Y * TURN_COUNT * TOKEN_LAYERS.length;
const CELL_CHARS = 3;
const NO_VALUE = '0'.repeat(CELL_CHARS);

const PACKED_TOKEN_RE = new RegExp(
    `^(${SLOT_NAMES})_([0-9a-z]{${CELL_CHARS * (1 + ACCESSORY_FIT_FACINGS.length)}})$`,
);

/** How many digits of the wide number one token carries: with its `_`, an entry's 32. */
const WIDE_PIECE_DIGITS = 31;
/** A piece with more to come, and the last one. No slot name is one character, so neither is another token. */
const WIDE_PIECE_RE = new RegExp(`^([0-9a-z]{${WIDE_PIECE_DIGITS}})_$`);
const WIDE_LAST_RE = new RegExp(`^([0-9a-z])_([0-9a-z]{0,${WIDE_PIECE_DIGITS - 1}})$`);

/**
 * The most tokens one look's nudges take: every slot wide, with a nudge of its
 * own in every facing. A reader that cuts a list of tokens cuts it no shorter.
 */
export const ACCESSORY_FIT_MAX_TOKENS = 5;

const MIRRORED_FACINGS: ReadonlySet<AccessoryFitFacing> = new Set(ACCESSORY_FIT_RULES.facingsMirrored);

/** Snapped to the step (half away from zero, so ± agree), then clamped; NaN is 0. */
function fitValue(value: number, range: AccessoryFitRange): number {
    if (!Number.isFinite(value)) return 0;
    const snapped = Math.sign(value) * Math.round(Math.abs(value) / range.step) * range.step;
    // `+ 0` folds -0 into 0, so a mirrored zero never spells `-0`.
    return Math.min(range.max, Math.max(range.min, snapped)) + 0;
}

function isLayer(value: unknown): value is AccessoryFitLayer {
    return (ACCESSORY_FIT_RULES.layers as readonly unknown[]).includes(value);
}

function normalizeNudge(nudge: Partial<AccessoryNudge>, reach: AccessoryFitReach): AccessoryNudge {
    return {
        x: fitValue(nudge.x ?? 0, reach.x),
        y: fitValue(nudge.y ?? 0, reach.y),
        rotation: fitValue(nudge.rotation ?? 0, ACCESSORY_FIT_RULES.rotation),
        layer: isLayer(nudge.layer) ? nudge.layer : 'auto',
    };
}

/**
 * A slot's nudge inside the rules, each facing's own included: clamped,
 * snapped, an unknown layer `auto`. `facings` is left out when none is held.
 *
 * `reach` is how far the piece may go: the sprite's own frame, for a caller
 * that knows it, or `ACCESSORY_FIT_REACH` for all a look can hold. Left out it
 * is `ACCESSORY_FIT_RULES`, the ±6 and ±8 from before a piece could go further.
 */
export function normalizeAccessorySlotFit(
    fit: Partial<AccessorySlotFit>,
    reach: AccessoryFitReach = ACCESSORY_FIT_RULES,
): AccessorySlotFit {
    const facings: Partial<Record<AccessoryFitFacing, AccessoryNudge>> = {};
    for (const facing of ACCESSORY_FIT_FACINGS) {
        const own = fit.facings?.[facing];
        if (own) facings[facing] = normalizeNudge(own, reach);
    }
    return { ...normalizeNudge(fit, reach), ...(Object.keys(facings).length > 0 ? { facings } : {}) };
}

/** Whether a nudge (normalized first) is no nudge at all. A slot with a facing of its own is one. */
export function isDefaultAccessorySlotFit(fit: Partial<AccessorySlotFit>): boolean {
    const n = normalizeAccessorySlotFit(fit, ACCESSORY_FIT_REACH);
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
    let index: number = TOKEN_LAYERS.indexOf(nudge.layer);
    index = index * TURN_COUNT + nudge.rotation / TURNS.degrees + TURNS.max;
    index = index * PACKED_Y + nudge.y + PACKED.y;
    index = index * PACKED_X + nudge.x + PACKED.x;
    return (index + 1).toString(36).padStart(CELL_CHARS, '0');
}

/** The nudge in a packed cell, not yet clamped; `undefined` for `000` and for a number no nudge has. */
function unpackNudge(cell: string): AccessoryNudge | undefined {
    let index = parseInt(cell, 36) - 1;
    if (index < 0 || index >= PACKED_NUDGES) return undefined;
    const x = (index % PACKED_X) - PACKED.x;
    index = Math.floor(index / PACKED_X);
    const y = (index % PACKED_Y) - PACKED.y;
    index = Math.floor(index / PACKED_Y);
    const rotation = ((index % TURN_COUNT) - TURNS.max) * TURNS.degrees;
    return { x, y, rotation, layer: TOKEN_LAYERS[Math.floor(index / TURN_COUNT)] };
}

/** A slot's nudge from a packed token's cells: the "all directions" one, then each facing's. */
function unpackSlotFit(cells: string): AccessorySlotFit {
    const at = (cell: number) => unpackNudge(cells.slice(cell * CELL_CHARS, (cell + 1) * CELL_CHARS));
    const facings: Partial<Record<AccessoryFitFacing, AccessoryNudge>> = {};
    ACCESSORY_FIT_FACINGS.forEach((facing, index) => {
        facings[facing] = at(index + 1);
    });
    return normalizeAccessorySlotFit({ ...at(0), facings }, NEAR_REACH);
}

function isNear({ x, y }: AccessoryNudge): boolean {
    return x >= NEAR_REACH.x.min && x <= NEAR_REACH.x.max && y >= NEAR_REACH.y.min && y <= NEAR_REACH.y.max;
}

/** Whether the plain or packed token says the whole of a normalized slot's nudge. */
function fitsNearToken(fit: AccessorySlotFit): boolean {
    return [fit, ...Object.values(fit.facings ?? {})].every(isNear);
}

/** One number of the wide tokens: `value` is one of `count`, from 0. */
type WideDigit = readonly [value: number, count: number];

/** `value` as one of its range's steps. */
function stepOf(value: number, range: AccessoryFitRange): WideDigit {
    return [(value - range.min) / range.step, (range.max - range.min) / range.step + 1];
}

function wideNudgeDigits({ x, y, rotation, layer }: AccessoryNudge): WideDigit[] {
    return [
        stepOf(x, ACCESSORY_FIT_REACH.x),
        stepOf(y, ACCESSORY_FIT_REACH.y),
        [rotation / TURNS.degrees + TURNS.max, TURN_COUNT],
        [TOKEN_LAYERS.indexOf(layer), TOKEN_LAYERS.length],
    ];
}

/**
 * What the wide number says, first to last. For each slot in slot order: 1 if
 * it is wide and 0 if not; for a wide one, a 1 or a 0 per facing in
 * `ACCESSORY_FIT_FACINGS` order for whether it has a nudge of its own, then the
 * "all directions" nudge and each of those facings' own. A nudge is its x, y,
 * turn and layer. Above them all is a 1, which `wideTokens` starts from, so
 * digits cut short read as nothing instead of as other nudges.
 */
function wideDigits(wide: AccessoryFit): WideDigit[] {
    return ACCESSORY_FIT_SLOTS.flatMap((slot): WideDigit[] => {
        const fit = wide[slot];
        if (!fit) return [[0, 2]];
        const own = ACCESSORY_FIT_FACINGS.map(facing => fit.facings?.[facing]);
        return [
            [1, 2],
            ...own.map((nudge): WideDigit => [nudge ? 1 : 0, 2]),
            ...[fit, ...own.filter(nudge => nudge !== undefined)].flatMap(wideNudgeDigits),
        ];
    });
}

/** The wide tokens for the slots in `wide`, each normalized; none for no slot. */
function wideTokens(wide: AccessoryFit): string[] {
    if (Object.keys(wide).length === 0) return [];
    // Last digit first, so the reader takes the first one off the bottom.
    const number = wideDigits(wide).reduceRight((sum, [value, count]) => sum * BigInt(count) + BigInt(value), 1n);
    // Lowest digit first too, so an early piece holds the early slots.
    const digits = [...number.toString(36)].reverse().join('');
    const tokens: string[] = [];
    let at = 0;
    for (; at + WIDE_PIECE_DIGITS < digits.length; at += WIDE_PIECE_DIGITS)
        tokens.push(`${digits.slice(at, at + WIDE_PIECE_DIGITS)}_`);
    return [...tokens, `${digits[at]}_${digits.slice(at + 1)}`];
}

/** The nudges in the wide tokens' digits; none unless the digits are all there and no more. */
function unpackWide(digits: string): AccessoryFit {
    let number = [...digits].reduceRight((sum, digit) => sum * 36n + BigInt(parseInt(digit, 36)), 0n);
    const take = (count: number): number => {
        const value = Number(number % BigInt(count));
        number /= BigInt(count);
        return value;
    };
    const takeStep = (range: AccessoryFitRange) => range.min + take(stepOf(range.max, range)[1]) * range.step;
    const takeNudge = (): AccessoryNudge => ({
        x: takeStep(ACCESSORY_FIT_REACH.x),
        y: takeStep(ACCESSORY_FIT_REACH.y),
        rotation: (take(TURN_COUNT) - TURNS.max) * TURNS.degrees,
        layer: TOKEN_LAYERS[take(TOKEN_LAYERS.length)],
    });
    const fit: AccessoryFit = {};
    for (const slot of ACCESSORY_FIT_SLOTS) {
        if (take(2) === 0) continue;
        const own = ACCESSORY_FIT_FACINGS.filter(() => take(2) === 1);
        const all = takeNudge();
        const facings = Object.fromEntries(own.map(facing => [facing, takeNudge()]));
        fit[slot] = normalizeAccessorySlotFit({ ...all, facings }, ACCESSORY_FIT_REACH);
    }
    return number === 1n ? fit : {};
}

/**
 * The look-list entries for `fit`: one per nudged slot in slot order, then the
 * wide tokens for the slots nudged past what those hold, at most
 * `ACCESSORY_FIT_MAX_TOKENS` in all. A slot whose nudge is the default (after
 * clamping and snapping) writes nothing, and one with a facing of its own
 * writes its packed token instead of the plain one. A nudge an older token
 * holds is always written as it, byte for byte, so an older client still
 * draws it.
 *
 * `reach` is as in `normalizeAccessorySlotFit`: left out, every nudge is
 * clamped to ±6 and ±8 and no wide token is written. A caller that lets a
 * piece go further says so here too. Past `ACCESSORY_FIT_REACH` it stops there.
 */
export function formatAccessoryFitTokens(
    fit: AccessoryFit,
    reach: AccessoryFitReach = ACCESSORY_FIT_RULES,
): string[] {
    const tokens: string[] = [];
    const wide: AccessoryFit = {};
    for (const slot of ACCESSORY_FIT_SLOTS) {
        const raw = fit[slot];
        if (!raw) continue;
        // The second pass keeps a reach past the tokens' own from writing a wrong number.
        const n = normalizeAccessorySlotFit(normalizeAccessorySlotFit(raw, reach), ACCESSORY_FIT_REACH);
        if (isDefaultAccessorySlotFit(n)) continue;
        if (!fitsNearToken(n)) {
            wide[slot] = n;
            continue;
        }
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
    return [...tokens, ...wideTokens(wide)];
}

/** A slot's nudge from a plain token's match. */
function plainSlotFit(match: RegExpExecArray): AccessorySlotFit {
    // An optional group left out is undefined; one present is never empty.
    const [, , x, y, layer, rotation] = match;
    return normalizeAccessorySlotFit(
        {
            x: Number(x),
            y: Number(y),
            layer: layer === 'f' ? 'front' : layer === 'b' ? 'behind' : 'auto',
            rotation: rotation ? Number(rotation) : 0,
        },
        NEAR_REACH,
    );
}

/**
 * The nudges in a look's entries. Lenient, as the wire is: an entry that is
 * not a token (a catalog id, junk) is skipped, values are clamped and
 * snapped, and the first token for a slot wins, plain or packed. A cell
 * no nudge has reads as no value. A default nudge is left out.
 *
 * The wide tokens are joined in list order up to the first last piece, and a
 * slot that has a token of its own keeps it. With the last piece missing, or
 * digits that are not exactly the nudges they begin, there are no wide nudges.
 *
 * What comes back is inside `ACCESSORY_FIT_REACH`, not inside any one sprite.
 */
export function parseAccessoryFitTokens(entries: readonly unknown[]): AccessoryFit {
    const fit: AccessoryFit = {};
    const seen = new Set<AccessoryFitSlot>();
    let digits = '';
    let wide: AccessoryFit | undefined;
    const keep = (slot: AccessoryFitSlot, slotFit: AccessorySlotFit) => {
        if (seen.has(slot)) return;
        seen.add(slot);
        if (!isDefaultAccessorySlotFit(slotFit)) fit[slot] = slotFit;
    };
    for (const entry of entries) {
        if (typeof entry !== 'string') continue;
        const piece = WIDE_PIECE_RE.exec(entry);
        const last = WIDE_LAST_RE.exec(entry);
        if (piece || last) {
            // Past the most there can be is junk: never build a number of it.
            if (wide || digits.length >= ACCESSORY_FIT_MAX_TOKENS * WIDE_PIECE_DIGITS) continue;
            digits += piece ? piece[1] : last![1] + last![2];
            if (last) wide = unpackWide(digits);
            continue;
        }
        const plain = TOKEN_RE.exec(entry);
        const match = plain ?? PACKED_TOKEN_RE.exec(entry);
        if (!match) continue;
        keep(match[1] as AccessoryFitSlot, plain ? plainSlotFit(plain) : unpackSlotFit(match[2]));
    }
    for (const slot of ACCESSORY_FIT_SLOTS) {
        const slotFit = wide?.[slot];
        if (slotFit) keep(slot, slotFit);
    }
    return fit;
}
