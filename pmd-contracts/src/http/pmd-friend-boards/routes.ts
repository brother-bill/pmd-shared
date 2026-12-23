/**
 * The friend boards (pmd-online doc 64 §16.6): sending the caller's result
 * (`PUT /pmd/friend-boards/{board}/{key}`) and the ranking of the caller and
 * their friends (`GET /pmd/friend-boards/{board}`). The one board is the
 * Colosseum's Daily Card. The rules and shapes are `../../friend-board.ts`;
 * the rows are api-time's.
 */
import { defineRoute, doc } from '@singularity/http-contract';
import {
    ColosseumDailyResultSchema,
    FRIEND_BOARD_ERRORS,
    FRIEND_BOARD_IDS,
    FriendBoardQuerySchema,
    FriendBoardResponseSchema,
    FriendBoardResultResponseSchema,
    ONLINE_STANDING_ERRORS,
    type MarketErrorCode,
} from '../../core';
import { z } from 'zod';
import { PmdErrorResponse, session, signedIn, throttled } from '../pmd-common/schemas';

const E = FRIEND_BOARD_ERRORS;
const BANNED = ONLINE_STANDING_ERRORS.banned;
/** The account hold's other code: the market's own, outside the market. */
const FROZEN: MarketErrorCode = 'frozen';

const boardParam = z.enum(FRIEND_BOARD_IDS).meta({
    description: 'Which board: `colosseum-daily` (the Colosseum\'s Daily Card, one key a game day).',
});

export const pmdPutFriendBoardResult = defineRoute({
    operationId: 'pmdPutFriendBoardResult',
    method: 'put',
    path: '/pmd/friend-boards/{board}/{key}',
    tags: ['PmdFriendBoards'],
    security: session,
    summary: 'Send the caller\'s result for one key of a friend board',
    description: doc`
        Records the caller's finished Daily Card for one game day, for their
        friends to see. The result is the client's word: the server checks
        who sent it, the day, that it is the account's first for the day, and
        that the card's rules can give it. It pays nothing.

        **The first result received stays**, for the account and the key,
        across save slots and devices. The answer is the stored result, and
        \`counted\` says whether it is the one this request sent. Sending the
        same result again is therefore harmless, answers \`counted: true\`
        and takes no \`Idempotency-Key\`; a different one answers the stored
        result with \`counted: false\`.

        Refusals, in this order, none writing anything: 403 while the account
        is held, its \`code\` \`${BANNED}\` (a ban is in force) or
        \`${FROZEN}\` (the account is under review); 409 \`${E.closed}\` when
        \`key\` is not today's game day or the one before by the server's
        clock (\`friendBoardKeysOpen\`); 400 \`${E.impossible}\` when no run
        could end so (\`colosseumDailyResultFits\`). The last two are the
        \`message\` (\`FRIEND_BOARD_ERRORS\`). Under the
        \`friend-board-write\` throttle.
    `,
    params: z.object({
        board: boardParam,
        key: FriendBoardQuerySchema.shape.key,
    }),
    body: ColosseumDailyResultSchema,
    responses: {
        200: { description: 'The account\'s stored result for the key, and whether it is the one just sent', body: FriendBoardResultResponseSchema },
        400: { description: `Not a valid body, no such \`board\`, or \`key\` is not a real game day key; \`${E.impossible}\`: the card's rules cannot give this result`, body: PmdErrorResponse },
        ...signedIn,
        403: { description: `\`${BANNED}\`: a ban is in force; \`${FROZEN}\`: the account is under review`, body: PmdErrorResponse },
        409: { description: `\`${E.closed}\`: \`key\` is not today's game day or the one before`, body: PmdErrorResponse },
        ...throttled('friend-board-write'),
    },
});

export const pmdGetFriendBoard = defineRoute({
    operationId: 'pmdGetFriendBoard',
    method: 'get',
    path: '/pmd/friend-boards/{board}',
    tags: ['PmdFriendBoards'],
    security: session,
    summary: 'A friend board: the caller\'s and their friends\' results for one key',
    description: doc`
        The caller's and their friends' results on one game day's Daily Card.
        Friends only: nobody else's result is ever on it. A friend whose
        account is held (banned or under review) is left off while the hold
        lasts, and so is the caller's own row while theirs is; a held account
        may still read the board.

        Ranked by bouts won, then by the Poké paid; rows tied on both share a
        rank, and the next rank skips (1, 1, 3). **Ranks are counted within
        each \`code\`**: two builds can deal different cards on one day, and
        results on different cards do not compare. Rows of one \`code\` are
        best first.

        \`friends\` is how many friends the caller has, so a client can tell
        a board nobody has played from a caller with no friends yet. Today's
        results are answered whether or not the caller has finished the card:
        holding them back until then is the game's to do.

        Any game day may be asked for: a day nobody played is an empty board.
        Under the \`friend-board-read\` throttle. Reads only.
    `,
    params: z.object({ board: boardParam }),
    // FriendBoardQuerySchema's very fields, in an object of the route's own
    // (a component is written as one `$ref`, not as its parameters).
    query: z.object(FriendBoardQuerySchema.shape),
    responses: {
        200: { description: 'The board, best first within each card code', body: FriendBoardResponseSchema },
        400: { description: 'No such `board`, or `key` is missing or not a real game day key', body: PmdErrorResponse },
        ...signedIn,
        ...throttled('friend-board-read'),
    },
});

export const pmdFriendBoardsRoutes = [pmdPutFriendBoardResult, pmdGetFriendBoard] as const;
