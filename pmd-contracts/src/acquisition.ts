import { z } from 'zod';
import { ACQUISITION_CATALOG, ACQUISITION_CATALOG_VERSION } from './acquisition-catalog.generated';
import type {
    AcquisitionCatalog,
    AcquisitionDungeon,
    AcquisitionGender,
    AcquisitionSpecies,
} from './acquisition-catalog.generated';
import { MintResponseSchema } from './register';
import { RunLoadoutSchema } from './run-loadout';
import { SaveSlotIdSchema } from './save-slots';

/**
 * The wild-recruit acquisition protocol, v1 (pmd-online doc 28 §3.1).
 *
 * The server authors a recruit's identity (dex number, coat, gender) and
 * hands it to the client BEFORE the offer is shown; accepting writes the
 * roster entry under the id the server reserved, and redemption seals it as
 * a register row with origin `'recruit'` (decision C3: no new origin). Three
 * calls, all under `/pmd/registry/acquisition/*`:
 *
 *  1. open a run   — `POST …/runs`                → `AcquisitionRunGrant`
 *  2. reserve slot — `POST …/runs/:runKey/slots`  → `AcquisitionSlotGrant`
 *  3. redeem       — `POST …/redeem`              → the existing `MintResponse`
 *
 * No request carries a timestamp, a seed or a coat. `z.object` strips any
 * that are sent, so the server cannot read one even by mistake: every time
 * that anchors anything is the server's receipt time.
 */

// ── versions and tuning ─────────────────────────────────────────────────────

/**
 * Bumped by any change to a request or response shape, a check's meaning, a
 * key's meaning, a cap's counting rule or the catalog's shape (§3.1.15). A
 * pool change moves `ACQUISITION_CATALOG_VERSION` instead.
 */
export const ACQUISITION_PROTOCOL_VERSION = 1 as const;

/**
 * Where a server-granted recruit came from. Only wild recruits in v1; the
 * pond stays out and fails closed (§3.1.13), so adding `'pond'` here is a
 * protocol bump, not a content change.
 */
export const ACQUISITION_SOURCES = ['wild'] as const;
export const AcquisitionSourceSchema = z.enum(ACQUISITION_SOURCES);

/**
 * Which way into a dungeon a run grant is for
 * (`OpenAcquisitionRunRequest.entryKind`, job 9023). Only an `'expedition'`
 * takes wild recruits (doc 28 §3.1.9 step 1); the other kinds ask for a run
 * grant only to carry their loadout to the server, so a bag lost with the
 * run can be restored and checked like an expedition's. pmd-online's
 * `CapRunKind` minus the tutorial, whose bag is not the save's.
 */
export const RUN_ENTRY_KINDS = ['expedition', 'story', 'pit', 'raid', 'dojo'] as const;
export const RunEntryKindSchema = z.enum(RUN_ENTRY_KINDS);
export type RunEntryKind = z.infer<typeof RunEntryKindSchema>;

const HOUR_MS = 60 * 60 * 1_000;

/**
 * The §3.1.6 caps and the §3.1.7 windows, design values until api-time
 * enforces them. Every count and window is measured from SERVER receipt
 * times; a slot counts the moment it is granted, redeemed or not.
 *
 * The rare-coat chance is not here: it is a catalog value
 * (`ACQUISITION_CATALOG.rareCoatChance`, generated from the client's
 * `BALANCE.shinySpawnChance`), so a change to it moves the catalog version.
 */
export const ACQUISITION_CONFIG = {
    /** Slots a run may be granted. */
    slotsPerRun: 3,
    /** Slots an account may be granted per game day ("disclosed attempts"). */
    slotsPerDay: 8,
    /** Rare-coat slots per game day. Past it a slot is plain, never refused. */
    rareCoatsPerDay: 1,
    /** Run grants per game day: bounds stored rows, not gameplay (C12). */
    runGrantsPerDay: 60,
    /**
     * Loadout-only run grants (an `entryKind` other than `'expedition'`) per
     * game day, counted apart from `runGrantsPerDay` so a day of Pit or story
     * runs never spends the player's expeditions. Bounds stored rows too.
     */
    loadoutRunsPerDay: 60,
    /** Floor N is reachable no sooner than `(N − 1) × paceMsPerFloor` after the run grant. */
    paceMsPerFloor: 15_000,
    /** Slots are granted only this long after the run grant's receipt. */
    runWindowMs: 12 * HOUR_MS,
    /** A slot is redeemable this long after its own receipt — the offline window. */
    redeemWindowMs: 48 * HOUR_MS,
    /** Run, grant and day rows are purged this long after their window closes (C12). */
    retentionMs: 14 * 24 * HOUR_MS,
} as const;

