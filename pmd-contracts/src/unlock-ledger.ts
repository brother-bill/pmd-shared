import { z } from 'zod';
import { RANK_TIER_RP, rankTierForRp } from './register';
import { RAID_FLOORS } from './raid-gen';
import { SaveSlotIdSchema } from './save-slots';

/**
 * The unlock audit ledger (owner, 2026-09-21: "It should be identifiable /
 * logged / can be discovered if someone unlocked something that wasn't
 * available to them at the time").
 *
 * ── What this is NOT ───────────────────────────────────────────────────────
 *
 * It is not validation. Nothing here refuses a request, docks a player or
 * gates play: bags, HP and inventories stay client-authoritative (doc 10
 * §2.1) and progression gates stay OFFLINE (doc 21 §6, OFF-1 — there is no
 * `{ kind: 'server' }` gate and there must never be one). The ledger is a
 * RECORD, and the check below writes a `flaggedReason` on a row. An operator
 * reads it. That is the whole loop, deliberately.
 *
 * ── Why the check reads the ledger and not the save ────────────────────────
 *
 * A save blob is whatever the client last pushed; it says what a player has
 * NOW and nothing about the order things arrived in. The interesting question
 * — "was this available to them at the time?" — is a question about history,
 * so the ledger answers it from its own prior rows. Each entry carries the
 * client's own `snapshot`: what it BELIEVED it had when it granted the
 * unlock. `checkUnlockLedger` compares that belief against what the ledger
 * actually recorded earlier, which is why a fabricated unlock has to fabricate
 * a whole plausible history rather than one field.
 *
 * ── The cold start ─────────────────────────────────────────────────────────
 *
 * Every save that predates this feature already holds unlocks nothing
 * recorded. Flagging all of them would be noise, and a ledger whose flags are
 * mostly noise is a ledger nobody reads. So the client's first flush emits a
 * `baseline` entry stating what the save already had, and the check seeds its
 * ground truth from the EARLIEST baseline. Everything before the baseline is
 * unverifiable and recorded as such; the ledger is credible from there
 * forward. A later baseline (a device swap, a reinstall) is checked like any
 * other entry — one that matches the recorded history passes, one that claims
 * progress the history cannot account for is flagged.
 *
 * ── Determinism ────────────────────────────────────────────────────────────
 *
 * `checkUnlockLedger` is pure and total: same rows in, same verdicts out, no
 * clock, no IO, no randomness. That is what lets the server re-run it over a
 * user's whole ledger on every ingest — which is also how a late-arriving
 * entry (the client was offline for a week) CLEARS a flag its absence caused,
 * rather than leaving a permanent accusation behind a queue that drained slow.
 */

// ── tuning ──────────────────────────────────────────────────────────────────

export const UNLOCK_LEDGER_CONFIG = {
    /** Events one flush may carry. The client batches; it never streams. */
    maxBatch: 100,
    /**
     * Ceiling on each id list inside a prerequisite snapshot. 104 dungeons
     * exist and story beats are in the dozens, so this is headroom rather
     * than a limit anyone meets — but it is the bound that stops a snapshot
     * from being an arbitrary-size upload on an append-only table.
     */
    maxSnapshotIds: 256,
    /**
     * How far ahead of the server's own clock a client's `occurredAt` may sit
     * before it is worth a look. Generous: phones are wrong by minutes all the
     * time, and the signal we want is the save stamped next March.
     */
    clockSkewToleranceMs: 6 * 60 * 60 * 1000,
} as const;

/**
 * Pit boss arenas land exactly on multiples of this floor count, and each one
 * holds the segment's SHINY legendary — the mode's prize (client
 * `pit-config.ts`). Here because the check has to answer "can floor 37 have
 * produced a shiny boss recruit?", and the answer is a number both halves must
 * agree on. The client imports it from here rather than keeping a second copy.
 */
export const PIT_BOSS_INTERVAL = 50;

/**
 * Every floor that is a multiple of this has a mini boss guarding its stairs,
 * except the trials (pmd-online doc 103 §2.1).
 */
