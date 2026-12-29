/**
 * The PMD routes (api-time's `/pmd/*`, the shared raid's public
 * `/minecraft/raid`, and the Minecraft server's signed
 * `/internal/minecraft/travel/*` and `/internal/minecraft/raid/*`) and the
 * components they reach.
 *
 * The schemas are this library's own (`../core.ts`): pmd-online and api-time
 * validate those very objects, so the definitions name them rather than
 * restate them. The library depends on nothing but zod and the zod-only route
 * format (@singularity/http-contract), which the pmd-world image builds before
 * it; @singularity/contracts, which publishes these routes in api-time's
 * document, depends on it.
 *
 * Every zod schema core exports as `<Name>Schema` is a component, `Pmd<Name>`
 * (`<Name>` itself when it already starts with `Pmd`), in contracts'
 * `schemas` like every other component; the document holds the ones a route
 * reaches. A schema core exports under two names is one component, named by
 * its canonical export (`PMD_SCHEMA_ALIASES`). The few components the routes
 * need that core does not hold (the refusal, a page or an ack a DTO builds
 * inline, the home as uploaded) are the routes' own:
 * `pmd-common/schemas.ts` and `pmd-<area>/schemas.ts`.
 */
import type { RouteDefinition } from '@singularity/http-contract';
import * as pmd from '../core';
import type { z } from 'zod';
import { PmdErrorResponse } from './pmd-common/schemas';
import { pmdSaveRoutes } from './pmd-save/routes';
import { pmdRosterRoutes } from './pmd-roster/routes';
import { pmdDailyRoutes } from './pmd-daily/routes';
import { pmdSeedsRoutes } from './pmd-seeds/routes';
import { pmdSeededRoutes } from './pmd-seeded/routes';
import { pmdFriendBoardsRoutes } from './pmd-friend-boards/routes';
import { pmdCafeRoutes } from './pmd-cafe/routes';
import { pmdRescueRoutes } from './pmd-rescue/routes';
import { pmdRegisterOwnSchemas, type PmdRegisterOwnSchemas } from './pmd-register/schemas';
import { pmdRegisterRoutes } from './pmd-register/routes';
import { pmdFriendsRoutes } from './pmd-friends/routes';
import { pmdGuildsRoutes } from './pmd-guilds/routes';
import { pmdGiftsRoutes } from './pmd-gifts/routes';
import { pmdHomeOwnSchemas, type PmdHomeOwnSchemas } from './pmd-home/schemas';
import { pmdHomeRoutes } from './pmd-home/routes';
import { pmdMarketOwnSchemas, type PmdMarketOwnSchemas } from './pmd-market/schemas';
import { pmdMarketRoutes } from './pmd-market/routes';
import { pmdWaresRoutes } from './pmd-wares/routes';
import { pmdWikiRoutes } from './pmd-wiki/routes';
import { pmdPatchNotesRoutes } from './pmd-patch-notes/routes';
import { pmdStoryRoutes } from './pmd-story/routes';
import { pmdLanternsRoutes } from './pmd-lanterns/routes';
import { pmdPlayNumbersRoutes } from './pmd-play-numbers/routes';
import { pmdPopulationRoutes } from './pmd-population/routes';
import { pmdTransferRoutes } from './pmd-transfer/routes';
import { pmdWorldRoutes } from './pmd-world/routes';
import { pmdOnlineRoutes } from './pmd-online/routes';
import { pmdReportsRoutes } from './pmd-reports/routes';
import { pmdDevToolsRoutes } from './pmd-dev-tools/routes';
import { minecraftTravelRoutes } from './pmd-minecraft-travel/routes';
import { minecraftRaidRoutes } from './pmd-minecraft-raid/routes';

/**
 * core's second names for a schema it also exports under another:
 * the component is named by the other one. `pmdSchemas` refuses a duplicate
 * this list does not name, so a new alias is a decision made here.
 */
export const PMD_SCHEMA_ALIASES = [
    /**
     * = `PmdHomeSchema`. The body of `PUT /pmd/homes/mine` names that pipe's
     * input stage, `PmdHomeUpload` (pmd-home/schemas.ts), as the pipe
     * converts one way as a request and another as a response.
     */
    'PutHomeRequestSchema',
    /** = `MintResponseSchema`: a redeem answers as every mint does. */
    'RedeemAcquisitionResponseSchema',
    /** = `RegisteredPokemonSchema`: a vault Pokémon is a register row. */
    'VaultPokemonSchema',
] as const;

