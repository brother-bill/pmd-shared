import { z } from 'zod';

/**
 * Save slots (pmd-online, owner 2026-11-03): a second, completely separate
 * save, unlocked by finishing the first campaign (or by the developer
 * override), so a player can start over without losing the save they have.
 *
 * ── The cloud shape ────────────────────────────────────────────────────────
 *
 * `pmd_save` stays one row per account with one jsonb blob, and its TOP LEVEL
 * stays the save of the slot the player last pushed from (the "active" slot),
 * so every server reader of that blob (the player card, the admin tools, the
 * home directory) keeps reading one ordinary save. Two optional keys ride
 * beside it:
 *
 *  - `slot`: which slot the top level is. Absent means slot 1, so every save
 *    written before slots existed, and every push from a client that knows
 *    nothing of slots, is slot 1.
 *  - `slots`: the PARKED slots, keyed by slot id as a string, each one the
 *    whole blob that slot last stored. Opaque on the wire (the `home` and
 *    `townRecords` precedent), and written by the SERVER only: on every PUT
 *    it parks the previous top level when the slot changes and drops the
 *    incoming slot's own entry (`parkedSaveSlots`). A client never sends a
 *    parked slot, and one that tries has it ignored, so a parked roster is
 *    always one the register reconciliation already accepted.
 *
 * No column, table or entity changes: this is a shape inside the existing
 * jsonb, which is why it needs no migration.
 */
export const SAVE_SLOT_IDS = [1, 2] as const;
export type SaveSlotId = (typeof SAVE_SLOT_IDS)[number];

/** The slot every save is in unless it says otherwise. */
export const DEFAULT_SAVE_SLOT: SaveSlotId = 1;

export const SaveSlotIdSchema = z.literal(SAVE_SLOT_IDS);

/** A slot id from anywhere (a query string, a stored pointer, a blob); null when it is not one. */
export function parseSaveSlot(value: unknown): SaveSlotId | null {
    const number = typeof value === 'string' && value.trim() !== '' ? Number(value) : value;
    return (SAVE_SLOT_IDS as readonly unknown[]).includes(number) ? (number as SaveSlotId) : null;
}

function isPlainRecord(value: unknown): value is Record<string, unknown> {
    return typeof value === 'object' && value !== null && !Array.isArray(value);
}

/** Which slot a stored or sent blob is. Anything unreadable is slot 1, as absent is. */
export function saveSlotOf(blob: unknown): SaveSlotId {
    return isPlainRecord(blob) ? (parseSaveSlot(blob['slot']) ?? DEFAULT_SAVE_SLOT) : DEFAULT_SAVE_SLOT;
}

/** The parked slots a stored blob carries, as a fresh object (never the stored one). */
function parkedOf(stored: Record<string, unknown>): Record<string, unknown> {
    const parked = stored['slots'];
    return isPlainRecord(parked) ? { ...parked } : {};
}

/** A blob without its parked slots: one slot's save, as that slot stored it. */
export function withoutParkedSlots(blob: Record<string, unknown>): Record<string, unknown> {
    if (!('slots' in blob)) return blob;
    const { slots: _slots, ...rest } = blob;
    return rest;
}

/**
 * One slot's save out of a stored blob: the top level when that is the slot,
 * else its parked copy; null when the slot has never stored anything (or the
 * blob is an admin reset, which is `{}`). Never carries `slots`.
 */
export function saveSlotView(
    stored: Record<string, unknown> | null | undefined,
    slot: SaveSlotId,
): Record<string, unknown> | null {
    if (!stored || Object.keys(stored).length === 0) return null;
    if (saveSlotOf(stored) === slot) return withoutParkedSlots(stored);
    const parked = parkedOf(stored)[String(slot)];
    return isPlainRecord(parked) ? withoutParkedSlots(parked) : null;
}

/**
 * The parked slots to store beside an incoming push from `incoming`: the
 * stored parked slots, plus the stored top level when it was another slot,
 * minus `incoming`'s own entry (it is the top level now). A reset or absent
 * stored blob parks nothing.
 */
export function parkedSaveSlots(
    stored: Record<string, unknown> | null | undefined,
    incoming: SaveSlotId,
): Record<string, unknown> {
    if (!stored || Object.keys(stored).length === 0) return {};
    const parked = parkedOf(stored);
    const storedSlot = saveSlotOf(stored);
    if (storedSlot !== incoming) parked[String(storedSlot)] = withoutParkedSlots(stored);
    delete parked[String(incoming)];
    return parked;
}

/**
 * A stored blob with one slot's save taken out, for the player's reset of that
 * slot (`POST /pmd/save/reset`): every other slot exactly as it was stored, and
 * `slot` reading as never stored (`saveSlotView` null). Null when `slot` holds
 * nothing to take out (never stored, or the blob is already a reset), so the
 * caller knows not to spend a history entry on it.
 *
 *  - `slot` parked: its entry leaves `slots` (and `slots` goes when empty).
 *  - `slot` the top level, another slot parked: the lowest parked slot becomes
 *    the top level, as that slot stored it, and stays the slot it was (`slot`
 *    is set when its copy does not already say so).
 *  - `slot` the top level and the only slot stored: `{}`, the shape an admin
 *    reset stores, which reads as no save in every slot.
 */
export function withoutSaveSlot(
    stored: Record<string, unknown> | null | undefined,
    slot: SaveSlotId,
): Record<string, unknown> | null {
    if (!stored || Object.keys(stored).length === 0 || saveSlotView(stored, slot) === null) return null;
    const parked = parkedOf(stored);
    if (saveSlotOf(stored) !== slot) {
        delete parked[String(slot)];
        const top = withoutParkedSlots(stored);
        return Object.keys(parked).length ? { ...top, slots: parked } : top;
    }
    const next = SAVE_SLOT_IDS.find(id => id !== slot && isPlainRecord(parked[String(id)]));
    if (next === undefined) return {};
    const promoted = withoutParkedSlots(parked[String(next)] as Record<string, unknown>);
    delete parked[String(next)];
    const top = saveSlotOf(promoted) === next ? promoted : { ...promoted, slot: next };
    return Object.keys(parked).length ? { ...top, slots: parked } : top;
}

/**
 * Every roster id the parked slots hold. Read defensively: a parked slot is
 * opaque jsonb, and a malformed one contributes nothing rather than throwing
 * the push it rides on.
 */
export function parkedRosterIds(parked: Record<string, unknown>): Set<string> {
    const ids = new Set<string>();
    for (const blob of Object.values(parked)) {
        const roster = isPlainRecord(blob) ? blob['roster'] : null;
        if (!Array.isArray(roster)) continue;
        for (const entry of roster) {
            const id = isPlainRecord(entry) ? entry['id'] : null;
            if (typeof id === 'string' && id) ids.add(id);
        }
    }
    return ids;
}

/**
 * A register mint's `originKey` for a slot. Slot 1 keeps the key it always
 * had (the nature, the literal `'partner'`), so no existing row changes
 * meaning; another slot prefixes it, so its starter and partner are rows of
 * their own rather than a replay of slot 1's. The column is a plain string,
 * so this is a value, not a schema change.
 */
export function slotOriginKey(key: string, slot: SaveSlotId = DEFAULT_SAVE_SLOT): string {
    return slot === DEFAULT_SAVE_SLOT ? key : `slot${slot}:${key}`;
}