export const PIT_MINI_BOSS_INTERVAL = 10;

/**
 * The shiny legendary of every trial on a multiple of this floor count is
 * registered; the other trials' are not (pmd-online doc 103 §4). A multiple of
 * `PIT_BOSS_INTERVAL`, so each of these floors is a trial.
 */
export const PIT_REGISTERED_PRIZE_INTERVAL = 100;

/*
 * The Pit's floor rules. Each one is the floor number divided, never a list
 * and never a deepest floor: the Pit has none (owner, 2026-12-24).
 */

function isPitMultiple(floor: number, interval: number): boolean {
    return Number.isSafeInteger(floor) && floor > 0 && floor % interval === 0;
}

/** Whether Pit floor `floor` is a trial, a boss arena with a shiny legendary: 50, 100, 150 ... */
export function isPitBossFloor(floor: number): boolean {
    return isPitMultiple(floor, PIT_BOSS_INTERVAL);
}

/** Whether a mini boss guards the stairs of Pit floor `floor`: 10, 20, 30, 40, 60 ... */
export function isPitMiniBossFloor(floor: number): boolean {
    return isPitMultiple(floor, PIT_MINI_BOSS_INTERVAL) && !isPitBossFloor(floor);
}

/** Whether the trial on Pit floor `floor` gives a registered prize: 100, 200, 300 ... */
export function isPitRegisteredPrizeFloor(floor: number): boolean {
    return isPitMultiple(floor, PIT_REGISTERED_PRIZE_INTERVAL);
}

// ── what counts as an unlock ────────────────────────────────────────────────

/**
 * The unlock set, read off the client's own grant paths rather than from the
 * design docs (each is named with the code that writes it):
 *
 *  - `baseline`       — the one-time cold-start statement (see the header).
 *  - `dungeon-clear`  — `ProgressionService.recordClear`, from the dungeon
 *                       scene's victory teardown.
 *  - `dungeon-unlock` — a dungeon id newly present in `evaluateUnlocks(...)
 *                       .dungeons`, folded in by `ProgressService.applyUnlocks`.
 *  - `region-open`    — the same, for `.regions` (doc 21 §2.2's arrival).
 *  - `rank-tier`      — a tier in `SaveService.awardRp`'s `crossed` (doc 04).
 *  - `story-beat`     — `StoryStateService.markBeat` (docs 13/15).
 *  - `recruit`        — `SaveService.addToRoster`, for the two acquisitions
 *                       that are PRIZES with a floor rule behind them: the
 *                       weekly raid legendary and the Pit's shiny boss trial.
 *                       Ordinary recruits are not unlocks and never appear.
 *  - `home-tier`      — `HomeDeedsService.buy` (doc 22 §4's deeds).
 *  - `evolution`      — `SaveService.applyEvolution` (Luminous Spring).
 *  - `register-mint`  — `RegistryService.register`'s server receipt (doc 28).
 *  - `raid-claim`     — the week taken home, `POST /pmd/raid/claim`.
 *
 * Considered and deliberately NOT here:
 *
 *  - **Mega stones.** They read like progression and are not: every stone is
 *    always in stock at its own counter (`dailyShopStock(kind: 'megas')`) and
 *    costs money. That makes them inventory, which doc 10 §2.1 leaves
 *    client-authoritative, and this ticket is explicit that it adds no
 *    validation there.
 *  - **Bag / storage / money movements**, for the same reason.
 */
export const UNLOCK_KINDS = [
    'baseline',
    'dungeon-clear',
    'dungeon-unlock',
    'region-open',
    'rank-tier',
    'story-beat',
    'recruit',
    'home-tier',
    'evolution',
    'register-mint',
    'raid-claim',
] as const;

export const UnlockKindSchema = z.enum(UNLOCK_KINDS);
export type UnlockKind = z.infer<typeof UnlockKindSchema>;

/**
 * The order of dungeons a Pit run is laid out by (pit-order.ts), as a run's
 * record carries it: the rule, and the game day the run began on, which it
 * keeps to its end. Both are absent for a run that is not the Pit's and from a
 * client that knows no rule; an absent rule is `PIT_ORDER_FIXED`. The rule is
 * any number, so a record of a rule newer than this build still parses.
 */
