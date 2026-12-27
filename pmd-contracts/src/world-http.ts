import { defineRoute, doc } from '@singularity/http-contract';
import { z } from 'zod';
import {
    WORLD_CAPACITY_MAX,
    WorldDirectorySchema,
    WorldIdSchema,
    WorldPopulationSchema,
} from './world';

/**
 * pmd-world's own HTTP routes (`apps/pmd-world/src/server.ts`), beside its
 * WebSocket: the public directory and population a game page reads, and the
 * two probes. The relay answers HEAD on each GET as it does the GET, with
 * the headers and no body, and a CORS preflight on `/worlds` and
 * `/population`. Beside them, the one route api-time calls:
 * `POST /guild-marks`.
 *
 * These definitions are pmd-world's contract: libs/contracts builds the
 * registered OpenAPI document `openapi/pmd-world.yaml` from them
 * (`src/pmd-world/registry.ts`), and the relay's `server.spec.ts` holds the
 * routes it serves, and the bodies it answers with, to that document. The
 * WebSocket is the AsyncAPI document beside it, `asyncapi/pmd-world.yaml`.
 *
 * Every GET is public: none reads a credential, and none takes input
 * a caller could get wrong, so none answers a 4xx (the document's lint
 * exceptions say so, in libs/contracts' `.redocly.lint-ignore.yaml`).
 */

/** One world as `GET /health` lists it: every world the relay holds, listed by `/worlds` or not. */
export const WorldHealthWorldSchema = z.object({
    id: WorldIdSchema.meta({ description: 'The world\'s id.' }),
    name: z.string().min(1).max(32).meta({ description: 'Its name.' }),
    population: z.number().int().nonnegative().meta({ description: 'Seats held, away players included.' }),
    capacity: z.number().int().positive().max(WORLD_CAPACITY_MAX).meta({ description: 'Seats in all.' }),
});

/** `GET /health`: the liveness probe's body. */
export const WorldHealthSchema = z.object({
    status: z.literal('ok').meta({ description: 'Always `ok`.' }),
    open: z.boolean().meta({ description: '`WORLD_OPEN`: `false` refuses every `hello` with `closed`.' }),
    population: z.number().int().nonnegative().meta({ description: 'Seats held across every world, away players included.' }),
    worlds: z.array(WorldHealthWorldSchema).meta({ description: 'Every world the relay holds, listed by `/worlds` or not.' }),
});
export type WorldHealth = z.infer<typeof WorldHealthSchema>;

/** `GET /version`: what is running (`apps/pmd-world/src/version.ts`). */
export const WorldVersionSchema = z.object({
    name: z.string().min(1).meta({ description: 'The package, `@singularity/pmd-world`.' }),
    version: z.string().min(1).meta({ description: 'Its `package.json` version, or `unknown`.' }),
    sha: z.string().min(1).meta({ description: 'The singularity commit the image was built from (`BUILD_SINGULARITY_SHA`), or `unknown`.' }),
    builtAt: z.string().min(1).meta({ description: 'When the image was built (`BUILD_TIME`), or `unknown`.' }),
    protocol: z.number().int().positive().meta({ description: 'The newest protocol version the relay speaks (`WORLD_PROTOCOL_VERSION`).' }),
    protocols: z
        .array(z.number().int().positive())
        .min(1)
        .meta({ description: 'Every `hello.v` it accepts (`SUPPORTED_WORLD_PROTOCOL_VERSIONS`).' }),
});
export type WorldVersion = z.infer<typeof WorldVersionSchema>;

const noStore = z.object({
    'Cache-Control': z.literal('no-store').meta({ description: 'Always `no-store`.' }),
});

export const getWorldDirectoryRoute = defineRoute({
    operationId: 'listWorlds',
    method: 'get',
    path: '/worlds',
    tags: ['Worlds'],
    security: [],
    summary: 'The world directory',
    description: doc`
        The worlds a player can join, in fill order: Zosma always, and the
        next world only once every listed one is full ("Zosma 23/50"). An
        emptied overflow world drops off the list. Its \`id\` is what a
        \`hello\` names as \`world\`, or \`auto\` for the fullest world with
        room. \`open\` is \`false\` while the relay refuses every \`hello\`
        with \`closed\`.

        CORS: only the game's own origins (\`WORLD_ALLOWED_ORIGINS\`) may read
        it from a browser.
    `,
    headers: z.object({
        Origin: z
            .string()
            .optional()
            .meta({
                description: doc`
                    The page's origin, which a browser sends by itself. One of
                    the game's origins is echoed in
                    \`Access-Control-Allow-Origin\` (with \`Vary: Origin\`); any
                    other, or none, gets no CORS header and the same body.
                `,
            }),
    }),
    responses: {
        200: {
            description: 'The listed worlds, with their population and capacity',
            body: WorldDirectorySchema,
            headers: noStore.extend({
                'Access-Control-Allow-Origin': z
                    .string()
                    .optional()
                    .meta({ description: 'The request\'s `Origin`, when it is one of the game\'s; absent otherwise.' }),
                Vary: z.literal('Origin').optional().meta({ description: '`Origin`, beside `Access-Control-Allow-Origin`.' }),
            }),
        },
    },
});

