/**
 * Seeded runs, phase 2 (pmd-online doc 87 §5.2, SR-4): the server-held seed
 * (`GET /pmd/seeded/today`), recorded attempts (`/pmd/seeded/attempts*`),
 * the friends board that reads them (`GET /pmd/seeded/board`, SR-5's) and
 * the week's one rewarded Weekly Trial attempt (`GET
 * /pmd/seeded/weekly-reward`, doc 87 §10), all of api-time's
 * `PmdSeededController`. The rules and shapes are `../../seeded-attempt.ts`
 * and `../../seeded-reward.ts`; the key and the rows are api-time's.
 */
import { defineRoute, doc } from '@singularity/http-contract';
import {
    EndSeededAttemptRequestSchema,
    LAYOUT_SEED_ERRORS,
    LayoutSaltUnconfiguredResponseSchema,
    OpenSeededAttemptRequestSchema,
    SEEDED_ATTEMPT_ERRORS,
    SeededAttemptResultSchema,
    SeededAttemptTicketSchema,
    SeededBoardQuerySchema,
    SeededBoardResponseSchema,
    SeededCheckpointReceiptSchema,
    SeededCheckpointRequestSchema,
    SeededTodayResponseSchema,
    SeededWeeklyRewardResponseSchema,
} from '../../core';
import { z } from 'zod';
import { PmdErrorResponse, idempotencyKeyHeader, session, signedIn, throttled, uuidParam } from '../pmd-common/schemas';

const E = SEEDED_ATTEMPT_ERRORS;

/** The 503 every seeded route answers while api-time holds no layout salt. */
const saltUnconfigured = {
    503: {
        description: `The server holds no layout salt: \`code\` is \`${LAYOUT_SEED_ERRORS.saltUnconfigured}\`; the run plays offline and is never recorded`,
        body: LayoutSaltUnconfiguredResponseSchema,
    },
} as const;

const attemptKeyParams = z.object({
    attemptKey: uuidParam('The attempt\'s `attemptKey`, from its open.'),
});

export const pmdGetSeededToday = defineRoute({
    operationId: 'pmdGetSeededToday',
    method: 'get',
    path: '/pmd/seeded/today',
    tags: ['PmdSeeded'],
    security: [],
    summary: 'Today\'s Daily Descent seed and this week\'s Weekly Trial seed',
    description: doc`
        The server-held seeds of the game day's Daily Descent and the game
        week's Weekly Trial, each the layout seed of its key under the salt
        of the generator it plays on. A day's seed is released only from
        that game day's start (02:00 New York time), and a week's from its
        Monday's: before then the route answers the day before, and nothing
        of the next day exists anywhere.

        \`generatorVersion\` is the version recorded at the key's first
        release, and \`releasedAt\` that release's time; neither moves
        afterwards. The rest of a run's definition (its segments, the
        weekly's preset) is public and pure (\`seededRunFor\`,
        \`seededWeekFor\`).

        Public: guests play the daily too, they just never record it. Under
        the \`seeded-today\` throttle. 503
        \`${LAYOUT_SEED_ERRORS.saltUnconfigured}\` with no salt secret.
    `,
    responses: {
        200: { description: 'Today\'s daily, this week\'s weekly, and the next game day\'s start', body: SeededTodayResponseSchema },
        ...throttled('seeded-today'),
        ...saltUnconfigured,
    },
});

