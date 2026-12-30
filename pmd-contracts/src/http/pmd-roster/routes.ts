/**
 * The roster as server rows (pmd-online `docs/design/96-roster-rows.md`,
 * #7237): `GET /pmd/roster` reads one slot's rows a page at a time, and
 * `POST /pmd/roster/changes` pushes the entries a device changed. Both are
 * the save's (tag `PmdSave`): the roster is part of the save, not of the
 * register. The schemas are core's `roster-rows.ts`.
 *
 * A client calls them only while its last save answer carried
 * `SaveResponse.rosterRows`: a server that keeps no rows does not serve them.
 */
import { defineRoute, doc, intParam } from '@singularity/http-contract';
import {
    REGISTER_CONFIG,
    ROSTER_ROWS,
    RosterChangesRequestSchema,
    RosterChangesResponseSchema,
    RosterPageSchema,
    SAVE_SLOT_IDS,
} from '../../core';
import { z } from 'zod';
import { PmdErrorResponse, session, signedIn, throttled } from '../pmd-common/schemas';

const slot = z.enum(SAVE_SLOT_IDS.map(String) as [string, ...string[]]);

export const pmdGetRoster = defineRoute({
    operationId: 'pmdGetRoster',
    method: 'get',
    path: '/pmd/roster',
    tags: ['PmdSave'],
    security: session,
    summary: 'One page of a save slot\'s roster rows, in sequence order',
    description: doc`
        The rows of \`slot\` in \`generation\` whose \`seq\` is above
        \`since\`, in \`seq\` order, at most \`limit\`. \`since\` 0 is a full
        read and leaves tombstones out; any other \`since\` includes them, so
        a device learns of every delete since it last read. The answer's
        \`nextSince\` is the next page's \`since\` and the device's
        checkpoint; \`hasMore\` says whether to read again. A slot at the
        roster cap is ${REGISTER_CONFIG.rosterCap / ROSTER_ROWS.maxPage} full
        pages. \`accountId\` is the session's account: a device discards a
        page for any other.

        The first read of a slot that has no rows yet makes them from its
        stored save, in the read's transaction. Nothing else is written.

        Refused with 409 \`save.superseded\` when \`generation\` is not the
        slot's (an admin write or a reset replaced it): the body carries the
        slot's \`generation\`, and the device adopts the save through
        \`GET /pmd/save\`. Refused with 410 \`roster.sinceTooOld\` when
        \`since\` is below the slot's \`floorSeq\`: the device reads from 0
        into an emptied roster (nothing raises a floor today).
    `,
    query: z.object({
        slot: slot.meta({ description: 'The save slot whose rows to read.' }),
        generation: intParam(z.int().min(0)).meta({ description: doc`
            The slot's generation the device holds (\`SaveResponse.rosterRows.generation\`).
            Any other is refused 409 \`save.superseded\`.
        ` }),
        since: intParam(z.int().min(0)).default(0).meta({ description: doc`
            Read rows with \`seq\` above this: the previous page's
            \`nextSince\`. Absent or 0 is a full read, without tombstones.
        ` }),
        limit: intParam(z.int().min(1).max(ROSTER_ROWS.maxPage)).default(ROSTER_ROWS.maxPage).meta({
            description: `Rows per page, at most ${ROSTER_ROWS.maxPage} (the default).`,
        }),
    }),
    responses: {
        200: { description: 'The page, and where to read from next', body: RosterPageSchema },
        400: { description: 'A query value out of bounds, or `slot` not a save slot', body: PmdErrorResponse },
        ...signedIn,
        409: { description: doc`
            Nothing read: \`save.superseded\`, with the slot's \`generation\`
            beside \`code\` and \`message\`
        `, body: PmdErrorResponse },
        410: { description: '`since` is below the slot\'s `floorSeq` (`roster.sinceTooOld`): read again from 0', body: PmdErrorResponse },
        ...throttled('roster-read'),
    },
});

export const pmdPushRosterChanges = defineRoute({
    operationId: 'pmdPushRosterChanges',
    method: 'post',
    path: '/pmd/roster/changes',
    tags: ['PmdSave'],
    security: session,
    summary: 'Push a batch of roster changes (upserts and deletes) to one save slot',
    description: doc`
        Applies \`changes\` to the rows of \`slot\` in \`generation\`, in
        order, in one transaction, and answers what became of each one, in
        the request's order. One refused change does not refuse the batch.

        Per Pokémon, the server's row wins: a change whose \`baseHash\` is
        not the row's current hash (\`rosterEntryHash\`) is not applied, and
        its result is \`conflict\` with the server's row, which the device
        adopts; the losing change is kept in the slot's \`superseded\`
        snapshot. A change the row already holds is \`unchanged\`, so a
        retried batch writes nothing twice. A sealed Pokémon is checked
        against its register row as a PUT checks it; impossible values are
        clamped (\`clampRosterEntry\`), a gender from before
        \`POST /pmd/registry/{id}/gender\` becomes the register's, and the
        result is \`adjusted\`, whose \`row\` the device MUST adopt. \`refused\` names its
        \`ROSTER_ROW_ERRORS\` code; an insert past
        \`REGISTER_CONFIG.rosterCap\` is \`roster.cap\`, and the Pokémon stays
        on the device. A delete of a sealed Pokémon is a local removal only:
        releasing it stays \`POST /pmd/registry/{id}/release\`.

        Nothing else on the save moves: no snapshot, no history, no scan and
        no save revision.

        Refused with 409 \`save.accountMismatch\`, before anything is read,
        when \`expectedAccountId\` is not the session's account. Refused with
        409 \`save.superseded\` when \`generation\` is not the slot's: the body
        carries the slot's \`generation\`. Refused with 413
        \`roster.tooLarge\` over ${ROSTER_ROWS.maxBatch} changes
        (\`ROSTER_ROWS.maxBatch\`) or ${ROSTER_ROWS.maxBatchBytes / 1024} KiB
        (\`ROSTER_ROWS.maxBatchBytes\`). Nothing is written by any of them. A
        malformed entry, an id changed twice, or an upsert whose
        \`entry.id\` is not its \`id\` is a 400 for the whole batch.
    `,
    body: RosterChangesRequestSchema,
    responses: {
        200: { description: 'What became of each change, and the slot\'s generation and highest `seq` after the batch', body: RosterChangesResponseSchema },
        400: { description: 'Not a valid batch: a malformed entry, an id twice, or an upsert whose `entry.id` is not its `id`', body: PmdErrorResponse },
        ...signedIn,
        409: { description: doc`
            Nothing written: \`save.accountMismatch\`, or \`save.superseded\`
            with the slot's \`generation\` beside \`code\` and \`message\`
        `, body: PmdErrorResponse },
        413: { description: `Over ${ROSTER_ROWS.maxBatch} changes or ${ROSTER_ROWS.maxBatchBytes / 1024} KiB (\`roster.tooLarge\`): nothing written`, body: PmdErrorResponse },
        ...throttled('roster-write'),
    },
});

export const pmdRosterRoutes = [pmdGetRoster, pmdPushRosterChanges] as const;
