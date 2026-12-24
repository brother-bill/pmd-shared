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
        The SOS board: the SOSes the caller can claim, at most 50. Those
        nobody has rescued yet come first, then rescued ones whose reward is
        still on offer (no completion has been paid it), then those a paid
        completion has taken it from (\`rewardClaimed\`), each newest first.
        Claims are per rescuer and several rescuers can hold one SOS at once,
        so an SOS others have claimed is still listed, and \`status\` is
        \`open\` on every row: an SOS stays on the board while it can be
        claimed, including after its first rescue, until \`closesAt\`.

        The caller's own SOS never appears on it (someone else has to do the
        rescuing; claiming one's own is refused too), nor an SOS the caller
        holds a live claim on or has rescued (those are on
        \`GET /pmd/rescues/mine\`), nor one they dropped and are barred from,
        nor a \`friendsOnly\` SOS whose poster is not the caller's friend.
        Lapsed jobs and claims are settled before the read: a job past its
        48-hour lifetime is expired; a claim whose rescuer has not set out
        lapses 20 minutes after it was taken, and a started one at the
        claim's 6-hour cap.

        Every row carries \`rewardClaimed\`, \`rescuedAt\`, \`closesAt\`
        and \`rescuersOnTheWay\`: the number of live claims on that SOS
        (taken, not lapsed, dropped or completed). Since the board never
        lists an SOS the caller holds a live claim on or has rescued, it
        always counts other rescuers. It is a count only, never their names,
        pseudonyms or ids; an older server omits it, meaning 0.

        \`fromGuildmate\` is on every row too: whether the SOS was posted by
        a member of the caller's own guild. It changes neither the order here
        nor what a rescue pays; a client that wants those first sorts by it.
        An older server omits it, meaning false.

        \`claimedByName\` is null and \`postedByMe\`, \`releasableAt\` and
        \`rewardWon\` absent on every row; no row carries an account id or
        name.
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
        The rescue jobs the caller posted, holds a live claim on or has
        rescued, newest first, at most the newest 50 (the cap trims only
        finished history: a live job is at most 48 hours old). Lapsed jobs
        and claims among them are settled before the read. Each row is the
        caller's own view of the job, and \`postedByMe\` says which: true for
        the caller's own SOS, false for a rescue they claimed.

        On a rescue the caller claimed, \`status\` is \`claimed\` while
        their claim is live and \`rescued\` once they have completed it.
        Claims are per rescuer, so \`startedAt\` and \`claimExpiresAt\` are
        the caller's own: when they set out (null until then), and their
        claim's current deadline (the start-by time before set-out, the
        6-hour cap after). \`rewardClaimed\` is false while they are on
        their way if they set out before the first rescue landed, even once
        another rescuer has been paid: their own completion can still win the
        reward. Once completed, \`rewardWon\` says whether it did (absent from
        an older server, meaning won).

        On the caller's own SOS, \`status\` stays \`open\` until the first
        rescue, then \`rescued\`; later completions never change it.
        \`rescuersOnTheWay\` counts the live claims on it, and
        \`claimedByName\` is the pseudonym (never an account name) of the
        first rescuer, the one a thank-you goes to, whether or not they were
        paid the reward; null until the first rescue. \`releasableAt\` is
        null: no single claimer holds a shared SOS (see
        \`POST /pmd/rescues/{id}/release\`).

        Every row carries \`rewardClaimed\`, \`rescuedAt\` and
        \`closesAt\`.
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
        Takes the caller's own claim on an open SOS. Claims are per rescuer:
        several rescuers can hold one SOS at once, a claim keeps no one else
        off it, and an SOS stays claimable after its first rescue until
        \`closesAt\` (\`rewardClaimed\` says a paid completion has taken the
        reward). The rescuer must set out
        (\`POST /pmd/rescues/{id}/start\`) within 20 minutes or their claim
        lapses; once started it lasts until the 6-hour cap.
        \`claimExpiresAt\` is the caller's current deadline.
        Settled under the job's row lock. A lapsed job or claim is settled
        first, and that is kept even when the claim is refused.

        Idempotent per rescuer: a replay answers the claim the caller already
        holds. Refused with 400 when the SOS can no longer be claimed
        (expired, cancelled, or past \`closesAt\`), the caller has already
        rescued it, it is the caller's own SOS, or (\`claim-barred\`) the
        caller dropped it and is barred from it; and with 403 when its
        dungeon is beyond the caller's synced unlocks (the save's highest
        unlocked dungeon). A \`friendsOnly\` SOS whose poster is not the
        caller's friend answers 404, as a missing job does.
    `,
    params: jobParams,
    responses: {
        201: { description: 'The job as the caller sees it: `claimed`, by their own claim', body: RescueJobSchema },
        400: { description: '`id` is not an integer, the SOS can no longer be claimed, the caller has rescued it, it is the caller\'s own, or `claim-barred`: the caller dropped it', body: PmdErrorResponse },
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
        Completes the caller's own live claim: their view of the job becomes
        \`rescued\`. Several rescuers can complete one SOS. The first
        completion, paid or not, stamps \`rescuedAt\` and moves the poster's
        view to \`rescued\`, and the thank-you is that rescuer's alone.

        Several completions of one SOS can win the reward
        (\`rewardWon: true\`, with the posting-time \`rewardItemId\` if there
        is one): the first rescue, and that of everyone who had set out
        (\`startedAt\`) before it landed, each within their own caps. The
        caps are the pair's (\`rpWon\`: how often this poster and rescuer
        have completed each other's SOSes in the last day and week) and 5
        rescue credits a day for the rescuer. A completion that wins credits
        the rescuer's vault, once: a replay never does. \`postCredit\` says
        how much, or why none (absent from an older server).

        A completion past a cap still succeeds, with \`rewardWon: false\` and
        \`rewardItemId\` null, and leaves the reward on offer: the next
        completion within its caps wins it, whenever its rescuer set out. The
        first completion paid sets \`rewardClaimed\`, and from then on a
        rescuer who set out after the first rescue completes with
        \`rewardWon: false\` and \`rewardItemId\` null too.

        Idempotent per rescuer: a replay on a job they already rescued
        answers it, with the same \`rewardWon\`.

        Refused with 400, keyed: \`rescue-withdrawn\` when the poster
        cancelled the job; \`claim-expired\` when the caller holds no live
        claim on it (never claimed, dropped, or lapsed: claim it first);
        \`rescue-too-soon\` when the claim is under a minute old (the claim
        stays, so the same rescuer can complete it later). A lapsed job or
        claim is settled first, and that is kept even when the completion is
        refused.
    `,
    params: jobParams,
    responses: {
        201: { description: 'The job, rescued by the caller; `rewardWon` says whether this completion won the reward', body: RescueJobSchema },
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
        cancelled and drops every claim on it, under the same row lock
        completion takes. A job in any other status is answered as it is, unchanged.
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
        The caller has entered the SOS dungeon on their own claim. Claims are
        per rescuer, so this stamps the caller's \`startedAt\` once, which
        moves their \`claimExpiresAt\` from the start-by time to the claim's
        6-hour cap, and leaves other rescuers' claims alone. Idempotent: a
        replay answers the job unchanged, keeping the first \`startedAt\`.

        Refused with 400, keyed: \`rescue-withdrawn\` when the poster
        cancelled the job; \`claim-expired\` when the caller holds no live
        claim on it (never claimed, dropped, lapsed, or already completed).
        A lapsed job or claim is settled first, and that is kept even when
        the start is refused.
    `,
    params: jobParams,
    responses: {
        201: { description: 'The job as the caller sees it, their claim started', body: RescueJobSchema },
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
        The rescuer gives up their own claim, with no penalty. Claims are per
        rescuer: other rescuers' claims are untouched, and the SOS stays on
        the board for everyone else while it can be claimed. The caller is
        barred from claiming it again (\`claim-barred\`) and no longer shown
        it on the board.

        Refused with 400 \`claim-expired\` when the caller holds no live
        claim on it (never claimed, lapsed, completed, or the job ended). A
        lapsed job or claim is settled first, and that is kept even when the
        drop is refused.
    `,
    params: jobParams,
    responses: {
        201: { description: 'The job, the caller\'s claim dropped (`open` while it can still be claimed)', body: RescueJobSchema },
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
        Kept for older clients. Claims are per rescuer and several rescuers
        can hold one SOS at once, so no single claimer holds it and there is
        no one to release: the poster's call answers the job unchanged, as
        the poster sees it. An older server, where one claimer held an
        SOS, dropped that claim here, allowed before the claimer set out or
        once 60 minutes had passed since \`startedAt\`.

        Refused with 403 \`not-your-job\` for anyone but the poster. 409
        \`release-too-soon\` comes only from an older server (the claimer set
        out under 60 minutes ago; nothing changed).
    `,
    params: jobParams,
    responses: {
        201: { description: 'The job, unchanged: no single claimer holds it', body: RescueJobSchema },
        400: badId,
        ...signedIn,
        403: { description: '`not-your-job`: only the poster can release a claimer', body: PmdErrorResponse },
        404: jobNotFound,
        409: { description: '`release-too-soon`, from an older server only: its claimer set out under 60 minutes ago; nothing changed', body: PmdErrorResponse },
        ...throttled('rescue-write'),
    },
});

export const pmdListPendingRescueThanks = defineRoute({
    operationId: 'pmdListPendingRescueThanks',
    method: 'get',
    path: '/pmd/rescues/thanks/pending',
    tags: ['PmdRescue'],
    security: session,
    summary: 'Uncollected thank-yous for SOSes I was first to rescue, oldest first',
    description: doc`
        The thank-yous sent for SOSes the caller was first to rescue and has
        not collected yet, oldest first, at most 100. A thank-you goes to the
        first rescuer only, whether or not they were paid the reward, never
        to a later one. The sender appears only as a pseudonym
        (\`fromName\`). A row the server cannot read is left out rather than
        hiding the rest of the queue. Collect each with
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
    summary: 'Collect a thank-you sent for an SOS I was first to rescue (idempotent)',
    description: doc`
        Marks a thank-you collected and answers it. The server keeps the
        ledger only: the gift is the client's to deliver, and nothing is
        written to a vault or wallet. Anyone but the rescuer it was sent to
        (the SOS's first rescuer, paid the reward or not) gets 404, whether
        or not the thank-you exists, so a stranger learns neither the gift
        nor whether it exists. A replay returns the same thank-you
        without collecting it twice.
    `,
    params: z.object({
        id: intParam().meta({ description: 'The thank-you\'s id (`RescueThanks.id`), not the job\'s.' }),
    }),
    responses: {
        201: { description: 'The thank-you, collected', body: RescueThanksSchema },
        400: badId,
        ...signedIn,
        404: { description: 'No such thank-you for an SOS the caller was first to rescue', body: PmdErrorResponse },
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
        Sends the one thank-you a rescued job may carry, to its first
        rescuer, whether or not they were paid the reward (never anyone the
        request names, and never a later rescuer: several may complete a
        shared SOS and be paid for it, but the thank-you is the first
        rescuer's alone). The server keeps the ledger only: it cannot verify
        the sender owned the gift, writes nothing to a vault or wallet, and
        leaves the debit to the client. The rescuer sees the sender only as a pseudonym.

        Checked under the job's row lock, in this order: only the poster may
        send (403 \`not-your-job\`); the job must have been rescued at least
        once (400 \`not-rescued\`); it must not already carry a thank-you (409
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