export const pmdOpenSeededAttempt = defineRoute({
    operationId: 'pmdOpenSeededAttempt',
    method: 'post',
    path: '/pmd/seeded/attempts',
    tags: ['PmdSeeded'],
    security: session,
    summary: 'Open a recorded seeded attempt: its key, seed and the server\'s start',
    description: doc`
        Opens today's Daily Descent attempt or one of this week's Weekly
        Trial attempts, keyed by the server's own game day or week. The
        answer carries the \`attemptKey\` every report names, the seed (as
        \`GET /pmd/seeded/today\` releases it), and \`startedAt\`, the server's
        receipt of this request and the pace clock's zero. Reports are taken
        until \`closesAt\`, the end of the attempt's day or week.

        A retry under the same \`Idempotency-Key\` returns the attempt it
        opened; the same key with a different body is a 422
        \`idempotency-mismatch\`. Refusals are keyed codes as the \`message\`
        (\`SEEDED_ATTEMPT_ERRORS\`), and none opens anything: 409
        \`${E.generatorMismatch}\` when \`generator\` is not the run's
        \`generatorVersion\` (reload for the update; the day's attempt is not
        spent), 409 \`${E.dailySpent}\` for a second daily attempt on the
        same account and game day (\`SEEDED_ATTEMPT_CONFIG.dailyAttemptsPerDay\`).
        The weekly's practice attempts are unlimited.

        \`rewarded: true\` (the weekly only, doc 87 §10.3) opens the game
        week's one rewarded attempt, and the ticket says \`rewarded\`. It is
        spent once opened, however the attempt ends, and pays by its deepest
        accepted floor (\`SEEDED_WEEKLY_REWARD\`). A second rewarded open in
        the week under another \`Idempotency-Key\`, on any device, is 409
        \`${E.rewardSpent}\`; the generator check runs first, so an
        out-of-date build never spends it. A daily with \`rewarded\` is a
        400, as a bad body is. 503
        \`${LAYOUT_SEED_ERRORS.saltUnconfigured}\` with no salt secret.
    `,
    headers: idempotencyKeyHeader(),
    body: OpenSeededAttemptRequestSchema,
    responses: {
        201: { description: 'The attempt (or, on a retry, the one already opened under the key)', body: SeededAttemptTicketSchema },
        400: { description: 'Not a valid body (`rewarded` on a daily included); no `Idempotency-Key` uuid (`idempotency-required`)', body: PmdErrorResponse },
        ...signedIn,
        409: {
            description: `\`${E.generatorMismatch}\`; \`${E.dailySpent}\`: today's daily attempt is already open; or \`${E.rewardSpent}\`: this week's rewarded attempt is already open`,
            body: PmdErrorResponse,
        },
        422: { description: '`idempotency-mismatch`: the key was used for a different request', body: PmdErrorResponse },
        ...throttled('seeded-attempt'),
        ...saltUnconfigured,
    },
});

export const pmdSeededCheckpoint = defineRoute({
    operationId: 'pmdSeededCheckpoint',
    method: 'post',
    path: '/pmd/seeded/attempts/{attemptKey}/checkpoints',
    tags: ['PmdSeeded'],
    security: session,
    summary: 'Report a floor an attempt reached; the server stamps its receipt',
    description: doc`
        Sent as each floor comes up. Floors are monotonic: a floor deeper
        than the attempt's deepest is recorded at the server's receipt time,
        and a repeat of the deepest (a retry through a dropped response)
        answers with its first receipt and records nothing. No
        \`Idempotency-Key\`: the floor is the report's identity.

        A floor past the attempt's own run (\`SEEDED_RUN_FLOORS_BY_MODE\`:
        50 for the daily, 99 for the weekly) is refused as a 400, as a bad
        body is. The body's schema takes floors 1 to
        \`SEEDED_RUN_MAX_FLOORS\` (99), because a checkpoint does not carry
        its mode; the server reads the mode off the attempt.

        The checks run in order, the first failure refusing with its keyed
        code as the \`message\` (\`SEEDED_ATTEMPT_ERRORS\`) and recording
        nothing: 404 \`${E.attemptUnknown}\` (no such attempt of the
        caller's); 409 \`${E.attemptEnded}\` (the attempt has ended); 410
        \`${E.attemptClosed}\` (at or past \`closesAt\`); 409
        \`${E.floorRegressed}\` (below its deepest floor), \`${E.pace}\`
        (floor N sooner than
        \`(N − 1) × SEEDED_ATTEMPT_CONFIG.paceMsPerFloor\` after
        \`startedAt\`).
    `,
    params: attemptKeyParams,
    body: SeededCheckpointRequestSchema,
    responses: {
        201: { description: 'The floor\'s receipt (on a repeat of the deepest floor, its first)', body: SeededCheckpointReceiptSchema },
        400: { description: 'Not a valid body, `floor` past the attempt\'s own run (50 for the daily), or `attemptKey` is not a uuid', body: PmdErrorResponse },
        ...signedIn,
        404: { description: `\`${E.attemptUnknown}\`: no attempt with this \`attemptKey\` belongs to the caller`, body: PmdErrorResponse },
        409: { description: `\`${E.attemptEnded}\`, \`${E.floorRegressed}\` or \`${E.pace}\``, body: PmdErrorResponse },
        410: { description: `\`${E.attemptClosed}\`: received at or after the attempt's \`closesAt\``, body: PmdErrorResponse },
        ...throttled('seeded-report'),
    },
});

