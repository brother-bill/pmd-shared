/**
 * Rescue jobs and thank-yous (api-time `PmdController`): every
 * `/pmd/rescues*` route.
 */
import { defineRoute, doc, intParam } from '@singularity/http-contract';
import {
    PendingRescueThanksResponseSchema,
    PostRescueRequestSchema,
    RescueJobSchema,
    RescueJobsListResponseSchema,
    RescueThanksReceiptResponseSchema,
    RescueThanksReceiptSchema,
    RescueThanksSchema,
    SendRescueThanksRequestSchema,
} from '../../core';
import { z } from 'zod';
import { PmdErrorResponse, session, signedIn, throttled } from '../pmd-common/schemas';

/** `:id` of a rescue job (Nest's `ParseIntPipe`). */
const jobParams = z.object({
    id: intParam().meta({ description: 'The rescue job\'s id.' }),
});

const badId = { description: '`id` is not an integer', body: PmdErrorResponse } as const;
const jobNotFound = { description: 'No rescue job has this id', body: PmdErrorResponse } as const;

export const pmdListOpenRescues = defineRoute({
    operationId: 'pmdListOpenRescues',
    method: 'get',
    path: '/pmd/rescues',
    tags: ['PmdRescue'],
    security: session,
    summary: 'Open rescue jobs posted by other players',
    description: doc`
        The SOS board: open rescue jobs, newest first, at most 50. The
        caller's own SOS never appears on it (someone else has to do the
        rescuing; claiming one's own is refused too), nor an SOS the caller is
        barred from as its last claimer, nor a \`friendsOnly\` SOS whose
        poster is not the caller's friend. Lapsed jobs and claims
        are settled before the read: a job past its 48-hour lifetime is
        expired; a claim whose rescuer has not set out reopens 20 minutes
        after it was taken, and a started one at the claim's 6-hour cap. \`claimedByName\` is null and
        \`postedByMe\` and \`releasableAt\` absent on every row; no row
        carries an account id or name.
    `,
    responses: {
        200: { description: 'The open jobs', body: RescueJobsListResponseSchema },
        ...signedIn,
    },
});

export const pmdListMyRescues = defineRoute({
    operationId: 'pmdListMyRescues',
    method: 'get',
    path: '/pmd/rescues/mine',
    tags: ['PmdRescue'],
    security: session,
    summary: 'Rescue jobs I posted or claimed',
    description: doc`
        The rescue jobs the caller posted or holds the claim on, in any
        status, newest first, at most the newest 50 (the cap trims only
        finished history: a live job is at most 48 hours old). Lapsed jobs
        and claims among them are settled before the read. The only route
        that fills \`claimedByName\` (the claimer's pseudonym, never an
        account name), \`postedByMe\` (true for the caller's own SOS, false
        for a rescue they claimed) and \`releasableAt\` (on the caller's own
        SOS only: when they may release its claimer, see
        \`POST /pmd/rescues/{id}/release\`). \`startedAt\` is when the
        claimer set out, null until then; \`claimExpiresAt\` is the claim's
        current deadline (the start-by time before set-out, the 6-hour cap
        after).
    `,
    responses: {
        200: { description: 'The caller\'s jobs', body: RescueJobsListResponseSchema },
        ...signedIn,
    },
});

export const pmdPostRescue = defineRoute({
    operationId: 'pmdPostRescue',
    method: 'post',
    path: '/pmd/rescues',
    tags: ['PmdRescue'],
    security: session,
    summary: 'Post a rescue job for a collapsed run',
    description: doc`
        Posts an SOS for a fallen run: its dungeon, floor and seed, so the
        rescuer replays the same dungeon. A job lives 48 hours.

        Idempotent per live distress call: while the caller has a job open or
        claimed for the same \`dungeonId\`, \`floor\` and \`seed\`, a repost
        (a retry, a double tap, a replayed queue, concurrent or not) answers
        that job instead of posting a second one. Once the call is rescued,
        expired or cancelled, the same collapse again is a new call.

        A new job is capped: refused 409 \`rescue-post-limit\` when the caller
        already has 3 calls open or claimed, or has posted 10 in the last 24
        hours (cancelled and reposted calls count). A replay is answered
        before either is counted.

        \`friendsOnly: true\` posts it to the caller's friends only: the board
        shows it to them alone, and only a friend may claim it. A replay
        answers the live job as it was posted, whatever its \`friendsOnly\`.
    `,
    body: PostRescueRequestSchema,
    responses: {
        201: { description: 'The posted job, or the live one it repeats', body: RescueJobSchema },
        400: { description: 'Not a valid rescue job', body: PmdErrorResponse },
        ...signedIn,
        409: { description: '`rescue-post-limit`: too many calls open, or posted in the last 24 hours; nothing posted', body: PmdErrorResponse },
        ...throttled('rescue-post'),
    },
});

