import { z } from 'zod';
import { SEEDED_RUN_MAX_FLOORS } from './seeded-gen';
import { SEEDED_ATTEMPT_OUTCOMES } from './seeded-attempt';
import { SeededSealSchema } from './seeded-reward';
import { readSeededInputLog, type SeededInputLog, type SeededLogActionType } from './seeded-input-log';

/**
 * Seeded runs, phase 3 (pmd-online doc 87 §5.3, SR-7): the public board,
 * its review hold, and Report.
 *
 * - `GET /pmd/seeded/board/public` is the board anyone may read: every
 *   account's rewarded attempt at one Weekly Trial (doc 87 §10.5; its best
 *   attempt in a week from before the weekly reward) or its one attempt at
 *   one Daily Descent, ended, ranked as the friends board ranks (the deepest
 *   floor, then the server's time). **The weekly went public first** because its team and bag come
 *   from the server's table (`SEEDED_WEEKLY_SCHEDULE`), so an edited save
 *   has no way into the run. **The daily joined with SR-8** (doc 87
 *   §5.3.1): it shows only attempts whose team the server holds, judged at
 *   the open (`SeededAttemptTicket.team` is `held`) and again at every read,
 *   so a row whose team is no longer held (an operator confirmed a flag, a
 *   later scan of that revision raised one) leaves the board. The friends
 *   board shows every attempt, as before.
 * - **The review hold.** The top `heldRows` rows show their result marked
 *   `pending` until an admin has looked at the attempt (its checkpoints
 *   against the pace rule, the save's signals and the input log) and
 *   cleared it. An attempt the admin removed is not on the board at all, and
 *   no practice attempt stands in its place (in a week from before the
 *   weekly reward, the account's next best does).
 * - `POST /pmd/seeded/board/reports` is the Report button on a row: a
 *   signed-in player says a result looks wrong. It is a record for an admin
 *   (the attempt joins the review queue, and its account raises the
 *   `seeded_run_reported` admin signal), never a sanction: the row stays
 *   where it is until an admin decides.
 *
 * A row names its player as the friends board does (the chosen name, else
 * the pseudonym) and never carries an account id, an `attemptKey`, a seed
 * or a turn count. `entryId` is the row's handle for Report and nothing
 * else.
 */

/** The modes with a public board: the weekly (SR-7), and the daily, held teams only (SR-8, doc 87 §5.3.1). */
export const SEEDED_PUBLIC_BOARD_MODES = ['weekly', 'daily'] as const;
export type SeededPublicBoardMode = (typeof SEEDED_PUBLIC_BOARD_MODES)[number];

export const SEEDED_PUBLIC_BOARD_LIMITS = {
    /** Rows a board answers, best first. The caller's own row comes beside them (`own`) when it is further down. */
    maxRows: 50,
    /**
     * The review hold: rows ranked this high or higher show `pending` until
     * an admin clears their attempt. Ten is a page an admin can read in a
     * sitting each week (doc 87 §5.3: "the hold and a small board keep that
     * number manageable").
     */
    heldRows: 10,
} as const;

/**
 * Where a row's attempt stands with review.
 *
 * - `pending`: in the hold (ranked within `heldRows`) and no admin has
 *   cleared it yet.
 * - `cleared`: an admin looked at the attempt and let it stand, wherever it
 *   ranks now.
 * - `null`: below the hold and not reviewed: shown as recorded.
 */
export const SEEDED_REVIEW_STATES = ['pending', 'cleared'] as const;
export type SeededReviewState = (typeof SEEDED_REVIEW_STATES)[number];

/**
 * `GET /pmd/seeded/board/public`: which board. `key` must be a game week its
 * year has (`weekly`) or a real game day (`daily`); api-time refuses a key
 * of the other mode as a 400.
 */
export const SeededPublicBoardQuerySchema = z.object({
    mode: z.enum(SEEDED_PUBLIC_BOARD_MODES).meta({
        description: 'Which board: `weekly` (the Weekly Trial) or `daily` (the Daily Descent, held teams only).',
    }),
    key: z.string().regex(/^\d{4}-(\d{2}-\d{2}|W\d{2})$/).meta({
        description: 'The game week key (`2026-W51`) for `weekly`, a week its year has; the game day key (`2026-12-15`) for `daily`, a real day.',
    }),
});
export type SeededPublicBoardQuery = z.infer<typeof SeededPublicBoardQuerySchema>;

/** One account's place on a public board. */
export const SeededPublicBoardRowSchema = z.object({
    /** 1 for the best; rows tied on floor and `timeMs` share one, and the next skips (1, 1, 3). */
    rank: z.int().min(1),
    /** The row's handle for Report (`POST /pmd/seeded/board/reports`). Not an account id. */
    entryId: z.int().min(1),
    /** True on the caller's own row; always false for a guest. */
    you: z.boolean(),
    /** The player's chosen name, else their pseudonym. Never the Google account name. */
    alias: z.string(),
    /** The pseudonym's portrait species, as on a player card. */
    aliasAvatar: z.string(),
    floor: z.int().min(1).max(SEEDED_RUN_MAX_FLOORS),
    outcome: z.enum(SEEDED_ATTEMPT_OUTCOMES),
    /** Server time to the deepest floor: its first receipt minus the open's, in ms. */
    timeMs: z.int().min(0),
    /** `pending` in the hold until cleared, `cleared` once an admin let it stand, else null. */
    review: z.enum(SEEDED_REVIEW_STATES).nullable(),
    /**
     * The weekly only: the seal the row's rewarded attempt reached, 0 (none)
     * to 5 (doc 87 §10.5), as on the friends board. Absent on the daily's
     * rows, on a week from before the weekly reward, and from an api-time
     * older than it.
     */
    seal: SeededSealSchema.optional(),
});
export type SeededPublicBoardRow = z.infer<typeof SeededPublicBoardRowSchema>;

