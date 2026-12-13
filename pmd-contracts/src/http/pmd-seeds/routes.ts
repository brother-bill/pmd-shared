/**
 * Layout seeds (pmd-online doc 87 §9.2.2): `GET /pmd/seeds/layout`, which
 * turns one public seed into the seed its floors are built from, under the
 * salt api-time holds for the caller's generator version. The formats and
 * schemas are `../../layout-seed.ts`; the key and the HMAC are api-time's.
 */
import { defineRoute, doc } from '@singularity/http-contract';
import {
    LAYOUT_SEED_ERRORS,
    LayoutSaltUnconfiguredResponseSchema,
    LayoutSeedGeneratorRetiredResponseSchema,
    LayoutSeedQuerySchema,
    LayoutSeedResponseSchema,
} from '../../core';
import { z } from 'zod';
import { PmdErrorResponse, throttled } from '../pmd-common/schemas';

export const pmdGetLayoutSeed = defineRoute({
    operationId: 'pmdGetLayoutSeed',
    method: 'get',
    path: '/pmd/seeds/layout',
    tags: ['PmdSeeds'],
    security: [],
    summary: 'The layout seed for one public seed, under your generator version',
    description: doc`
        One public seed (an expedition code's \`seed\`, the Share seed line)
        turned into the layout seed its floors are built from, under the salt
        api-time holds for \`generator\`, the client's own generator version.
        The answer echoes the request beside \`layoutSeed\`; the run starts
        from \`layoutSeed | 0\`. One seed per request: there is no batch form.
        Only the expedition domain is ever answered here, never a day's or a
        week's floors.

        Every version from the oldest live one (the version pinned for the
        game day before today) up is answered, a version newer than api-time
        knows of included. Anything older is refused 410
        \`${LAYOUT_SEED_ERRORS.generatorRetired}\` with \`oldestLive\`: the
        build is out of date. With no salt secret configured the route
        answers 503 \`${LAYOUT_SEED_ERRORS.saltUnconfigured}\`, and the client
        plays the run offline on its own floors.

        Public: guests play. Under the \`seed-layout\` throttle.
    `,
    // LayoutSeedQuerySchema's very fields, in an object of the route's own:
    // that schema is a component (PmdLayoutSeedQuery), and the document
    // builder writes a component as one `$ref`, not as its parameters.
    query: z.object(LayoutSeedQuerySchema.shape),
    responses: {
        200: { description: 'The layout seed, with the request echoed', body: LayoutSeedResponseSchema },
        400: { description: '`generator` or `seed` is missing, not plain decimal, or out of range', body: PmdErrorResponse },
        410: {
            description: `\`generator\` is older than the oldest live version: \`code\` is \`${LAYOUT_SEED_ERRORS.generatorRetired}\`, and \`oldestLive\` names that version`,
            body: LayoutSeedGeneratorRetiredResponseSchema,
        },
        ...throttled('seed-layout'),
        503: {
            description: `The server holds no layout salt: \`code\` is \`${LAYOUT_SEED_ERRORS.saltUnconfigured}\`; play the run offline`,
            body: LayoutSaltUnconfiguredResponseSchema,
        },
    },
});

export const pmdSeedsRoutes = [pmdGetLayoutSeed] as const;
