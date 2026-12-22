/**
 * PMD save sync and the unlock audit ledger (api-time `PmdController`):
 * `GET`/`PUT /pmd/save`, `POST /pmd/save/reset`, `POST /pmd/save/export`,
 * `DELETE /pmd/save/suspended-run` and `POST /pmd/unlocks`.
 */
import { defineRoute, doc } from '@singularity/http-contract';
import {
    ClearSuspendedRunResponseSchema,
    ExportSaveRequestSchema,
    PmdSignedSaveFileSchema,
    PutSaveRequestSchema,
    RecordUnlocksRequestSchema,
    RecordUnlocksResponseSchema,
    ResetSaveSlotRequestSchema,
    SAVE_SLOT_IDS,
    SaveResponseSchema,
} from '../../core';
import { z } from 'zod';
import { PmdErrorResponse, session, signedIn, throttled } from '../pmd-common/schemas';

const slot = z.enum(SAVE_SLOT_IDS.map(String) as [string, ...string[]]);

export const pmdGetSave = defineRoute({
    operationId: 'pmdGetSave',
    method: 'get',
    path: '/pmd/save',
    tags: ['PmdSave'],
    security: session,
    summary: 'Latest save snapshot for the signed-in player',
    description: doc`
        One slot's stored save. The answer carries \`accountId\`, the
        session's account, which owns the save: a client discards an
        answer for an account other than the one it asked for. A slot
        never stored reads as no save (\`savedAt\`, \`schemaVersion\` and
        \`blob\` null).

        A server that keeps the roster as rows says so in \`rosterRows\`
        (the slot's generation and highest row \`seq\`), and builds the
        blob's \`roster\` from the slot's rows, unless \`rows\` asks for it
        empty.
    `,
    query: z.object({
        slot: slot.optional().meta({ description: doc`
            Which save slot to read; absent is 1. The answer is that slot
            alone, and says which slot it is.
        ` }),
        rows: z.enum(['true', '1']).optional().meta({ description: doc`
            \`true\` (or \`1\`): the client reads the roster as rows
            (\`GET /pmd/roster\`), so a server that keeps rows answers the
            blob with \`roster\` empty. Absent, or from a server that keeps
            no rows (the answer has no \`rosterRows\`), \`roster\` is the
            slot's whole roster, as for every client before rows.
        ` }),
    }),
    responses: {
        200: { description: 'The slot\'s save, or nulls when it was never stored', body: SaveResponseSchema },
        400: { description: '`slot` is not a save slot', body: PmdErrorResponse },
        ...signedIn,
    },
});

