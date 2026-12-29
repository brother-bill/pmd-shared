import { z } from 'zod';
import { FRIEND_LIMITS } from './friends';
import { LAYOUT_SEED_MAX, LAYOUT_SEED_MAX_GENERATOR, LAYOUT_SEED_MIN_GENERATOR } from './layout-seed';
import { SaveRevisionSchema } from './save-schema';
import { SaveSlotIdSchema } from './save-slots';
import { SEEDED_RUN_MAX_FLOORS } from './seeded-gen';
import { SeededInputLogSchema } from './seeded-input-log';
import { SeededSealSchema, SeededWeeklyRewardSchema } from './seeded-reward';

/**
 * Seeded runs, phase 2 (pmd-online doc 87 §5.2, ticket SR-4): recorded
 * attempts on the acquisition run's pattern, and the server-held seed.
 *
 * - `GET /pmd/seeded/today` releases the day's and the week's server-held
 *   seed, from the game day's start (02:00 New York time), and records the
 *   generator version each was first released at.
 * - `POST /pmd/seeded/attempts` (signed in, `Idempotency-Key`) opens an
 *   attempt: an `attemptKey`, the seed and the server's `startedAt`. One
 *   daily attempt per account and game day; a second is a 409. The weekly's
 *   are unlimited (doc 87 §4.1). A daily open names the save it brought
 *   (`save`), and the server judges and records whether that team is one it
 *   holds (`team`, SR-8, doc 87 §5.3.1).
 * - `POST /pmd/seeded/attempts/{attemptKey}/checkpoints {floor}` on each
 *   floor reached: monotonic, and refused when it arrives faster than the
 *   pace rule allows.
 * - `POST /pmd/seeded/attempts/{attemptKey}/end {floor, turns, outcome}`
 *   closes it.
 * - The weekly's one rewarded attempt a week (doc 87 §10, #7234) is marked at
 *   the open (`rewarded: true`) and paid by depth from `SEEDED_WEEKLY_REWARD`
 *   (`seeded-reward.ts`): the end's result carries the grant, and
 *   `GET /pmd/seeded/weekly-reward` says where the week's reward stands.
 * - A release that changes the floors starts the running day and week again on
 *   the new ones, for everybody (doc 87 §12): `restartedAt` says so on a
 *   release and on a board, a report of an attempt from before is
 *   `seeded.attempt-restarted`, and everyone may open a fresh attempt.
 *
 * **Speed is the server's.** No request names a time or a seed. Every pace,
 * window and day key is measured from the server's receipt of the request,
 * so a recorded result says only "this account's attempt reported floor N,
 * and floor N reached the server no sooner than T after the start" (§5.2).
 * The depth and the turns are the client's word until a later phase can
 * replay a run.
 *
 * **The seed** is the layout seed of the day's (or week's) key under the
 * generator salt api-time holds (`layoutSeedMessage('daily' | 'weekly', key)`,
 * doc 87 §9.2.4). This file holds no crypto: api-time owns the key, as it
 * does for `GET /pmd/seeds/layout`. The rest of a run's definition (the
 * segments, the preset) stays public and pure in `seeded-gen.ts`; only the
 * seed moved to the server.
 */

/** The two seeded modes. The same values as `SeededRunMode`. */
export const SEEDED_ATTEMPT_MODES = ['daily', 'weekly'] as const;
export type SeededAttemptMode = (typeof SEEDED_ATTEMPT_MODES)[number];

/**
 * How an attempt ended: the run's last floor's stairs (floor 50 of a daily,
 * floor 99 of a weekly), a collapse, or given up (Rest, an Escape Orb).
 */
export const SEEDED_ATTEMPT_OUTCOMES = ['cleared', 'fainted', 'gave-up'] as const;
export type SeededAttemptOutcome = (typeof SEEDED_ATTEMPT_OUTCOMES)[number];

