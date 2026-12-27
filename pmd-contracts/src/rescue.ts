import { z } from 'zod';
import { MISSION_MAX_TARGET_FLOOR, PostCreditSchema } from './mission';

/** Recommended maximum Poké thank-you; shared by client and API. */
export const RESCUE_LIMITS = Object.freeze({ thanksPokeCap: 1_000 });
export const RESCUE_THANKS_POKE_CAP = RESCUE_LIMITS.thanksPokeCap;

/**
 * Player rescues: an SOS a fallen team posts so another player can finish the
 * floor for them (`/pmd/rescues`). The seed and floor are the fallen run's, so
 * the rescuer replays the same dungeon.
 */
/**
 * A job's status as the caller sees it. Several rescuers can hold one SOS at
 * once, each with their own claim: a rescuer's row is `claimed` while their
 * claim is live and `rescued` once they have completed it; on the board it is
 * `open` while the SOS can be claimed, including after the first rescue until
 * `closesAt`. The poster's row is `open` until the first rescue, then
 * `rescued`; later completions never change it.
 */
export const RescueJobStatusSchema = z.enum(['open', 'claimed', 'rescued', 'expired', 'cancelled']);

export const RescueJobSchema = z.object({
    id: z.number().int(),
    dungeonId: z.string(),
    dungeonIndex: z.number().int(),
    floor: z.number().int(),
    seed: z.string(),
    teamName: z.string(),
    leaderSpecies: z.string(),
    /** @deprecated Kept for old clients; already-posted jobs still pay this item. */
    rewardItemId: z.string().nullable().optional(),
    status: RescueJobStatusSchema,
    claimedAt: z.string().nullable().optional(),
    /** When the claimer set out (entered the SOS dungeon); null or absent until then. */
    startedAt: z.string().nullable().optional(),
    /**
     * The claim's current deadline, server-supplied so clients need not know
     * the durations: before the rescuer sets out, the time they must start
     * by (the claim reopens after it); once they have, the claim's 6-hour cap.
     */
    claimExpiresAt: z.string().nullable().optional(),
    /**
     * When the poster may release the claimer (POST /pmd/rescues/:id/release).
     * Filled only on the poster's own rows in GET /pmd/rescues/mine; omitted
     * from all other responses.
     */
    releasableAt: z.string().nullable().optional(),
    /** Claimer's pseudonym, never an account name; filled only on GET /pmd/rescues/mine. */
    claimedByName: z.string().nullable().optional(),
    /**
     * Private ownership hint, only on authenticated GET /pmd/rescues/mine.
     * True for the caller's own SOS, false for a rescue they claimed.
     * Omitted from all other responses; older servers may omit it on mine.
     * Contains no account identifiers or names.
     */
    postedByMe: z.boolean().optional(),
    /**
     * Posted friends-only: the board shows it only to the poster's friends,
     * and only a friend may claim it. Absent from older servers, meaning false.
     */
    friendsOnly: z.boolean().optional(),
    /**
     * Shared SOS: a completion that was paid has taken the stranded player's
     * offered reward, so a rescuer who sets out now wins none. A completion
     * past a cap takes it from nobody, so a rescued SOS can still read false.
     * It also reads false to a rescuer still on their way who set out before
     * the first rescue landed: their own completion can still win it. Filled
     * on every answer that carries a job. Absent from older servers, meaning
     * false.
     */
    rewardClaimed: z.boolean().optional(),
    /**
     * Shared SOS: whether this completion won the reward. It can be true for
     * several completions of one SOS: the first rescue and everyone who set
     * out before it landed, each within their own caps (the pair's, see
     * `rpWon`, and the rescuer's daily rescue credits). A completion past a
     * cap answers false and leaves the reward on offer. A rescuer who set out
     * after the first rescue wins it only while it is still on offer
     * (`rewardClaimed` false), and answers false once it is taken. A false
     * completion still succeeds, with a null `rewardItemId`. Filled on the
     * POST /pmd/rescues/:id/complete answer and on a rescuer's completed rows
     * in GET /pmd/rescues/mine. Absent there means won: an older server lets
     * only one rescuer complete.
     */
    rewardWon: z.boolean().optional(),
    /**
     * Whether this completion earned the rescue points (#6390). False when
     * the server withheld them: the poster and the rescuer, in either
     * direction, already completed each other's SOSes up to the pair's cap
     * for the day or the week. The completion still succeeded and the poster
     * is rescued; the rescuer is paid no rank points, and the server mints
     * no Post credit for it. Filled on the POST /pmd/rescues/:id/complete
     * answer only (a replay answers the same). Absent means earned: an older
     * server caps nothing.
     */
    rpWon: z.boolean().optional(),
    /**
     * What this completion paid into the rescuer's Post Vault, or why it paid
     * nothing. Filled on the POST /pmd/rescues/:id/complete answer only;
     * absent from older servers, where `rewardWon` and `rpWon` are all a
     * client can say.
     */
    postCredit: PostCreditSchema.optional(),
    /**
     * Shared SOS: when the first rescue happened; null or absent until then.
     * Filled on board rows, on the caller's rows in GET /pmd/rescues/mine and
     * on the POST /pmd/rescues/:id/complete answer; absent from older servers.
     */
    rescuedAt: z.string().nullable().optional(),
    /**
     * Shared SOS: when the SOS leaves the board, server-supplied so clients
     * need not know the window. Filled on board rows and on the
     * caller's rows in GET /pmd/rescues/mine; absent from older servers.
     */
    closesAt: z.string().nullable().optional(),
    /**
     * Shared SOS: how many rescuers hold a live claim on it (taken, not
     * lapsed, dropped or completed). A count only: never their names,
     * pseudonyms or ids. Filled on every board row (GET /pmd/rescues), where
     * it counts other rescuers (the board never lists an SOS the caller holds
     * a live claim on or has rescued), and on the poster's own row in
     * GET /pmd/rescues/mine (`postedByMe: true`). Absent from older servers,
     * meaning 0.
     */
    rescuersOnTheWay: z.number().int().nonnegative().optional(),
    /**
     * Whether the SOS was posted by a member of the caller's own guild, so the
     * board can list it first and say so. Worked out for the asking account
     * only. Filled on every board row (GET /pmd/rescues): false for a caller
     * with no guild. Omitted from all other responses; absent from older
     * servers, meaning false.
     */
    fromGuildmate: z.boolean().optional(),
    createdAt: z.string(),
});
export type RescueJob = z.infer<typeof RescueJobSchema>;