/** `GET /pmd/seeded/board/public`: the board, best first. */
export const SeededPublicBoardResponseSchema = z.object({
    mode: z.enum(SEEDED_PUBLIC_BOARD_MODES),
    key: z.string(),
    /** `SEEDED_PUBLIC_BOARD_LIMITS.heldRows`, so a client says how many rows the hold covers without a constant of its own. */
    heldRows: z.int().min(0),
    rows: z.array(SeededPublicBoardRowSchema).max(SEEDED_PUBLIC_BOARD_LIMITS.maxRows),
    /** The caller's own row when it ranks below `rows`; null when it is among them, or the caller has none (or is a guest). */
    own: SeededPublicBoardRowSchema.nullable(),
    /** As on the friends board: when the day or week last started again on new floors (doc 87 §12). Absent when it never did. */
    restartedAt: z.iso.datetime().optional(),
});
export type SeededPublicBoardResponse = z.infer<typeof SeededPublicBoardResponseSchema>;

// ── POST /pmd/seeded/board/reports ──────────────────────────────────────────

export const SEEDED_REPORT_LIMITS = {
    /** The note's length, in UTF-16 code units, after trimming. */
    noteMaxChars: 500,
    /** Board reports one account may file in any rolling 24 hours (429 `seeded.report-limit` past it). */
    perReporterPerDay: 10,
} as const;

/** The Report button's body: the row, and an optional note for the admin. */
export const SeededBoardReportRequestSchema = z.object({
    /** The row's `entryId`; api-time's ids are Postgres `int4`. */
    entryId: z.int().min(1).max(2_147_483_647),
    note: z.string().max(SEEDED_REPORT_LIMITS.noteMaxChars).optional(),
});
export type SeededBoardReportRequest = z.infer<typeof SeededBoardReportRequestSchema>;

/** The refusals a board report gets, each the error's `message` and an i18n key. */
export const SEEDED_REPORT_ERRORS = {
    /** 404: no public board shows this entry (not ended, removed by an admin, or a daily whose team is not held). */
    entryUnknown: 'seeded.entry-unknown',
    /** 400: the entry is the caller's own attempt. */
    selfReport: 'seeded.self-report',
    /** 409: the caller already reported this entry. */
    alreadyReported: 'seeded.already-reported',
    /** 429: the caller filed `perReporterPerDay` board reports in the last 24 hours. */
    reportLimit: 'seeded.report-limit',
} as const;
export type SeededReportErrorCode = (typeof SEEDED_REPORT_ERRORS)[keyof typeof SEEDED_REPORT_ERRORS];

// ── the input log, summarized for review ────────────────────────────────────

/** One floor of a log, as the admin review view lists it. */
export interface SeededLogFloorSummary {
    /** The floor the run arrived on; 0 for commands logged before any floor marker. */
    readonly floor: number;
    /** Commands logged on it: actions and prompt answers, repeats expanded. */
    readonly commands: number;
    /** Actions by type (`move`, `attack`, …), repeats expanded; a type never used is left out. */
    readonly actions: Readonly<Partial<Record<SeededLogActionType, number>>>;
    /** Secret Bazaar answers on it (`Z` tokens: a stall's sheet closed, with an offer taken or not), repeats expanded; part of `commands`. */
    readonly bazaar: number;
    /** How many times it was played again after a reload (`r` markers on it). */
    readonly resumed: number;
    /** Whether the log admits a gap before it (`~`: a resume with no kept copy of the floor). */
    readonly gap: boolean;
}

/** A log, summarized per floor: what a reviewer reads before the raw stream. */
export type SeededLogSummary =
    | {
          readonly ok: true;
          readonly floors: readonly SeededLogFloorSummary[];
          readonly commands: number;
          readonly truncated: boolean;
      }
    | { readonly ok: false; readonly error: string };

/**
 * A per-floor reading of an input log, for the admin review view. Pure, and
 * read with the one codec (`readSeededInputLog`): a log that does not read
 * back answers why.
 */
export function summarizeSeededInputLog(log: SeededInputLog): SeededLogSummary {
    const read = readSeededInputLog(log);
    if (!read.ok) return { ok: false, error: read.error };
    const floors: { floor: number; commands: number; actions: Partial<Record<SeededLogActionType, number>>; bazaar: number; resumed: number; gap: boolean }[] = [];
    let current: (typeof floors)[number] | null = null;
    let pendingGap = false;
    let commands = 0;
    const open = (floor: number): (typeof floors)[number] => {
        const next = { floor, commands: 0, actions: {}, bazaar: 0, resumed: 0, gap: pendingGap };
        pendingGap = false;
        floors.push(next);
        return next;
    };
    for (const entry of read.entries) {
        if (entry.kind === 'floor') {
            current = open(entry.floor);
            continue;
        }
        if (entry.kind === 'gap') {
            pendingGap = true;
            continue;
        }
        current ??= open(0);
        if (entry.kind === 'resumed') {
            current.resumed += 1;
            continue;
        }
        current.commands += 1;
        commands += 1;
        if (entry.kind === 'action') current.actions[entry.type] = (current.actions[entry.type] ?? 0) + 1;
        else if (entry.prompt === 'bazaar') current.bazaar += 1;
    }
    return { ok: true, floors, commands, truncated: read.truncated };
}
