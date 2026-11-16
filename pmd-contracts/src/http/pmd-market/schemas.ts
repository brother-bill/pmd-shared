/**
 * The Trade Post (market, vault, imports, parcels): the components these routes need that
 * @singularity/pmd-contracts does not hold, listed in `pmdMarketOwnSchemas` under
 * their component names (src/http/pmd.ts merges them into `schemas`).
 */
import { z } from 'zod';

/**
 * api-time's `AckResponseDto`: the answer to a withdrawal ack, which says
 * only that the withdrawal is acknowledged (it may have been already).
 */
export const PmdMarketAck = z.object({
    ok: z.literal(true).meta({ description: 'Always `true`: the withdrawal is acknowledged.' }),
}).meta({ description: 'A withdrawal acknowledged: phase two of a withdrawal has landed.' });

/** This module's own components, by name. */
export interface PmdMarketOwnSchemas {
    PmdMarketAck: typeof PmdMarketAck;
}

export const pmdMarketOwnSchemas: PmdMarketOwnSchemas = { PmdMarketAck };
