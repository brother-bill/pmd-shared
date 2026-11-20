/**
 * Whether the signed-in player may open the Dev tools (api-time
 * `PmdDevToolsController`, ticket #4453).
 */
import { defineRoute, doc } from '@singularity/http-contract';
import { DevToolsAccessSchema } from '@singularity/pmd-contracts';
import { session, signedIn, throttled } from '../pmd-common/schemas';

export const pmdGetDevToolsAccess = defineRoute({
    operationId: 'pmdGetDevToolsAccess',
    method: 'get',
    path: '/pmd/dev-tools',
    tags: ['PmdDevTools'],
    security: session,
    summary: 'Whether the signed-in player may open the Dev tools',
    description: doc`
        \`devTools\` is true when the caller's account holds the admin
        permission \`admin:access\`, and false otherwise. Read-only, for the
        caller alone, and says nothing else about their roles or permissions.
        pmd-online shows F3 and Settings > Dev tools on it.

        This, not \`GET /admin/rbac/me\`, is the game's question: every
        \`/admin\` request signed in with the session cookie must come from the
        admin console's origin, so pmd-online.com is refused there. Answering
        true grants nothing on \`/admin\` itself, where every route still checks
        its own permission.
    `,
    responses: {
        200: { description: 'The answer for the caller', body: DevToolsAccessSchema },
        ...signedIn,
        ...throttled('dev-tools-read'),
    },
});

export const pmdDevToolsRoutes = [pmdGetDevToolsAccess] as const;