export const getWorldPopulationRoute = defineRoute({
    operationId: 'getWorldPopulation',
    method: 'get',
    path: '/population',
    tags: ['Worlds'],
    security: [],
    summary: 'The players in town',
    description: doc`
        Aggregates only (doc 50 §14): the seats held across every world, away
        players included, as they count toward capacity; how many worlds
        \`/worlds\` lists; and when they were counted. No names, aliases or
        ids, so any origin may read it (\`Access-Control-Allow-Origin: *\`).
        The body is counted at most once a second and served unchanged in
        between.
    `,
    responses: {
        200: {
            description: 'The counts, and when they were taken',
            body: WorldPopulationSchema,
            headers: z.object({
                'Cache-Control': z.literal('public, max-age=1').meta({ description: 'Always `public, max-age=1`.' }),
                'Access-Control-Allow-Origin': z.literal('*').meta({ description: 'Always `*`: the body is aggregates only.' }),
            }),
        },
    },
});

export const getWorldHealthRoute = defineRoute({
    operationId: 'getWorldRelayHealth',
    method: 'get',
    path: '/health',
    tags: ['Probes'],
    security: [],
    summary: 'Liveness',
    description: doc`
        The pod's probe: 200 while the process serves, with whether worlds
        are open and each world's population and capacity, listed or not.
        Connections and memory are on the relay's \`stats\` log line only.
    `,
    responses: {
        200: { description: 'Serving', body: WorldHealthSchema, headers: noStore },
    },
});

export const getWorldVersionRoute = defineRoute({
    operationId: 'getWorldRelayVersion',
    method: 'get',
    path: '/version',
    tags: ['Probes'],
    security: [],
    summary: 'The running build',
    description: doc`
        The package version and the singularity commit and time the image was
        built from (\`unknown\` for a local run), and the protocol versions
        this build accepts in \`hello.v\`. During a protocol bump
        \`protocols\` lists two.
    `,
    responses: {
        200: { description: 'The running build', body: WorldVersionSchema, headers: noStore },
    },
});

/** The most bytes `POST /guild-marks` reads of a body. A token is a few hundred. */
export const WORLD_GUILD_MARK_BODY_MAX_BYTES = 2_048;

/** `POST /guild-marks`: the guild mark token (`WorldGuildMarkTokenClaimsSchema`), a compact HS256 JWT. */
export const WorldGuildMarkUpdateSchema = z.object({
    token: z.string().min(1).max(1_024).meta({ description: 'The guild mark token, signed by api-time.' }),
});
export type WorldGuildMarkUpdate = z.infer<typeof WorldGuildMarkUpdateSchema>;

/** The relay's refusal of a request, by a fixed word. */
export const WorldHttpErrorSchema = z.object({
    error: z.string().min(1).max(64).meta({ description: 'Which refusal.' }),
});

export const updateWorldGuildMarkRoute = defineRoute({
    operationId: 'updateWorldGuildMark',
    method: 'post',
    path: '/guild-marks',
    tags: ['Worlds'],
    security: [],
    summary: 'A guild\'s tag or emblem changed',
    description: doc`
        For api-time alone. The body's token says a guild's mark as it is
        now; the relay puts it on every player in town who wears that
        guild's, who then need no new ticket. It touches nobody else and
        answers the same whether anybody wears it. A token older than the
        last one for that guild changes nothing.

        The token is the credential: an HS256 JWT signed with the world
        ticket's key, its \`aud\` \`pmd-world-guild-mark\`, live for at most a
        minute (\`WorldGuildMarkTokenClaimsSchema\` in pmd-contracts).
    `,
    body: WorldGuildMarkUpdateSchema,
    responses: {
        204: { description: 'Taken' },
        400: { description: '`bad_request`: not JSON with a `token`, or longer than the relay reads', body: WorldHttpErrorSchema },
        401: { description: '`unauthorized`: the token is not valid and live', body: WorldHttpErrorSchema },
    },
});

/** Every route, in the document's order. */
export const worldHttpRoutes = [
    getWorldDirectoryRoute,
    getWorldPopulationRoute,
    updateWorldGuildMarkRoute,
    getWorldHealthRoute,
    getWorldVersionRoute,
] as const;