export const pmdClaimRescue = defineRoute({
    operationId: 'pmdClaimRescue',
    method: 'post',
    path: '/pmd/rescues/{id}/claim',
    tags: ['PmdRescue'],
    security: session,
    summary: 'Claim an open rescue job',
    description: doc`
        Takes the claim on an open SOS. The rescuer must set out
        (\`POST /pmd/rescues/{id}/start\`) within 20 minutes or the claim
        reopens; once started it lasts until the 6-hour cap.
        \`claimExpiresAt\` is the current deadline.
        Settled under the job's row lock, so of two rescuers claiming at once
        exactly one holds it. A lapsed job or claim is settled first (expired,
        or reopened), and that is kept even when the claim is refused.

        Idempotent for the holder: a replay answers the claim they already
        hold. Refused with 400 when the job is not open (for anyone but its
        holder), is the caller's own SOS, or (\`claim-barred\`) the caller is
        this SOS's barred last claimer; and with 403 when its dungeon is
        beyond the caller's synced unlocks (the save's highest unlocked
        dungeon). A \`friendsOnly\` SOS whose poster is not the caller's
        friend answers 404, as a missing job does.
    `,
    params: jobParams,
    responses: {
        201: { description: 'The job, claimed by the caller', body: RescueJobSchema },
        400: { description: '`id` is not an integer, the job is not open, it is the caller\'s own, or `claim-barred`: the caller is its last claimer', body: PmdErrorResponse },
        ...signedIn,
        403: { description: 'The job\'s dungeon is beyond the caller\'s synced unlocks', body: PmdErrorResponse },
        404: { description: 'No rescue job has this id, or it is friends-only and its poster is not the caller\'s friend', body: PmdErrorResponse },
        ...throttled('rescue-write'),
    },
});

export const pmdCompleteRescue = defineRoute({
    operationId: 'pmdCompleteRescue',
    method: 'post',
    path: '/pmd/rescues/{id}/complete',
    tags: ['PmdRescue'],
    security: session,
    summary: 'Complete a rescue you claimed',
    description: doc`
        Marks the job rescued. Only a claimed job whose live claim is the
        caller's completes; the fresh completion, and never a replay, credits
        the rescuer's vault (at most 5 rescue credits a day; past that
        the rescue still completes and mints nothing). Idempotent for the
        rescuer: a replay on a job they already rescued answers it.

        Refused with 400, keyed: \`rescue-withdrawn\` when the poster
        cancelled the job; \`claim-expired\` when the job is not claimed, the
        claim is another player's, or it has lapsed (an open, unclaimed job
        is refused too: claim it first); \`rescue-too-soon\` when the claim is
        under a minute old (the job stays claimed, so the same rescuer can
        complete it later). A lapsed job or claim is settled first, and that
        is kept even when the completion is refused.
    `,
    params: jobParams,
    responses: {
        201: { description: 'The job, rescued', body: RescueJobSchema },
        400: { description: '`id` is not an integer, or refused: `rescue-withdrawn`, `claim-expired` or `rescue-too-soon`', body: PmdErrorResponse },
        ...signedIn,
        404: jobNotFound,
        ...throttled('rescue-write'),
    },
});

export const pmdCancelRescue = defineRoute({
    operationId: 'pmdCancelRescue',
    method: 'post',
    path: '/pmd/rescues/{id}/cancel',
    tags: ['PmdRescue'],
    security: session,
    summary: 'Cancel a rescue you posted (gave up waiting)',
    description: doc`
        The poster withdraws their SOS: an open or claimed job becomes
        cancelled and drops its claim, under the same row lock completion
        takes. A job in any other status is answered as it is, unchanged.
        Refused with 403 \`not-your-job\` for anyone but the poster.
    `,
    params: jobParams,
    responses: {
        201: { description: 'The job, cancelled (or unchanged when it had already ended)', body: RescueJobSchema },
        400: badId,
        ...signedIn,
        403: { description: '`not-your-job`: only the poster can cancel a rescue', body: PmdErrorResponse },
        404: jobNotFound,
        ...throttled('rescue-write'),
    },
});

