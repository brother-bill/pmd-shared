import { z } from 'zod';
import {
    ACQUISITION_CATALOG_VERSION,
    acquisitionDungeon,
    acquisitionSpecies,
    isAcquisitionPoolMember,
} from './acquisition-catalog.generated';
import type { AcquisitionGender } from './acquisition-catalog.generated';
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
    /** `catalogVersion` is not exactly the server's catalog (C6). */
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

/** The catalog hash, in the generator's format; equality is the server's check (C6). */
export const AcquisitionCatalogVersionSchema = z.string().regex(/^[a-f0-9]{64}$/);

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
 * the catalog the caller names — the catalog half of a slot check, with the
 * catalog's dex number and gender rule on success. Pure: no run, cap, pace or
 * clock is read, so the server orders its own run checks around it.
 *
 * Every lookup is own-property only (the catalog's `acquisitionDungeon` and
 * `acquisitionSpecies`): `dungeonId` and `species` come straight off a request
 * body, and `constructor` or `__proto__` must never resolve to an entry.
 */
export function acquisitionEligibility(query: AcquisitionEligibilityQuery): AcquisitionEligibility {
    if (query.catalogVersion !== ACQUISITION_CATALOG_VERSION) {
        return { eligible: false, code: ACQUISITION_ERRORS.catalogMismatch };
    }
    const dungeon = acquisitionDungeon(query.dungeonId);
    if (!dungeon) return { eligible: false, code: ACQUISITION_ERRORS.dungeonUnknown };
    if (!Number.isInteger(query.floor) || query.floor < 1 || query.floor > dungeon.floors) {
        return { eligible: false, code: ACQUISITION_ERRORS.floorOutOfRange };
    }
    const species = acquisitionSpecies(query.species);
    if (!species || !isAcquisitionPoolMember(query.dungeonId, query.floor, query.species)) {
        return { eligible: false, code: ACQUISITION_ERRORS.speciesNotInPool };
    }
    return { eligible: true, dexNo: species.dexNo, gender: species.gender };
}