export const pitRunOrderFields = {
    pitDay: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).optional(),
    pitRule: z.number().int().min(0).max(1_000).optional(),
};

/**
 * The run an unlock came out of, for the kinds that are earned inside a
 * dungeon. `seed` is the run seed the whole party shares (`RunStartPayload`),
 * so two players reporting the same prize from the same run name the same
 * number — which is the only way to tell one run's prize from two.
 */
export const UnlockRunRefSchema = z.object({
    dungeonId: z.string().max(64),
    floor: z.number().int().min(0).max(100_000),
    seed: z.string().max(64),
    /**
     * True when the run was played in a party. A guest follows the host into
     * a dungeon their own save may not have opened yet, so a party clear
     * needs no earlier unlock (`checkUnlockLedger`). Absent = not stated,
     * which is read as solo: every client from before the flag.
     */
    party: z.boolean().optional(),
    ...pitRunOrderFields,
});
export type UnlockRunRef = z.infer<typeof UnlockRunRefSchema>;

const idList = z.array(z.string().max(96)).max(UNLOCK_LEDGER_CONFIG.maxSnapshotIds);

/**
 * Which prize rule a `recruit` row is claiming under.
 *
 * Deliberately NOT the client's `RosterOrigin`. That type is a roster entry's
 * provenance and includes `wild`, `pond`, `vault` and `unfiled` — a
 * description of a Pokémon, and `no-save-to-vault.spec.ts` is right to refuse
 * one of those in a request body, because a client describing what it owns is
 * the thing that whole model declines to believe.
 *
 * This is a different statement with a two-item menu: which of the two FLOOR
 * RULES below should be applied to this claim. The ledger never carries an
 * ordinary recruit — only the two prizes that have a rule at all — so the
 * narrower field is also the more honest one.
 */
export const PrizeSourceSchema = z.enum(['pit-trial', 'weekly-raid']);
export type PrizeSource = z.infer<typeof PrizeSourceSchema>;

/**
 * What the client believed it had at GRANT time — not at flush time.
 *
 * The distinction is the point. A queued event flushed a week later must
 * carry the state that justified it when it happened, because that is the
 * claim being audited; recomputing it at flush would launder a fabricated
 * unlock through a save that has since caught up.
 *
 * Every field is what the client's own gate evaluator reads (`GateSnapshot`):
 * cleared dungeons, arrived regions, story beats and the rank-point total.
 * `unlockedIds` is included because a clear is only possible in a dungeon the
 * web had already opened.
 */
export const UnlockPrereqSnapshotSchema = z.object({
    clearedIds: idList.default([]),
    unlockedIds: idList.default([]),
    regionIds: idList.default([]),
    beats: idList.default([]),
    rankPoints: z.number().int().nonnegative().max(100_000_000).default(0),
    /**
     * Home deeds owned (`HOME_TIERS` index). Three states, and the check reads
     * all three: a number is the tier owned, `null` is a stated "no home yet",
     * and ABSENT is "not stated". A `home-tier` purchase carries it; so does
     * the `baseline`, which states it explicitly — a baseline that leaves it
     * out (every one written before 2026-09-23) says nothing about the home,
     * and the check must not read that silence as "owns none".
     */
    homeTier: z.number().int().min(0).max(64).nullish(),
    /** Present on the run-derived kinds: `dungeon-clear` and prize `recruit`s. */
    run: UnlockRunRefSchema.nullish(),
    /** Which prize rule a `recruit` row is claiming under; see the schema. */
    prizeSource: PrizeSourceSchema.nullish(),
    /**
     * The save slot the unlock happened in (`save-slots.ts`); absent = 1.
     * For the operator reading a flag, not for the check: a second slot is a
     * fresh history whose every claim its own rows record, so the union the
     * replay builds supports it without knowing slots exist.
     */
    slot: SaveSlotIdSchema.nullish(),
});
export type UnlockPrereqSnapshot = z.infer<typeof UnlockPrereqSnapshotSchema>;

