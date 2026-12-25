import { z } from 'zod';
import { SaveSlotIdSchema } from './save-slots';

/**
 * What a dungeon run carries, on the wire (pmd-online #6247, api-time #6247):
 * the bag taken into a run with its run grant, and the state of a run the
 * player suspended with Rest and leave.
 *
 * Why it exists: once a run starts, the bag it carries is in no uploaded
 * save. The items moved out of the saved bag and storage into the run, and
 * the next save is written when the run ends. A run lost on the way (a
 * crash, a cloud-sync prompt that replaced the local save) took its bag with
 * it, and support had nothing to restore it from. The client already makes
 * one request per dungeon entry (the acquisition run grant), so the bag rides
 * on that request rather than on a whole extra save.
 *
 * Neither shape is evidence the server acts on. The loadout is compared with
 * the last save of its slot as a REPORT-ONLY signal (api-time's admin
 * signals) and is never a reason to refuse or slow an entry; the suspended
 * run is the player's own state, kept so their next load can resume it.
 */

/** Wire bounds for the shapes below. */
export const RUN_LOADOUT_LIMITS = {
    /**
     * Rows in one loadout or loot list: one per bag slot. The saved bag's own
     * cap (`SAVE_LIMITS.bagMax`, which `run-loadout.spec.ts` holds equal; not
     * imported, as the save schema imports this file), so any bag a save may
     * hold can be reported as a loadout. The client's largest bag is 56 slots
     * (Guildmaster rank), and a client that sends more rows than its bag holds
     * is still heard: the server reads the overflow as a signal, not a parse
     * failure.
     */
    rows: 256,
    /** Item ids (`SAVE_LIMITS.nameMax`). */
    itemIdChars: 64,
    /**
     * Copies in one row. A stack holds at most 99 (`BALANCE.itemStackCap`);
     * the bound is wider so a row the client did not split still parses and
     * reads as over the stack cap.
     */
    rowQtyMax: 9_999,
    /** Dungeon ids (`ACQUISITION_LIMITS.idChars`). */
    dungeonIdChars: 64,
    /**
     * The deepest floor a suspended run can be on. The Pit has no last floor
     * and players pass 1,000 there, so this only refuses a value that is no
     * floor; `UnlockRunRefSchema.floor` has the same bound.
     *
     * Raising it is a deploy order: api-time refuses the WHOLE save PUT over
     * a `suspendedRun` past the bound it was built with, so api-time deploys
     * before a client that sends a deeper floor.
     */
    maxFloor: 100_000,
    /** Belly, in the client's units (100 normally, raised by apples). */
    bellyMax: 1_000,
    /**
     * The client's own extra run state (turn count, looted tiles, trap uses,
     * party vitals), serialized. Opaque here, as `home` is in the save, so a
     * client-only change ships without an api-time deploy.
     */
    detailBytes: 16 * 1024,
} as const;

/**
 * One bag slot: an item id and how many copies the slot holds. A stackable
 * item holds up to 99 to a slot and a non-stackable one 1, so a loadout lists
 * a bag as the client lays it out (`splitIntoStacks`): the same id may fill
 * several rows.
 */
export const RunItemRowSchema = z.object({
    itemId: z.string().min(1).max(RUN_LOADOUT_LIMITS.itemIdChars),
    qty: z.number().int().min(1).max(RUN_LOADOUT_LIMITS.rowQtyMax),
});
export type RunItemRow = z.infer<typeof RunItemRowSchema>;

/**
 * The bag a run carries in at its entry, one row per slot, in bag order.
 * About 1 to 2 KB for a full bag. An empty bag is `[]`, which is different
 * from no loadout at all (an older client).
 *
 * On the run grant (`OpenAcquisitionRunRequest.loadout`, any `entryKind`),
 * the server:
 *
 * - stores it on the run row as the first request sent it, and purges it
 *   with the row, `ACQUISITION_CONFIG.retentionMs` (14 days) after the run's
 *   window closes. Support reads it there to restore a bag a lost run took;
 * - compares it, after the grant is written, with the last save it accepted
 *   for the run's slot: each item's copies in the loadout against that
 *   save's bag plus storage, within a tolerance that is api-time's to tune
 *   (a save lags the bag: a purchase or a gift since the last push is
 *   honest). A loadout past it is a REPORT-ONLY anti-cheat signal for the
 *   admins, never a refusal, a slower grant or a change to the run.
 */
export const RunLoadoutSchema = z.array(RunItemRowSchema).max(RUN_LOADOUT_LIMITS.rows);
export type RunLoadout = z.infer<typeof RunLoadoutSchema>;

// ── Rest and leave ──────────────────────────────────────────────────────────

/** A JSON value that serializes to at most `max` UTF-8 bytes. */
function fitsInBytes(max: number) {
    return (value: unknown) => {
        // Parsed JSON: only `undefined` (the field left out) has no text.
        if (value === undefined) return true;
        return new TextEncoder().encode(JSON.stringify(value)).length <= max;
    };
}

/**
 * A run the player suspended with Rest and leave (doc 05 §4's quicksave),
 * sent with the one full save Rest and leave uploads (`PutSaveRequest.suspendedRun`)
 * and kept by the server per account and save slot, so that the player's
 * next load can resume it even when a cloud-sync prompt replaced the local
 * save that held it.
 *
 * `floor`, `belly`, `loot` and `bag` are what support reads; `detail` is the
 * rest of the client's quicksave, opaque and bounded.
 */
export const SuspendedRunStateSchema = z.object({
    dungeonId: z.string().min(1).max(RUN_LOADOUT_LIMITS.dungeonIdChars),
    floor: z.number().int().min(1).max(RUN_LOADOUT_LIMITS.maxFloor),
    belly: z.number().min(0).max(RUN_LOADOUT_LIMITS.bellyMax),
    /** What the run picked up, one row per slot it fills; already part of `bag` when the client keeps one bag. */
    loot: RunLoadoutSchema,
    /** The run bag as it was suspended, one row per slot. */
    bag: RunLoadoutSchema,
    /** The acquisition run grant's `runKey`, when the run had one: links the record to its entry. */
    runKey: z.uuid().optional(),
    /** The client's stamp of the suspend (ISO 8601). Its own clock; the server keeps its receipt beside it. */
    suspendedAt: z.iso.datetime(),
    detail: z
        .unknown()
        .refine(fitsInBytes(RUN_LOADOUT_LIMITS.detailBytes), {
            error: `detail over ${RUN_LOADOUT_LIMITS.detailBytes} bytes`,
        })
        .optional(),
});
export type SuspendedRunState = z.infer<typeof SuspendedRunStateSchema>;

/**
 * A stored suspended run, as `GET /pmd/save` returns it for its slot
 * (`SaveResponse.suspendedRun`): the state as sent, plus the server's receipt.
 */
export const SuspendedRunRecordSchema = SuspendedRunStateSchema.extend({
    slot: SaveSlotIdSchema,
    /** Server receipt of the save that carried it. */
    storedAt: z.iso.datetime(),
});
export type SuspendedRunRecord = z.infer<typeof SuspendedRunRecordSchema>;

/**
 * `DELETE /pmd/save/suspended-run?slot=`: the slot whose suspended run ended
 * or was abandoned, and whether a record was there to clear. Clearing an
 * absent one is not an error.
 */
export const ClearSuspendedRunResponseSchema = z.object({
    slot: SaveSlotIdSchema,
    cleared: z.boolean(),
});
export type ClearSuspendedRunResponse = z.infer<typeof ClearSuspendedRunResponseSchema>;
