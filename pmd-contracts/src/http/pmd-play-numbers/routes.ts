/**
 * Player numbers (api-time `PmdPlayNumbersController`,
 * `docs/design/player-numbers.md` there): the game says how a run or a
 * minigame ended. The message is `../../play-numbers.ts`.
 */
import { defineRoute, doc } from '@singularity/http-contract';
import { PLAY_NUMBERS_LIMITS, PlayNumbersRequestSchema } from '../../core';
import { PmdErrorResponse, optionalSession } from '../pmd-common/schemas';

const L = PLAY_NUMBERS_LIMITS;

export const pmdSendPlayNumbers = defineRoute({
    operationId: 'pmdSendPlayNumbers',
    method: 'post',
    path: '/pmd/play-numbers',
    tags: ['PmdPlayNumbers'],
    security: optionalSession,
    summary: 'How finished runs and minigames went',
    description: doc`
        Up to ${L.maxMessages} messages, each one finished run (it has a
        \`mode\`) or one minigame visit (it has a \`game\`); the fields are
        pmd-contracts' \`PlayRunMessageSchema\` and
        \`PlayMinigameMessageSchema\`. Each is read on its own: one that is
        not valid, or ended more than 7 days ago, is dropped and does not
        refuse the others.

        A message with \`guest\` is added to totals and thrown away. One
        without it is a signed-in player's: it is added to the same totals
        and kept with the account of the session for ${L.resultDays} days. No
        message names an account. These numbers decide no reward and no
        sanction.

        **204: forget them.** Counted now, counted before (a resend counts
        once, by \`id\`), dropped, or past ${L.perHour} messages an hour for
        the account, or for the address when nobody is signed in. There is no
        429. **401 and 503: keep them and send them again.** The same request
        again never counts a message twice.
    `,
    body: PlayNumbersRequestSchema,
    responses: {
        204: { description: 'Done with, counted or not' },
        400: { description: 'Not a list of 1 to 10 messages', body: PmdErrorResponse },
        401: { description: 'A message is a signed-in player\'s and there is no session, or it has expired. Nothing was counted', body: PmdErrorResponse },
        503: { description: 'Not all of them could be counted now; send the same request again later', body: PmdErrorResponse },
    },
});

export const pmdPlayNumbersRoutes = [pmdSendPlayNumbers] as const;