/**
 * One unlock, as the client sends it.
 *
 * `eventId` is minted when the unlock is GRANTED and persisted with the queued
 * row, exactly like the register's idempotency keys (doc 28 §5): a key minted
 * per send attempt would make a reconnect after a half-delivered flush record
 * the same unlock twice.
 */
export const UnlockEventSchema = z.object({
    eventId: z.string().min(8).max(64),
    kind: UnlockKindSchema,
    /**
     * What was unlocked, in the vocabulary of its kind: a dungeon id, a region
     * id, a beat id, a tier number as a string, a register uuid, a week key.
     * `'baseline'` for the baseline row, which unlocks nothing.
     */
    unlockId: z.string().min(1).max(96),
    /** The CLIENT's clock. Never trusted; compared against `receivedAt`. */
    occurredAt: z.string().max(40),
    snapshot: UnlockPrereqSnapshotSchema,
});
export type UnlockEvent = z.infer<typeof UnlockEventSchema>;

/** `POST /pmd/unlocks` — one flush of the client's offline queue. */
export const RecordUnlocksRequestSchema = z.object({
    clientVersion: z.string().max(32).default('unknown'),
    events: z.array(UnlockEventSchema).min(1).max(UNLOCK_LEDGER_CONFIG.maxBatch),
});
export type RecordUnlocksRequest = z.infer<typeof RecordUnlocksRequestSchema>;

/**
 * The answer names every eventId it has taken responsibility for — accepted
 * now or already held — so the client can dequeue exactly those and leave the
 * rest. It deliberately does NOT say which rows were flagged: a client told it
 * was caught is a client that knows what to change.
 */
export const RecordUnlocksResponseSchema = z.object({
    /** Rows written by this call. */
    accepted: z.number().int().nonnegative(),
    /** Rows this account already held under the same eventId (a replay). */
    duplicates: z.number().int().nonnegative(),
    /** Every eventId now durably recorded — accepted ∪ duplicates. */
    settled: z.array(z.string()),
});
export type RecordUnlocksResponse = z.infer<typeof RecordUnlocksResponseSchema>;

// ── the verdicts ────────────────────────────────────────────────────────────

/**
 * Why a row looked wrong. Keys, not sentences: an operator searching Sentry
 * for `unlock_flag:rank-tier-underfunded` finds every instance, and a support
 * ticket quoting a key is diagnosable where one quoting prose is not.
 *
 * Every one of these has an innocent reading — the same stance the market
 * audit takes (doc 24 §5 item 12: "it writes flags, it never freezes"). A
 * queue that drained out of order, a save restored mid-session and a clock two
 * days fast all produce honest flags. What the ledger buys is the operator's
 * ability to SEE, and seeing is what an automatic punishment would trade away.
 */
export const UNLOCK_FLAG_REASONS = {
    /**
     * The entry's own prerequisite snapshot claims cleared dungeons, arrived
     * regions or story beats that neither the baseline nor any earlier entry
     * records. This is the general rule, and it is the one that catches the
     * owner's example: a region gate opened with no recorded clears behind it.
     */
    snapshotUnsupported: 'snapshot-unsupported',
    /** A dungeon cleared solo that the ledger never saw unlocked (`UnlockRunRefSchema.party`). */
    clearWithoutUnlock: 'clear-without-unlock',
    /** A clear with no run behind it — no dungeon, no floor, no seed. */
    clearWithoutRun: 'clear-without-run',
    /** The tier claimed needs more rank points than the snapshot carries. */
    rankTierUnderfunded: 'rank-tier-underfunded',
    /** Deeds are bought one at a time; this one skipped a tier. */
    homeTierSkipped: 'home-tier-skipped',
    /** A shiny boss prize on a floor that cannot hold a boss arena. */
    prizeFloorImpossible: 'prize-floor-impossible',
    /** A raid week claimed that `pmd_raid_claim` has no row for. */
    raidClaimUnrecorded: 'raid-claim-unrecorded',
    /** A register uuid this account does not hold in `pmd_registered_pokemon`. */
    mintUnrecorded: 'mint-unrecorded',
    /** The client's clock put the unlock implausibly far in the future. */
    clockImplausible: 'clock-implausible',
} as const;