/**
 * The rules api-time enforces. Every time is a SERVER receipt time.
 *
 * `paceMsPerFloor`: floor N's report (a checkpoint, or an end that names a
 * floor no checkpoint reached) is refused when it reaches the server sooner
 * than `(N − 1) × paceMsPerFloor` after the attempt's `startedAt`: a
 * cumulative bound from the start, the acquisition run's rule
 * (`ACQUISITION_CONFIG.paceMsPerFloor`). Doc 87 §5.1 sets it from phase 1's
 * play data. Phase 1 (SR-3) shipped on 2026-12-14 and keeps its times in the
 * client's save only, so no such data existed when SR-4 was built; it starts
 * at the acquisition run's 15 s a floor, a bound the owner already runs for
 * honest players, until phase 1's records say where it should sit (a
 * 50-floor daily cleared in under 12.25 minutes is refused, and a 99-floor
 * weekly in under 24.5).
 *
 * `maxTurns` is the wire's limit, sized for the longest run
 * (`SEEDED_RUN_MAX_FLOORS`), because the end's schema cannot know the
 * attempt's mode. `maxTurnsByMode` is each mode's own: api-time holds an end
 * to the attempt's mode.
 */
export const SEEDED_ATTEMPT_CONFIG = {
    /** Daily attempts an account may open per game day (doc 87 §7 Q4). */
    dailyAttemptsPerDay: 1,
    /** Floor N reaches the server no sooner than `(N − 1) × paceMsPerFloor` after `startedAt`. */
    paceMsPerFloor: 15_000,
    /** The most turns any end may report: 99 floors at the 1,000-turn floor limit, rounded up. */
    maxTurns: 100_000,
    /** The most turns an end of each mode may report: its run's floors at the 1,000-turn floor limit, rounded up. */
    maxTurnsByMode: { daily: 50_000, weekly: 100_000 },
} as const;

/**
 * Keyed refusals. The code IS the refusal's `message` (the acquisition and
 * market convention), and it is an i18n key a client turns into its own
 * string. A refusal writes nothing.
 */
export const SEEDED_ATTEMPT_ERRORS = {
    /** Open: the account already opened today's daily attempt (another `Idempotency-Key`). */
    dailySpent: 'seeded.daily-spent',
    /** Open: the client's generator is not the one the run was released at; reload for the update. */
    generatorMismatch: 'seeded.generator-mismatch',
    /** Checkpoint or end: no attempt with this `attemptKey` belongs to the caller. */
    attemptUnknown: 'seeded.attempt-unknown',
    /** Checkpoint or end: received at or after the attempt's `closesAt`. */
    attemptClosed: 'seeded.attempt-closed',
    /**
     * Checkpoint or end: the attempt's day or week started again on new floors
     * while it was in play (doc 87 §12). It costs nothing: a fresh attempt may
     * be opened, and a rewarded one's floors still count for the week.
     */
    attemptRestarted: 'seeded.attempt-restarted',
    /** Checkpoint: the attempt has ended. End: it ended with another report. */
    attemptEnded: 'seeded.attempt-ended',
    /** Checkpoint or end: `floor` is below the attempt's deepest reported floor. */
    floorRegressed: 'seeded.floor-regressed',
    /** Checkpoint or end: the floor reached the server faster than `paceMsPerFloor` allows. */
    pace: 'seeded.pace',
    /** End: `cleared` names a floor other than the run's last. */
    clearShort: 'seeded.clear-short',
    /**
     * Open: `rewarded: true`, and the account already opened this game
     * week's rewarded Weekly Trial attempt (another `Idempotency-Key`, on any
     * device). Practice attempts stay open to it (doc 87 §10.3).
     */
    rewardSpent: 'seeded.reward-spent',
} as const;

export const SEEDED_ATTEMPT_ERROR_CODES = Object.values(SEEDED_ATTEMPT_ERRORS);
export type SeededAttemptErrorCode = (typeof SEEDED_ATTEMPT_ERRORS)[keyof typeof SEEDED_ATTEMPT_ERRORS];

/** The HTTP status each keyed refusal travels under. */
export const SEEDED_ATTEMPT_ERROR_STATUS: Readonly<Record<SeededAttemptErrorCode, 400 | 404 | 409 | 410>> = Object.freeze({
    [SEEDED_ATTEMPT_ERRORS.dailySpent]: 409,
    [SEEDED_ATTEMPT_ERRORS.generatorMismatch]: 409,
    [SEEDED_ATTEMPT_ERRORS.attemptUnknown]: 404,
    [SEEDED_ATTEMPT_ERRORS.attemptClosed]: 410,
    [SEEDED_ATTEMPT_ERRORS.attemptRestarted]: 410,
    [SEEDED_ATTEMPT_ERRORS.attemptEnded]: 409,
    [SEEDED_ATTEMPT_ERRORS.floorRegressed]: 409,
    [SEEDED_ATTEMPT_ERRORS.pace]: 409,
    [SEEDED_ATTEMPT_ERRORS.clearShort]: 400,
    [SEEDED_ATTEMPT_ERRORS.rewardSpent]: 409,
});