export const pmdPutSave = defineRoute({
    operationId: 'pmdPutSave',
    method: 'put',
    path: '/pmd/save',
    tags: ['PmdSave'],
    security: session,
    summary: 'Store a save snapshot (client-authoritative blob)',
    description: doc`
        Stores the blob as the signed-in player's save; \`basedOnRevision\`
        and \`expectedAccountId\` are request metadata and are not stored.
        Every answer carries \`accountId\`, the session's account.

        Refused with 409 \`save.accountMismatch\`, before anything else,
        when \`expectedAccountId\` is set and is not the session's account:
        the shared cookies moved to another account while the push was
        built. Refused with 409 \`save.superseded\`, whatever \`fork\` says,
        when \`basedOnRevision\` (absent = 0) is below the stored
        \`slotRevision\` of the blob's slot: an admin has replaced the save, or
        the player reset that slot, and the body carries the slot's current
        save for the client to adopt. A reset of the other slot refuses
        nothing here. Refused with 409 \`save.sync.stale\` when the
        blob is stamped older than the stored save; the body then carries
        the stored \`savedAt\`, \`schemaVersion\` and \`blob\` so the client can
        offer the player a choice. \`?fork=true\` is that choice ("keep
        local") and overwrites regardless; the overwritten save is kept for
        recovery.

        A body over \`SAVE_LIMITS.maxBodyBytes\` (4 MiB) is refused 413
        \`save.tooLarge\` before it is parsed.

        Impossible values in a valid save (more of something than the game
        can give) are clamped (\`clampImpossibleSave\`), not refused: the
        clamped save is stored, and the answer carries \`adjusted.clamps\`
        (each value's path, what was pushed and what was stored) and the
        stored \`blob\`. When \`adjusted\` is present the client MUST adopt
        that \`blob\` in place of its local save, or its next push carries
        the same values again. A save that is not valid at all is still
        refused 400.

        \`rosterRows\` marks a client that keeps the roster as rows, and
        only one whose last answer carried \`rosterRows\` sends it:
        \`push\`, its changes go through \`POST /pmd/roster/changes\` and
        this \`roster\` is compared with the rows, never applied to them;
        \`held\`, \`roster\` is sent empty and ignored. Absent, a server
        that keeps rows turns \`roster\` into row changes behind the guards
        above, so a client from before rows keeps working.
    `,
    query: z.object({
        fork: z.enum(['true', '1']).optional().meta({ description: doc`
            \`true\` (or \`1\`) overwrites a newer stored save deliberately.
            Set by the restore prompt only.
        ` }),
    }),
    body: PutSaveRequestSchema,
    responses: {
        200: { description: doc`
            Stored. \`awayInBrobot\` and \`awayInMinecraft\` name roster
            entries the server dropped, and \`registeredToAnotherAccount\`
            counts those it dropped because another account holds their
            register row (absent when none); \`adjusted\` names values it
            clamped, and then \`blob\` is the save as stored, which the
            client adopts
        `, body: SaveResponseSchema },
        400: { description: 'Not a valid save, or `savedAt` is unreadable (`save.sync.unreadable-saved-at`)', body: PmdErrorResponse },
        ...signedIn,
        409: { description: doc`
            Nothing written: \`save.accountMismatch\` (no save in the body),
            \`save.superseded\` or \`save.sync.stale\` (the stored save's
            \`SaveResponse\` fields beside \`code\` and \`message\`)
        `, body: PmdErrorResponse },
        413: { description: 'Over 4 MiB (`SAVE_LIMITS.maxBodyBytes`): `save.tooLarge`, refused before parsing, nothing written', body: PmdErrorResponse },
    },
});

export const pmdResetSaveSlot = defineRoute({
    operationId: 'pmdResetSaveSlot',
    method: 'post',
    path: '/pmd/save/reset',
    tags: ['PmdSave'],
    security: session,
    summary: 'Reset one save slot (the player\'s own "Reset this save")',
    description: doc`
        Stores \`slot\` as no save, the shape a slot never stored reads as,
        so every device starts that slot over. The save it held goes into
        the row's history, where an admin restore can bring it back. The
        revision and the slot's \`slotRevision\` go up by one, so a device
        still holding the old save of that slot is refused
        \`save.superseded\` on its next push instead of storing it again.

        The other slot is not touched: its save, and its \`slotRevision\`, are
        exactly as they were, so a device playing it keeps pushing. Nor is
        anything outside the save: the guild register, the Post Vault,
        friends and plots, and the unlock ledger.

        Refused with 409 \`save.accountMismatch\`, before anything is read,
        when \`expectedAccountId\` is not the session's account (no save in
        the body). Refused with 409 \`save.superseded\` when
        \`basedOnRevision\` is below the slot's stored \`slotRevision\`: the
        slot was replaced since the client adopted it, and the body carries
        its current save. Nothing is written by either.
    `,
    body: ResetSaveSlotRequestSchema,
    responses: {
        200: { description: 'Reset: the slot\'s new state (nulls), at the new `revision` and `slotRevision`', body: SaveResponseSchema },
        400: { description: 'Not a valid reset: a missing field, or `slot` not a save slot', body: PmdErrorResponse },
        ...signedIn,
        409: { description: doc`
            Nothing written: \`save.accountMismatch\` (no save in the body) or
            \`save.superseded\` (the slot's \`SaveResponse\` fields beside
            \`code\` and \`message\`)
        `, body: PmdErrorResponse },
        ...throttled('save-reset'),
    },
});

