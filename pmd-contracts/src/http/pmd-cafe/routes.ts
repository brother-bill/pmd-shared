/**
 * The café's Weekly Shift (pmd-online doc 45 §20, #6476): a finished shift's
 * result (`POST /pmd/cafe/weekly/results`) and the friends board that reads
 * them (`GET /pmd/cafe/weekly/board`). The rules and shapes are
 * `../../cafe-weekly.ts`; the rows are api-time's.
 */
import { defineRoute, doc } from '@singularity/http-contract';
import {
    CAFE_WEEKLY_ERRORS,
    CAFE_WEEKLY_LIMITS,
    CafeWeeklyBestSchema,
    CafeWeeklyBoardQuerySchema,
    CafeWeeklyBoardResponseSchema,
    CafeWeeklyResultRequestSchema,
} from '../../core';
import { z } from 'zod';
import { PmdErrorResponse, session, signedIn, throttled } from '../pmd-common/schemas';

const E = CAFE_WEEKLY_ERRORS;

export const pmdRecordCafeWeeklyResult = defineRoute({
    operationId: 'pmdRecordCafeWeeklyResult',
    method: 'post',
    path: '/pmd/cafe/weekly/results',
    tags: ['PmdCafe'],
    security: session,
    summary: 'Record a finished Weekly Shift; the server keeps the week\'s best',
    description: doc`
        Records a finished Weekly Shift and answers with the account's best
        for the week. The server keeps the result with the highest takings,
        so a repeat, or a result that took no more than the stored best,
        answers with the stored best and writes nothing. That is why the
        route takes no \`Idempotency-Key\`.

        \`weekKey\` is the game week the shift was started in. A week that
        is not the server's current game week, by the server's own clock, is
        refused 409 with \`${E.weekClosed}\` as the \`message\`
        (\`CAFE_WEEKLY_ERRORS\`), and nothing is written.

        The takings and the dishes served are the client's word: the server
        knows who sent a result and in which week, not that the shift was
        played. It holds them only to the schema's bounds
        (\`CAFE_WEEKLY_LIMITS\`: takings at most
        ${CAFE_WEEKLY_LIMITS.maxTakings}, dishes at most
        ${CAFE_WEEKLY_LIMITS.maxServed}). Under the \`cafe-weekly-result\`
        throttle.
    `,
    body: CafeWeeklyResultRequestSchema,
    responses: {
        201: { description: 'The account\'s best for the week: this result, or the stored one when it took no more', body: CafeWeeklyBestSchema },
        400: { description: 'Not a valid body', body: PmdErrorResponse },
        ...signedIn,
        409: { description: `\`${E.weekClosed}\`: \`weekKey\` is not the server's current game week`, body: PmdErrorResponse },
        ...throttled('cafe-weekly-result'),
    },
});

export const pmdGetCafeWeeklyBoard = defineRoute({
    operationId: 'pmdGetCafeWeeklyBoard',
    method: 'get',
    path: '/pmd/cafe/weekly/board',
    tags: ['PmdCafe'],
    security: session,
    summary: 'The Weekly Shift\'s friends board: your and your friends\' bests for one week',
    description: doc`
        The caller's and their friends' best Weekly Shift results for one
        game week, highest takings first. Friends only: nobody else's result
        is ever on it. Rows with equal takings share a rank, and the next
        rank skips (1, 1, 3). At most ${CAFE_WEEKLY_LIMITS.maxRows} rows: the
        caller and a full friends list.

        A row names its player by their chosen name, else their pseudonym,
        and carries the takings and the dishes served, both the client's
        word. Any week may be asked for, past or future: a week nobody
        played is an empty board.

        Under the \`cafe-weekly-board\` throttle. Reads only.
    `,
    // CafeWeeklyBoardQuerySchema's very fields, in an object of the route's
    // own (a component is written as one `$ref`, not as its parameters).
    query: z.object(CafeWeeklyBoardQuerySchema.shape),
    responses: {
        200: { description: 'The board, highest takings first', body: CafeWeeklyBoardResponseSchema },
        400: { description: '`key` is not a game week key its year has', body: PmdErrorResponse },
        ...signedIn,
        ...throttled('cafe-weekly-board'),
    },
});

export const pmdCafeRoutes = [pmdRecordCafeWeeklyResult, pmdGetCafeWeeklyBoard] as const;
