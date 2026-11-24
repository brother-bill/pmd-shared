/**
 * The guild register and wild-recruit acquisition: the components these routes need that
 * the library's core (`../core.ts`) does not hold, listed in `pmdRegisterOwnSchemas` under
 * their component names (src/http/pmd.ts merges them into `pmdSchemas`).
 */
import { RegisteredPokemonSchema, pageOf } from '../../core';

/** `GET /pmd/registry`: one page of the caller's register (api-time's `RegistryPageDto`). */
export const PmdRegistryPage = pageOf(RegisteredPokemonSchema);

/** This module's own components, by name. */
export interface PmdRegisterOwnSchemas {
    PmdRegistryPage: typeof PmdRegistryPage;
}

export const pmdRegisterOwnSchemas: PmdRegisterOwnSchemas = { PmdRegistryPage };
