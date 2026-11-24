/**
 * @singularity/pmd-contracts: everything `./core.ts` exports (the save blob,
 * the wire schemas, the deterministic generators), and the PMD HTTP routes
 * built on them (`./http/index.ts`).
 *
 * Two modules so the routes can name the whole library: `pmdSchemas`
 * (http/pmd.ts) walks core's exports for its components, which it could not
 * do through this file, as this file exports it.
 */
export * from './core';
export * from './http/index';