export const pmdExportSave = defineRoute({
    operationId: 'pmdExportSave',
    method: 'post',
    path: '/pmd/save/export',
    tags: ['PmdSave'],
    security: session,
    summary: 'Sign one save slot into a pmd-online-save file',
    description: doc`
        The stored save of \`slot\`, as a \`pmd-online-save\` file the
        server has signed (parent #5690): the envelope, plus \`signed\` (the
        account, slot, revision, \`savedAt\` and hash of the save),
        \`keyId\` and \`signature\`, an Ed25519 signature over
        \`saveFileSigningBytes\`. The save is the slot exactly as stored,
        its parked slots left out, with its \`verifiedBase\` set to an
        \`export\` stamp of that very state. A signature, not encryption:
        anyone can read the file, and \`verifySaveFile\` says whether it is
        still what was signed. Nothing is written.

        Refused with 409 \`save.accountMismatch\`, before anything is read,
        when \`expectedAccountId\` is not the session's account. Refused
        with 404 when the slot was never stored (or was reset): there is no
        save to sign. Refused with 503 \`save.export.unavailable\` when
        this server holds no signing key; the client may still write an
        unsigned file from its own copy.
    `,
    body: ExportSaveRequestSchema,
    responses: {
        200: { description: 'The signed file', body: PmdSignedSaveFileSchema },
        400: { description: 'Not a valid export: a missing field, or `slot` not a save slot', body: PmdErrorResponse },
        ...signedIn,
        404: { description: 'The slot holds no save: never stored, or reset', body: PmdErrorResponse },
        409: { description: 'Nothing read: `save.accountMismatch`', body: PmdErrorResponse },
        ...throttled('save-export'),
        503: { description: 'No signing key on this server: `save.export.unavailable`', body: PmdErrorResponse },
    },
});

export const pmdClearSuspendedRun = defineRoute({
    operationId: 'pmdClearSuspendedRun',
    method: 'delete',
    path: '/pmd/save/suspended-run',
    tags: ['PmdSave'],
    security: session,
    summary: 'Forget the run a save slot suspended with Rest and leave',
    description: doc`
        The suspended run of \`slot\` (#6247), which a Rest and leave save
        stored (\`PutSaveRequest.suspendedRun\`) and every \`SaveResponse\`
        of the slot has served since, is deleted: the client calls this when
        that run ends (cleared, failed or walked out of) or the player
        abandons it. Idempotent: \`cleared\` is false when the slot held
        none. Nothing else is touched, the save included.
    `,
    query: z.object({
        slot: slot.optional().meta({ description: 'The save slot; absent is 1.' }),
    }),
    responses: {
        200: { description: 'Whether a suspended run was there to clear', body: ClearSuspendedRunResponseSchema },
        400: { description: '`slot` is not a save slot', body: PmdErrorResponse },
        ...signedIn,
        ...throttled('save-write'),
    },
});

export const pmdRecordUnlocks = defineRoute({
    operationId: 'pmdRecordUnlocks',
    method: 'post',
    path: '/pmd/unlocks',
    tags: ['PmdSave'],
    security: session,
    summary: 'Record a batch of progression unlocks (append-only audit ledger)',
    description: doc`
        One flush of the client's offline unlock queue. Idempotent per
        client-minted \`eventId\`: a retry through a dropped response records
        nothing twice. The response names every id now durably held, so the
        client can dequeue exactly those. Detection, not prevention: the
        route refuses nothing for what it records, and its answer never says
        whether anything was flagged.
    `,
    body: RecordUnlocksRequestSchema,
    responses: {
        201: { description: 'The ids now held', body: RecordUnlocksResponseSchema },
        400: { description: 'Not a valid batch (over the batch ceiling, or a malformed event)', body: PmdErrorResponse },
        ...signedIn,
        ...throttled('unlock-write'),
    },
});

export const pmdSaveRoutes = [
    pmdGetSave,
    pmdPutSave,
    pmdResetSaveSlot,
    pmdExportSave,
    pmdClearSuspendedRun,
    pmdRecordUnlocks,
] as const;