/** Wire bounds shared by the request and response shapes. */
export const ACQUISITION_LIMITS = {
    /** Dungeon ids and party run ids (`MAX_ID_CHARS` in pmd-online's parse gate). */
    idChars: 64,
    /** Species names, as the starter and partner mints bound them. */
    speciesChars: 40,
    /** The deepest regular floor any dungeon can have; the catalog decides the real depth. */
    maxFloor: 100,
} as const;

// ── refusals ────────────────────────────────────────────────────────────────

/**
 * Keyed refusals, in the order §3.1.5 checks them. The code IS the exception
 * message (the market's convention), and it is an i18n key: a client turns it
 * into its own string and never shows or matches prose. Refusals are logged,
 * never sanctioned (C7); every one of them leaves the recruit local and
 * unsealed.
 */
export const ACQUISITION_ERRORS = {
    /** `protocolVersion` is not one this server speaks. */
    protocolUnsupported: 'acquisition.protocol-unsupported',
    /**
     * `catalogVersion` is neither the server's current catalog nor the one
     * before it (C6; owner 2026-12-20, #7062). The refusal carries the
     * server's current version (`AcquisitionCatalogMismatchRefusalSchema`).
     */
    catalogMismatch: 'acquisition.catalog-mismatch',
    /** Run grant: the dungeon is not in the catalog. */
    dungeonUnknown: 'acquisition.dungeon-unknown',
    /** Run grant: the account has spent `runGrantsPerDay` this game day. */
    runDayCap: 'acquisition.run-day-cap',
    /** Slot: no run with this `runKey` belongs to the caller. */
    runUnknown: 'acquisition.run-unknown',
    /** Slot: received after the run's `slotsUntil`. */
    runExpired: 'acquisition.run-expired',
    /** Slot: `floor` is outside `1..` the dungeon's catalog depth. */
    floorOutOfRange: 'acquisition.floor-out-of-range',
    /** Slot: `floor` is below the run's last granted slot floor. */
    floorRegressed: 'acquisition.floor-regressed',
    /** Slot: the floor was reached faster than `paceMsPerFloor` allows. */
    pace: 'acquisition.pace',
    /** Slot: the species is not in the catalog pool for that dungeon and floor. */
    speciesNotInPool: 'acquisition.species-not-in-pool',
    /** Slot: the run already holds `slotsPerRun` slots. */
    runCap: 'acquisition.run-cap',
    /** Slot: the account already holds `slotsPerDay` slots this game day. */
    dayCap: 'acquisition.day-cap',
    /** Redeem: no grant of the caller's matches both keys. */
    grantUnknown: 'acquisition.grant-unknown',
    /** Redeem: received after `redeemBy`, and never redeemed before it. */
    grantExpired: 'acquisition.grant-expired',
    /** Redeem: the account already holds `REGISTER_CONFIG.rosterCap` active rows. */
    rosterCap: 'acquisition.roster-cap',
} as const;

export const ACQUISITION_ERROR_CODES = Object.values(ACQUISITION_ERRORS);
export type AcquisitionErrorCode = (typeof ACQUISITION_ERRORS)[keyof typeof ACQUISITION_ERRORS];

// ── keys and versions on the wire ───────────────────────────────────────────

/** One run of one account; minted at the run grant, never shared by a party. */
export const AcquisitionRunKeySchema = z.uuid();
/** One authorized recruit offer; becomes the register row's `originKey`. */
export const AcquisitionSlotKeySchema = z.uuid();
/** The id the register row WILL have; the roster entry is created under it. */
export const AcquisitionKeySchema = z.uuid();

/**
 * A request's protocol version. Any positive integer parses, so a version
 * the server does not speak is the keyed `protocol-unsupported`, not a bare
 * validation 400 the client cannot tell from a bug.
 */
const RequestProtocolVersionSchema = z.number().int().positive();

/**
 * The catalog hash, in the generator's format. The server's check (C6) is
 * equality with one of the catalogs it accepts: its current one and the one
 * before it (`acquisitionEligibilityIn`).
 */
export const AcquisitionCatalogVersionSchema = z.string().regex(/^[a-f0-9]{64}$/);