export const pmdEndSeededAttempt = defineRoute({
    operationId: 'pmdEndSeededAttempt',
    method: 'post',
    path: '/pmd/seeded/attempts/{attemptKey}/end',
    tags: ['PmdSeeded'],
    security: session,
    summary: 'Close an attempt with its deepest floor, turns and outcome',
    description: doc`
        Closes the attempt and answers with the recorded result. \`floor\`
        is the deepest floor reached: one deeper than the last checkpoint is
        held to the pace rule as a checkpoint would be, and recorded at this
        request's receipt. \`floorAt − startedAt\` is the attempt's time on
        the server's clock; \`turns\` and the depth are the client's word.

        A floor past the attempt's own run (\`SEEDED_RUN_FLOORS_BY_MODE\`:
        50 for the daily, 99 for the weekly) is refused as a 400, and so are
        more turns than its mode allows
        (\`SEEDED_ATTEMPT_CONFIG.maxTurnsByMode\`). The body's schema is
        sized for the longest run (floor 99, \`maxTurns\`), because an end
        does not carry its mode; the server reads the mode off the attempt.

        \`log\`, when sent, is the attempt's input log (doc 87 §5.3, SR-6):
        every command the client accepted, as a token stream bounded by
        \`SEEDED_INPUT_LOG_LIMITS\` so the whole body fits the global JSON
        parser. It is for review, never for the rank; a log that does not
        read back (\`readSeededInputLog\`) is a 400 like any other bad body.

        The week's rewarded attempt (opened with \`rewarded: true\`) is
        granted at its end, and the result's \`reward\` says what it paid:
        every seal up to its deepest accepted floor (\`seededSealFor\`),
        the vault Poké and the Trial Chest's items deposited in the Post
        Vault, and any badge new to the account. Idempotent per account and
        week: the same end again answers the stored grant. A practice
        attempt and the daily carry no \`reward\`.

        The same end again answers with the stored result, even past
        \`closesAt\`; any other end of an ended attempt is 409
        \`${E.attemptEnded}\`. Refusals, in order, recording nothing: 404
        \`${E.attemptUnknown}\`; 409 \`${E.attemptEnded}\`; 410
        \`${E.attemptClosed}\`; 400
        \`${E.clearShort}\` (\`cleared\` on a floor other than the run's
        last); 409 \`${E.floorRegressed}\` (below the deepest checkpoint),
        \`${E.pace}\`.
    `,
    params: attemptKeyParams,
    body: EndSeededAttemptRequestSchema,
    responses: {
        201: { description: 'The recorded result (on a repeat of the same end, the stored one)', body: SeededAttemptResultSchema },
        400: { description: `Not a valid body, \`floor\` or \`turns\` past the attempt's own run (50 floors for the daily), or \`attemptKey\` is not a uuid; \`${E.clearShort}\``, body: PmdErrorResponse },
        ...signedIn,
        404: { description: `\`${E.attemptUnknown}\`: no attempt with this \`attemptKey\` belongs to the caller`, body: PmdErrorResponse },
        409: { description: `\`${E.attemptEnded}\`, \`${E.floorRegressed}\` or \`${E.pace}\``, body: PmdErrorResponse },
        410: { description: `\`${E.attemptClosed}\`: received at or after the attempt's \`closesAt\``, body: PmdErrorResponse },
        ...throttled('seeded-report'),
    },
});

