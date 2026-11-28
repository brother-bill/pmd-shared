/**
 * The security schemes the PMD routes and the signed-in account's Minecraft
 * account-link routes (`./minecraft-account-link/routes.ts`) name. The
 * schemes themselves (their descriptions, and the travel and raid channels'
 * test vectors, which it imports from `../minecraft-travel-vectors.ts` and
 * `../minecraft-raid-vectors.ts`) are the
 * document's that publishes these routes, api-time's (`libs/contracts/src/http/document.ts`),
 * which checks there, when it compiles, that it declares every name here
 * (`PmdSecuritySchemeName`), and `buildOpenApiDocument` checks every
 * route's requirement again against the document it builds.
 */
import { requirementsOf, type SecurityRequirement } from '@singularity/http-contract';

/** The names only: what a route's `security` refers to. */
const pmdSecuritySchemes = {
    /** Bearer JWT, ngx-auth's `tokenMode: 'bearer'`: the account-link routes take it or the session cookie. */
    bearerAuth: true,
    /** Session JWT in the httpOnly `accessToken` cookie, read by api-time's `JwtAuthGuard`. */
    cookieAuth: true,
    /** The Minecraft mod's signed travel channel (`minecraft-travel-v1`, minecraft-travel.ts). */
    minecraftTravelSignature: true,
    /** The Minecraft mod's signed raid channel (`minecraft-raid-v1`, minecraft-raid.ts). */
    minecraftRaidSignature: true,
} as const;

export type PmdSecuritySchemeName = keyof typeof pmdSecuritySchemes;

/** A route's security, checked against the schemes above when it compiles. */
export const requires: (...schemes: readonly PmdSecuritySchemeName[]) => SecurityRequirement[] = requirementsOf(pmdSecuritySchemes);
