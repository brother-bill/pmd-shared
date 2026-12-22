/**
 * The shared clock: board, daily, raid (api-time `PmdController`):
 * `GET /pmd/board`, `GET /pmd/daily`, `POST /pmd/daily/claim`,
 * `GET /pmd/raid` and `POST /pmd/board/complete`.
 */
import { defineRoute, doc } from '@singularity/http-contract';
import {
    BoardResponseSchema,
    ClaimDailyRequestSchema,
    ClaimDailyResponseSchema,
    CompleteBoardMissionRequestSchema,
    CompleteBoardMissionResponseSchema,
    DailyResponseSchema,
    RaidResponseSchema,
} from '../../core';
import { z } from 'zod';
import { PmdErrorResponse, session, signedIn, throttled } from '../pmd-common/schemas';

/** A day key as the services read it: `YYYY-MM-DD`. */
const dayKeyPattern = /^\d{4}-\d{2}-\d{2}$/;

export const pmdGetBoard = defineRoute({
    operationId: 'pmdGetBoard',
    method: 'get',
    path: '/pmd/board',
    tags: ['PmdDaily'],
    security: [],
    summary: 'The day\'s deterministic mission board',
    description: doc`
        The mission board for one game day: the same pure function
        (\`generateDailyBoard\`) the client runs offline, answered here
        because only the server's clock is one every player agrees on. Absent
        \`date\` is today's game day (\`pmdToday\`; the game day starts at
        02:00 America/New_York), and the answer says which day it is.

        Public: the answer is the same for everybody, and guests play. Under
        the \`clock-read\` throttle, keyed by account for a signed-in caller
        and by IP for a guest.
    `,
    query: z.object({
        date: z.string().regex(dayKeyPattern).optional().meta({ description: doc`
            The game day whose board to read, \`YYYY-MM-DD\`; absent is
            today's game day. Anything else is refused with 400.
        ` }),
    }),
    responses: {
        200: { description: 'The board for that game day', body: BoardResponseSchema },
        400: { description: '`date` is not `YYYY-MM-DD`', body: PmdErrorResponse },
        ...throttled('clock-read'),
    },
});

export const pmdGetDaily = defineRoute({
    operationId: 'pmdGetDaily',
    method: 'get',
    path: '/pmd/daily',
    tags: ['PmdDaily'],
    security: [],
    summary: 'The live game day and its content, on the server\'s clock',
    description: doc`
        The game day and its deterministic content (the hub visitor and the
        prize today's coin-flip winners receive), resolved against the
        server's clock: the client can compute all of it offline from the
        shared pure functions, but only the server's clock is one every
        player agrees on. The game day starts at 02:00 America/New_York;
        \`dayRule: 1\` marks a key on that rule. \`serverTime\` is the full ISO
        instant, milliseconds included, so the client can correct its own
        clock against it, net of the round trip.

        Absent \`date\` is now; a \`date\` looks a day up (previewing
        tomorrow, reconciling a cached day). Public: the answer is the same
        for everybody, and guests play. Under the \`clock-read\` throttle,
        keyed by account for a signed-in caller and by IP for a guest.
    `,
    query: z.object({
        date: z.string().regex(dayKeyPattern).optional().meta({ description: doc`
            The game day to read, \`YYYY-MM-DD\`, which must be a real
            calendar date; absent is the live game day. Anything else is
            refused with 400.
        ` }),
    }),
    responses: {
        200: { description: 'The game day and its content', body: DailyResponseSchema },
        400: { description: '`date` is not a valid `YYYY-MM-DD` calendar date', body: PmdErrorResponse },
        ...throttled('clock-read'),
    },
});

