/**
 * The PMD routes (api-time's `/pmd/*`, and the Minecraft server's signed
 * `/internal/minecraft/travel/*`) and the components they reach.
 *
 * The schemas are @singularity/pmd-contracts': pmd-online and api-time
 * validate those very objects, so the definitions name them rather than
 * restate them, and pmd-contracts depends on nothing but zod and the zod-only
 * route format (@singularity/http-contract, for pmd-world's own routes), which
 * the pmd-world image builds before it. This package depends on it instead.
 *
 * Every zod schema pmd-contracts exports as `<Name>Schema` is a component
 * here, `Pmd<Name>` (`<Name>` itself when it already starts with `Pmd`), in
 * `schemas` like every other component; the document holds the ones a route
 * reaches. A schema pmd-contracts exports under two names is one component,
 * named by its canonical export (`PMD_SCHEMA_ALIASES`). The few components the
 * routes need that pmd-contracts does not hold (the refusal, a page or an
 * ack a DTO builds inline, the home as uploaded) are this package's:
 * `pmd-common/schemas.ts` and `pmd-<area>/schemas.ts`.
 */
import type { RouteDefinition } from '@singularity/http-contract';
import * as pmd from '@singularity/pmd-contracts';
import type { z } from 'zod';
import { PmdErrorResponse } from './pmd-common/schemas';
import { pmdSaveRoutes } from './pmd-save/routes';
import { pmdDailyRoutes } from './pmd-daily/routes';
import { pmdRescueRoutes } from './pmd-rescue/routes';
import { pmdRegisterOwnSchemas, type PmdRegisterOwnSchemas } from './pmd-register/schemas';
import { pmdRegisterRoutes } from './pmd-register/routes';
import { pmdFriendsRoutes } from './pmd-friends/routes';
import { pmdGiftsRoutes } from './pmd-gifts/routes';
import { pmdHomeOwnSchemas, type PmdHomeOwnSchemas } from './pmd-home/schemas';
import { pmdHomeRoutes } from './pmd-home/routes';
import { pmdMarketOwnSchemas, type PmdMarketOwnSchemas } from './pmd-market/schemas';
import { pmdMarketRoutes } from './pmd-market/routes';
import { pmdWaresRoutes } from './pmd-wares/routes';
import { pmdWikiRoutes } from './pmd-wiki/routes';
import { pmdPatchNotesRoutes } from './pmd-patch-notes/routes';
import { pmdPopulationRoutes } from './pmd-population/routes';
import { pmdTransferRoutes } from './pmd-transfer/routes';
import { pmdWorldRoutes } from './pmd-world/routes';
import { pmdDevToolsRoutes } from './pmd-dev-tools/routes';
import { minecraftTravelRoutes } from './pmd-minecraft-travel/routes';

/**
 * pmd-contracts' second names for a schema it also exports under another:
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

/** pmd-contracts' schemas by component name. */
export type PmdContractsSchemas = { [K in PmdSchemaExport as PmdComponentName<K>]: PmdExports[K] };

/** The PMD components this package holds itself (`src/http/pmd-<area>/schemas.ts`). */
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
    for (const name of Object.keys(own)) if (name in named) throw new Error(`pmd: ${name} is both pmd-contracts' and this package's`);
    return { ...named, ...own } as unknown as PmdSchemas;
})();

/** Every PMD route, in the document's order. */
export const pmdRoutes: readonly RouteDefinition[] = [
    ...pmdSaveRoutes,
    ...pmdDailyRoutes,
    ...pmdRescueRoutes,
    ...pmdRegisterRoutes,
    ...pmdFriendsRoutes,
    ...pmdGiftsRoutes,
    ...pmdHomeRoutes,
    ...pmdMarketRoutes,
    ...pmdWaresRoutes,
    ...pmdWikiRoutes,
    ...pmdPatchNotesRoutes,
    ...pmdPopulationRoutes,
    ...pmdTransferRoutes,
    ...pmdWorldRoutes,
    ...pmdDevToolsRoutes,
    ...minecraftTravelRoutes,
];
