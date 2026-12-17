import { z } from 'zod';

/**
 * PMD's public population (api-time #3524; its README is
 * `apps/api-time/src/app-modules/pmd/population/README.md`): the anonymous
 * heartbeat and install writes the client sends, and the counts
 * `GET /pmd/population` answers with. The admin routes' bodies, which add the
 * last 24 h of `online`, are `PmdAdminPopulation` and `PmdAdminGuestPage` in
 * `@singularity/contracts` (`schemas/admin-pmd.yaml`).
 */

/**
 * A client-random UUIDv4, the only id shape either write route takes. Either
 * case is accepted; the server lowercases it, so one id is one key.
 */
const uuidV4 = () => z.uuid({ version: 'v4' });

/** `POST /pmd/presence/heartbeat`. `sid` is minted per tab and never tied to an account. */
export const PresenceHeartbeatRequestSchema = z.object({ sid: uuidV4() });
export type PresenceHeartbeatRequest = z.infer<typeof PresenceHeartbeatRequestSchema>;

/** `POST /pmd/installs`. `installId` is minted per install and kept in IndexedDB. */
export const InstallRequestSchema = z.object({ installId: uuidV4() });
export type InstallRequest = z.infer<typeof InstallRequestSchema>;

/** `GET /pmd/population`. */
export const PopulationResponseSchema = z.object({
    /** Tabs that sent a heartbeat in the last 90 s; null when the server cannot read them. */
    online: z.number().int().nonnegative().nullable(),
    /** Seats held across Zosma's worlds; null when pmd-world does not answer. */
    inTown: z.number().int().nonnegative().nullable(),
    /** Accounts holding a cloud save. */
    totalPlayers: z.number().int().nonnegative(),
    /** `totalPlayers` plus installs that saved and never signed in. */
    totalTrainers: z.number().int().nonnegative(),
    /**
     * Distinct heartbeat sids counted since the current game day began (02:00
     * America/New_York, `gameDayKey`). A sid is one tab, so a player in two
     * tabs counts twice. Never below `online`. Null when the server cannot
     * read Valkey; absent from a server older than this field.
     */
    playedToday: z.number().int().nonnegative().nullable().optional(),
    /** When this body was assembled; it is served unchanged for 15 s. */
    at: z.iso.datetime(),
});
export type PopulationResponse = z.infer<typeof PopulationResponseSchema>;