export const pmdStartRescue = defineRoute({
    operationId: 'pmdStartRescue',
    method: 'post',
    path: '/pmd/rescues/{id}/start',
    tags: ['PmdRescue'],
    security: session,
    summary: 'Set out on a rescue you claimed (entered its dungeon)',
    description: doc`
        The claimer has entered the SOS dungeon. Stamps \`startedAt\` once,
        which moves \`claimExpiresAt\` from the start-by time to the claim's
        6-hour cap. Idempotent: a replay answers the job unchanged, keeping
        the first \`startedAt\`.

        Refused with 400, keyed: \`rescue-withdrawn\` when the poster
        cancelled the job; \`claim-expired\` when the job is not the caller's
        live claim (unclaimed, another player's, or lapsed). A lapsed job or
        claim is settled first, and that is kept even when the start is
        refused.
    `,
    params: jobParams,
    responses: {
        201: { description: 'The job, started by the caller', body: RescueJobSchema },
        400: { description: '`id` is not an integer, or refused: `rescue-withdrawn` or `claim-expired`', body: PmdErrorResponse },
        ...signedIn,
        404: jobNotFound,
        ...throttled('rescue-write'),
    },
});

export const pmdDropRescue = defineRoute({
    operationId: 'pmdDropRescue',
    method: 'post',
    path: '/pmd/rescues/{id}/drop',
    tags: ['PmdRescue'],
    security: session,
    summary: 'Give up a rescue you claimed',
    description: doc`
        The rescuer gives up: the claim is dropped and the job goes back on
        the board as open, with no penalty. The caller
        becomes the SOS's last claimer, barred from claiming it again
        (\`claim-barred\`) and no longer shown it on the board.

        Refused with 400 \`claim-expired\` when the job is not the caller's
        live claim (unclaimed, another player's, lapsed or ended). A lapsed
        job or claim is settled first, and that is kept even when the drop is
        refused.
    `,
    params: jobParams,
    responses: {
        201: { description: 'The job, open again', body: RescueJobSchema },
        400: { description: '`id` is not an integer, or refused: `claim-expired`', body: PmdErrorResponse },
        ...signedIn,
        404: jobNotFound,
        ...throttled('rescue-write'),
    },
});

export const pmdReleaseRescue = defineRoute({
    operationId: 'pmdReleaseRescue',
    method: 'post',
    path: '/pmd/rescues/{id}/release',
    tags: ['PmdRescue'],
    security: session,
    summary: 'Release the player who claimed my SOS',
    description: doc`
        The poster frees their SOS from its claimer, with no collapse
        penalty: the claim is dropped and the job goes back on the board as
        open. Allowed any time before the claimer sets out; after that, only
        once 60 minutes have passed since \`startedAt\` (\`releasableAt\` on
        \`GET /pmd/rescues/mine\`). A job that is not claimed is answered as
        it is, unchanged.

        Refused with 403 \`not-your-job\` for anyone but the poster, and 409
        \`release-too-soon\` when the claimer set out under 60 minutes ago
        (nothing changes).
    `,
    params: jobParams,
    responses: {
        201: { description: 'The job, open again (or unchanged when it was not claimed)', body: RescueJobSchema },
        400: badId,
        ...signedIn,
        403: { description: '`not-your-job`: only the poster can release a claimer', body: PmdErrorResponse },
        404: jobNotFound,
        409: { description: '`release-too-soon`: the claimer set out under 60 minutes ago; nothing changed', body: PmdErrorResponse },
        ...throttled('rescue-write'),
    },
});

export const pmdListPendingRescueThanks = defineRoute({
    operationId: 'pmdListPendingRescueThanks',
    method: 'get',
    path: '/pmd/rescues/thanks/pending',
    tags: ['PmdRescue'],
    security: session,
    summary: 'Uncollected thank-yous for rescues I completed, oldest first',
    description: doc`
        The thank-yous sent for rescues the caller actually completed and has
        not collected yet, oldest first, at most 100. The sender appears only
        as a pseudonym (\`fromName\`). A row the server cannot read is left
        out rather than hiding the rest of the queue. Collect each with
        \`POST /pmd/rescues/thanks/{id}/collect\`.
    `,
    responses: {
        200: { description: 'The uncollected thank-yous', body: PendingRescueThanksResponseSchema },
        ...signedIn,
    },
});