/**
 * The 400 body of an `acquisition.catalog-mismatch` refusal, on a run open or
 * a slot reserve: the request named a catalog that is neither the server's
 * current one nor the one before it. `catalogVersion` is the server's CURRENT
 * version, so a client can tell "the server moved on" (a newer build will
 * speak it) from "this build is ahead of the server" (wait for its deploy).
 * The key is both `code` and `message`, the keyed shape of `PmdErrorResponse`.
 * Extra fields a server adds (`error`) are stripped, never refused.
 */
export const AcquisitionCatalogMismatchRefusalSchema = z.object({
    statusCode: z.literal(400),
    code: z.literal(ACQUISITION_ERRORS.catalogMismatch),
    message: z.literal(ACQUISITION_ERRORS.catalogMismatch),
    catalogVersion: AcquisitionCatalogVersionSchema,
});
export type AcquisitionCatalogMismatchRefusal = z.infer<
    typeof AcquisitionCatalogMismatchRefusalSchema
>;

const ServerTimeSchema = z.iso.datetime();
const DungeonIdSchema = z.string().min(1).max(ACQUISITION_LIMITS.idChars);
const SpeciesSchema = z.string().min(1).max(ACQUISITION_LIMITS.speciesChars);
const FloorSchema = z.number().int().min(1).max(ACQUISITION_LIMITS.maxFloor);

// ── 1. open a run ───────────────────────────────────────────────────────────

/**
 * `POST /pmd/registry/acquisition/runs`.
 *
 * `loadout` and `saveSlot` (#6247) and `entryKind` (job 9023) are optional, so
 * a client from before them keeps working and the protocol version stays 1.
 * None is part of the idempotency hash: a retry is the same entry whatever bag
 * or kind it reports, and the run keeps what its first request stored. The
 * loadout cannot refuse the run grant: the server keeps it on the run row for
 * `ACQUISITION_CONFIG.retentionMs` (14 days) past the window and compares it
 * with the last save of `saveSlot` as a report-only signal, after the grant
 * is written (`RunLoadoutSchema` has both rules).
 *
 * `entryKind` absent is `'expedition'`, the only kind a client sent before
 * it. Any other kind is a LOADOUT-ONLY run, which a Pit, raid, story or dojo
 * entry opens to carry its bag:
 *
 * - its `dungeonId` is the activity's id (the Pit's, a raid's, a story
 *   descent's dungeon) and need not be in the catalog, and its
 *   `catalogVersion` is not checked: neither can cost the bag its record.
 *   `acquisition.dungeon-unknown` and `acquisition.catalog-mismatch` are
 *   expedition refusals only;
 * - it counts against `ACQUISITION_CONFIG.loadoutRunsPerDay`, not
 *   `runGrantsPerDay`, and past it is refused `acquisition.run-day-cap`;
 * - it opens no recruit slots: its slot cap is 0, so a reserve on it is
 *   refused `acquisition.run-cap`, and it never counts against `slotsPerDay`;
 * - its grant's `floors` is the catalog depth when the dungeon is in the
 *   catalog and `ACQUISITION_LIMITS.maxFloor` otherwise, as no floor of it is
 *   a recruit floor.
 */
export const OpenAcquisitionRunRequestSchema = z.object({
    protocolVersion: RequestProtocolVersionSchema,
    catalogVersion: AcquisitionCatalogVersionSchema,
    dungeonId: DungeonIdSchema,
    /** The party's shared `RunStartPayload.runId`: an audit link, never evidence. */
    partyRunId: z.string().min(1).max(ACQUISITION_LIMITS.idChars).optional(),
    /** The bag carried in, one row per slot (`RunLoadoutSchema`); `[]` is an empty bag. */
    loadout: RunLoadoutSchema.optional(),
    /** The save slot the run was entered from (`save-slots.ts`); absent is 1. */
    saveSlot: SaveSlotIdSchema.optional(),
    /** Which way in (`RUN_ENTRY_KINDS`); absent is `'expedition'`. */
    entryKind: RunEntryKindSchema.optional(),
});
export type OpenAcquisitionRunRequest = z.infer<typeof OpenAcquisitionRunRequestSchema>;

