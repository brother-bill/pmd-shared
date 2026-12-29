/**
 * The PMD HTTP routes (api-time's `/pmd/*`, and the Minecraft server's signed
 * `/internal/minecraft/travel/*` and `/internal/minecraft/raid/*`) as route definitions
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
 *
 * Also the signed-in account's Minecraft account link
 * (`/minecraft/account-link*`, `minecraftAccountLink`), which pmd-online's
 * account page calls: not a PMD route (no `/pmd` path, no `Pmd` tag, not in
 * `pmdRoutes`), so contracts lists it in its registry where it always was,
 * and its `httpRoutes.minecraftAccountLink` adds the Minecraft server's
 * signed proof, which stays there.
 */
export { PMD_SCHEMA_ALIASES, pmdRoutes, pmdSchemas } from './pmd';
export type { PmdContractsSchemas, PmdOwnSchemas, PmdSchemas } from './pmd';
export type { PmdSecuritySchemeName } from './document';

export { PmdErrorResponse } from './pmd-common/schemas';
export { PmdHomeUpload } from './pmd-home/schemas';
export { PmdMarketAck } from './pmd-market/schemas';
export { PmdRegistryPage } from './pmd-register/schemas';
export {
    MinecraftAccountLinkAssociation,
    MinecraftAccountLinkChallenge,
    MinecraftAccountLinkConfirmRequest,
    MinecraftAccountLinkError,
    MinecraftAccountLinkPendingConfirmation,
    MinecraftAccountLinkStartRequest,
    MinecraftAccountLinkStartResponse,
    MinecraftAccountLinkState,
} from './minecraft-account-link/schemas';

export * as minecraftAccountLink from './minecraft-account-link/routes';
export * as pmdCafe from './pmd-cafe/routes';
export * as pmdDaily from './pmd-daily/routes';
export * as pmdDevTools from './pmd-dev-tools/routes';
export * as pmdFriendBoards from './pmd-friend-boards/routes';
export * as pmdFriends from './pmd-friends/routes';
export * as pmdGifts from './pmd-gifts/routes';
export * as pmdGuilds from './pmd-guilds/routes';
export * as pmdHome from './pmd-home/routes';
export * as pmdLanterns from './pmd-lanterns/routes';
export * as pmdMarket from './pmd-market/routes';
export * as pmdMinecraftRaid from './pmd-minecraft-raid/routes';
export * as pmdMinecraftTravel from './pmd-minecraft-travel/routes';
export * as pmdOnline from './pmd-online/routes';
export * as pmdPatchNotes from './pmd-patch-notes/routes';
export * as pmdPlayNumbers from './pmd-play-numbers/routes';
export * as pmdPopulation from './pmd-population/routes';
export * as pmdRegister from './pmd-register/routes';
export * as pmdReports from './pmd-reports/routes';
export * as pmdRescue from './pmd-rescue/routes';
export * as pmdRoster from './pmd-roster/routes';
export * as pmdSave from './pmd-save/routes';
export * as pmdSeeded from './pmd-seeded/routes';
export * as pmdSeeds from './pmd-seeds/routes';
export * as pmdStory from './pmd-story/routes';
export * as pmdTransfer from './pmd-transfer/routes';
export * as pmdWares from './pmd-wares/routes';
export * as pmdWiki from './pmd-wiki/routes';
export * as pmdWorld from './pmd-world/routes';