export const pmdClaimDaily = defineRoute({
    operationId: 'pmdClaimDaily',
    method: 'post',
    path: '/pmd/daily/claim',
    tags: ['PmdDaily'],
    security: session,
    summary: 'Claim a daily one-shot (coin flip), idempotent per game day',
    description: doc`
        Claims one of the day's one-shots (\`kind\`; today only the coin
        flip). The day is always the server's current game day, never the
        client's: a client-supplied day would let a clock-shifted client
        claim the same reward twice. The outcome is rolled here, never
        reported by the client; a win pays the day's prize, and a vault
        credit beside it.

        Idempotent per (player, game day, \`kind\`): a replay, concurrent or
        not, returns the stored outcome with \`alreadyClaimed: true\` and
        rolls nothing again.
    `,
    body: ClaimDailyRequestSchema,
    responses: {
        201: { description: 'The claim\'s outcome: a fresh roll, or the stored one on a replay', body: ClaimDailyResponseSchema },
        400: { description: '`kind` is not a daily one-shot', body: PmdErrorResponse },
        ...signedIn,
    },
});

export const pmdGetRaid = defineRoute({
    operationId: 'pmdGetRaid',
    method: 'get',
    path: '/pmd/raid',
    tags: ['PmdDaily'],
    security: [],
    summary: 'The live weekly raid, on the server\'s clock',
    description: doc`
        The raid week (its legendary, source dungeon and floor count),
        resolved against the server's clock so every player agrees on which
        legendary is up: the client can compute the same week from the same
        pure function, but two party members either side of a week boundary,
        or one machine with a skewed clock, would otherwise start the same
        seeded run against different bosses. The live week is the game week:
        it rolls on Monday at 02:00 America/New_York, with the game day, and
        \`dayRule: 1\` says so. \`serverTime\` lets a client measure its own
        skew.

        Absent \`week\` is now; a \`week\` looks one up (previewing next week,
        reconciling a parked run). Public: the answer is the same for
        everybody, and guests play. Under the \`clock-read\` throttle, keyed
        by account for a signed-in caller and by IP for a guest.
    `,
    query: z.object({
        week: z.string().regex(/^\d{4}-W(0[1-9]|[1-4]\d|5[0-3])$/).optional().meta({ description: doc`
            The ISO-style week key to read, \`YYYY-Www\` with \`ww\` from 01 to
            53 (\`2026-W31\`); absent is the live game week. Anything else is
            refused with 400.
        ` }),
    }),
    responses: {
        200: { description: 'The raid week', body: RaidResponseSchema },
        400: { description: '`week` does not look like `2026-W31`', body: PmdErrorResponse },
        ...throttled('clock-read'),
    },
});

export const pmdCompleteBoardMission = defineRoute({
    operationId: 'pmdCompleteBoardMission',
    method: 'post',
    path: '/pmd/board/complete',
    tags: ['PmdDaily'],
    security: session,
    summary: 'Record a daily mission completion (idempotent)',
    description: doc`
        Records one notice from a day's board as completed, by its id, and
        answers what it paid; a fresh completion also mints its vault Poké.
        \`postCredit\` says how much, or why none (\`POST_CREDIT_REASONS\`):
        the notice still completes and pays its own reward. Absent from an
        older server.

        \`boardDate\` must be today's game day or yesterday's (the day of
        grace keeps a board accepted just before a rollover completable after
        it); any other date is refused with 400, checked first, before
        anything is read. Idempotent per (player, \`boardDate\`,
        \`missionId\`): a replay, concurrent or not, returns the stored
        outcome with \`alreadyCompleted: true\` and pays nothing again.
        Refused with 404 when \`missionId\` is not on that day's board, and
        with 403 when the mission's dungeon is beyond the player's synced
        unlocks (the save's highest unlocked dungeon).
    `,
    body: CompleteBoardMissionRequestSchema,
    responses: {
        201: { description: 'What the completion paid; `alreadyCompleted` replays pay nothing', body: CompleteBoardMissionResponseSchema },
        400: { description: 'Not a valid completion, or `boardDate` is neither today\'s game day nor yesterday\'s', body: PmdErrorResponse },
        ...signedIn,
        403: { description: 'The mission\'s dungeon is beyond the player\'s synced unlocks', body: PmdErrorResponse },
        404: { description: '`missionId` is not on that day\'s board', body: PmdErrorResponse },
        ...throttled('board-complete'),
    },
});

export const pmdDailyRoutes = [pmdGetBoard, pmdGetDaily, pmdClaimDaily, pmdGetRaid, pmdCompleteBoardMission] as const;
