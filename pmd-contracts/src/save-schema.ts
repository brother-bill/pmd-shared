import { z } from 'zod';
import { AcquisitionKeySchema } from './acquisition';
import { ArrivedAsSchema, REGISTER_CONFIG } from './register';
import { RescueThanksJournalSchema } from './rescue';
import { SaveSlotIdSchema } from './save-slots';

/**
 * Snapshot save blob (design doc 09 §2). The client is authoritative;
 * the server validates shape, stores latest + previous, never mutates.
 * Bump SAVE_SCHEMA_VERSION on breaking shape changes.
 *
 * "Never mutates" gained one exception in doc 28: roster entries that
 * correspond to *registered* Pokémon are checked against the register and
 * mirrored onto it at sync (see PmdService.putSave). Client-authoritative was
 * never meant to cover verified items — an unverified Pokémon is still stored
 * exactly as handed over, which is the overwhelming majority of them.
 */
export const SAVE_SCHEMA_VERSION = 2;

/**
 * Versions the wire format accepts (doc 21 §3.6 / M-A). v1 predates the
 * structured story record, the cast anchors and the bank balance; every field
 * v2 adds is optional, so a v1 blob IS a valid v2 blob minus those keys. Both
 * are parsed and stored verbatim, so an old client keeps pushing v1 and a v2
 * client reads a v1 snapshot back without a migration step.
 */
export const SUPPORTED_SAVE_SCHEMA_VERSIONS = [1, 2] as const;

const StoryRecordShape = {
    /** 'spine.act1.awakening' → true. */
    beats: z.record(z.string(), z.boolean()).default({}),
    /** 'spine.bidoof-savings' → optionKey. */
    choices: z.record(z.string(), z.string()).default({}),
    /** Scenes seen in a friend's game first (doc 14 decision 2). */
    witnessed: z.record(z.string(), z.boolean()).default({}),
};

/**
 * Structured story record — mirrors the client's `PmdStoryRecord`
 * (pmd-online `database.service.ts`): completed beats, recorded choices and
 * scenes first seen in a friend's game.
 *
 * `.passthrough()` is deliberate: doc 20/21 add `standing`, `tokens` and
 * `keys` to this record later, and the server stores the blob opaquely. Keys
 * it has never heard of must survive the round-trip rather than be stripped —
 * otherwise every client-only story field needs a server redeploy first, which
 * is the exact failure M-A exists to fix.
 *
 * The cast keeps that runtime behaviour while typing the record as just its
 * named fields. `.passthrough()` otherwise infers an `[x: string]: unknown`
 * index signature, and a TypeScript *interface* is never assignable to one —
 * so every consumer declaring this record as an interface (which the client
 * did, and any client older than this contract still does) would stop
 * compiling. The extra keys are real at runtime; a reader that wants one asks
 * for it explicitly rather than the whole record going loose, which also keeps
 * `record.beats`-style typos an error.
 */
export const PmdStoryRecordSchema = z
    .object(StoryRecordShape)
    .passthrough() as unknown as z.ZodObject<typeof StoryRecordShape>;

export const PmdProfileSchema = z.object({
    id: z.string(),
    teamName: z.string(),
    quizCompletedAt: z.string().nullish(),
    quizNature: z.string().nullish(),
    money: z.number().int().nonnegative(),
    /** Persian Bank balance (doc 08) — absent = 0. Added in v2. */
    bankMoney: z.number().int().nonnegative().optional(),
    rankPoints: z.number().int().nonnegative(),
    storyFlags: z.record(z.string(), z.boolean()),
    /** Structured story state (doc 14 §8) — absent = nothing seen. Added in v2. */
    story: PmdStoryRecordSchema.optional(),
    /** The quiz starter the human woke up in (doc 13 §13). Added in v2. */
    heroRosterId: z.string().nullish(),
    /** The one-time post-quiz partner pick (doc 13 §13). Added in v2. */
    partnerRosterId: z.string().nullish(),
    /** Durable rescue gift recovery and permanent receipts. Absent = empty on
     * the client; preserve absence on the wire for older saves (no version bump). */
    rescueThanksJournal: RescueThanksJournalSchema.optional(),
    settings: z.record(z.string(), z.union([z.string(), z.number(), z.boolean()])).optional(),
    updatedAt: z.string(),
});

