import { z } from 'zod';
import { canonicalHash } from './canonical-json';
import {
    PmdRosterEntrySchema,
    SaveAccountIdSchema,
    SaveClampSchema,
    SaveRevisionSchema,
    SaveRosterRowsSchema,
} from './save-schema';
import { SaveSlotIdSchema } from './save-slots';

/**
 * The roster as server rows (pmd-online `docs/design/96-roster-rows.md`,
 * written as doc 94 and approved by the owner on 2026-12-21; #7237), shared
 * verbatim by the client and api-time.
 *
 * Every roster entry, sealed or not, is a row on the server keyed by account,
 * save slot, generation and id. The device sends only the entries that
 * changed (`POST /pmd/roster/changes`, `RosterChangesRequestSchema`) and reads
 * rows in pages ordered by a server sequence number (`GET /pmd/roster`,
 * `RosterPageSchema`). The save's own side of it, the PUT's marker and the
 * answer's field saying the server keeps rows, is `save-schema.ts`
 * (`PutSaveRequest.rosterRows`, `SaveResponse.rosterRows`).
 *
 * - **Generation** is the slot's `slotRevision`. Ordinary play never moves it;
 *   an admin write or a slot reset does, and the new generation's rows are a
 *   new roster. Both routes are sent the generation the device holds and
 *   refuse any other with 409 `SAVE_ERRORS.superseded` (doc 96 §4.3).
 * - **`seq`** is drawn from one server sequence on every write of a row
 *   (insert, change, tombstone, revival), under the save row's lock, so
 *   within one account its order is the order of commit. A pull reads rows
 *   with `seq` above the one it last saw.
 * - **The conflict rule** (doc 96 §4.1, the owner's option S): per Pokémon,
 *   the server's row wins. A change carries `baseHash`, the hash of the entry
 *   as the device last had it from the server (`rosterEntryHash`); when that
 *   is not the row's current hash the change is not applied, and the answer
 *   carries the server's row for the device to adopt. Two devices that
 *   changed different Pokémon both keep their changes. A `baseHash` that
 *   differs from the row only by the gender it had before
 *   `POST /pmd/registry/{id}/gender` is still the row's.
 * - **The whole entry is the unit of change**: no field patches.
 * - **A delete is a tombstone row**, kept for good in the slot's current
 *   generation (`ROSTER_ROWS.tombstoneWindowDays` is null).
 */

/**
 * The numbers the routes hold to (doc 96 §1, from production on 2026-12-20:
 * the median change between snapshots ~35 minutes apart is 3 entries, p99
 * 30, max 209; an active slot's roster is p99 ~455, 1,000 at the cap).
 */
export const ROSTER_ROWS = {
    /**
     * Changes in one `POST /pmd/roster/changes`. Covers the p99 change three
     * times; the largest change seen takes three batches. Over it, 413
     * `ROSTER_ROW_ERRORS.tooLarge` and nothing written.
     */
    maxBatch: 100,
    /**
     * Ceiling on that request's body, in bytes: a full batch of the worst
     * honest entries, with their ids and hashes, is ~107 KB
     * (`test/roster-rows.spec.ts` measures it and keeps 2x headroom). Over
     * it, 413 as over `maxBatch`.
     */
    maxBatchBytes: 256 * 1024,
    /**
     * Rows in one `GET /pmd/roster` page, its default and its maximum
     * (`PAGE_LIMIT_MAX`, `paging.ts`): a p99 slot is ~5 pages, one at the cap
     * is 10.
     */
    maxPage: 100,
    /**
     * How long a tombstone of the slot's current generation is kept: null,
     * for good. Production gives no safe window (a second device 16 days
     * behind, an account back after 161 days), and a tombstone is one small
     * row. Nothing raises a slot's `floorSeq` today; it and the 410
     * `ROSTER_ROW_ERRORS.sinceTooOld` exist so a sweep can prune later
     * without a new protocol. Superseded generations' rows are swept after
     * the snapshot retention (doc 96 §8.3); a device holding one is refused
     * `save.superseded` before it could miss them.
     */
    tombstoneWindowDays: null,
} as const;

/**
 * Keyed codes the roster routes answer with (the `SAVE_ERRORS` convention).
 * `save.superseded` and `save.accountMismatch` are the save's own
 * (`SAVE_ERRORS`), as the routes refuse for the same reasons a PUT does.
 */
