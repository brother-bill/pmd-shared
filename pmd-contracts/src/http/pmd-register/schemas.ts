/**
 * The guild register and wild-recruit acquisition: the components these routes need that
 * @singularity/pmd-contracts does not hold, listed in `pmdRegisterOwnSchemas` under
 * their component names (src/http/pmd.ts merges them into `schemas`).
 */
import { RegisteredPokemonSchema, pageOf } from '@singularity/pmd-contracts';

/** `GET /pmd/registry`: one page of the caller's register (api-time's `RegistryPageDto`). */
export const PmdRegistryPage = pageOf(RegisteredPokemonSchema);

/** This module's own components, by name. */
export interface PmdRegisterOwnSchemas {
    PmdRegistryPage: typeof PmdRegistryPage;
}

export const pmdRegisterOwnSchemas: PmdRegisterOwnSchemas = { PmdRegistryPage };