/** POST /pmd/rescues. */
export const PostRescueRequestSchema = z.object({
    dungeonId: z.string().max(64),
    dungeonIndex: z.number().int().min(1).max(104),
    /** The floor the team fell on, as deep as a mission can target (#7017; it stopped at 6 when dungeons had five floors). */
    floor: z.number().int().min(1).max(MISSION_MAX_TARGET_FLOOR),
    seed: z.string().max(64),
    teamName: z.string().max(80),
    leaderSpecies: z.string().max(40),
    /** @deprecated Kept for old clients; already-posted jobs still pay this item. */
    rewardItemId: z.string().max(64).optional(),
    /**
     * Post to friends only: only the poster's friends see it on the board or
     * may claim it. Absent means false, an SOS any player may answer.
     */
    friendsOnly: z.boolean().optional(),
});
export type PostRescueRequest = z.infer<typeof PostRescueRequestSchema>;

/** GET /pmd/rescues and GET /pmd/rescues/mine. */
export const RescueJobsListResponseSchema = z.object({
    jobs: z.array(RescueJobSchema),
});

/** A thank-you chosen after the rescue, rather than attached when posting.
 * This is the backwards-compatible wire shape. Validate item membership with
 * isRescueGiftItemId, not the market whitelist (which excludes crafting goods).
 */
export const RescueThanksGiftSchema = z.discriminatedUnion('kind', [
    z.strictObject({ kind: z.literal('item'), itemId: z.string().min(1).max(64) }),
    z.strictObject({ kind: z.literal('poke'), amount: z.number().int().min(1) }),
]);
export type RescueThanksGift = z.infer<typeof RescueThanksGiftSchema>;

/** POST /pmd/rescues/:id/thanks. */
export const SendRescueThanksRequestSchema = z.object({
    gift: RescueThanksGiftSchema,
    /** Persist before HTTP and reuse on recovery; absent for legacy clients. */
    requestId: z.uuid().optional(),
});
export type SendRescueThanksRequest = z.infer<typeof SendRescueThanksRequestSchema>;