export type UnlockFlagReason = (typeof UNLOCK_FLAG_REASONS)[keyof typeof UNLOCK_FLAG_REASONS];

export const UnlockFlagReasonSchema = z.enum(
    Object.values(UNLOCK_FLAG_REASONS) as [UnlockFlagReason, ...UnlockFlagReason[]],
);

// ── the check ───────────────────────────────────────────────────────────────

/** A stored row, reduced to what the check reads. Ordering fields included. */
export interface UnlockLedgerRow {
    eventId: string;
    kind: UnlockKind;
    unlockId: string;
    /** Client clock, ISO. Malformed or missing sorts last, never throws. */
    occurredAt: string;
    /** Server clock, ISO — when the flush carrying this row landed. */
    receivedAt: string;
    snapshot: UnlockPrereqSnapshot;
}

/**
 * Server-held facts the ledger cannot know about itself, passed in so the
 * check stays pure. Both are small sets per user and both come from tables the
 * server alone writes — which is what makes them worth cross-checking against.
 */
export interface UnlockServerFacts {
    /** `pmd_raid_claim.weekKey` for this user. */
    raidWeekKeys?: readonly string[];
    /** `pmd_registered_pokemon.id` for this user. */
    registeredIds?: readonly string[];
}

export interface UnlockVerdict {
    eventId: string;
    /** Null when the row is consistent with everything recorded before it. */
    flaggedReason: UnlockFlagReason | null;
}

/**
 * Chronological order, with a total tie-break so the verdicts never depend on
 * the order rows came back from Postgres. `occurredAt` first because the
 * question is about the player's history; `receivedAt` second because a batch
 * flushed together shares a client instant down to the millisecond; `eventId`
 * last because it is the only field guaranteed distinct.
 */
function chronologically(a: UnlockLedgerRow, b: UnlockLedgerRow): number {
    const at = Date.parse(a.occurredAt);
    const bt = Date.parse(b.occurredAt);
    const an = Number.isNaN(at) ? Number.POSITIVE_INFINITY : at;
    const bn = Number.isNaN(bt) ? Number.POSITIVE_INFINITY : bt;
    if (an !== bn) return an - bn;
    const ar = Date.parse(a.receivedAt);
    const br = Date.parse(b.receivedAt);
    if (!Number.isNaN(ar) && !Number.isNaN(br) && ar !== br) return ar - br;
    return a.eventId.localeCompare(b.eventId);
}

/** Everything the ledger has established about a player so far. */
interface GroundTruth {
    cleared: Set<string>;
    unlocked: Set<string>;
    regions: Set<string>;
    beats: Set<string>;
    homeTier: number | null;
    /**
     * Whether anything has STATED the home yet — a baseline carrying
     * `homeTier` (a number, or null for "none"), or a deed row. Separate from
     * `homeTier === null` because that value means two things otherwise: "owns
     * no home" and "nobody said", and only the first is evidence.
     */
    homeTierKnown: boolean;
    /** Whether the earliest baseline has been folded in yet. */
    seeded: boolean;
}

function seedFromBaseline(truth: GroundTruth, row: UnlockLedgerRow): void {
    for (const id of row.snapshot.unlockedIds) truth.unlocked.add(id);
    absorbClaims(truth, row);
    truth.seeded = true;
}

/**
 * Fold a snapshot's CLAIMS into the ground truth — the three sets the general
 * rule audits, plus the home tier it states.
 *
 * Run for every row once it has been judged, flagged or not, because the
 * client's snapshot is CUMULATIVE: it is the whole save at grant time, not the
 * handful of prerequisites this one unlock needed (`UnlockLedgerStore.snapshot`
 * reads the entire progress doc and every set beat). A clear the ledger never
 * saw is therefore repeated by every row the player writes afterwards. Judged
 * but not absorbed, that one fact flagged every later row too — 24 flags for
 * one honest account on 2026-09-23, which is the audit failing rather than the
 * player. Absorbed, the FIRST row to claim it carries the flag and nothing
 * downstream does, which is what `absorb` below already promised for a row's
 * own fact.
 */