/**
 * Whether the team a Daily Descent attempt brought is one the server holds
 * (doc 87 §5.3.1, SR-8), judged once, at the open, from the save the open
 * named (`save`) and the anti-cheat scans api-time keeps of it. Only a
 * `held` attempt goes on the public daily board; every attempt records
 * alike, for the player and the friends board. The weekly's team and bag
 * are the server's table, so a weekly attempt has no verdict (null).
 *
 * - `held`: the named save is the stored one, its revision was scanned, its
 *   lineage is signed, and no flag on the team stands at that revision or
 *   any earlier one.
 * - `unnamed`: the open named no save (a build older than SR-8).
 * - `out-of-sync`: the named slot is not stored at that revision with that
 *   hash; push the save before entering, as for a world ticket.
 * - `unscanned`: that revision was never scanned.
 * - `lineage`: its lineage is not signed.
 * - `team-flag`: a plausibility flag on the team stands.
 *
 * The public board judges a `held` attempt again whenever it is read, and
 * leaves it out once its team is no longer held (an operator confirmed a
 * flag, or a later scan of that revision raised one). The verdict recorded
 * here does not move.
 */
export const SEEDED_TEAM_VERDICTS = ['held', 'unnamed', 'out-of-sync', 'unscanned', 'lineage', 'team-flag'] as const;
export type SeededTeamVerdict = (typeof SEEDED_TEAM_VERDICTS)[number];
export const SeededTeamVerdictSchema = z.enum(SEEDED_TEAM_VERDICTS);

// ── wire pieces ─────────────────────────────────────────────────────────────

const ServerTimeSchema = z.iso.datetime();
const ModeSchema = z.enum(SEEDED_ATTEMPT_MODES);
const GeneratorSchema = z.int().min(LAYOUT_SEED_MIN_GENERATOR).max(LAYOUT_SEED_MAX_GENERATOR);
const SeedSchema = z.int().min(0).max(LAYOUT_SEED_MAX);
/**
 * Floors 1 to the longest run's last. A checkpoint carries no mode, so the
 * wire stays at 99; api-time refuses a floor past the attempt's own run (50
 * for the daily) as a 400.
 */
const FloorSchema = z.int().min(1).max(SEEDED_RUN_MAX_FLOORS);

/** One attempt of one account; minted at the open, never shared. */
export const SeededAttemptKeySchema = z.uuid();

// ── GET /pmd/seeded/today ───────────────────────────────────────────────────

/** One released seed: the day's or the week's. */
export const SeededReleaseSchema = z.object({
    mode: ModeSchema,
    /** The game day key (`2026-12-15`) or the game week key (`2026-W51`). */
    key: z.string(),
    /**
     * The floor generator the run is played on: the one in use when the key
     * was first released, or the one it started again on (`restartedAt`). A
     * client on another generator says so instead of playing other floors
     * under the run's name.
     */
    generatorVersion: GeneratorSchema,
    /** The server-held seed, unsigned 32-bit; the run starts from `seed | 0`. Another one after a restart. */
    seed: SeedSchema,
    /** When the key was first released: never before its game day's (or week's) start. */
    releasedAt: ServerTimeSchema,
    /** When the day or week last started again on new floors (doc 87 §12). Absent when it never did. */
    restartedAt: ServerTimeSchema.optional(),
});
export type SeededRelease = z.infer<typeof SeededReleaseSchema>;

/** `GET /pmd/seeded/today`: today's daily and this week's weekly, and when the day rolls. */
export const SeededTodayResponseSchema = z.object({
    daily: SeededReleaseSchema,
    weekly: SeededReleaseSchema,
    /** The next game day's start (02:00 New York time): nothing of it is released before then. */
    nextDayAt: ServerTimeSchema,
});
export type SeededTodayResponse = z.infer<typeof SeededTodayResponseSchema>;