/** The run grant. `slotsUntil` is `grantedAt + runWindowMs`, both server receipt times. */
export const AcquisitionRunGrantSchema = z.object({
    protocolVersion: z.literal(ACQUISITION_PROTOCOL_VERSION),
    /**
     * The catalog the run was opened under: the request's, which the server
     * accepted as its current or its previous catalog.
     */
    catalogVersion: AcquisitionCatalogVersionSchema,
    runKey: AcquisitionRunKeySchema,
    dungeonId: DungeonIdSchema,
    /** The dungeon's regular depth from the catalog; a boss floor past it is no recruit floor. */
    floors: FloorSchema,
    grantedAt: ServerTimeSchema,
    slotsUntil: ServerTimeSchema,
});
export type AcquisitionRunGrant = z.infer<typeof AcquisitionRunGrantSchema>;

// ── 2. reserve a slot ───────────────────────────────────────────────────────

/** `:runKey` of `POST /pmd/registry/acquisition/runs/:runKey/slots`. */
export const AcquisitionRunParamsSchema = z.object({ runKey: AcquisitionRunKeySchema });

/** The species the client saw faint, and the floor it fainted on. Nothing else. */
export const ReserveAcquisitionSlotRequestSchema = z.object({
    protocolVersion: RequestProtocolVersionSchema,
    catalogVersion: AcquisitionCatalogVersionSchema,
    floor: FloorSchema,
    species: SpeciesSchema,
});
export type ReserveAcquisitionSlotRequest = z.infer<typeof ReserveAcquisitionSlotRequestSchema>;

/**
 * The slot grant: the identity the offer must show. `dexNo` is the
 * catalog's, `shiny` and `gender` the server's CSPRNG rolls (`null` gender is
 * a genderless species). `redeemBy` is `grantedAt + redeemWindowMs`.
 */
export const AcquisitionSlotGrantSchema = z.object({
    protocolVersion: z.literal(ACQUISITION_PROTOCOL_VERSION),
    /** The run's catalog (`AcquisitionRunGrant.catalogVersion`), which the slot was checked against. */
    catalogVersion: AcquisitionCatalogVersionSchema,
    runKey: AcquisitionRunKeySchema,
    slotKey: AcquisitionSlotKeySchema,
    acquisitionKey: AcquisitionKeySchema,
    species: SpeciesSchema,
    dexNo: z.number().int().min(1).max(1025),
    shiny: z.boolean(),
    gender: z.enum(['M', 'F']).nullable(),
    floor: FloorSchema,
    grantedAt: ServerTimeSchema,
    redeemBy: ServerTimeSchema,
});
export type AcquisitionSlotGrant = z.infer<typeof AcquisitionSlotGrantSchema>;

// ── 3. redeem a grant ───────────────────────────────────────────────────────

/**
 * `POST /pmd/registry/acquisition/redeem`. Keys only: species, coat, gender
 * and dates come from the grant row. No `catalogVersion`, because the catalog
 * is not rechecked here — a deploy between grant and redemption must not void
 * an honest recruit.
 */
export const RedeemAcquisitionRequestSchema = z.object({
    protocolVersion: RequestProtocolVersionSchema,
    slotKey: AcquisitionSlotKeySchema,
    acquisitionKey: AcquisitionKeySchema,
});
export type RedeemAcquisitionRequest = z.infer<typeof RedeemAcquisitionRequestSchema>;

/**
 * Redemption answers as every mint does: `pokemon.id` is the
 * `acquisitionKey`, `origin` is `'recruit'`, and a replay returns the same
 * row with `alreadyMinted: true`, even after `redeemBy`.
 */
export const RedeemAcquisitionResponseSchema = MintResponseSchema;

// ── eligibility ─────────────────────────────────────────────────────────────

/**
 * A catalog and the version that names it. The server accepts two: its
 * current catalog and the one before it (owner 2026-12-20, #7062), so a
 * recruit still seals in the gap after an api-time deploy moved the catalog
 * and before the client's own deploy caught up. The current one is
 * `CURRENT_ACQUISITION_CATALOG`; the previous one is
 * `ACQUISITION_CATALOG_PREVIOUS` with `ACQUISITION_CATALOG_PREVIOUS_VERSION`,
 * on the package's `./acquisition-catalog-previous` subpath only, so it never
 * reaches a client bundle.
 */
export interface NamedAcquisitionCatalog {
    readonly version: string;
    readonly catalog: AcquisitionCatalog;
}

/** The catalog this build was generated with, under its version. */
export const CURRENT_ACQUISITION_CATALOG: NamedAcquisitionCatalog = Object.freeze({
    version: ACQUISITION_CATALOG_VERSION,
    catalog: ACQUISITION_CATALOG,
});

// Own keys only: `dungeonId` and `species` come straight off a request body,
// and `constructor` or `__proto__` must never resolve to an entry.
const own = (record: object, key: string): boolean =>
    Object.prototype.hasOwnProperty.call(record, key);