function absorbClaims(truth: GroundTruth, row: UnlockLedgerRow): void {
    for (const id of row.snapshot.clearedIds) truth.cleared.add(id);
    for (const id of row.snapshot.regionIds) truth.regions.add(id);
    for (const id of row.snapshot.beats) truth.beats.add(id);
    const tier = row.snapshot.homeTier;
    if (tier !== undefined) {
        truth.homeTierKnown = true;
        // Max, never replace: a later baseline from a device with no home on
        // it yet must not un-own the deeds the ledger already recorded.
        if (typeof tier === 'number') truth.homeTier = Math.max(truth.homeTier ?? -1, tier);
    }
}

/**
 * Re-evaluate a user's whole ledger and return one verdict per row.
 *
 * Pure, total and order-independent: rows are sorted internally, every rule
 * reads only `row` and what earlier rows established, and an input the schema
 * would have rejected (a missing field on a hand-written fixture) produces a
 * flag rather than a throw. Callers re-run this over the full ledger on every
 * ingest — see the header for why that is the point and not a cost.
 *
 * A row gets at most ONE reason, taken in the fixed order below. That matches
 * the storage (a single `flagged_reason` column) and it means the reason an
 * operator reads is always the most specific thing that was wrong, not
 * whichever rule happened to be evaluated first.
 */
export function checkUnlockLedger(
    rows: readonly UnlockLedgerRow[],
    facts: UnlockServerFacts = {},
): UnlockVerdict[] {
    const ordered = [...rows].sort(chronologically);
    const raidWeeks = new Set(facts.raidWeekKeys ?? []);
    const registered = new Set(facts.registeredIds ?? []);

    const truth: GroundTruth = {
        cleared: new Set(),
        unlocked: new Set(),
        regions: new Set(),
        beats: new Set(),
        homeTier: null,
        homeTierKnown: false,
        seeded: false,
    };

    // The earliest baseline is the ground truth, and it is folded in BEFORE
    // anything is judged — not when the replay happens to reach it.
    //
    // That distinction is load-bearing. A baseline is a statement about the
    // starting position, and the client stamps it with the clock of the
    // session that noticed the outbox was empty: on an established account it
    // is therefore NEWER than the queued unlocks it is meant to sit behind.
    // Seeding in timestamp order would judge those rows against an empty
    // ledger and flag every one of them — which is the cold-start noise the
    // baseline exists to remove.
    const first = ordered.find(row => row.kind === 'baseline');
    if (first) seedFromBaseline(truth, first);

    const verdicts: UnlockVerdict[] = [];
    for (const row of ordered) {
        // …and it is not judged against itself. Every LATER baseline falls
        // through and is audited like any other row, which is what stops a
        // second one being a way to declare progress into existence.
        if (row === first) {
            verdicts.push({ eventId: row.eventId, flaggedReason: clockVerdict(row) });
            continue;
        }

        verdicts.push({ eventId: row.eventId, flaggedReason: reasonFor(row, truth, raidWeeks, registered) });
        absorb(truth, row);
    }
    return verdicts;
}

/**
 * Fold a row's own fact — and the history its snapshot claimed — into the
 * ground truth the NEXT row is judged against.
 *
 * Deliberately unconditional — a flagged row still happened, and suppressing
 * it would make one suspicious entry cascade into a flag on every legitimate
 * thing that followed it. The operator wants the first bad row named, not a
 * hundred rows downstream of it. That holds for the claims as much as for the
 * fact: see `absorbClaims`.
 */