type PmdExports = typeof pmd;
type PmdSchemaExport = Exclude<Extract<keyof PmdExports, `${string}Schema`>, (typeof PMD_SCHEMA_ALIASES)[number]>;
/** `FooSchema` is `PmdFoo`, `PmdFooSchema` is `PmdFoo`. */
type PmdComponentName<K extends string> = K extends `Pmd${infer N}Schema` ? `Pmd${N}` : K extends `${infer N}Schema` ? `Pmd${N}` : never;

/** core's schemas by component name. */
export type PmdContractsSchemas = { [K in PmdSchemaExport as PmdComponentName<K>]: PmdExports[K] };

/** The PMD components the routes hold themselves (`src/http/pmd-<area>/schemas.ts`). */
export interface PmdOwnSchemas extends PmdRegisterOwnSchemas, PmdHomeOwnSchemas, PmdMarketOwnSchemas {
    PmdErrorResponse: typeof PmdErrorResponse;
}

export type PmdSchemas = PmdContractsSchemas & PmdOwnSchemas;

const componentName = (exported: string): string =>
    exported.startsWith('Pmd') ? exported.slice(0, -'Schema'.length) : `Pmd${exported.slice(0, -'Schema'.length)}`;

const isSchema = (value: unknown): value is z.ZodType => typeof value === 'object' && value !== null && '_zod' in value;

/** Every PMD component by its name. */
export const pmdSchemas: PmdSchemas = (() => {
    const named: Record<string, z.ZodType> = {};
    const nameOf = new Map<z.ZodType, string>();
    const aliases = new Set<string>(PMD_SCHEMA_ALIASES);
    const members = pmd as unknown as Record<string, unknown>;
    for (const exported of Object.keys(members).sort()) {
        const value = members[exported];
        if (!exported.endsWith('Schema') || !isSchema(value)) continue;
        const canonical = nameOf.get(value);
        if (aliases.has(exported)) {
            if (canonical === undefined) throw new Error(`pmd: ${exported} is listed as an alias but is no other export's schema`);
            continue;
        }
        if (canonical !== undefined) throw new Error(`pmd: ${exported} and ${canonical} are one schema; list the alias in PMD_SCHEMA_ALIASES`);
        const name = componentName(exported);
        if (name in named) throw new Error(`pmd: two exports are named ${name}`);
        named[name] = value;
        nameOf.set(value, exported);
    }
    const own: PmdOwnSchemas = {
        PmdErrorResponse,
        ...pmdRegisterOwnSchemas,
        ...pmdHomeOwnSchemas,
        ...pmdMarketOwnSchemas,
    };
    for (const name of Object.keys(own)) if (name in named) throw new Error(`pmd: ${name} is both a core schema and one of the routes' own`);
    return { ...named, ...own } as unknown as PmdSchemas;
})();

/** Every PMD route, in the document's order. */
export const pmdRoutes: readonly RouteDefinition[] = [
    ...pmdSaveRoutes,
    ...pmdRosterRoutes,
    ...pmdDailyRoutes,
    ...pmdSeedsRoutes,
    ...pmdSeededRoutes,
    ...pmdFriendBoardsRoutes,
    ...pmdCafeRoutes,
    ...pmdRescueRoutes,
    ...pmdRegisterRoutes,
    ...pmdFriendsRoutes,
    ...pmdGuildsRoutes,
    ...pmdGiftsRoutes,
    ...pmdHomeRoutes,
    ...pmdMarketRoutes,
    ...pmdWaresRoutes,
    ...pmdWikiRoutes,
    ...pmdPatchNotesRoutes,
    ...pmdStoryRoutes,
    ...pmdLanternsRoutes,
    ...pmdPopulationRoutes,
    ...pmdPlayNumbersRoutes,
    ...pmdTransferRoutes,
    ...pmdWorldRoutes,
    ...pmdOnlineRoutes,
    ...pmdReportsRoutes,
    ...pmdDevToolsRoutes,
    ...minecraftTravelRoutes,
    ...minecraftRaidRoutes,
];
