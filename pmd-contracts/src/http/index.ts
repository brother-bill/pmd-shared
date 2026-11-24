/**
 * The PMD HTTP routes (api-time's `/pmd/*`, and the Minecraft server's signed
 * `/internal/minecraft/travel/*`) as route definitions
 * (@singularity/http-contract), exported from the package root.
 *
 * pmd-online calls api-time through these; api-time binds its handlers to
 * them; @singularity/contracts lists them in its registry (`pmdRoutes`,
 * `pmdSchemas`) and re-exports each module's namespace in its `httpRoutes`,
 * so api-time's OpenAPI document publishes them. The security schemes they
 * name are that document's (`./document.ts`).
 *
 * One namespace per module, named as contracts' `httpRoutes` names it
 * (`pmdSave` is `pmd-save/routes.ts`).
 */
export { PMD_SCHEMA_ALIASES, pmdRoutes, pmdSchemas } from './pmd';
export type { PmdContractsSchemas, PmdOwnSchemas, PmdSchemas } from './pmd';
export type { PmdSecuritySchemeName } from './document';

export { PmdErrorResponse } from './pmd-common/schemas';
export { PmdHomeUpload } from './pmd-home/schemas';
export { PmdMarketAck } from './pmd-market/schemas';
export { PmdRegistryPage } from './pmd-register/schemas';

export * as pmdDaily from './pmd-daily/routes';
export * as pmdDevTools from './pmd-dev-tools/routes';
export * as pmdFriends from './pmd-friends/routes';
export * as pmdGifts from './pmd-gifts/routes';
export * as pmdHome from './pmd-home/routes';
export * as pmdMarket from './pmd-market/routes';
export * as pmdMinecraftTravel from './pmd-minecraft-travel/routes';
export * as pmdPatchNotes from './pmd-patch-notes/routes';
export * as pmdPopulation from './pmd-population/routes';
export * as pmdRegister from './pmd-register/routes';
export * as pmdRescue from './pmd-rescue/routes';
export * as pmdSave from './pmd-save/routes';
export * as pmdTransfer from './pmd-transfer/routes';
export * as pmdWares from './pmd-wares/routes';
export * as pmdWiki from './pmd-wiki/routes';
export * as pmdWorld from './pmd-world/routes';
