import { z } from 'zod';

/**
 * Whether the signed-in player may open pmd-online's Dev tools (F3, Settings >
 * Dev tools): api-time's `GET /pmd/dev-tools` (ticket #4453).
 *
 * `devTools` is true when the account holds the admin permission
 * `admin:access`, and that is all it says: no role, no other permission, no
 * id. The game used to read `GET /admin/rbac/me` for this, which the admin
 * origin check (audit CT-01) refuses from pmd-online.com, as it should.
 *
 * `z.object` strips unknown keys, as in `turn.ts`: a newer server adding an
 * optional field must not break an older client.
 */
export const DevToolsAccessSchema = z.object({
    devTools: z.boolean(),
});
export type DevToolsAccess = z.infer<typeof DevToolsAccessSchema>;