export const ROSTER_ROW_ERRORS = {
    /**
     * 413 (`POST /pmd/roster/changes`): over `ROSTER_ROWS.maxBatch` changes or
     * `ROSTER_ROWS.maxBatchBytes`. Nothing written; the client sends smaller
     * batches.
     */
    tooLarge: 'roster.tooLarge',
    /**
     * 410 (`GET /pmd/roster`): `since` is below the slot's `floorSeq`, so
     * tombstones it would need are gone. The client reads from 0 into an
     * emptied collection. Nothing answers it today (no floor is raised).
     */
    sinceTooOld: 'roster.sinceTooOld',
    /**
     * A refused change: a sealed Pokémon's species or identity does not match
     * its register row (a re-skin). The answer carries the server's row, and
     * the device puts the Pokémon back. Today the same refuses a whole save.
     */
    speciesMismatch: 'roster.speciesMismatch',
    /**
     * A refused change: this account's register row is held by brobot or
     * Minecraft (today's `awayInBrobot` / `awayInMinecraft`). The answer
     * carries the tombstone; the device drops the entry.
     */
    away: 'roster.away',
    /**
     * A refused change: the id is another account's register row, or one
     * another slot of this account holds live (today's strip). The answer
     * carries a tombstone; the device drops the entry.
     */
    foreign: 'roster.foreign',
    /**
     * A refused change: an upsert of a tombstoned id that may not come back
     * (any unsealed id, and a register id the register does not hold active
     * on this account's roster). The answer carries the tombstone; the
     * device drops the entry.
     */
    deleted: 'roster.deleted',
    /**
     * A refused change: an insert that would take the slot's live rows past
     * `REGISTER_CONFIG.rosterCap`. No tombstone and no row: the Pokémon
     * stays on the device, is not backed up, and the device says so; its
     * next change pushes it again. Changes to existing rows and deletes are
     * never refused for the cap.
     */
    cap: 'roster.cap',
} as const;

/** Why a change was refused: the per-change codes of `ROSTER_ROW_ERRORS`. */
export const ROSTER_ROW_REFUSALS = [
    ROSTER_ROW_ERRORS.speciesMismatch,
    ROSTER_ROW_ERRORS.away,
    ROSTER_ROW_ERRORS.foreign,
    ROSTER_ROW_ERRORS.deleted,
    ROSTER_ROW_ERRORS.cap,
] as const;
export const RosterRowRefusalSchema = z.enum(ROSTER_ROW_REFUSALS);
export type RosterRowRefusal = z.infer<typeof RosterRowRefusalSchema>;

/**
 * Why a row is a tombstone (doc 96 §2.1, `deleted_reason`):
 *
 * - `client`: a device deleted it (a push's `delete`).
 * - `adopted`: a device re-keyed an unsealed entry to the register id minted
 *   for it; the new id is its own row (doc 96 §4.4).
 * - `put`: an old client's whole `PUT` no longer listed it.
 * - `released`, `vault`, `listing`, `parcel`, `gift`, `brobot`, `minecraft`:
 *   a server route took its register row off the roster (doc 96 §3.4).
 * - `foreign`: the id was another account's, or another slot's.
 * - `admin`: an admin write.
 */
export const ROSTER_TOMBSTONE_REASONS = [
    'client',
    'adopted',
    'put',
    'released',
    'vault',
    'listing',
    'parcel',
    'gift',
    'brobot',
    'minecraft',
    'foreign',
    'admin',
] as const;
export const RosterTombstoneReasonSchema = z.enum(ROSTER_TOMBSTONE_REASONS);
export type RosterTombstoneReason = z.infer<typeof RosterTombstoneReasonSchema>;

/**
 * A row's id: the roster entry's id, a client uuid or, once sealed, a
 * register uuid. 64, the local `pmdRoster` schema's `id.maxLength`, which the
 * server's column matches.
 */
export const RosterRowIdSchema = z.string().min(1).max(64);

/**
 * A row's sequence number (`SaveRosterRows.seq`): server-assigned, one
 * sequence for every row, in commit order within an account; 0 is "before
 * every row".
 */
export const RosterSeqSchema = SaveRosterRowsSchema.shape.seq;

/**
 * The hash of a roster entry (`rosterEntryHash`): SHA-256 of its canonical
 * JSON, as lowercase hex.
 */
export const RosterEntryHashSchema = z.string().regex(/^[0-9a-f]{64}$/);

/**
 * The hash a change's `baseHash` names and the server compares with the row's
 * own (`entry_hash`): SHA-256 of the entry's canonical JSON (`canonicalHash`,
 * the function the register's `mirrorHash` already uses). Hash the entry as
 * the server answered it (a pulled row's `entry`, a change's answer), not a
 * local copy with fields the wire does not carry, or it never matches.
 */