export const pmdCollectRescueThanks = defineRoute({
    operationId: 'pmdCollectRescueThanks',
    method: 'post',
    path: '/pmd/rescues/thanks/{id}/collect',
    tags: ['PmdRescue'],
    security: session,
    summary: 'Collect a thank-you sent for a rescue I completed (idempotent)',
    description: doc`
        Marks a thank-you collected and answers it. The server keeps the
        ledger only: the gift is the client's to deliver, and nothing is
        written to a vault or wallet. Anyone but the job's rescuer gets 404,
        whether or not the thank-you exists, so a stranger learns neither the
        gift nor whether it exists. A replay returns the same thank-you
        without collecting it twice.
    `,
    params: z.object({
        id: intParam().meta({ description: 'The thank-you\'s id (`RescueThanks.id`), not the job\'s.' }),
    }),
    responses: {
        201: { description: 'The thank-you, collected', body: RescueThanksSchema },
        400: badId,
        ...signedIn,
        404: { description: 'No such thank-you for a rescue the caller completed', body: PmdErrorResponse },
    },
});

export const pmdGetRescueThanksReceipt = defineRoute({
    operationId: 'pmdGetRescueThanksReceipt',
    method: 'get',
    path: '/pmd/rescues/{id}/thanks',
    tags: ['PmdRescue'],
    security: session,
    summary: 'The sender\'s receipt for a rescue\'s thank-you (poster only)',
    description: doc`
        The receipt for the thank-you the caller sent for their rescued job:
        how a sender whose \`POST /pmd/rescues/{id}/thanks\` answer was lost
        recovers it, matching its own \`requestId\`. \`receipt\` is null until a
        thank-you has been sent. Poster only, because the receipt carries the
        sender's \`requestId\`, which no recipient or public response does:
        refused with 403 \`not-your-job\` for anyone else.
    `,
    params: jobParams,
    responses: {
        200: { description: 'The receipt, or null when none was sent', body: RescueThanksReceiptResponseSchema },
        400: badId,
        ...signedIn,
        403: { description: '`not-your-job`: only the rescued player can read this receipt', body: PmdErrorResponse },
        404: jobNotFound,
    },
});

export const pmdSendRescueThanks = defineRoute({
    operationId: 'pmdSendRescueThanks',
    method: 'post',
    path: '/pmd/rescues/{id}/thanks',
    tags: ['PmdRescue'],
    security: session,
    summary: 'Thank the player who rescued my team with one item or Poké gift',
    description: doc`
        Sends the one thank-you a rescued job may carry, to the job's
        rescuer (never anyone the request names). The server keeps the
        ledger only: it cannot verify the sender owned the gift, writes
        nothing to a vault or wallet, and leaves the debit to the client.
        The rescuer sees the sender only as a pseudonym.

        Checked under the job's row lock, in this order: only the poster may
        send (403 \`not-your-job\`); the job must have been rescued (400
        \`not-rescued\`); it must not already carry a thank-you (409
        \`already-thanked\`); and the gift must be an item from the rescue
        gift catalog or a whole Poké amount from 1 to
        \`RESCUE_THANKS_POKE_CAP\` (1000) (400 \`bad-gift\`). Two sends, the
        same one retried or two different gifts, leave one thank-you and
        answer the loser \`already-thanked\`; a sender whose answer was lost
        recovers it from \`GET /pmd/rescues/{id}/thanks\`.
    `,
    params: jobParams,
    body: SendRescueThanksRequestSchema,
    responses: {
        201: { description: 'The sender\'s receipt', body: RescueThanksReceiptSchema },
        400: { description: '`id` is not an integer, the body is not a valid thank-you, or refused: `not-rescued` or `bad-gift`', body: PmdErrorResponse },
        ...signedIn,
        403: { description: '`not-your-job`: only the rescued player can thank their rescuer', body: PmdErrorResponse },
        404: jobNotFound,
        409: { description: doc`
            \`already-thanked\`: the rescue already carries a thank-you;
            recover a lost answer from \`GET /pmd/rescues/{id}/thanks\`
        `, body: PmdErrorResponse },
    },
});

export const pmdRescueRoutes = [
    pmdListOpenRescues,
    pmdListMyRescues,
    pmdPostRescue,
    pmdClaimRescue,
    pmdCompleteRescue,
    pmdCancelRescue,
    pmdStartRescue,
    pmdDropRescue,
    pmdReleaseRescue,
    pmdListPendingRescueThanks,
    pmdCollectRescueThanks,
    pmdGetRescueThanksReceipt,
    pmdSendRescueThanks,
] as const;