export const PmdRosterEntrySchema = z.object({
    id: z.string(),
    species: z.string(),
    dexNo: z.number().int().min(0).max(1025),
    level: z.number().int().min(1).max(100),
    xp: z.number().int().nonnegative(),
    moves: z.array(z.string()).max(4),
    /** Remaining PP parallel to `moves`; absent = fully rested. */
    pp: z.array(z.number().int().nonnegative()).max(4).optional(),
    heldItem: z.string().nullish(),
    /**
     * The held item is stuck to this Pokémon (Sticky Trap, doc 30 §1.4);
     * absent = clean. Declared rather than left off: `z.object` STRIPS an
     * undeclared key, so a stickiness the server never heard of would be
     * cleansed for free by the first cloud round-trip — the same silent-loss
     * bug that cost the story record and the bank balance before v2.
     *
     * Optional, so this is not a schema-version bump: a blob without it is
     * a blob with nothing stuck, which is what every pre-sticky save is.
     */
    heldItemSticky: z.boolean().optional(),
    /**
     * The exact form it arrived as from Minecraft where PMD shows its base
     * species (`register.ts` `ArrivedAsSchema`); absent = shown as itself.
     * Only the art reads it, and the register does not check it at sync.
     * Declared so a cloud round-trip cannot strip it; optional, so this is
     * not a schema-version bump.
     */
    arrivedAs: ArrivedAsSchema.optional(),
    partySlot: z.number().int().min(-1).max(2),
    isBossRecruit: z.boolean(),
    /** Shiny coat (pit prize legendaries); absent = normal. */
    shiny: z.boolean().optional(),
    /** IQ points raised by feeding Gummis (doc 16); absent = 0. */
    iq: z.number().int().nonnegative().optional(),
    /** 'M'/'F' for gendered species (doc 16); absent = genderless. */
    gender: z.enum(['M', 'F']).optional(),
    /** Permanent vitamin stat boosts (doc 06 §4); absent = none. */
    statBoosts: z
        .object({
            atk: z.number().int().optional(),
            def: z.number().int().optional(),
            spAtk: z.number().int().optional(),
            spDef: z.number().int().optional(),
            speed: z.number().int().optional(),
            maxHp: z.number().int().optional(),
        })
        .optional(),
    /**
     * How this Pokémon joined the team (doc 28 §3). The CLIENT's vocabulary,
     * mirrored from `RosterOrigin` in pmd-online's database.service — not the
     * register's `RegisterOrigin`, which says how the SERVER minted a row.
     * They answer the same question from two sides and the Trade Post maps
     * between them; the save records the side the player experienced.
     *
     * Declared rather than left off: an undeclared key is STRIPPED by
     * `z.object`, and a provenance that vanished on the first cloud restore
     * is the same silent-loss bug that cost the story record and the bank
     * balance before v2. Closed rather than `z.string()`, so an origin that
     * is a typo is refused instead of stored.
     *
     * Closed also means an older api-time REFUSES a blob carrying a value it
     * has not heard of: `'gift'` (a player gift accepted, gifts.ts) and
     * `'minecraft'` (a Pokémon brought in from Minecraft, minecraft-travel.ts)
     * must each be deployed on api-time before any client sends it.
     */
    origin: z
        .enum([
            'quiz',
            'partner',
            'wild',
            'boss',
            'raid',
            'pond',
            'vault',
            'unfiled',
            'brobot',
            'gift',
            'minecraft',
        ])
        .optional(),
    /** Historical vault withdrawal identity, not proof of registration. Preserve
     * it across cloud saves without defaulting absent values or granting a seal. */
    vaultId: z.string().min(1).max(64).optional(),
    /**
     * The register uuid a server-granted wild recruit was reserved under
     * (doc 28 §3.1.4, acquisition protocol v1). Set only from a slot grant,
     * so its absence means what it meant on every historical entry: no grant.
     * It is not a seal (that is `registered`) and not evidence on its own;
     * redemption names the grant by its keys. Declared so a cloud round-trip
     * cannot strip it; optional, so this is not a schema-version bump.
     */
    acquisitionKey: AcquisitionKeySchema.optional(),
    /**
     * The guild seal (doc 28): true once the register has minted this entry,
     * at which point `id` IS the register uuid. Carried in the blob because a
     * verified Pokémon that lost its seal on the next cloud sync would
     * silently become untradeable and unable to spar.
     */
    registered: z.boolean().optional(),
    registeredAt: z.string().optional(),
    recruitedAt: z.string(),
});

