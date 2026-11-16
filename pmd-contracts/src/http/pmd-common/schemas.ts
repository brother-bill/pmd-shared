/**
 * What the PMD routes share that is not in @singularity/pmd-contracts: the
 * shape of a refusal, and the headers and parameters several routes take.
 *
 * The PMD routes' own request and response schemas are pmd-contracts' (the
 * client and api-time validate those very objects); the definitions under
 * `src/http/pmd-*` name them, and `src/http/pmd.ts` gives each its component
 * id.
 */
import { doc, intParam } from '@singularity/http-contract';
import { PAGE_LIMIT_DEFAULT, PAGE_LIMIT_MAX } from '@singularity/pmd-contracts';
import { z } from 'zod';
import { requires } from '../document';

/**
 * A PMD refusal. api-time's PMD services refuse with Nest exceptions, so the
 * body is one of two shapes. A plain refusal is `{ statusCode, message,
 * error }` (a validation failure adds `errors`); many PMD services put their
 * stable key in its `message` (`listing-gone`, `comment_not_found`). A keyed
 * refusal is `{ code, message }` plus whatever else that refusal documents
 * (a 409 save conflict carries the stored save). Each route's response says
 * which, and names the keys (the `*_ERRORS` maps in @singularity/pmd-contracts
 * hold most of them).
 */
export const PmdErrorResponse = z.looseObject({
    statusCode: z.int().optional().meta({ description: 'The HTTP status, on a plain refusal.' }),
    code: z.string().optional().meta({ description: doc`
        The stable key of a keyed refusal (\`save.superseded\`,
        \`already-thanked\`, \`world_closed\`…): what a client branches on.
    ` }),
    message: z.union([z.string(), z.array(z.string())]).meta({ description: doc`
        What went wrong. On a plain refusal from a PMD service this is often
        the refusal's stable key (\`listing-gone\`); the route says when.
        A validation failure's is for people only.
    ` }),
    error: z.string().optional().meta({ description: 'The status text, on a plain refusal (`Bad Request`).' }),
}).meta({ description: doc`
    A refusal from a PMD route: a plain one (\`statusCode\`, \`message\`,
    \`error\`), whose \`message\` may be the refusal's key, or a keyed one
    (\`code\`, \`message\`, and any fields that refusal documents).
` });
export type PmdErrorResponse = z.infer<typeof PmdErrorResponse>;

/**
 * A uuid path parameter. `z.guid()`, published as `format: uuid`: Nest's
 * `ParseUUIDPipe` takes any 8-4-4-4-12 hex in either case, not only an RFC
 * 9562 version and variant, which is what `z.uuid()` would check.
 */
export const uuidParam = (description: string) => z.guid().meta({ description });

/** The `Idempotency-Key` header the market, parcel and travel writes require. */
export const idempotencyKeyHeader = () => z.object({
    // `z.guid()`, as `uuidParam`: the decorator takes any 8-4-4-4-12 hex, either case.
    'Idempotency-Key': z.guid().meta({ description: doc`
        A uuid the client mints for this write and sends again on a retry:
        a retry with the same key replays the first answer instead of acting
        twice. Required; missing or not a uuid is a 400.
    ` }),
});

/**
 * `?cursor&limit`, pmd-contracts' `PageQuerySchema` with parameter codecs:
 * spread into a route's `query`. The cursor is opaque, only ever echoed back
 * from a previous page's `nextCursor`.
 */
export const pageQuery = () => ({
    cursor: z.string().max(256).optional().meta({ description: doc`
        The previous page's \`nextCursor\`, to read the page after it; absent
        for the first page. Opaque: never build or parse one.
    ` }),
    limit: intParam(z.int().min(1).max(PAGE_LIMIT_MAX)).default(PAGE_LIMIT_DEFAULT).meta({ description: `Rows per page, at most ${PAGE_LIMIT_MAX}.` }),
});

/** The refusals every signed-in route shares. */
export const signedIn = {
    401: { description: 'No session, or it has expired', body: PmdErrorResponse },
} as const;

/** A 429 for a route under a named throttle. */
export const throttled = (bucket: string) => ({
    429: { description: `Over the \`${bucket}\` rate limit; retry later`, body: PmdErrorResponse },
}) as const;

/** A signed-in route: api-time's `JwtAuthGuard`, which reads the session cookie. */
export const session = requires('cookieAuth');

/**
 * A `@Public()` route that still reads the session when there is one (a
 * signed-in visitor sees more): no credentials, or the session cookie.
 */
export const optionalSession = [{}, ...requires('cookieAuth')];