function absorb(truth: GroundTruth, row: UnlockLedgerRow): void {
    if (row.kind !== 'baseline') absorbClaims(truth, row);
    switch (row.kind) {
        case 'dungeon-clear':
            truth.cleared.add(row.unlockId);
            // A solo clear proves the door was open. Without this, a dungeon
            // flagged `clear-without-unlock` once is flagged again on every
            // revisit — `recordClear` audits repeat clears too. A party
            // clear proves only that the host's door was: the game opens
            // nothing for the guest, so a later solo clear still needs its
            // own unlock.
            if (!row.snapshot.run?.party) truth.unlocked.add(row.unlockId);
            break;
        case 'dungeon-unlock':
            truth.unlocked.add(row.unlockId);
            break;
        case 'region-open':
            truth.regions.add(row.unlockId);
            break;
        case 'story-beat':
            truth.beats.add(row.unlockId);
            break;
        case 'home-tier': {
            const tier = Number(row.unlockId);
            if (Number.isInteger(tier)) {
                truth.homeTier = Math.max(truth.homeTier ?? -1, tier);
                truth.homeTierKnown = true;
            }
            break;
        }
        case 'baseline':
            // A later baseline restates history rather than adding to it; it
            // is folded in so a device swap does not re-flag what it repeats.
            seedFromBaseline(truth, row);
            break;
        default:
            break;
    }
}

function clockVerdict(row: UnlockLedgerRow): UnlockFlagReason | null {
    const occurred = Date.parse(row.occurredAt);
    const received = Date.parse(row.receivedAt);
    if (Number.isNaN(occurred) || Number.isNaN(received)) return null;
    return occurred - received > UNLOCK_LEDGER_CONFIG.clockSkewToleranceMs
        ? UNLOCK_FLAG_REASONS.clockImplausible
        : null;
}

function reasonFor(
    row: UnlockLedgerRow,
    truth: GroundTruth,
    raidWeeks: ReadonlySet<string>,
    registered: ReadonlySet<string>,
): UnlockFlagReason | null {
    const specific = kindReason(row, truth, raidWeeks, registered);
    if (specific) return specific;
    if (!supportedByLedger(row, truth)) return UNLOCK_FLAG_REASONS.snapshotUnsupported;
    return clockVerdict(row);
}

/**
 * The general rule: does the ledger's own history account for what this entry
 * says the player had?
 *
 * Until the baseline lands there is no history to contradict, so an unseeded
 * ledger supports everything — that is the cold start, stated as code. After
 * it, a snapshot naming a clear, a region or a beat the ledger never recorded
 * is a claim about a past that did not happen.
 */
function supportedByLedger(row: UnlockLedgerRow, truth: GroundTruth): boolean {
    if (!truth.seeded) return true;
    return (
        row.snapshot.clearedIds.every(id => truth.cleared.has(id)) &&
        row.snapshot.regionIds.every(id => truth.regions.has(id)) &&
        row.snapshot.beats.every(id => truth.beats.has(id))
    );
}

