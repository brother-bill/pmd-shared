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
 * Token grammar: `<slot>_<x>_<y>[_f|_b][_r<deg>]`.
 *  - slot: `hat`, `face` or `neck`;
 *  - x, y: whole body-cell pixels, x as seen from the front (below);
 *  - `f` / `b`: drawn in front of or behind the body in every facing; absent
 *    is `auto`, the catalog's own layer for each facing;
 *  - `r<deg>`: clockwise degrees; absent is 0.
 * Every token is a valid `WORLD_ACCESSORIES_RE` id
 * (`[a-z0-9][a-z0-9_-]{0,31}`): the longest is `neck_-6_-8_b_r-30`, 17 chars.
 *
 * The mirroring rule (read by the fit rig): `x` is stored as seen from the
 * front. The facings in `ACCESSORY_FIT_RULES.facingsAsStored` use it as
 * stored, those in `facingsMirrored` negate it, so in profile a nudge moves
 * the piece forward or back along the snout.
 *
 * What callers keep (the client's `formatAccessoryLook`): one nudge per
 * slot, used in every facing. Swapping to another piece in a slot keeps that
 * slot's nudge; emptying the slot clears it.
 */

/**
 * Every number and set the nudge uses, in one place for the owner to change
 * (decided 2026-12-20, option A).
 */
export const ACCESSORY_FIT_RULES = {
    /** One nudge per slot, the order the wardrobe lists them. */
    slots: ['hat', 'face', 'neck'],
    /** Whole body-cell pixels, as seen from the front, clamped to ±6. */
    x: { min: -6, max: 6, step: 1 },
    /** Whole body-cell pixels, positive down, clamped to ±8. */
    y: { min: -8, max: 8, step: 1 },
    /** Clockwise degrees, snapped to 5° and clamped to ±30. */
    rotation: { min: -30, max: 30, step: 5 },
    /** `auto` is the catalog's per-facing layer; `front` and `behind` hold in every facing. */
    layers: ['auto', 'front', 'behind'],
    /** Facings that draw `x` as stored: the right side, and straight down. */
    facingsAsStored: ['down', 'down-right', 'right', 'up-right'],
    /** Facings that draw `-x`: the left side, and straight up. */
    facingsMirrored: ['up', 'up-left', 'left', 'down-left'],
} as const;

/** Every slot a nudge is kept for (`ACCESSORY_FIT_RULES.slots`). */
export const ACCESSORY_FIT_SLOTS = ACCESSORY_FIT_RULES.slots;

export type AccessoryFitSlot = (typeof ACCESSORY_FIT_SLOTS)[number];
export type AccessoryFitLayer = (typeof ACCESSORY_FIT_RULES.layers)[number];

/** One slot's nudge. */
export interface AccessorySlotFit {
    /** Body-cell pixels, as seen from the front. */
    readonly x: number;
    /** Body-cell pixels, positive down. */
    readonly y: number;
    /** Clockwise degrees. */
    readonly rotation: number;
    readonly layer: AccessoryFitLayer;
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

const TOKEN_RE = new RegExp(
    `^(${ACCESSORY_FIT_SLOTS.join('|')})_(-?\\d{1,3})_(-?\\d{1,3})(?:_([fb]))?(?:_r(-?\\d{1,3}))?$`,
);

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

/** A slot's nudge inside the rules: clamped, snapped, an unknown layer `auto`. */
export function normalizeAccessorySlotFit(fit: Partial<AccessorySlotFit>): AccessorySlotFit {
    return {
        x: fitValue(fit.x ?? 0, ACCESSORY_FIT_RULES.x),
        y: fitValue(fit.y ?? 0, ACCESSORY_FIT_RULES.y),
        rotation: fitValue(fit.rotation ?? 0, ACCESSORY_FIT_RULES.rotation),
        layer: isLayer(fit.layer) ? fit.layer : 'auto',
    };
}

/** Whether a nudge (normalized first) is no nudge at all. */
export function isDefaultAccessorySlotFit(fit: Partial<AccessorySlotFit>): boolean {
    const n = normalizeAccessorySlotFit(fit);
    return n.x === 0 && n.y === 0 && n.rotation === 0 && n.layer === 'auto';
}

/**
 * The look-list entries for `fit`, one per nudged slot in slot order. A slot
 * whose nudge is the default (after clamping and snapping) writes nothing.
 */
export function formatAccessoryFitTokens(fit: AccessoryFit): string[] {
    const tokens: string[] = [];
    for (const slot of ACCESSORY_FIT_SLOTS) {
        const raw = fit[slot];
        if (!raw) continue;
        const n = normalizeAccessorySlotFit(raw);
        if (isDefaultAccessorySlotFit(n)) continue;
        let token = `${slot}_${n.x}_${n.y}`;
        if (n.layer !== 'auto') token += `_${LAYER_CODES[n.layer]}`;
        if (n.rotation !== 0) token += `_r${n.rotation}`;
        tokens.push(token);
    }
    return tokens;
}

/**
 * The nudges in a look's entries. Lenient, as the wire is: an entry that is
 * not a token (a catalog id, junk) is skipped, values are clamped and
 * snapped, and the first token for a slot wins. A default nudge is left out.
 */
export function parseAccessoryFitTokens(entries: readonly unknown[]): AccessoryFit {
    const fit: AccessoryFit = {};
    const seen = new Set<AccessoryFitSlot>();
    for (const entry of entries) {
        if (typeof entry !== 'string') continue;
        const match = TOKEN_RE.exec(entry);
        if (!match) continue;
        // An optional group left out is undefined; one present is never empty.
        const [, slotName, x, y, layer, rotation] = match;
        const slot = slotName as AccessoryFitSlot;
        if (seen.has(slot)) continue;
        seen.add(slot);
        const n = normalizeAccessorySlotFit({
            x: Number(x),
            y: Number(y),
            layer: layer === 'f' ? 'front' : layer === 'b' ? 'behind' : 'auto',
            rotation: rotation ? Number(rotation) : 0,
        });
        if (!isDefaultAccessorySlotFit(n)) fit[slot] = n;
    }
    return fit;
}