export const PmdBagEntrySchema = z.object({
    itemId: z.string(),
    qty: z.number().int().positive(),
});

/**
 * Kangaskhan storage row (2026-07-21): unlike a bag entry, qty may be 0 when
 * the whole stack sits in the locked over-cap bin, and lockedQty carries the
 * withdraw-only overflow that cap-exempt run-loot banking produced.
 */
export const PmdStorageEntrySchema = z.object({
    itemId: z.string(),
    qty: z.number().int().min(0),
    lockedQty: z.number().int().min(0).optional(),
    /** Pending collapse credits: stamped atomically with this item's quantity.
     * Kept even on an empty stack until the profile's completed receipt lands. */
    collapseReceipts: z.record(z.string(), z.boolean()).optional(),
});

export const PmdProgressSchema = z.object({
    id: z.string(),
    /**
     * Doc 21 §3.4: retained with its `max(105)` bound and its
     * meaning-for-the-server, but it is no longer the unlock rule. Under the
     * progression web it is `max(index over unlockedIds)` — a PERMISSIVE
     * UPPER BOUND, which is exactly what an anti-abuse sanity check should
     * be. api-time's `job.dungeonIndex > highestUnlocked → Forbidden` check
     * keeps working unchanged; the client filter is `isUnlocked(dungeonId)`,
     * which is stricter and correct.
     */
    highestUnlockedIndex: z.number().int().min(1).max(105),
    clearedIds: z.array(z.string()),
    /**
     * Doc 21 §3.5 — the real unlock set, by dungeon id. OPTIONAL, because
     * `z.object` strips unknown keys and an older api-time build parsing
     * this blob would drop it: absent means "pre-web save" and the client
     * backfills it from `highestUnlockedIndex` ∪ `clearedIds` on first read.
     *
     * That fallback is SAFE rather than lossy, and the bound above is why:
     * `highestUnlockedIndex` is the max index over this very set, so the
     * backfill re-opens every index up to the highest one that was ever
     * unlocked — a superset, never less (§3.5's hard rule).
     */
    unlockedIds: z.array(z.string()).optional(),
    /** Doc 21 §2.2 — regions arrived at. Optional for the same reason. */
    arrivedRegionIds: z.array(z.string()).optional(),
    /** dungeonId → ISO timestamp of the first clear (doc 08 §1 silhouette reveal). */
    firstClearedAt: z.record(z.string(), z.string()).optional(),
    updatedAt: z.string(),
});

/** An accepted-mission doc, synced verbatim (doc 09 §2 blob `missions`). */
export const PmdMissionDocSchema = z.object({
    id: z.string(),
    boardDate: z.string(),
    missionJson: z.record(z.string(), z.unknown()),
    status: z.enum(['accepted', 'completed', 'claimed']),
    progress: z.record(z.string(), z.boolean()),
    acceptedAt: z.string(),
});

export const PmdSaveBlobSchema = z.object({
    profile: PmdProfileSchema,
    /**
     * Capped at `REGISTER_CONFIG.rosterCap` (owner, 2026-09-09: 1,000 max per
     * player, release to make space). Refusing an over-cap blob is the point
     * — truncating it would silently destroy whichever Pokémon happened to
     * sort last, and the player would find out weeks later.
     */
    roster: z.array(PmdRosterEntrySchema).max(REGISTER_CONFIG.rosterCap),
    bag: z.array(PmdBagEntrySchema),
    /** Kangaskhan storage inventory (doc 09 §1). Optional for pre-storage blobs. */
    storage: z.array(PmdStorageEntrySchema).default([]),
    progress: PmdProgressSchema,
    /** Accepted missions (doc 09 §2). Optional for pre-missions blobs. */
    missions: z.array(PmdMissionDocSchema).default([]),
    /**
     * Player home (doc 22) — opaque on purpose. The server never reads it, so
     * keeping it unvalidated here means a client-only shape change ships
     * without an api-time redeploy. Doc 22 owns the real shape client-side.
     */
    home: z.unknown().optional(),
    /**
     * Town-wide standings/records (doc 19 §8) — opaque, same reasoning. The
     * Marowak Dojo's belts and tickets ride here (pmd-online
     * `PmdTownRecords`), which is what makes a black belt earned on a phone
     * still a black belt on a laptop. Typing the shape HERE would strip the
     * next facility's keys until api-time redeployed — the exact failure
     * M-A exists to fix — so the client owns it and the wire carries it.
     */
    townRecords: z.unknown().optional(),
    savedAt: z.string(),
    schemaVersion: z.literal(SUPPORTED_SAVE_SCHEMA_VERSIONS),
    /**
     * Which save slot this blob is (`save-slots.ts`). Absent means slot 1, so
     * every save from before slots, and every push from a client that does
     * not know them, is slot 1 and nothing about it changes.
     */
    slot: SaveSlotIdSchema.optional(),
    /**
     * The parked slots, keyed by slot id: opaque here and written by the
     * server only (`parkedSaveSlots`). A client's own copy is ignored on PUT
     * and never served back (a GET answers one slot's view).
     */
    slots: z.record(z.string(), z.unknown()).optional(),
});