// ── POST /pmd/seeded/attempts ───────────────────────────────────────────────

/**
 * The save a Daily Descent attempt is played from, named as a world ticket
 * names it (`WorldTicketRequestSchema`): the slot, the `revision` of the
 * client's last answer about that slot (the push that stored it, or the
 * read it adopted), and `saveBlobHash` of the save as the client holds it.
 */
export const SeededBroughtSaveSchema = z.object({
    slot: SaveSlotIdSchema,
    revision: SaveRevisionSchema,
    blobHash: z.string().regex(/^[0-9a-f]{64}$/),
});
export type SeededBroughtSave = z.infer<typeof SeededBroughtSaveSchema>;

/**
 * Opens today's daily or one of this week's weekly attempts. The key is
 * always the server's own day or week, never the client's.
 */
export const OpenSeededAttemptRequestSchema = z
    .object({
        mode: ModeSchema,
        /**
         * The client's own `GENERATOR_VERSION`. Not the run's: an attempt is
         * refused `seeded.generator-mismatch` before it is opened, so an
         * out-of-date build never spends the day's one attempt (or the
         * week's reward).
         */
        generator: GeneratorSchema,
        /**
         * The save the run brought its team from (SR-8, doc 87 §5.3.1). Read on
         * a daily only, where it decides the attempt's `team` verdict; a weekly
         * plays the server's table and ignores it. Optional: an open without it
         * still opens, its verdict `unnamed`, so it never reaches the public
         * daily board. A save that is not the stored one never refuses the
         * open either: its verdict is `out-of-sync`.
         */
        save: SeededBroughtSaveSchema.optional(),
        /**
         * The weekly only (doc 87 §10.3): `true` opens this game week's one
         * rewarded attempt, marked before it opens and spent however it
         * ends. Absent or `false` is a practice attempt. A second rewarded
         * open in the week is `seeded.reward-spent`. The daily refuses the
         * field (a 400, as a bad body): its one attempt is already the only
         * one.
         */
        rewarded: z.boolean().optional(),
    })
    .superRefine((value, ctx) => {
        if (value.mode === 'daily' && value.rewarded !== undefined) {
            ctx.addIssue({ code: 'custom', path: ['rewarded'], message: 'rewarded is the weekly\'s only; a daily attempt takes no such field' });
        }
    });
export type OpenSeededAttemptRequest = z.infer<typeof OpenSeededAttemptRequestSchema>;

/** The attempt as the server holds it: what the open answers, and every replay of it. */
export const SeededAttemptTicketSchema = z.object({
    attemptKey: SeededAttemptKeySchema,
    mode: ModeSchema,
    key: z.string(),
    generatorVersion: GeneratorSchema,
    seed: SeedSchema,
    /** Server receipt of the open: the pace clock's zero. */
    startedAt: ServerTimeSchema,
    /**
     * The end of the attempt's game day (the daily) or game week (the weekly):
     * a checkpoint or end received at or after it is `seeded.attempt-closed`.
     */
    closesAt: ServerTimeSchema,
    /**
     * A daily's team verdict, judged at the open (`SEEDED_TEAM_VERDICTS`):
     * `held` may go on the public daily board, anything else never will.
     * Null on a weekly. Told to the attempt's own player only.
     */
    team: SeededTeamVerdictSchema.nullable(),
    /**
     * True for the week's rewarded Weekly Trial attempt (opened with
     * `rewarded: true`); false for a practice weekly and every daily. The
     * mark never moves after the open. Absent from an api-time older than
     * the weekly reward, which honours no mark: read absent as false, so a
     * client never shows an unmarked attempt as the rewarded one.
     */
    rewarded: z.boolean().optional(),
    /**
     * True on a rewarded attempt opened after the week had already paid the
     * account (the week started again, doc 87 §12): it ranks, and pays
     * nothing. Absent otherwise.
     */
    paidBefore: z.literal(true).optional(),
});
export type SeededAttemptTicket = z.infer<typeof SeededAttemptTicketSchema>;

// ── POST /pmd/seeded/attempts/{attemptKey}/checkpoints ──────────────────────