export const RescueThanksSchema = z.object({
    id: z.number().int(),
    jobId: z.number().int(),
    /** Sender's pseudonym, never an account name. */
    fromName: z.string(),
    teamName: z.string(),
    gift: RescueThanksGiftSchema,
    createdAt: z.string(),
});
export type RescueThanks = z.infer<typeof RescueThanksSchema>;

/** GET /pmd/rescues/thanks/pending; collect with POST /pmd/rescues/thanks/:id/collect. */
export const PendingRescueThanksResponseSchema = z.object({
    thanks: z.array(RescueThanksSchema),
});
export type PendingRescueThanksResponse = z.infer<typeof PendingRescueThanksResponseSchema>;

export const RESCUE_ERROR_CODES = [
    'rescue-withdrawn',
    'claim-expired',
    'not-your-job',
    'not-rescued',
    'already-thanked',
    'bad-gift',
    'release-too-soon',
    'claim-barred',
] as const;

/** Sender-only durable proof, returned only after authenticating the SOS poster.
 * A null requestId identifies an old send and cannot authorize a new local debit.
 * Neither this receipt nor its nonce belongs in recipient or public responses.
 */
export const RescueThanksReceiptSchema = z.strictObject({
    jobId: z.number().int().positive(),
    thanksId: z.number().int().positive(),
    requestId: z.uuid().nullable(),
    gift: RescueThanksGiftSchema,
});
export type RescueThanksReceipt = z.infer<typeof RescueThanksReceiptSchema>;

/** Authenticated GET /pmd/rescues/:id/thanks; API must enforce poster ownership. */
export const RescueThanksReceiptResponseSchema = z.object({
    receipt: RescueThanksReceiptSchema.nullable(),
});
export type RescueThanksReceiptResponse = z.infer<typeof RescueThanksReceiptResponseSchema>;

/**
 * The journal's bounds. It lives in the save, so every string in it is
 * bounded as the save's are (`SAVE_LIMITS` in save-schema.ts, which imports
 * this file and so cannot be imported here): a row id at `idMax` (128), a
 * name at `nameMax` (64; a pseudonym is at most 27), a team name at
 * `teamNameMax` (80, what `PostRescueRequestSchema` accepts).
 */
const JOURNAL_LIMITS = { idMax: 128, nameMax: 64, teamNameMax: 80 } as const;

const journalCommon = {
    jobId: z.number().int().positive(),
    gift: RescueThanksGiftSchema,
    createdAt: z.iso.datetime(),
    updatedAt: z.iso.datetime(),
};

/** Exact owned stack saved before a one-item debit. Any other quantity fails closed. */
const itemDebitSchema = z.strictObject({
    bagRowId: z.string().min(1).max(JOURNAL_LIMITS.idMax),
    beforeQty: z.number().int().nonnegative(),
    afterQty: z.number().int().nonnegative(),
}).refine(row => row.beforeQty === row.afterQty + 1, 'An item gift debits exactly one item');

const itemDeliverySchema = z.strictObject({
    grantId: z.string().min(1).max(JOURNAL_LIMITS.idMax),
    destination: z.enum(['bag', 'storage']),
    rowId: z.string().min(1).max(JOURNAL_LIMITS.idMax),
    beforeQty: z.number().int().nonnegative(),
    afterQty: z.number().int().nonnegative(),
}).refine(row => row.afterQty === row.beforeQty + 1, 'An item gift delivers exactly one item');

/** Durable frontend recovery state. Unknown/newer fields or phases fail closed.
 * A settled receipt (a send at `debited`, a receive at `collected`) may be
 * dropped once `RESCUE_THANKS_KEEP_DAYS` have passed since its `updatedAt`
 * (`settledThanksPastKeep`), as the server then refuses a second take of it;
 * an unfinished one is never dropped. The profile owns this journal, while
 * PendingGrantStore implements item placement. Goods and applied state must be
 * checkpointed together before collect. These receipts do not provide a global
 * lease between distinct devices with independently active profiles.
 */
