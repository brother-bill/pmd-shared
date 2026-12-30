import { z } from 'zod';
import { ACQUISITION_CATALOG, ACQUISITION_CATALOG_VERSION } from './acquisition-catalog.generated';
import type {
    AcquisitionBoss,
    AcquisitionCatalog,
    AcquisitionDungeon,
    AcquisitionGender,
    AcquisitionSpecies,
} from './acquisition-catalog.generated';
import { COAT_NUMBER_MAX } from './coat-roll';
import { LAYOUT_SEED_MAX } from './layout-seed';
import { pageOf } from './paging';
import { MintResponseSchema, RegisteredPokemonSchema } from './register';
import { RunLoadoutSchema } from './run-loadout';
import { SaveSlotIdSchema } from './save-slots';
import { PIT_ORDER_FIXED, pitDungeonOn, type PitRunOrder } from './pit-order';
import { PIT_BOSS_INTERVAL, pitRunOrderFields } from './unlock-ledger';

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
 *
 * Beside those three, and leaving them as they are, a Pokémon that joined on a
 * run can be registered after it ("run numbers, receipts and registering",
 * below). All of it is a new route or an optional field, so the protocol
 * version stays 1.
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
    runGrantsPerDay: 300,
    /**
     * Loadout-only run grants (an `entryKind` other than `'expedition'`) per
     * game day, counted apart from `runGrantsPerDay` so a day of Pit or story
     * runs never spends the player's expeditions. Bounds stored rows too.
     */
    loadoutRunsPerDay: 300,
    /** Floor N is reachable no sooner than `(N − 1) × paceMsPerFloor` after the run grant. */
    paceMsPerFloor: 15_000,
    /** Slots are granted only this long after the run grant's receipt. */
    runWindowMs: 12 * HOUR_MS,
    /** A slot is redeemable this long after its own receipt — the offline window. */
    redeemWindowMs: 48 * HOUR_MS,
    /** Run, grant and day rows are purged this long after their window closes (C12). */
    retentionMs: 14 * 24 * HOUR_MS,
} as const;

/** Registering after a run: what a day holds, and how long a receipt lasts. */
export const REGISTRATION_CONFIG = {
    /** Pokémon an account may register in a game day (`gameDayKey`). */
    registersPerDay: ACQUISITION_CONFIG.slotsPerDay,
    /** How many of those may be bosses in their ordinary coat. */
    ordinaryBossesPerDay: 2,
    /** How long a receipt can be registered, from its `issuedAt`: 30 days. */
    receiptWindowMs: 30 * 24 * HOUR_MS,
    /** A Pit trial's prize has a receipt on every floor divisible by this. */
    pitFloorInterval: 100,
    /** Receipts one request may ask for. */
    receiptsPerRequest: 20,
    /** Receipts one request may register. */
    registersPerRequest: 8,
} as const;

