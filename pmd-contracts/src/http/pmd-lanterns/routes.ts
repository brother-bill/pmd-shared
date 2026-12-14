/**
 * The lantern wall (pmd-online doc 92 §5): the game day's sample of other
 * players' lanterns (`GET /pmd/lanterns`) and the account's own one
 * (`PUT /pmd/lanterns/mine`), both of api-time's `PmdLanternsController`.
 * The vocabulary, the numbers and the shapes are `../../lanterns.ts`; the
 * rows are api-time's.
 */
import { defineRoute, doc } from '@singularity/http-contract';
import { LANTERN_ERRORS, LANTERN_WALL, LanternWallResponseSchema, MyLanternResponseSchema, PutMyLanternRequestSchema } from '../../core';
import { z } from 'zod';
import { PmdErrorResponse, optionalSession, session, signedIn, throttled } from '../pmd-common/schemas';

const E = LANTERN_ERRORS;

export const pmdGetLanternWall = defineRoute({
    operationId: 'pmdGetLanternWall',
    method: 'get',
    path: '/pmd/lanterns',
    tags: ['PmdLanterns'],
    security: optionalSession,
    summary: 'Today\'s sample of other players\' lanterns on the lantern wall',
    description: doc`
        The game day's sample: up to ${LANTERN_WALL.sampleSize} lanterns
        written in the last ${LANTERN_WALL.sampleWindowDays} days, ordered by
        a hash of the account and the day key, the same for every caller on
        that game day. A signed-in caller's own lantern is left out of it
        (their client draws it), and a retired word is never in it. \`lit\`
        counts every account's lanterns in the window, retired words left
        out; \`nextRollAt\` is the next game day's start (02:00 New York
        time).

        No entry says whose it is: no row id, account or write time. A word
        is an id from \`LANTERN_WORDS\`; read the body with
        \`parseLanternWall\`, which drops one this client does not know.

        Public: a guest reads the wall too. Held in process for five minutes
        per day key, so a lantern written today may enter today's sample at
        the next refresh. Under the \`lantern-read\` throttle.
    `,
    responses: {
        200: {
            description: 'The day\'s sample and the count',
            body: LanternWallResponseSchema,
            headers: z.object({
                'Cache-Control': z.string().meta({ description: 'Always `no-store`: a signed-in caller\'s answer leaves out their own lantern.' }),
            }),
        },
        ...throttled('lantern-read'),
    },
});

export const pmdPutMyLantern = defineRoute({
    operationId: 'pmdPutMyLantern',
    method: 'put',
    path: '/pmd/lanterns/mine',
    tags: ['PmdLanterns'],
    security: session,
    summary: 'Write the account\'s one lantern, replacing any earlier one',
    description: doc`
        One lantern per account, upserted. The body is the whole of it, so a
        retry through a dropped response is the same request with the same
        result and takes no \`Idempotency-Key\`. The stored row keeps the
        later \`writtenAt\` of the stored and the sent one: a lantern queued
        on an offline device never overwrites a newer one written elsewhere.
        \`writtenAt\` is clamped to no later than the server's now. The 200
        answers the row as stored.

        Refusals are keyed codes as the \`message\` (\`LANTERN_ERRORS\`),
        and none writes anything: 400 \`${E.unknownWord}\` (\`word\` is not
        in \`LANTERN_WORDS\`), 400 \`${E.retiredWord}\` (it is retired).
        There is no once-a-game-day rule here: the client keeps it, and one
        row per account makes a second write harmless. Under the
        \`lantern-write\` throttle, per account.
    `,
    body: PutMyLanternRequestSchema,
    responses: {
        200: { description: 'The account\'s lantern as stored (a newer one when the sent one was older)', body: MyLanternResponseSchema },
        400: { description: `Not a valid body; \`${E.unknownWord}\` or \`${E.retiredWord}\``, body: PmdErrorResponse },
        ...signedIn,
        ...throttled('lantern-write'),
    },
});

export const pmdLanternsRoutes = [pmdGetLanternWall, pmdPutMyLantern] as const;