export const RescueThanksJournalEntrySchema = z.discriminatedUnion('direction', [
    z.strictObject({
        ...journalCommon,
        direction: z.literal('send'),
        requestId: z.uuid(),
        thanksId: z.number().int().positive().nullable(),
        phase: z.enum(['intent', 'accepted', 'debiting', 'debited']),
        itemDebit: itemDebitSchema.optional(),
    }),
    z.strictObject({
        ...journalCommon,
        direction: z.literal('receive'),
        thanksId: z.number().int().positive(),
        fromName: z.string().max(JOURNAL_LIMITS.nameMax),
        teamName: z.string().max(JOURNAL_LIMITS.teamNameMax),
        phase: z.enum(['queued', 'delivering', 'applied', 'collected']),
        itemDelivery: itemDeliverySchema.optional(),
    }),
]).superRefine((entry, ctx) => {
    if (entry.direction === 'send') {
        if ((entry.phase === 'intent') !== (entry.thanksId === null)) {
            ctx.addIssue({ code: 'custom', message: 'Only an intent has no accepted thanks ID' });
        }
        if (entry.itemDebit && entry.gift.kind !== 'item') {
            ctx.addIssue({ code: 'custom', message: 'Poké cannot carry an item debit' });
        }
        if (entry.gift.kind === 'item' && ['debiting', 'debited'].includes(entry.phase) && !entry.itemDebit) {
            ctx.addIssue({ code: 'custom', message: 'An item debit requires its exact stack receipt' });
        }
    } else {
        if (entry.itemDelivery && (entry.gift.kind !== 'item' ||
            entry.itemDelivery.grantId !== `rescue-thanks:${entry.thanksId}`)) {
            ctx.addIssue({ code: 'custom', message: 'Item delivery must match this thank-you grant' });
        }
        if (entry.gift.kind === 'item' && entry.phase !== 'queued' && !entry.itemDelivery) {
            ctx.addIssue({ code: 'custom', message: 'Item delivery requires its retained stack receipt' });
        }
    }
});
export type RescueThanksJournalEntry = z.infer<typeof RescueThanksJournalEntrySchema>;

/**
 * Namespaced independently of vault integer receipt IDs. Settled entries may
 * be pruned after the keep window (`settledThanksPastKeep`); unfinished ones
 * never are.
 */
export const RescueThanksJournalSchema = z.record(z.string(), RescueThanksJournalEntrySchema)
    .superRefine((journal, ctx) => {
        for (const [key, entry] of Object.entries(journal)) {
            const expected = entry.direction === 'send'
                ? `send:${entry.jobId}:${entry.requestId}` : `receive:${entry.thanksId}`;
            if (key !== expected) ctx.addIssue({ code: 'custom', path: [key], message: 'Receipt key does not match its entry' });
        }
    });
export type RescueThanksJournal = z.infer<typeof RescueThanksJournalSchema>;

/**
 * Days a settled thank-you receipt stays in the journal after its last
 * update, as pmd-online keeps a claimed board rescue
 * (`CLAIMED_RESCUE_KEEP_DAYS`).
 */
export const RESCUE_THANKS_KEEP_DAYS = 7;

const DAY_MS = 24 * 60 * 60 * 1000;

/**
 * The journal keys of settled receipts last updated more than `keepDays`
 * before `nowMs`: what the client may drop to keep the journal bounded.
 *
 * Settled means the server refuses a second take, so the receipt no longer
 * guards anything:
 * - **send at `debited`**: a job carries one thank-you, checked under its row
 *   lock, so a second `POST /pmd/rescues/{id}/thanks` gets 409
 *   `already-thanked`; and the client debits only on its own `requestId`,
 *   which a dropped receipt no longer holds.
 * - **receive at `collected`**: a collected thank-you never comes back from
 *   `GET /pmd/rescues/thanks/pending`, and `POST
 *   /pmd/rescues/thanks/{id}/collect` is idempotent.
 *
 * Every other phase is unfinished work (an intent not yet accepted, a debit
 * or a delivery in flight, goods applied but not collected) and is never
 * listed, however old. Nothing is listed for a non-finite `nowMs`, nor an
 * entry whose `updatedAt` does not parse.
 */
export function settledThanksPastKeep(
    journal: RescueThanksJournal,
    nowMs: number,
    keepDays: number = RESCUE_THANKS_KEEP_DAYS,
): string[] {
    if (!Number.isFinite(nowMs)) return [];
    const oldest = nowMs - keepDays * DAY_MS;
    return Object.entries(journal)
        .filter(([, entry]) => {
            const settled = entry.direction === 'send'
                ? entry.phase === 'debited' : entry.phase === 'collected';
            if (!settled) return false;
            const at = Date.parse(entry.updatedAt);
            return Number.isFinite(at) && at < oldest;
        })
        .map(([key]) => key);
}