/** A floor the run reached, sent as it comes up. */
export const SeededCheckpointRequestSchema = z.object({
    floor: FloorSchema,
});
export type SeededCheckpointRequest = z.infer<typeof SeededCheckpointRequestSchema>;

/**
 * The checkpoint as recorded. A repeat of the deepest floor (a retry through
 * a dropped response) answers with the first receipt and records nothing.
 */
export const SeededCheckpointReceiptSchema = z.object({
    attemptKey: SeededAttemptKeySchema,
    floor: FloorSchema,
    /** Server receipt of the floor's first report. */
    receivedAt: ServerTimeSchema,
});
export type SeededCheckpointReceipt = z.infer<typeof SeededCheckpointReceiptSchema>;

// ── POST /pmd/seeded/attempts/{attemptKey}/end ──────────────────────────────

/** How the attempt ended, as the client's result screen says it. */
export const EndSeededAttemptRequestSchema = z.object({
    /** The deepest floor reached (the run's last for a clear). */
    floor: FloorSchema,
    /**
     * Game turns taken. The client's word. The wire takes up to `maxTurns`;
     * api-time holds it to the attempt's mode (`maxTurnsByMode`).
     */
    turns: z.int().min(0).max(SEEDED_ATTEMPT_CONFIG.maxTurns),
    outcome: z.enum(SEEDED_ATTEMPT_OUTCOMES),
    /**
     * The attempt's input log (doc 87 §5.3, SR-6): every command the client
     * accepted, for review. Optional: a client that kept none (cleared
     * storage, an older build) still ends its attempt. Bounded so the whole
     * body fits api-time's JSON parser (`SEEDED_INPUT_LOG_LIMITS`).
     */
    log: SeededInputLogSchema.optional(),
});
export type EndSeededAttemptRequest = z.infer<typeof EndSeededAttemptRequestSchema>;

/**
 * The recorded result. `floorAt − startedAt` is the attempt's time on the
 * server's clock: when its deepest floor first reached the server.
 */
export const SeededAttemptResultSchema = z.object({
    attemptKey: SeededAttemptKeySchema,
    mode: ModeSchema,
    key: z.string(),
    generatorVersion: GeneratorSchema,
    floor: FloorSchema,
    turns: z.int().min(0),
    outcome: z.enum(SEEDED_ATTEMPT_OUTCOMES),
    startedAt: ServerTimeSchema,
    /** Server receipt of the deepest floor's first report (a checkpoint's, or the end's own). */
    floorAt: ServerTimeSchema,
    /** Server receipt of the end. */
    endedAt: ServerTimeSchema,
    /** The verdict the open recorded (`SeededAttemptTicket.team`); null on a weekly. */
    team: SeededTeamVerdictSchema.nullable(),
    /**
     * The rewarded attempt's grant (doc 87 §10.2): the seal its deepest
     * accepted floor reached and what that paid. Present only on the week's
     * rewarded attempt; a practice weekly and the daily carry none. Absent
     * too when the Post could not take the credit at that moment: the end
     * stands, and `GET /pmd/seeded/weekly-reward` pays and answers it. After
     * a restart (doc 87 §12) the seal is the best of the account's rewarded
     * attempts of the week, so it can be above this one's floor.
     */
    reward: SeededWeeklyRewardSchema.optional(),
    /** As on the ticket: the week had paid before this attempt opened, so there is no `reward`. Absent otherwise. */
    paidBefore: z.literal(true).optional(),
});
export type SeededAttemptResult = z.infer<typeof SeededAttemptResultSchema>;

// ── GET /pmd/seeded/board ───────────────────────────────────────────────────