export function rosterEntryHash(entry: z.infer<typeof PmdRosterEntrySchema>): Promise<string> {
    return canonicalHash(entry);
}

/**
 * One row, as a pull reads it and a change's answer carries it.
 *
 * `entry` null is a tombstone, and `deletedReason` says why (present only on
 * a tombstone). A tombstone keeps the Pokémon's last entry on the server for
 * an operator, but the wire leaves it out: a device has nothing to do with
 * a deleted Pokémon but drop it.
 */
export const RosterRowSchema = z.object({
    id: RosterRowIdSchema,
    slot: SaveSlotIdSchema,
    generation: SaveRevisionSchema,
    seq: RosterSeqSchema,
    entry: PmdRosterEntrySchema.nullable(),
    deletedReason: RosterTombstoneReasonSchema.optional(),
});
export type RosterRow = z.infer<typeof RosterRowSchema>;

/**
 * An upsert: the entry, whole, as the device now holds it. `entry.id` is
 * `id`. `baseHash` is the hash of the entry as the device last had it from
 * the server (`rosterEntryHash`), or null when the device believes the
 * Pokémon is new to the server.
 */
export const RosterRowUpsertSchema = z.object({
    op: z.literal('upsert'),
    id: RosterRowIdSchema,
    baseHash: RosterEntryHashSchema.nullable(),
    entry: PmdRosterEntrySchema,
});
export type RosterRowUpsert = z.infer<typeof RosterRowUpsertSchema>;

/**
 * A delete: the Pokémon left this device's roster. `baseHash` as on an
 * upsert. `reason` is `adopted` for the delete half of re-keying an unsealed
 * entry to its minted register id (written, and so pushed, before the
 * upsert of the new id, so the cap never counts the Pokémon twice); absent
 * is `client`. A delete of a sealed Pokémon is a local removal only:
 * releasing it in the register stays `POST /pmd/registry/{id}/release`.
 */
export const RosterRowDeleteSchema = z.object({
    op: z.literal('delete'),
    id: RosterRowIdSchema,
    baseHash: RosterEntryHashSchema.nullable(),
    reason: z.enum(['client', 'adopted']).optional(),
});
export type RosterRowDelete = z.infer<typeof RosterRowDeleteSchema>;

/** One change in a push: an upsert or a delete of one Pokémon. */
export const RosterRowChangeSchema = z.discriminatedUnion('op', [RosterRowUpsertSchema, RosterRowDeleteSchema]);
export type RosterRowChange = z.infer<typeof RosterRowChangeSchema>;

/**
 * `POST /pmd/roster/changes`: one batch of changes to one slot's roster.
 *
 * - `generation`: the slot's generation the device holds. Any other is
 *   refused 409 `SAVE_ERRORS.superseded`.
 * - `expectedAccountId`: the account the device believes it pushes for. Not
 *   the session's, refused 409 `SAVE_ERRORS.accountMismatch` before anything
 *   is read, as on a reset.
 * - `changes`: 1 to `ROSTER_ROWS.maxBatch`, applied in order in one
 *   transaction. Each id at most once, and an upsert's `entry.id` is its
 *   `id`; either broken is a 400 (a broken client, not a game state).
 */
export const RosterChangesRequestSchema = z
    .object({
        slot: SaveSlotIdSchema,
        generation: SaveRevisionSchema,
        expectedAccountId: SaveAccountIdSchema,
        changes: z.array(RosterRowChangeSchema).min(1).max(ROSTER_ROWS.maxBatch),
    })
    .superRefine((request, context) => {
        const seen = new Set<string>();
        request.changes.forEach((change, index) => {
            if (seen.has(change.id))
                context.addIssue({ code: 'custom', path: ['changes', index, 'id'], message: `${change.id} is changed twice in one batch` });
            seen.add(change.id);
            if (change.op === 'upsert' && change.entry.id !== change.id)
                context.addIssue({ code: 'custom', path: ['changes', index, 'entry', 'id'], message: 'An upsert\'s entry.id must be its id' });
        });
    });
export type RosterChangesRequest = z.infer<typeof RosterChangesRequestSchema>;

/**
 * Accepted and written: the row is now the change, at `seq`. The device
 * records the entry it sent as the server's.
 */
export const RosterChangeAppliedSchema = z.object({
    id: RosterRowIdSchema,
    outcome: z.literal('applied'),
    seq: RosterSeqSchema,
});