export const pmdGetSeededBoard = defineRoute({
    operationId: 'pmdGetSeededBoard',
    method: 'get',
    path: '/pmd/seeded/board',
    tags: ['PmdSeeded'],
    security: session,
    summary: 'The friends board: your and your friends\' ended attempts at one day or week',
    description: doc`
        The caller's and their friends' ended attempts at one Daily Descent
        (\`mode=daily\`, a game day \`key\`) or one Weekly Trial
        (\`mode=weekly\`, a game week \`key\`), best first. Friends only
        (doc 87 Q7): nobody else's attempt is ever on it. An attempt still
        in play, or never ended, is not.

        The daily ranks each account's one attempt by its deepest floor,
        then by the shortest time to it (\`timeMs\`, the server's receipt
        of that floor minus the open's). The weekly ranks each account's one
        rewarded attempt of the week by the same order (doc 87 §10.5), and
        each of its rows carries the \`seal\` that attempt reached; practice
        attempts are never on it. Rows tied on both share a rank.

        A row names its player by their chosen name, else their pseudonym,
        and carries the floor, the outcome and the server time; never an
        \`attemptKey\`, a seed or a turn count. Any key the mode takes may be
        asked for, past or future: a day nobody played is an empty board.

        Under the \`seeded-board\` throttle. Reads only, and needs no salt.
    `,
    // SeededBoardQuerySchema's very fields, in an object of the route's own
    // (a component is written as one `$ref`, not as its parameters).
    query: z.object(SeededBoardQuerySchema.shape),
    responses: {
        200: { description: 'The board, best first', body: SeededBoardResponseSchema },
        400: { description: '`mode` is not `daily` or `weekly`, or `key` is not a real game day (daily) or game week (weekly) key', body: PmdErrorResponse },
        ...signedIn,
        ...throttled('seeded-board'),
    },
});

export const pmdGetSeededWeeklyReward = defineRoute({
    operationId: 'pmdGetSeededWeeklyReward',
    method: 'get',
    path: '/pmd/seeded/weekly-reward',
    tags: ['PmdSeeded'],
    security: session,
    summary: 'This week\'s rewarded Weekly Trial attempt: unspent, in play, or what it paid',
    description: doc`
        Where the caller's one rewarded Weekly Trial attempt of the server's
        game week stands (doc 87 §10.3): \`unspent\` (none opened; the gate
        offers one), \`in-play\` (opened and not yet settled, with its
        \`attemptKey\`), or \`granted\` (settled, with its \`attemptKey\`
        and the stored \`reward\`).

        A rewarded attempt never ended is settled here once the week's
        \`closesAt\` has passed, from its deepest accepted checkpoint, as at
        the account's next open: no cron. The settlement is the same
        idempotent grant the end makes, so the answer never changes after.

        Under the \`seeded-weekly-reward\` throttle. Needs no salt.
    `,
    responses: {
        200: { description: 'This game week\'s reward, for the caller', body: SeededWeeklyRewardResponseSchema },
        ...signedIn,
        ...throttled('seeded-weekly-reward'),
    },
});

export const pmdSeededRoutes = [
    pmdGetSeededToday,
    pmdOpenSeededAttempt,
    pmdSeededCheckpoint,
    pmdEndSeededAttempt,
    pmdGetSeededBoard,
    pmdGetSeededWeeklyReward,
] as const;