/**
 * The friends board (doc 87 §5.2, Q7: friends only): the caller's and their
 * friends' ended attempts at one day's Daily Descent or one week's Weekly
 * Trial, ranked. Only ended attempts are on it: one still in play, or
 * abandoned without an end, never is.
 *
 * - **Daily**: one attempt per account (`dailyAttemptsPerDay`), ranked by
 *   the deepest floor, then the shortest `timeMs`.
 * - **Weekly**: each account's one rewarded attempt of the week (doc 87
 *   §10.5, Q-W3), ranked the same way, its row carrying the `seal` it
 *   reached; practice attempts are never on it. A week from before the
 *   weekly reward (no rewarded attempt opened in it or any earlier week)
 *   keeps the board it had: each account's best attempt, ties between one
 *   account's own attempts going to the earlier end, and no `seal`.
 *
 * Rows that tie on both floor and `timeMs` share a rank, and the next rank
 * skips (1, 1, 3). `timeMs` is the server's clock only: the deepest floor's
 * first receipt minus the open's (`floorAt − startedAt`). A row names its
 * player as every other surface does (the chosen name, else the pseudonym)
 * and never carries an `attemptKey`, a seed or a turn count.
 *
 * A day or week that started again on new floors (doc 87 §12) shows the
 * attempts since: `restartedAt` says when, and the results from before stay
 * stored, on no board.
 */
export const SEEDED_BOARD_LIMITS = {
    /** The caller and at most `FRIEND_LIMITS.maxFriends` friends, one row each. */
    maxRows: FRIEND_LIMITS.maxFriends + 1,
} as const;

/** `GET /pmd/seeded/board`: which board. `key` must name a real day (`daily`) or week (`weekly`). */
export const SeededBoardQuerySchema = z.object({
    mode: z.enum(SEEDED_ATTEMPT_MODES).meta({
        description: 'Which board: `daily` (the Daily Descent) or `weekly` (the Weekly Trial).',
    }),
    /** A game day key, `2026-12-15`, for `daily`; a game week key, `2026-W51`, for `weekly`. */
    key: z.string().regex(/^\d{4}-(\d{2}-\d{2}|W\d{2})$/).meta({
        description: 'The game day key (`2026-12-15`) for `daily`, or the game week key (`2026-W51`) for `weekly`; a real day or a week its year has.',
    }),
});
export type SeededBoardQuery = z.infer<typeof SeededBoardQuerySchema>;

/** One player's place on the board. */
export const SeededBoardRowSchema = z.object({
    /** 1 for the best; rows tied on floor and `timeMs` share one. */
    rank: z.int().min(1),
    /** The account, as a friends list or player card names it. */
    userId: z.int(),
    /** True on the caller's own row. */
    you: z.boolean(),
    /** The player's chosen name, else their pseudonym. Never the Google account name. */
    alias: z.string(),
    /** The pseudonym's portrait species, as on a player card. */
    aliasAvatar: z.string(),
    /** The deepest floor the attempt reported. */
    floor: FloorSchema,
    outcome: z.enum(SEEDED_ATTEMPT_OUTCOMES),
    /** Server time to the deepest floor: its first receipt minus the open's, in ms. */
    timeMs: z.int().min(0),
    /**
     * The weekly only: the seal the row's rewarded attempt reached, 0 (none)
     * to 5 (doc 87 §10.5). Absent on the daily's rows, on a week from before
     * the weekly reward, and from an api-time older than it.
     */
    seal: SeededSealSchema.optional(),
});
export type SeededBoardRow = z.infer<typeof SeededBoardRowSchema>;

/** `GET /pmd/seeded/board`: the board, best first. Empty when nobody on it has ended an attempt. */
export const SeededBoardResponseSchema = z.object({
    mode: ModeSchema,
    key: z.string(),
    rows: z.array(SeededBoardRowSchema).max(SEEDED_BOARD_LIMITS.maxRows),
    /** When the day or week last started again on new floors: the rows are from after it. Absent when it never did. */
    restartedAt: ServerTimeSchema.optional(),
});
export type SeededBoardResponse = z.infer<typeof SeededBoardResponseSchema>;

// ── the live game's generator ───────────────────────────────────────────────

/**
 * Where the deployed game says which floor generator it carries (doc 87 §12):
 * a file of the game's own site, so it goes live with the build and not
 * before. api-time reads it once a deploy of the game is proved live, and
 * takes that generator into use. pmd-online's `public/generator.json`, held
 * to its `GENERATOR_VERSION` by a spec.
 */
export const SEEDED_LIVE_GENERATOR_PATH = '/generator.json';

/** `generator.json`. */
export const SeededLiveGeneratorSchema = z.object({ generator: GeneratorSchema });
export type SeededLiveGenerator = z.infer<typeof SeededLiveGeneratorSchema>;