/**
 * Nothing written: the row already holds what the change carries (a retried
 * batch whose first try landed, the same change from two devices, a delete
 * of a tombstone). The row's `seq`. This is how a retry is idempotent,
 * by content, with no batch id.
 */
export const RosterChangeUnchangedSchema = z.object({
    id: RosterRowIdSchema,
    outcome: z.literal('unchanged'),
    seq: RosterSeqSchema,
});

/**
 * Accepted, but stored otherwise than sent: impossible values clamped
 * (`clamps`, paths within the entry), a seal taken off (a Pokémon
 * withdrawn from the Post Vault), or the register's gender put back (the
 * device still had the earlier one). `row` is what was stored, and the device
 * MUST adopt it, or its next change carries the same values again.
 */
export const RosterChangeAdjustedSchema = z.object({
    id: RosterRowIdSchema,
    outcome: z.literal('adjusted'),
    row: RosterRowSchema,
    clamps: z.array(SaveClampSchema).optional(),
});

/**
 * Not applied: `baseHash` is not the row's current hash, so another device
 * changed this Pokémon first. Per Pokémon the server's row wins (doc 96
 * §4.1): `row` is the server's row, or its tombstone, and the device adopts
 * it. The losing change is kept in the slot's `superseded` snapshot for an
 * operator; nothing a device sends is dropped without a copy.
 */
export const RosterChangeConflictSchema = z.object({
    id: RosterRowIdSchema,
    outcome: z.literal('conflict'),
    row: RosterRowSchema,
});

/**
 * Not applied, by a rule (`ROSTER_ROW_REFUSALS`). `row` is the server's row
 * (`roster.speciesMismatch`: put the Pokémon back) or a tombstone
 * (`roster.away`, `roster.foreign`, `roster.deleted`: drop the entry), and
 * absent for `roster.cap`, where the Pokémon stays on the device unbacked.
 */
export const RosterChangeRefusedSchema = z.object({
    id: RosterRowIdSchema,
    outcome: z.literal('refused'),
    code: RosterRowRefusalSchema,
    row: RosterRowSchema.optional(),
});

/** What became of one change, in the batch's order. One refused change does not refuse the batch. */
export const RosterChangeResultSchema = z.discriminatedUnion('outcome', [
    RosterChangeAppliedSchema,
    RosterChangeUnchangedSchema,
    RosterChangeAdjustedSchema,
    RosterChangeConflictSchema,
    RosterChangeRefusedSchema,
]);
export type RosterChangeResult = z.infer<typeof RosterChangeResultSchema>;

/**
 * `POST /pmd/roster/changes`'s answer: one result per change, in the
 * request's order, and the slot's generation and highest `seq` after the
 * batch. Nothing else on the save moves: no snapshot, no history, no scan and
 * no save revision (those stay on `PUT /pmd/save`).
 */
export const RosterChangesResponseSchema = z.object({
    slot: SaveSlotIdSchema,
    generation: SaveRevisionSchema,
    seq: RosterSeqSchema,
    results: z.array(RosterChangeResultSchema).max(ROSTER_ROWS.maxBatch),
});
export type RosterChangesResponse = z.infer<typeof RosterChangesResponseSchema>;

/**
 * `GET /pmd/roster`'s answer: one page of the slot's rows in `seq` order.
 *
 * - `rows`: at most the query's `limit`, each with `seq` above its `since`.
 *   A full read (`since` 0) leaves tombstones out (an empty device has
 *   nothing to delete); any other includes them.
 * - `nextSince`: the highest `seq` the page read, tombstones a full read
 *   skipped included, or `since` itself when it read none. The next page's
 *   `since`, and the device's checkpoint.
 * - `hasMore`: whether to read again from `nextSince`.
 * - `floorSeq`: the tombstone horizon, the lowest `since` the slot still
 *   answers (0 today: nothing raises it). Below it, 410
 *   `ROSTER_ROW_ERRORS.sinceTooOld`.
 * - `accountId`: the session's account, whose rows these are. A device
 *   discards a page for any other account (`SaveResponse.accountId`'s rule).
 */
export const RosterPageSchema = z.object({
    slot: SaveSlotIdSchema,
    generation: SaveRevisionSchema,
    accountId: SaveAccountIdSchema,
    rows: z.array(RosterRowSchema).max(ROSTER_ROWS.maxPage),
    nextSince: RosterSeqSchema,
    hasMore: z.boolean(),
    floorSeq: RosterSeqSchema,
});
export type RosterPage = z.infer<typeof RosterPageSchema>;
