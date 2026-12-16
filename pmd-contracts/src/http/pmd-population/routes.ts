/**
 * PMD's public population (api-time `PmdPopulationController`): the count
 * anyone can read, the heartbeat an open tab sends, and the one-time install
 * ping. None needs an account.
 */
import { defineRoute, doc } from '@singularity/http-contract';
import {
    InstallRequestSchema,
    PopulationResponseSchema,
    PresenceHeartbeatRequestSchema,
    SERVER_NOTICE_HEADER,
    SERVER_NOTICE_HEADER_MAX,
    SERVER_RELEASE_HEADER,
    ServerReleaseSchema,
} from '../../core';
import { z } from 'zod';
import { PmdErrorResponse, optionalSession, throttled } from '../pmd-common/schemas';

/**
 * api-time's `POPULATION_LIMITS` and `PRESENCE_TTL_MS` (population.store.ts)
 * and `POPULATION_CACHE_MS` / `POPULATION_COUNTS_MS` (population.service.ts),
 * as the controller states them.
 */
const LIMITS_TEXT =
    'At most 2 per id per 60 s, and 30 distinct ids per address per 10 min; over either, ' +
    'the request still answers 204 and is not counted. No IP address or account id is stored.';

export const pmdGetPopulation = defineRoute({
    operationId: 'pmdGetPopulation',
    method: 'get',
    path: '/pmd/population',
    tags: ['PmdPopulation'],
    security: [],
    summary: 'How many people play PMD Online',
    description: doc`
        Public. \`online\`: tabs that sent a heartbeat in the last 90 s (null if
        unknown). \`inTown\`: seats held in Zosma's worlds (null when the world
        server does not answer). \`totalPlayers\`: accounts with a cloud save,
        counted every 10 min. \`totalTrainers\`: \`totalPlayers\` plus installs
        that saved and never signed in. \`playedToday\`: distinct tabs
        (heartbeat sids) seen since the game day began at 02:00 New York time
        (null if unknown; absent from an older server). The body is assembled
        at most once per 15 s per replica; \`at\` is when. It is the same for
        everyone, so a browser or the edge may hold it that long.
    `,
    responses: {
        200: {
            description: 'The counts',
            body: PopulationResponseSchema,
            headers: z.object({
                'Cache-Control': z.string().meta({ description: 'Always `public, max-age=15`.' }),
            }),
        },
        ...throttled('pmd-population'),
    },
});

export const pmdSendPresenceHeartbeat = defineRoute({
    operationId: 'pmdSendPresenceHeartbeat',
    method: 'post',
    path: '/pmd/presence/heartbeat',
    tags: ['PmdPopulation'],
    security: [],
    summary: 'This tab is playing',
    description: doc`
        \`sid\` is a UUIDv4 the client makes up per tab and never ties to an
        account (either case; the server lowercases it). A tab counts as
        online for 90 s after its last heartbeat.

        ${LIMITS_TEXT}

        Answers 204 whatever happened, counted or not, so a client learns
        nothing from it and has nothing to retry. No auth guard runs, so no
        token is ever read, and there is no 429: an over-limit heartbeat is
        dropped silently.
    `,
    body: PresenceHeartbeatRequestSchema,
    responses: {
        204: {
            description: 'Received, counted or not',
            headers: z.object({
                [SERVER_NOTICE_HEADER]: z.string().max(SERVER_NOTICE_HEADER_MAX).optional().meta({ description: doc`
                    Present only while a server notice is stored: a coming
                    \`restart\`, \`update\` or \`maintenance\`, as compact
                    ASCII JSON of pmd-contracts' \`ServerNoticeSchema\` (\`id\`,
                    \`kind\`, \`startsAt\`, \`seconds\`, \`release\`), at most
                    ${SERVER_NOTICE_HEADER_MAX} characters. Read it with
                    \`parseServerNoticeHeader\`, which answers null for anything
                    malformed or of an unknown kind. Older servers do not send
                    it; older clients ignore it.
                ` }),
                [SERVER_RELEASE_HEADER]: ServerReleaseSchema.optional().meta({ description: doc`
                    The API's build (\`PmdServerRelease\`), derived from both of
                    its commit SHAs and the same on every replica, so a change
                    means a new build is serving. Compare it for equality only.
                    Older servers do not send it; older clients ignore it.
                ` }),
            }),
        },
        400: { description: '`sid` is not a UUIDv4', body: PmdErrorResponse },
    },
});

export const pmdRegisterInstall = defineRoute({
    operationId: 'pmdRegisterInstall',
    method: 'post',
    path: '/pmd/installs',
    tags: ['PmdPopulation'],
    security: optionalSession,
    summary: 'This install has saved a game',
    description: doc`
        \`installId\` is a UUIDv4 the client keeps in IndexedDB, sent once after
        its first save (either case; the server lowercases it). Sent again
        with an access token once the player signs in, it is linked to that
        account so \`totalTrainers\` does not count them twice; an install
        already linked to an account stays with it, and the caller is told
        nothing different. Without a token, or with an expired one, it is
        recorded anonymously. A repeat is a no-op.

        ${LIMITS_TEXT}

        Answers 204 whatever happened, and there is no 429: an over-limit
        install is dropped silently.
    `,
    body: InstallRequestSchema,
    responses: {
        204: { description: 'Received, counted or not' },
        400: { description: '`installId` is not a UUIDv4', body: PmdErrorResponse },
    },
});

export const pmdPopulationRoutes = [pmdGetPopulation, pmdSendPresenceHeartbeat, pmdRegisterInstall] as const;