export type PmdSaveBlob = z.infer<typeof PmdSaveBlobSchema>;
export type PmdStoryRecord = z.infer<typeof PmdStoryRecordSchema>;

/**
 * Save revisions: the adoption handshake (parent #2662).
 *
 * The server keeps a revision counter per save. It advances on every stored
 * PUT, and also when the server itself replaces the save (an admin restore,
 * or a reset to a null blob). Every response carries the revision it reflects.
 *
 * The rule: a PUT whose `basedOnRevision` (absent = 0) is BELOW the server's
 * revision is refused 409 with `SAVE_ERRORS.superseded`. The client does not
 * retry its push; it GETs and adopts the server copy, which replaces its local
 * save. A null `blob` at a newer revision means "start over": the client
 * clears its local save rather than pushing it back.
 *
 * Absent means 0 on both sides, so a save the server never replaced (and an
 * older client that sends no revision) keeps working unchanged.
 */
export const SaveRevisionSchema = z.number().int().nonnegative();

/**
 * PUT /api/pmd/save request body: the blob itself, plus the revision the
 * client last adopted. `basedOnRevision` is a top-level sibling of the blob's
 * keys so a pre-revision client's body still parses; it is request metadata,
 * not part of the save, and the server stores the blob without it.
 */
export const PutSaveRequestSchema = PmdSaveBlobSchema.extend({
    basedOnRevision: SaveRevisionSchema.optional(),
});
export type PutSaveRequest = z.infer<typeof PutSaveRequestSchema>;

/** Keyed i18n codes the save routes refuse with (the `ACQUISITION_ERRORS` convention). */
export const SAVE_ERRORS = {
    /** 409: the PUT's `basedOnRevision` is below the server's; adopt the server copy. */
    superseded: 'save.superseded',
} as const;
export type SaveErrorCode = (typeof SAVE_ERRORS)[keyof typeof SAVE_ERRORS];

/** GET/PUT /api/pmd/save response. */
export const SaveResponseSchema = z.object({
    savedAt: z.string().nullable(),
    schemaVersion: z.number().int().nullable(),
    blob: PmdSaveBlobSchema.nullable(),
    /**
     * PUT only: roster ids the server dropped from the stored blob because
     * their register row is held by brobot — the Pokémon was sent back to the
     * Twitch bot, possibly from another device (brobot migration plan §4).
     * The client must remove these entries from its local roster too, or the
     * next push carries them again. Absent (not empty) when nothing was
     * dropped, and always absent on GET.
     */
    awayInBrobot: z.array(z.string()).optional(),
    /**
     * PUT only, as `awayInBrobot`: roster ids dropped because their register
     * row is held by Minecraft — sent there, possibly from another device
     * (`minecraft-travel.ts`). Same handling, same absence rule.
     */
    awayInMinecraft: z.array(z.string()).optional(),
    /** The save revision this response reflects; absent = 0 (see `SaveRevisionSchema`). */
    revision: SaveRevisionSchema.optional(),
    /**
     * The save slot this response is about (`save-slots.ts`): a GET answers
     * `?slot=` (absent = 1) with that slot's view of the stored save, a PUT
     * the slot it stored. An api-time from before slots never sets it, and
     * that absence is how a client knows its other slots are not backed up:
     * it must not push them, or an old server would store them over slot 1.
     */
    slot: SaveSlotIdSchema.optional(),
});

export type SaveResponse = z.infer<typeof SaveResponseSchema>;