/** The first of `catalogs` named `version`, if any. */
export function namedAcquisitionCatalog(
    catalogs: readonly NamedAcquisitionCatalog[],
    version: string,
): NamedAcquisitionCatalog | undefined {
    return catalogs.find(named => named.version === version);
}

/** `acquisitionDungeon` over a given catalog: own keys only. */
export function acquisitionDungeonIn(
    catalog: AcquisitionCatalog,
    dungeonId: string,
): AcquisitionDungeon | undefined {
    return own(catalog.dungeons, dungeonId) ? catalog.dungeons[dungeonId] : undefined;
}

/** `acquisitionSpecies` over a given catalog: own keys only. */
export function acquisitionSpeciesIn(
    catalog: AcquisitionCatalog,
    species: string,
): AcquisitionSpecies | undefined {
    return own(catalog.species, species) ? catalog.species[species] : undefined;
}

/** `isAcquisitionPoolMember` over a given catalog: own keys only. */
export function isAcquisitionPoolMemberIn(
    catalog: AcquisitionCatalog,
    dungeonId: string,
    floor: number,
    species: string,
): boolean {
    const dungeon = acquisitionDungeonIn(catalog, dungeonId);
    if (!dungeon || !Number.isInteger(floor) || floor < 1 || floor > dungeon.floors) return false;
    return dungeon.pool.some(
        entry =>
            entry.species === species &&
            (!entry.floors || (floor >= entry.floors[0] && floor <= entry.floors[1])),
    );
}

export interface AcquisitionEligibilityQuery {
    readonly catalogVersion: string;
    readonly dungeonId: string;
    readonly floor: number;
    readonly species: string;
}

export type AcquisitionEligibility =
    | { readonly eligible: true; readonly dexNo: number; readonly gender: AcquisitionGender }
    | {
          readonly eligible: false;
          readonly code:
              | typeof ACQUISITION_ERRORS.catalogMismatch
              | typeof ACQUISITION_ERRORS.dungeonUnknown
              | typeof ACQUISITION_ERRORS.floorOutOfRange
              | typeof ACQUISITION_ERRORS.speciesNotInPool;
      };

/**
 * Whether `species` could have been recruited on `floor` of `dungeonId` under
 * the catalog the query names, among the `catalogs` the caller accepts — the
 * catalog half of a slot check, with that catalog's dex number and gender
 * rule on success. A version none of them carries is
 * `acquisition.catalog-mismatch`, before anything else is read. Pure: no run,
 * cap, pace or clock is read, so the server orders its own run checks around
 * it.
 *
 * api-time passes `[CURRENT_ACQUISITION_CATALOG, <the previous catalog>]`
 * (the previous one from the `./acquisition-catalog-previous` subpath). Every
 * lookup is own-property only.
 */
export function acquisitionEligibilityIn(
    catalogs: readonly NamedAcquisitionCatalog[],
    query: AcquisitionEligibilityQuery,
): AcquisitionEligibility {
    const named = namedAcquisitionCatalog(catalogs, query.catalogVersion);
    if (!named) return { eligible: false, code: ACQUISITION_ERRORS.catalogMismatch };
    const { catalog } = named;
    const dungeon = acquisitionDungeonIn(catalog, query.dungeonId);
    if (!dungeon) return { eligible: false, code: ACQUISITION_ERRORS.dungeonUnknown };
    if (!Number.isInteger(query.floor) || query.floor < 1 || query.floor > dungeon.floors) {
        return { eligible: false, code: ACQUISITION_ERRORS.floorOutOfRange };
    }
    const species = acquisitionSpeciesIn(catalog, query.species);
    if (!species || !isAcquisitionPoolMemberIn(catalog, query.dungeonId, query.floor, query.species)) {
        return { eligible: false, code: ACQUISITION_ERRORS.speciesNotInPool };
    }
    return { eligible: true, dexNo: species.dexNo, gender: species.gender };
}

/**
 * `acquisitionEligibilityIn` against this build's catalog alone: what a
 * client asks about its own catalog. Anything but exactly
 * `ACQUISITION_CATALOG_VERSION` is `acquisition.catalog-mismatch`.
 */
export function acquisitionEligibility(query: AcquisitionEligibilityQuery): AcquisitionEligibility {
    return acquisitionEligibilityIn([CURRENT_ACQUISITION_CATALOG], query);
}