function kindReason(
    row: UnlockLedgerRow,
    truth: GroundTruth,
    raidWeeks: ReadonlySet<string>,
    registered: ReadonlySet<string>,
): UnlockFlagReason | null {
    switch (row.kind) {
        case 'dungeon-clear': {
            const run = row.snapshot.run;
            if (!run || !run.dungeonId || run.floor < 1) {
                return UNLOCK_FLAG_REASONS.clearWithoutRun;
            }
            // Before the baseline the ledger knows nothing, so it cannot say
            // a door was shut. After it, a clear in a dungeon with no recorded
            // unlock is the shape the owner asked about, unless a party took
            // the player there: only the host's own door has to be open.
            if (truth.seeded && !run.party && !truth.unlocked.has(row.unlockId)) {
                return UNLOCK_FLAG_REASONS.clearWithoutUnlock;
            }
            return null;
        }
        case 'rank-tier': {
            const tier = Number(row.unlockId);
            if (!Number.isInteger(tier) || tier < 1 || tier > RANK_TIER_RP.length) {
                return UNLOCK_FLAG_REASONS.rankTierUnderfunded;
            }
            return rankTierForRp(row.snapshot.rankPoints) >= tier
                ? null
                : UNLOCK_FLAG_REASONS.rankTierUnderfunded;
        }
        case 'home-tier': {
            const tier = Number(row.unlockId);
            if (!Number.isInteger(tier) || tier < 0) return UNLOCK_FLAG_REASONS.homeTierSkipped;
            // Persian grants tier 0 with the plot; every deed after it is
            // `owned + 1` (`HomeDeedsService.buy` refuses anything else).
            // A ledger that nothing has told about the home — no baseline
            // stating it, no earlier deed — has no "owned" to compare
            // against. A seeded one does not know either when its baseline
            // predates the baseline carrying `homeTier`: that silence is not
            // "owns none", and reading it that way flagged the first deed
            // every established home-owner bought (2026-09-23).
            if (!truth.homeTierKnown) return null;
            const owned = truth.homeTier ?? -1;
            return tier <= owned + 1 ? null : UNLOCK_FLAG_REASONS.homeTierSkipped;
        }
        case 'recruit':
            return prizeFloorReason(row);
        case 'raid-claim':
            // Only checkable once the server's own table is in hand; an
            // absent fact set means "not asked", not "no rows".
            if (raidWeeks.size === 0) return null;
            return raidWeeks.has(row.unlockId) ? null : UNLOCK_FLAG_REASONS.raidClaimUnrecorded;
        case 'register-mint':
            if (registered.size === 0) return null;
            return registered.has(row.unlockId) ? null : UNLOCK_FLAG_REASONS.mintUnrecorded;
        default:
            // `dungeon-unlock`, `region-open`, `story-beat`, `evolution` and a
            // later `baseline` carry no rule of their own — the general
            // snapshot rule is what audits them. `evolution` is recorded for
            // discovery rather than for checking: its real prerequisites are
            // species chains and levels, which live in the client's dex data
            // and are not something the server holds (nor, per this ticket,
            // should start holding).
            return null;
    }
}

/**
 * A shiny boss prize has exactly two honest homes: the Pit's boss arenas,
 * which land on multiples of `PIT_BOSS_INTERVAL`, and the weekly raid, whose
 * legendary sits past `RAID_FLOORS` of expedition. Anything else is a prize
 * from a floor that cannot produce one.
 *
 * A row with no `prizeSource` is not claiming a prize and gets no floor rule.
 * Ordinary recruits never reach the ledger at all — they happen everywhere,
 * which is the point of them.
 */
function prizeFloorReason(row: UnlockLedgerRow): UnlockFlagReason | null {
    const source = row.snapshot.prizeSource;
    if (!source) return null;
    const floor = row.snapshot.run?.floor;
    if (typeof floor !== 'number') return UNLOCK_FLAG_REASONS.prizeFloorImpossible;
    if (source === 'weekly-raid') {
        return floor >= RAID_FLOORS ? null : UNLOCK_FLAG_REASONS.prizeFloorImpossible;
    }
    return isPitBossFloor(floor)
        ? null
        : UNLOCK_FLAG_REASONS.prizeFloorImpossible;
}

// ── admin surface ───────────────────────────────────────────────────────────

/** One flagged row as the operator's endpoint returns it. */
export const FlaggedUnlockSchema = z.object({
    id: z.number().int(),
    userId: z.number().int(),
    eventId: z.string(),
    kind: UnlockKindSchema,
    unlockId: z.string(),
    occurredAt: z.string(),
    receivedAt: z.string(),
    clientVersion: z.string(),
    flaggedReason: UnlockFlagReasonSchema,
    flaggedAt: z.string(),
    snapshot: UnlockPrereqSnapshotSchema,
});

/**
 * `GET /admin/pmd/unlocks/:userId`. `total` is the whole ledger for the
 * account and `flagged` only the rows that tripped a rule — the ratio is the
 * first thing worth knowing, because one flag in a thousand honest rows reads
 * very differently from three in five.
 */
export const FlaggedUnlocksResponseSchema = z.object({
    userId: z.number().int(),
    total: z.number().int().nonnegative(),
    flagged: z.array(FlaggedUnlockSchema),
    generatedAt: z.string(),
});
export type FlaggedUnlocksResponse = z.infer<typeof FlaggedUnlocksResponseSchema>;