/** Wire bounds shared by the request and response shapes. */
export const ACQUISITION_LIMITS = {
    /** Dungeon ids and party run ids (`MAX_ID_CHARS` in pmd-online's parse gate). */
    idChars: 64,
    /** Species names, as the starter and partner mints bound them. */
    speciesChars: 40,
    /** The deepest regular floor any dungeon can have; the catalog decides the real depth. */
    maxFloor: 100,
    /** The deepest Pit floor a receipt may name. */
    maxPitFloor: 100_000,
    /** The highest coat draw a floor may count to (pmd-online's `COAT_DRAW_MAX`). */
    maxCoatDraw: 100_000,
    /** The highest place in a boss's group, counted from 0. */
    maxBossSlot: 7,
    /** A roster entry's id, as the save bounds it (`SAVE_LIMITS.idMax`). */
    entryIdChars: 128,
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

/**
 * Keyed answers of the receipt and register routes, one per item. A list of
 * its own: pmd-online and api-time each map every `ACQUISITION_ERRORS` code,
 * and an older build must keep compiling and answering as it does. A code the
 * two share is the same string.
 */
export const REGISTRATION_ERRORS = {
    /** Receipt: no run with this `runKey` belongs to the caller. */
    runUnknown: ACQUISITION_ERRORS.runUnknown,
    /** Receipt: this one can't be registered. Final: drop it. */
    notEligible: 'acquisition.not-eligible',
    /** Either: not now. Keep it and send it again later. */
    tryLater: 'acquisition.try-later',
    /** Register: no receipt with this `receiptKey` belongs to the caller. */
    receiptUnknown: 'acquisition.receipt-unknown',
    /** Register: past the receipt's `registerBy`. */
    receiptExpired: 'acquisition.receipt-expired',
    /** Register: no place is left today. The receipt stays. */
    dayCap: ACQUISITION_ERRORS.dayCap,
    /** Register: no place for an ordinary boss is left today. The receipt stays. */
    bossDayCap: 'acquisition.boss-day-cap',
    /** Register: the roster is full (`REGISTER_CONFIG.rosterCap`). The receipt stays. */
    rosterCap: ACQUISITION_ERRORS.rosterCap,
    /** Register: save the game first, then register again. The receipt stays. */
    saveFirst: 'acquisition.save-first',
} as const;

export const REGISTRATION_ERROR_CODES = Object.values(REGISTRATION_ERRORS);
export type RegistrationErrorCode = (typeof REGISTRATION_ERRORS)[keyof typeof REGISTRATION_ERRORS];

// ── keys and versions on the wire ───────────────────────────────────────────

/** One run of one account; minted at the run grant, never shared by a party. */
export const AcquisitionRunKeySchema = z.uuid();
/** One authorized recruit offer; becomes the register row's `originKey`. */
export const AcquisitionSlotKeySchema = z.uuid();
/** The id the register row WILL have; the roster entry is created under it. */
export const AcquisitionKeySchema = z.uuid();
/** One run number; a party's members all name the one its host was given. */
export const RunNumberKeySchema = z.uuid();
/** One receipt, minted by the server. */
export const ReceiptKeySchema = z.uuid();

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
    /**
     * True when the server has not got the request's catalog yet (the game was
     * released first): ask again later. Absent or false: this build is out of
     * date.
     */
    pending: z.boolean().optional(),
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
 * `loadout` and `saveSlot` (#6247), `entryKind` (job 9023), `numberKey`,
 * `pitDay` and `pitRule` are optional, so a client from before them keeps working and the protocol
 * version stays 1.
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
 *   `runGrantsPerDay`, and past it is refused `acquisition.run-day-cap`. Like
 *   an expedition, one that resumes a run does not count again
 *   (`pmdOpenAcquisitionRun`);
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
    /** The run number the run was started with (`RunNumber`); absent when it has none. */
    numberKey: RunNumberKeySchema.optional(),
    /** A Pit run's order of dungeons. */
    ...pitRunOrderFields,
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
    /** The run number the run was opened with; null or absent when it has none. */
    numberKey: RunNumberKeySchema.nullable().optional(),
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

// ── run numbers, receipts and registering ───────────────────────────────────

/**
 * Registering after a run, all under `/pmd/registry/acquisition/*`:
 *
 *  - `POST …/numbers`  → `RunNumber`, before the run's first floor;
 *  - `POST …/receipts` → a `RecruitReceipt` for each Pokémon that joined;
 *  - `GET …/receipts`  → the receipts still open, and today's places;
 *  - `POST …/register` → register rows, for the receipts the player picks.
 *
 * A batch is answered item by item, in the request's order, so one item's
 * refusal never costs another its answer.
 */

/** The Pit's floors go deeper than a dungeon's, so its depth is the bound. */
const FromFloorSchema = z.number().int().min(2).max(ACQUISITION_LIMITS.maxPitFloor);

/** `POST /pmd/registry/acquisition/numbers`. */
export const RunNumberRequestSchema = z.object({
    protocolVersion: RequestProtocolVersionSchema,
    /** The dungeon's id, or the Pit's. */
    dungeonId: DungeonIdSchema,
    /** The seed the run's floors are built from, as an unsigned 32-bit number. */
    layoutSeed: z.number().int().min(0).max(LAYOUT_SEED_MAX),
    /**
     * The first floor the number is for, when the run is already under way:
     * the one after the floor it is asked on. Absent for a number asked before
     * the run's first floor, which is for every floor.
     */
    fromFloor: FromFloorSchema.optional(),
});
export type RunNumberRequest = z.infer<typeof RunNumberRequestSchema>;

/**
 * A run's number: the key its members open their runs with, and the coat
 * number the run's coats are rolled from (`coat-roll.ts`), in the form
 * pmd-online's run start already carries (`RunStartPayload.coatSalt`).
 */
export const RunNumberSchema = z.object({
    protocolVersion: z.literal(ACQUISITION_PROTOCOL_VERSION),
    numberKey: RunNumberKeySchema,
    dungeonId: DungeonIdSchema,
    coatNumber: z.number().int().min(1).max(COAT_NUMBER_MAX),
    issuedAt: ServerTimeSchema,
    /** The request's `fromFloor`. Absent when the number is for every floor, and from a server that does not read the field. */
    fromFloor: FromFloorSchema.optional(),
});
export type RunNumber = z.infer<typeof RunNumberSchema>;

/**
 * How a Pokémon joined: from a floor, as a dungeon's boss, as a Pit trial's
 * prize, or as one of the Pit's mini bosses (pmd-online doc 103).
 *
 * A server from before a kind answers the whole request 400, so ask for a kind
 * it may not have yet in a request of its own.
 */
export const RECEIPT_KINDS = ['wild', 'boss', 'pit', 'pit-mini'] as const;
export const ReceiptKindSchema = z.enum(RECEIPT_KINDS);
export type ReceiptKind = z.infer<typeof ReceiptKindSchema>;

const RecruitGenderSchema = z.enum(['M', 'F']).nullable();
const EntryIdSchema = z.string().min(1).max(ACQUISITION_LIMITS.entryIdChars);

/** What every kind of receipt request names. */
const joinedOnRun = {
    /** The roster entry it joined as. A repeat with the same one gets the same receipt. */
    entryId: EntryIdSchema,
    runKey: AcquisitionRunKeySchema,
    /** The gender the player saw; null for a genderless species. */
    gender: RecruitGenderSchema,
};

/**
 * One Pokémon that joined. The dungeon is the run's, and a boss's or a
 * prize's species is the catalog's. A mini boss's is who the run has on that
 * floor (`pitMiniBossesDrawn`).
 */
export const ReceiptRequestItemSchema = z.discriminatedUnion('kind', [
    z.object({
        kind: z.literal('wild'),
        ...joinedOnRun,
        floor: FloorSchema,
        /** The species that joined, whatever it has evolved into since. */
        species: SpeciesSchema,
        /** A shiny's coat draw on its floor (`wildCoatRoll`); absent for a plain one. */
        coatDraw: z.number().int().min(0).max(ACQUISITION_LIMITS.maxCoatDraw).optional(),
    }),
    z.object({
        kind: z.literal('boss'),
        ...joinedOnRun,
        /** Its place in its group, from 0 (`bossCoatRoll`); 0 for a boss on its own. */
        slot: z.number().int().min(0).max(ACQUISITION_LIMITS.maxBossSlot),
        shiny: z.boolean(),
        /**
         * The floor it was fought on (`acquisitionBossOnFloorIn`): the one
         * after the dungeon's regular floors, or after a story descent's.
         * Absent is the dungeon's own, all a build from before it can say.
         */
        floor: z.number().int().min(1).max(ACQUISITION_LIMITS.maxFloor + 1).optional(),
    }),
    z.object({
        kind: z.literal('pit'),
        ...joinedOnRun,
        /** The trial's floor. */
        floor: z.number().int().min(1).max(ACQUISITION_LIMITS.maxPitFloor),
    }),
    z.object({
        kind: z.literal('pit-mini'),
        ...joinedOnRun,
        /** The mini boss's floor (`isPitMiniBossFloor`). */
        floor: z.number().int().min(1).max(ACQUISITION_LIMITS.maxPitFloor),
        /** The species that joined, whatever it has evolved into since. */
        species: SpeciesSchema,
        /** Its coat (`bossCoatRoll` with slot 0, at a wild Pokémon's odds). */
        shiny: z.boolean(),
    }),
]);
export type ReceiptRequestItem = z.infer<typeof ReceiptRequestItemSchema>;

/** `POST /pmd/registry/acquisition/receipts`. The items may come from several runs. */
export const RequestReceiptsRequestSchema = z.object({
    protocolVersion: RequestProtocolVersionSchema,
    items: z.array(ReceiptRequestItemSchema).min(1).max(REGISTRATION_CONFIG.receiptsPerRequest),
});
export type RequestReceiptsRequest = z.infer<typeof RequestReceiptsRequestSchema>;

/**
 * The kinds a receipt comes back as. A mini boss's is a `boss`, because it
 * counts as one, and a build from before mini bosses goes on reading its list;
 * its `dungeonId`, the Pit's, tells it from a dungeon's own.
 */
export const RecruitReceiptKindSchema = ReceiptKindSchema.exclude(['pit-mini']);
export type RecruitReceiptKind = z.infer<typeof RecruitReceiptKindSchema>;

/**
 * The server's note that this Pokémon joined on this account. It can be
 * registered until `registerBy`, `REGISTRATION_CONFIG.receiptWindowMs` after
 * `issuedAt`, both server times.
 */
export const RecruitReceiptSchema = z.object({
    receiptKey: ReceiptKeySchema,
    /** The roster entry it was asked for: how a save finds its Pokémon. */
    entryId: EntryIdSchema,
    runKey: AcquisitionRunKeySchema,
    kind: RecruitReceiptKindSchema,
    dungeonId: DungeonIdSchema,
    /** The floor it joined on; a dungeon boss's is one past the regular ones, or a story descent's. */
    floor: z.number().int().min(1).max(ACQUISITION_LIMITS.maxPitFloor),
    /** What joined; its roster entry may have evolved since. */
    species: SpeciesSchema,
    dexNo: z.number().int().min(1).max(1025),
    shiny: z.boolean(),
    gender: RecruitGenderSchema,
    issuedAt: ServerTimeSchema,
    registerBy: ServerTimeSchema,
});
export type RecruitReceipt = z.infer<typeof RecruitReceiptSchema>;

/**
 * An item's refusal: a `REGISTRATION_ERRORS` code. A string rather than the
 * closed list, so a code a build does not know leaves the other answers of
 * its batch readable; treat it as `tryLater`.
 */
const RefusalCodeSchema = z.string().min(1).max(64);

/** One item's answer, under the `entryId` it was asked with. */
export const ReceiptResultSchema = z.discriminatedUnion('outcome', [
    z.object({ outcome: z.literal('issued'), entryId: EntryIdSchema, receipt: RecruitReceiptSchema }),
    z.object({ outcome: z.literal('refused'), entryId: EntryIdSchema, code: RefusalCodeSchema }),
]);
export type ReceiptResult = z.infer<typeof ReceiptResultSchema>;

/** One result per item, in the request's order. */
export const RequestReceiptsResponseSchema = z.object({
    protocolVersion: z.literal(ACQUISITION_PROTOCOL_VERSION),
    results: z.array(ReceiptResultSchema).max(REGISTRATION_CONFIG.receiptsPerRequest),
});
export type RequestReceiptsResponse = z.infer<typeof RequestReceiptsResponseSchema>;

/** What is left of the game day (`REGISTRATION_CONFIG`). */
export const RegistrationPlacesSchema = z.object({
    /** Places left today, for any Pokémon. */
    left: z.number().int().min(0),
    /** How many of those an ordinary boss may still take. */
    ordinaryBossesLeft: z.number().int().min(0),
});
export type RegistrationPlaces = z.infer<typeof RegistrationPlacesSchema>;

/** `GET /pmd/registry/acquisition/receipts`: a page of the open receipts, newest first. */
export const ReceiptPageSchema = pageOf(RecruitReceiptSchema).extend({ places: RegistrationPlacesSchema });
export type ReceiptPage = z.infer<typeof ReceiptPageSchema>;

/** `POST /pmd/registry/acquisition/register`: the receipts the player picked, in their order. */
export const RegisterReceiptsRequestSchema = z.object({
    protocolVersion: RequestProtocolVersionSchema,
    receiptKeys: z.array(ReceiptKeySchema).min(1).max(REGISTRATION_CONFIG.registersPerRequest),
});
export type RegisterReceiptsRequest = z.infer<typeof RegisterReceiptsRequestSchema>;

/** One receipt's answer. */
export const RegisterReceiptResultSchema = z.discriminatedUnion('outcome', [
    z.object({
        outcome: z.literal('registered'),
        receiptKey: ReceiptKeySchema,
        /** The roster entry `pokemon` is, which takes `pokemon.id` as every mint's does. */
        entryId: EntryIdSchema,
        /** The register row, with origin `'recruit'`. */
        pokemon: RegisteredPokemonSchema,
        /** True when an earlier request had registered it. */
        alreadyRegistered: z.boolean(),
    }),
    z.object({ outcome: z.literal('refused'), receiptKey: ReceiptKeySchema, code: RefusalCodeSchema }),
]);
export type RegisterReceiptResult = z.infer<typeof RegisterReceiptResultSchema>;

/** One result per receipt, in the request's order, and the places left after them. */
export const RegisterReceiptsResponseSchema = z.object({
    protocolVersion: z.literal(ACQUISITION_PROTOCOL_VERSION),
    results: z.array(RegisterReceiptResultSchema).max(REGISTRATION_CONFIG.registersPerRequest),
    places: RegistrationPlacesSchema,
});
export type RegisterReceiptsResponse = z.infer<typeof RegisterReceiptsResponseSchema>;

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

/** The boss of `dungeonId`, if the catalog lists bosses and the dungeon. */
export function acquisitionBossIn(
    catalog: AcquisitionCatalog,
    dungeonId: string,
): AcquisitionBoss | undefined {
    return catalog.bosses?.find(boss => boss.dungeonId === dungeonId);
}

/**
 * The boss of `dungeonId` that can join on `floor`: the dungeon's own past its
 * regular floors, or the same one past a story descent's, whose `floors` the
 * answer then carries. Undefined on any other floor, for a descent fought
 * against a crew, and for a descent a catalog from before them does not list.
 */
export function acquisitionBossOnFloorIn(
    catalog: AcquisitionCatalog,
    dungeonId: string,
    floor: number,
): AcquisitionBoss | undefined {
    const boss = acquisitionBossIn(catalog, dungeonId);
    if (!boss || floor === boss.floors + 1) return boss;
    const descent = catalog.storyDescents?.find(d => d.dungeonId === dungeonId && floor === d.floors + 1);
    return descent && !descent.crew ? { ...boss, floors: descent.floors } : undefined;
}

/**
 * The boss of the Pit trial on `floor` of a run laid out by `order`
 * (`pitDungeonOn`), the fixed order by default: the catalog's bosses in their
 * order, a segment each, over and over. Undefined off a trial floor, for a
 * catalog without bosses, and for an order that names no dungeon there.
 */
export function acquisitionPitBossIn(
    catalog: AcquisitionCatalog,
    floor: number,
    order: PitRunOrder = {},
): AcquisitionBoss | undefined {
    const { bosses, pitSegmentFloors } = catalog;
    if (!bosses || !pitSegmentFloors) return undefined;
    if (!Number.isInteger(floor) || floor < 1 || floor % PIT_BOSS_INTERVAL !== 0) return undefined;
    if ((order.pitRule ?? PIT_ORDER_FIXED) !== PIT_ORDER_FIXED) {
        const dungeonId = pitDungeonOn(order, floor);
        return dungeonId === null ? undefined : acquisitionBossIn(catalog, dungeonId);
    }
    return bosses[Math.floor((floor - 1) / pitSegmentFloors) % bosses.length];
}

/**
 * The shiny odds of `species`, wild or as a story boss, as the game picks
 * them (`rollShiny`, `storyBossShinyChance`): a legendary's are its own.
 * Undefined for a catalog without odds.
 */
export function acquisitionCoatOdds(
    catalog: AcquisitionCatalog,
    kind: 'wild' | 'boss',
    species: string,
): number | undefined {
    const { coatOdds, legendaries } = catalog;
    if (!coatOdds || !legendaries) return undefined;
    return legendaries.includes(species) ? coatOdds.legendary : coatOdds[kind];
}
