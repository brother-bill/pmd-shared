import { z } from 'zod';
import { AcquisitionKeySchema } from './acquisition';
import { ArrivedAsSchema, REGISTER_CONFIG } from './register';
import { RescueThanksJournalSchema } from './rescue';
import { SaveProgressSummarySchema } from './save-progress';
import { SaveStampSchema } from './save-signature';
import { SuspendedRunRecordSchema, SuspendedRunStateSchema } from './run-loadout';
import { SAVE_SLOT_IDS, SaveSlotIdSchema } from './save-slots';
import { StoryLanternSchema } from './lanterns';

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

/**
 * Size bounds on the save blob (audit LIB-33, 2026-11-11).
 *
 * Two jobs, one table. The CEILING (`maxBodyBytes`) is what api-time's
 * `/api/pmd/save` body parser is registered with, so the parser and the
 * contract cannot disagree: before this the route fell through to Nest's
 * 100 kb default, which a late-game save (a full roster alone is ~0.85 MB)
 * crosses, and cloud sync stopped with a 413 nobody showed the player. The
 * FIELD bounds keep any one part of the blob from growing without limit, so
 * the stored jsonb stays bounded whatever a parser is later raised to.
 *
 * The ceiling is measured, not guessed: `test/save-size.spec.ts` builds the
 * worst honest blob (a full roster with every optional field set, a full bag,
 * storage and home, every story beat) and pins it under half of
 * `maxBodyBytes`, so a release that grows the save past that headroom fails
 * there before a player's sync does.
 *
 * The field bounds are deliberately generous, several times what the client
 * writes (its team name is 32 characters, its bag 56 stacks), because a
 * stored save over one of them would be refused on PUT and its GET would no
 * longer serialize. They catch a runaway, not a large honest save.
 *
 * **Every list and record bound has ONE keeper**, named in its comment below:
 * the thing that holds an honest save under the bound, so normal play never
 * meets it. A bound with no keeper is a bug: the save it refuses is a
 * player's, and a refused save stays on one device (PMD-ONLINE-CV,
 * 2026-12-16: claimed rescues filled `missionsMax`, and three players'
 * cloud saves stopped). A keeper is one of:
 *
 * - **(a) gameplay refuses first**: the client will not let the list grow
 *   past a smaller number of its own (the roster cap, the bag).
 * - **(b) a catalog, with headroom**: the list holds at most one entry per
 *   thing the game defines (an item, a dungeon, a story quest), and the
 *   bound is at least twice that catalog.
 * - **(c) a prune rule with a keep window**: the client drops old entries
 *   (claimed board jobs and rescues after a week), with a safety net that
 *   cannot let the list reach the bound.
 *
 * A keeper is only as good as its guard test. Catalogs live in pmd-online,
 * so its `save-list-keepers.spec.ts` fails CI when a catalog outgrows its
 * headroom or a prune window stops fitting. `test/save-keepers.spec.ts`
 * here fails when a list or record is added to the save without a keeper.
 * The guidelines' "Adding to the PMD save" section is the checklist.
 *
 * Byte counts are UTF-8 bytes of `JSON.stringify` (`serializedSaveBytes`),
 * which is what the parser counts.
 */
export const SAVE_LIMITS = {
    /**
     * The `/api/pmd/save` request body ceiling, in bytes (4 MiB): the measured
     * worst honest PUT is ~1.70 MB (2026-12-16), so this is ~2.4x headroom.
     *
     * Raised from 3 MiB on 2026-12-16, when the worst case stopped guessing
     * its lists (`test/save-size.spec.ts`): built from what each list's
     * keeper lets through (2,048 storage rows, 256 mission docs), it measured
     * ~1.70 MB, under 2x headroom at 3 MiB. A real save is far smaller (the
     * largest in production was ~0.6 MB that day). api-time deploys the new
     * ceiling before pmd-online ships a client that sends past the old one.
     */
    maxBodyBytes: 4 * 1024 * 1024,
    /** Roster, profile, progress and mission ids (a uuid is 36). */
    idMax: 128,
    /** Species, move and item ids, natures, mission states. */
    nameMax: 64,
    /** The client caps a team name at 32; the rescue board accepts 80. */
    teamNameMax: 80,
    /** ISO timestamps and day keys (24 characters). */
    stampMax: 64,
    /** A key in any of the save's string-keyed records. */
    recordKeyMax: 128,
    /**
     * Entries in one such record: story beats, flags, settings, receipts.
     * Keepers, per record (`test/save-keepers.spec.ts` lists them all): (b)
     * for the story record and flags (beats, choices and scenes the story
     * defines), `moveRanks` (one per damaging move, 471), `firstClearedAt`
     * (one per dungeon), a mission's `progress` (its own steps) and
     * `settings` (one accessory key per Pokémon, so `rosterCap`, plus the
     * client's own settings); (c) for a storage row's `collapseReceipts`
     * (cleared when the profile's completed receipt lands) and the rescue
     * thanks journal (a settled receipt goes `RESCUE_THANKS_KEEP_DAYS` after
     * its last update, `settledThanksPastKeep`; an unfinished one is kept).
     */
    recordEntriesMax: 4096,
    /** A string setting's value. */
    settingValueMax: 4096,
    /** A move's rank points: rank 5's threshold, the most a move can bank (doc 87 §3). */
    moveRankPointsMax: 250,
    /** Bag stacks. Keeper (a): the client's largest bag is 56 slots. */
    bagMax: 256,
    /**
     * Kangaskhan storage rows. Keeper (b): one row per item id (pmd-online's
     * `pmdStorage` is keyed by it, and an emptied row is removed), so rows
     * never outnumber the item registry: furniture, wallpapers and floors,
     * materials, TMs and every other item storage can hold. That registry
     * was 1,136 ids on 2026-12-16, past the old bound of 1,024, with one
     * player at 888 rows. pmd-online's `save-list-keepers.spec.ts` keeps the
     * bound at least twice the registry.
     *
     * Raised from 1,024 on 2026-12-16, and from 4,096 on 2026-12-22, when
     * the exclusive items took the registry to 2,058 ids. api-time must
     * deploy a build with the new bound before pmd-online ships a client
     * that writes past the old one; until it does, such a save is refused
     * as it was before.
     */
    storageMax: 6144,
    /**
     * Mission docs, accepted to claimed. Keeper (c): pmd-online drops
     * claimed daily board jobs seven game days after their board and
     * claimed board rescues a week after acceptance, then, if the ledger is
     * still over this bound, the oldest claimed docs until it fits
     * (`claimed-history.ts`, after PMD-ONLINE-CV). What that net may never
     * drop is the story quests (one claimed doc each, 32 on 2026-12-16) and
     * the jobs not yet claimed (at most `BOARD.maxAcceptedMissions`, 8).
     * pmd-online's `save-list-keepers.spec.ts` keeps those, plus a full
     * daily-board window, well under this bound.
     */
    missionsMax: 256,
    /**
     * Dungeon and region id lists (`clearedIds`, `unlockedIds`,
     * `arrivedRegionIds`). Keeper (b): one entry per dungeon (104 on
     * 2026-12-16) or per region (10). pmd-online's
     * `save-list-keepers.spec.ts` keeps the bound at least twice both.
     */
    dungeonIdsMax: 1024,
    /** One mission's opaque `missionJson`, serialized. */
    missionJsonBytes: 16 * 1024,
    /** The structured story record, unknown keys included, serialized. */
    storyBytes: 256 * 1024,
    /** The opaque `home` docs, serialized (a full home is ~0.1 MB). */
    homeBytes: 512 * 1024,
    /** The opaque `townRecords` docs, serialized. */
    townRecordsBytes: 256 * 1024,
    /**
     * The opaque `suspendedRuns` (the device's parked runs), serialized. One
     * parked run with a full bag, its party and its floor's looted tiles is
     * about 6 KB, and a device holds one per activity, so this is room for
     * forty: far past an honest player, and still a fixed share of the body.
     */
    suspendedRunsBytes: 256 * 1024,
} as const;

/**
 * UTF-8 bytes of `JSON.stringify(value)`: what a JSON body parser counts.
 * Counted by hand rather than with `TextEncoder`, so it needs no DOM or Node
 * typing and allocates no buffer. `undefined` (absent) is 0.
 */
export function serializedSaveBytes(value: unknown): number {
    // `JSON.stringify(undefined)` is `undefined`, whatever its typing says.
    const text = JSON.stringify(value) as string | undefined;
    if (text === undefined) return 0;
    let bytes = 0;
    for (let i = 0; i < text.length; i++) {
        const code = text.charCodeAt(i);
        if (code < 0x80) bytes += 1;
        else if (code < 0x800) bytes += 2;
        else if (code >= 0xd800 && code <= 0xdbff && i + 1 < text.length) {
            const next = text.charCodeAt(i + 1);
            if (next >= 0xdc00 && next <= 0xdfff) {
                bytes += 4;
                i++;
            } else bytes += 3;
        } else bytes += 3;
    }
    return bytes;
}

/** A refine: the value serializes to at most `max` bytes. */
function fitsIn(max: number) {
    return (value: unknown) => serializedSaveBytes(value) <= max;
}

/** A refine: a record with at most `recordEntriesMax` keys. */
function fewEnoughKeys(value: Record<string, unknown>): boolean {
    return Object.keys(value).length <= SAVE_LIMITS.recordEntriesMax;
}

/**
 * A size refusal's issue options: the message, and `params.saveLimit` so a
 * reader (`isSaveSizeRefusal`) can tell "this save is too big" from any other
 * schema failure without matching on English.
 */
function overLimit(message: string) {
    return { error: message, params: { saveLimit: true } };
}

const tooManyKeys = overLimit(`At most ${SAVE_LIMITS.recordEntriesMax} entries`);

/** A string-keyed record of the save, bounded in key length and count. */
function boundedRecord<V extends z.ZodType>(value: V) {
    return z
        .record(z.string().max(SAVE_LIMITS.recordKeyMax), value)
        .refine(fewEnoughKeys, tooManyKeys);
}

const IdSchema = z.string().max(SAVE_LIMITS.idMax);
const NameSchema = z.string().max(SAVE_LIMITS.nameMax);
const StampSchema = z.string().max(SAVE_LIMITS.stampMax);

const StoryRecordShape = {
    /** 'spine.act1.awakening' → true. */
    beats: boundedRecord(z.boolean()).default({}),
    /** 'spine.bidoof-savings' → optionKey. */
    choices: boundedRecord(NameSchema).default({}),
    /** Scenes seen in a friend's game first (doc 14 decision 2). */
    witnessed: boundedRecord(z.boolean()).default({}),
    /**
     * The player's own lantern on the lantern wall (pmd-online doc 92 §6),
     * this save slot's; absent = none written. Its word is an id, not the
     * closed list, so a save holding a word a newer client knows still
     * parses here. Optional on the loose record: no version bump.
     */
    lantern: StoryLanternSchema.optional(),
};

/**
 * Structured story record — mirrors the client's `PmdStoryRecord`
 * (pmd-online `database.service.ts`): completed beats, recorded choices and
 * scenes first seen in a friend's game.
 *
 * `z.looseObject` is deliberate: doc 20/21 add `standing`, `tokens` and
 * `keys` to this record later, and the server stores the blob opaquely. Keys
 * it has never heard of must survive the round-trip rather than be stripped —
 * otherwise every client-only story field needs a server redeploy first, which
 * is the exact failure M-A exists to fix.
 *
 * The cast keeps that runtime behaviour while typing the record as just its
 * named fields. `z.looseObject` otherwise infers an `[x: string]: unknown`
 * index signature, and a TypeScript *interface* is never assignable to one —
 * so every consumer declaring this record as an interface (which the client
 * did, and any client older than this contract still does) would stop
 * compiling. The extra keys are real at runtime; a reader that wants one asks
 * for it explicitly rather than the whole record going loose, which also keeps
 * `record.beats`-style typos an error.
 */
export const PmdStoryRecordSchema = z
    .looseObject(StoryRecordShape) as unknown as z.ZodObject<typeof StoryRecordShape>;

export const PmdProfileSchema = z.object({
    id: IdSchema,
    teamName: z.string().max(SAVE_LIMITS.teamNameMax),
    quizCompletedAt: StampSchema.nullish(),
    quizNature: NameSchema.nullish(),
    money: z.number().int().nonnegative(),
    /** Persian Bank balance (doc 08) — absent = 0. Added in v2. */
    bankMoney: z.number().int().nonnegative().optional(),
    rankPoints: z.number().int().nonnegative(),
    storyFlags: boundedRecord(z.boolean()),
    /**
     * Structured story state (doc 14 §8) — absent = nothing seen. Added in v2.
     * Bounded as a whole, because `z.looseObject` keys are bounded by nothing else.
     */
    story: PmdStoryRecordSchema.refine(
        fitsIn(SAVE_LIMITS.storyBytes),
        overLimit(`Story record over ${SAVE_LIMITS.storyBytes} bytes`),
    ).optional(),
    /** The quiz starter the human woke up in (doc 13 §13). Added in v2. */
    heroRosterId: IdSchema.nullish(),
    /** The one-time post-quiz partner pick (doc 13 §13). Added in v2. */
    partnerRosterId: IdSchema.nullish(),
    /** Durable rescue gift recovery and receipts: settled ones may be dropped
     * after the keep window (`settledThanksPastKeep`), unfinished ones never.
     * Absent = empty on the client; preserve absence on the wire for older
     * saves (no version bump). */
    rescueThanksJournal: RescueThanksJournalSchema.refine(fewEnoughKeys, tooManyKeys).optional(),
    settings: boundedRecord(
        z.union([z.string().max(SAVE_LIMITS.settingValueMax), z.number(), z.boolean()]),
    ).optional(),
    /**
     * Move ranks (pmd-online doc 87 §5): rank points per move id, the team's
     * own and used by every Pokémon on it that knows the move; absent = no
     * points. Only points are stored and the client computes the rank from
     * its thresholds, so re-tuning them needs no migration. Capped at rank 5's
     * threshold, `SAVE_LIMITS.moveRankPointsMax`, where the client stops
     * counting (a threshold raised past it raises this too). Declared so a
     * cloud round trip cannot strip it (`z.object` drops an undeclared key);
     * optional, so this is not a schema-version bump.
     */
    moveRanks: boundedRecord(z.number().int().min(0).max(SAVE_LIMITS.moveRankPointsMax)).optional(),
    updatedAt: StampSchema,
});

/**
 * The most names a roster entry's `iqSkillsOff` holds. Keeper (b): one name
 * per skill in pmd-online's IQ table (62 on 2026-12-24), each at most once
 * (its `normalizeIqSkillsOff`), and this is twice that table. Not a
 * `SAVE_LIMITS` key: like a Pokémon's four moves, it bounds one entry, not a
 * list the save grows.
 */
export const IQ_SKILLS_OFF_LIMIT = 128;

export const PmdRosterEntrySchema = z.object({
    id: IdSchema,
    species: NameSchema,
    dexNo: z.number().int().min(0).max(1025),
    level: z.number().int().min(1).max(100),
    xp: z.number().int().nonnegative(),
    moves: z.array(NameSchema).max(4),
    /** Remaining PP parallel to `moves`; absent = fully rested. */
    pp: z.array(z.number().int().nonnegative()).max(4).optional(),
    /**
     * Move links (pmd-online roster schema v8, doc 30 §1.6): one flag per GAP
     * in `moves`, so `moveLinks[i]` true means slot i chains into slot i+1,
     * and four moves have three. Absent = nothing linked. The client trims it
     * to the moveset it has (`normalizeMoveLinks`), so a list longer than the
     * moves need is not refused here. Declared so a cloud round-trip cannot
     * strip it; optional, so this is not a schema-version bump.
     */
    moveLinks: z.array(z.boolean()).max(3).optional(),
    heldItem: NameSchema.nullish(),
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
    /**
     * The name the player gave it (pmd-online roster schema v12); absent =
     * called by its species. The client checks the words (`checkNickname`:
     * trimmed, no control characters, through the chat filter) and shows the
     * species instead of one that no longer passes, so the contract holds
     * only the bound its RxDB field has: `maxLength: 10`. Zod counts that in
     * code points, as JSON Schema does, so it is never tighter than the
     * client's own 10 UTF-16 units (`NICKNAME_MAX_LENGTH`). No minimum, the
     * same as that field, so a save carrying an odd empty one is not refused
     * whole.
     * Declared so a cloud round-trip cannot strip it; optional, so this is
     * not a schema-version bump.
     */
    nickname: z.string().max(10).optional(),
    /**
     * Starred at Chansey (pmd-online roster schema v13): sorts first in the
     * box and fills its Favorites tab. Only ever `true` or absent, since
     * the client deletes the key to unstar, so `false` is refused rather
     * than stored as a third state. Declared so a cloud round-trip cannot
     * strip it; optional, so this is not a schema-version bump.
     */
    favorite: z.literal(true).optional(),
    /**
     * The forme it is kept in and enters dungeons in: the dex forme suffix
     * (the species catalogue's `forme`), e.g. `'Pirouette'` for a Meloetta.
     * Absent = its base forme (Aria, for that Meloetta). A bounded string,
     * not a closed enum: as `origin` below explains, a closed enum makes an
     * older api-time refuse the whole blob over a value it has not heard of,
     * and a newly switchable forme would be exactly that. The client checks
     * which formes are legal per species. Never empty, since absent already
     * means the base forme; the catalogue's longest suffix is 17 characters
     * (`'Rapid-Strike-Gmax'`), so 24 leaves room and is still a bound.
     * Declared so a cloud round-trip cannot strip it; optional, so this is
     * not a schema-version bump.
     */
    forme: z.string().min(1).max(24).optional(),
    /**
     * The Pokémon this one is fused with (pmd-online roster schema v18, doc
     * 113 §4): Kyurem with Zekrom is Black Kyurem. The partner's own entry
     * stays in the roster as it is, under `id`, and this note is all a fusion
     * is, so taking the key off separates the two. Absent = not fused. It is
     * one note and never a list: a Pokémon has one partner. `species` is the
     * partner's, a bounded string and not a closed enum for the reason `forme`
     * gives; the client says which pairs make a form, and removes a note whose
     * partner is gone (its `endedFusions`), so neither is checked here.
     * Declared so a cloud round-trip cannot strip it, which would separate
     * them; optional, so this is not a schema-version bump.
     */
    fusedWith: z.object({ id: IdSchema.min(1), species: NameSchema.min(1) }).optional(),
    partySlot: z.number().int().min(-1).max(2),
    isBossRecruit: z.boolean(),
    /** Shiny coat (pit prize legendaries); absent = normal. */
    shiny: z.boolean().optional(),
    /**
     * Its look (pmd-online roster schema v16): alt n of SpriteCollab's
     * alternate colors for its species, picked at Chansey. Absent = its usual
     * colors, which is every Pokémon saved before v16, and the client deletes
     * the key to go back to them, so the bound is its RxDB field's, 1 to 9
     * (`ALTCOLOR_LOOK_MAX`), and 0 is refused rather than stored as a second
     * "usual". Cosmetic: the client checks whether the species has that alt
     * and draws the usual colors when it does not, so the contract holds only
     * the bound. Declared so a cloud round-trip cannot strip it; optional, so
     * this is not a schema-version bump.
     */
    look: z.number().int().min(1).max(9).optional(),
    /**
     * A Spinda's spot seed (pmd-online roster schema v17, doc 94 §7): the
     * seed its own spot pattern is painted from. Only Spinda carries one.
     * Absent = derived by the client (`hashString(id)`, a 0 read as 1), which
     * is what every Spinda saved before v17 reads. `0` = SpriteCollab's own
     * pattern, chosen on purpose (a recruit seen with stock art keeps it), so
     * it is a value here, not refused: a save carrying one would otherwise be
     * refused whole. Otherwise 1 to 0xFFFFFFFF, an unsigned 32-bit seed.
     * Declared so a cloud round-trip cannot strip it; optional, so this is
     * not a schema-version bump.
     */
    spotSeed: z.number().int().min(0).max(0xffffffff).optional(),
    /** IQ points raised by feeding Gummis (doc 16); absent = 0. */
    iq: z.number().int().nonnegative().optional(),
    /**
     * The IQ skills the player switched off for it (pmd-online roster schema
     * v15), by name: still learned, no effect until switched back on. Absent =
     * every skill on. Bounded strings, not a closed enum, for the reason
     * `forme` gives: an older api-time would refuse the whole save over a
     * skill it has not heard of. The client drops a name its IQ table does
     * not have (`normalizeIqSkillsOff`). Declared so a cloud round-trip
     * cannot strip it; optional, so this is not a schema-version bump.
     */
    iqSkillsOff: z.array(NameSchema).max(IQ_SKILLS_OFF_LIMIT).optional(),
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
     * has not heard of: `'gift'` (a player gift accepted, gifts.ts),
     * `'minecraft'` (a Pokémon brought in from Minecraft, minecraft-travel.ts)
     * and `'egg'` (a hatchling, pmd-online doc 91 §4; the register's own
     * `RegisterOrigin` has said `egg` since the hatch shipped) must each be
     * deployed on api-time before any client sends it. Rows saved before a
     * value existed keep what they were saved with (a hatchling from before
     * `'egg'` stays `'unfiled'`); nothing migrates them.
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
            'egg',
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
    registeredAt: StampSchema.optional(),
    recruitedAt: StampSchema,
});

export const PmdBagEntrySchema = z.object({
    itemId: NameSchema,
    qty: z.number().int().positive(),
});

/**
 * Kangaskhan storage row (2026-07-21): unlike a bag entry, qty may be 0 when
 * the whole stack sits in the locked over-cap bin, and lockedQty carries the
 * withdraw-only overflow that cap-exempt run-loot banking produced.
 */
export const PmdStorageEntrySchema = z.object({
    itemId: NameSchema,
    qty: z.number().int().min(0),
    lockedQty: z.number().int().min(0).optional(),
    /** Pending collapse credits: stamped atomically with this item's quantity.
     * Kept even on an empty stack until the profile's completed receipt lands. */
    collapseReceipts: boundedRecord(z.boolean()).optional(),
});

export const PmdProgressSchema = z.object({
    id: IdSchema,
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
    clearedIds: z.array(IdSchema).max(SAVE_LIMITS.dungeonIdsMax),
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
    unlockedIds: z.array(IdSchema).max(SAVE_LIMITS.dungeonIdsMax).optional(),
    /** Doc 21 §2.2 — regions arrived at. Optional for the same reason. */
    arrivedRegionIds: z.array(IdSchema).max(SAVE_LIMITS.dungeonIdsMax).optional(),
    /** dungeonId → ISO timestamp of the first clear (doc 08 §1 silhouette reveal). */
    firstClearedAt: boundedRecord(StampSchema).optional(),
    updatedAt: StampSchema,
});

/**
 * The most items one turn-in pays: the reward item, the SOS offer and a
 * treasure (pmd-online doc 82 §9).
 */
export const MISSION_CLAIM_ITEMS_MAX = 3;

/**
 * What a mission's turn-in paid (pmd-online doc 82 §9), written in the same
 * write as the doc's flip to `claimed`, so the board can say what a job paid
 * after the fact.
 *
 * - `via`: turned in on arrival in the square, or by Claim on the board.
 * - `money` / `rp`: what was credited. A "points only" job and a job whose
 *   rank points were withheld are `money: 0` / `rp: 0`; neither needs a field.
 * - `rewardItemIds`: the item ids granted, at most `MISSION_CLAIM_ITEMS_MAX`.
 *   Not `items`: that is a Trade Post request key, and the save and the
 *   Trade Post share no vocabulary (api-time `no-save-to-vault.spec`).
 * - `egg`: where an Egg the turn-in gave went (pmd-online's `EggReceipt`).
 *   Absent when it gave none, a duplicate included.
 * - `vaultPoke`: Poké sent to the Post Vault rather than the wallet.
 */
export const PmdMissionClaimSchema = z.object({
    at: StampSchema,
    via: z.enum(['arrival', 'board']),
    money: z.number().int().nonnegative(),
    rp: z.number().int().nonnegative(),
    rewardItemIds: z.array(IdSchema).max(MISSION_CLAIM_ITEMS_MAX),
    egg: z.enum(['bag', 'storage', 'holding']).optional(),
    vaultPoke: z.number().int().nonnegative().optional(),
});

export type PmdMissionClaim = z.infer<typeof PmdMissionClaimSchema>;

/** An accepted-mission doc, synced verbatim (doc 09 §2 blob `missions`). */
export const PmdMissionDocSchema = z.object({
    id: IdSchema,
    boardDate: StampSchema,
    missionJson: z
        .record(z.string(), z.unknown())
        .refine(
            fitsIn(SAVE_LIMITS.missionJsonBytes),
            overLimit(`missionJson over ${SAVE_LIMITS.missionJsonBytes} bytes`),
        ),
    status: z.enum(['accepted', 'completed', 'claimed']),
    progress: boundedRecord(z.boolean()),
    acceptedAt: StampSchema,
    /**
     * What the turn-in paid, on a `claimed` doc (doc 82 §9). Optional, so no
     * schema version: every save from before has none, and a doc claimed
     * with no record reads as plain "Claimed". A server on an older contract
     * strips it from a restored blob, which leaves exactly that.
     */
    claim: PmdMissionClaimSchema.optional(),
});

export type PmdMissionDoc = z.infer<typeof PmdMissionDocSchema>;

export const PmdSaveBlobSchema = z.object({
    profile: PmdProfileSchema,
    /**
     * Capped at `REGISTER_CONFIG.rosterCap` (owner, 2026-09-09: 1,000 max per
     * player, release to make space). Refusing an over-cap blob is the point
     * — truncating it would silently destroy whichever Pokémon happened to
     * sort last, and the player would find out weeks later.
     */
    roster: z.array(PmdRosterEntrySchema).max(REGISTER_CONFIG.rosterCap),
    bag: z.array(PmdBagEntrySchema).max(SAVE_LIMITS.bagMax),
    /** Kangaskhan storage inventory (doc 09 §1). Optional for pre-storage blobs. */
    storage: z.array(PmdStorageEntrySchema).max(SAVE_LIMITS.storageMax).default([]),
    progress: PmdProgressSchema,
    /** Accepted missions (doc 09 §2). Optional for pre-missions blobs. */
    missions: z.array(PmdMissionDocSchema).max(SAVE_LIMITS.missionsMax).default([]),
    /**
     * Player home (doc 22) — opaque on purpose. The server never reads it, so
     * keeping it unvalidated here means a client-only shape change ships
     * without an api-time redeploy. Doc 22 owns the real shape client-side.
     * Opaque is not unbounded: its serialized size is capped (`SAVE_LIMITS`).
     */
    home: z
        .unknown()
        .refine(
            fitsIn(SAVE_LIMITS.homeBytes),
            overLimit(`home over ${SAVE_LIMITS.homeBytes} bytes`),
        )
        .optional(),
    /**
     * Town-wide standings/records (doc 19 §8) — opaque, same reasoning. The
     * Marowak Dojo's belts and tickets ride here (pmd-online
     * `PmdTownRecords`), which is what makes a black belt earned on a phone
     * still a black belt on a laptop. Typing the shape HERE would strip the
     * next facility's keys until api-time redeployed — the exact failure
     * M-A exists to fix — so the client owns it and the wire carries it.
     * Size-capped like `home`.
     */
    townRecords: z
        .unknown()
        .refine(
            fitsIn(SAVE_LIMITS.townRecordsBytes),
            overLimit(`townRecords over ${SAVE_LIMITS.townRecordsBytes} bytes`),
        )
        .optional(),
    /**
     * The device's parked runs (Discord report 2026-12-09, user 696; owner
     * direction for job 9023): pmd-online's `pmdRunState` rows that are
     * plainly suspended (status `'active'`: the floor, belly, run bag and run
     * money a resume needs), so a run parked on one device travels with the
     * save instead of living on that device alone. Opaque and size-capped for
     * the same reasons as `home`: the client owns the shape, and a new run
     * field must not wait for an api-time deploy.
     *
     * - A TOP-LEVEL field on purpose. pmd-online validates its local database
     *   in production and its town-records schema refuses unknown fields, so
     *   runs carried inside `townRecords` would fail an older client's import.
     *   `z.object` strips an unknown top-level key, so an older client (or an
     *   older api-time) drops this field and keeps the rest of the save.
     * - Never a run frozen awaiting rescue, and never the tutorial's recovery
     *   row: those settle through the profile and storage, and a second copy
     *   could settle twice (pmd-online `isKeepableSuspendedRun`).
     * - The server never reads it. It is not the Rest and leave record
     *   (`PutSaveRequest.suspendedRun`), which is request metadata the server
     *   keeps per slot for support; this is part of the save, and a restore
     *   of the save brings its runs back with it.
     * - Over `SAVE_LIMITS.suspendedRunsBytes` the whole PUT is refused, so the
     *   client sends what fits, leaving its oldest runs out, rather than lose
     *   the save to its parked runs.
     *
     * Absent means none were sent (an older client, or none parked); it is
     * part of the save's hash (`saveBlobHash`) like every other field.
     */
    suspendedRuns: z
        .unknown()
        .refine(
            fitsIn(SAVE_LIMITS.suspendedRunsBytes),
            overLimit(`suspendedRuns over ${SAVE_LIMITS.suspendedRunsBytes} bytes`),
        )
        .optional(),
    savedAt: StampSchema,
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
     *
     * Each parked slot was once a request body, so each is capped at the body
     * ceiling, and there are only as many as there are slots: the stored row
     * is bounded at `SAVE_SLOT_IDS.length` bodies.
     */
    slots: z
        .record(
            z.string().max(4),
            z
                .unknown()
                .refine(
                    fitsIn(SAVE_LIMITS.maxBodyBytes),
                    overLimit(`A parked slot over ${SAVE_LIMITS.maxBodyBytes} bytes`),
                ),
        )
        .refine(
            parked => Object.keys(parked).length <= SAVE_SLOT_IDS.length,
            overLimit(`At most ${SAVE_SLOT_IDS.length} parked slots`),
        )
        .optional(),
    /**
     * The lineage stamp (`save-signature.ts`, parent #5690): the server's
     * signed statement about the last state of this slot it held, from
     * `SaveResponse.verifiedBase` or an export. The client copies it forward
     * on every save, unchanged, so the save still names the verified state it
     * grew from. Optional, as every save from before #5690 has none, so the
     * schema version stays. Never part of the save's own hash (`saveBlobHash`).
     */
    verifiedBase: SaveStampSchema.optional(),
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
 *
 * ── Per slot (ticket 5290) ─────────────────────────────────────────────────
 *
 * The revision is the account's, one counter for every save slot. A player's
 * reset of ONE slot (`POST /pmd/save/reset`) advances it too, and replaces
 * only that slot, so each answer also carries `slotRevision`: the revision at
 * which ITS slot's server copy was last replaced by anything other than a
 * push of that slot (an admin write replaces every slot; a reset, its own).
 * `slotRevision` is never above `revision`, and absent means `revision` (an
 * api-time from before it, or a save no reset has touched).
 *
 * The rule above is per slot: a PUT (or a reset) is refused
 * `save.superseded` when its `basedOnRevision` is below its slot's
 * `slotRevision`, so a device on the other slot keeps pushing its own play
 * through a reset of this one. A client therefore keeps one
 * `basedOnRevision` per slot, sends the one for the slot it pushes, and moves
 * a slot's only on an answer about that slot. A GET whose `slotRevision` is
 * above the slot's `basedOnRevision` means the slot was replaced under it:
 * adopt the answer (a null `blob` means start that slot over).
 */
export const SaveRevisionSchema = z.number().int().nonnegative();

/**
 * Whose save: the api-time account id (`User.id`) a save request was answered
 * for or is meant for (ticket #4061, found reviewing pmd-online #1399).
 *
 * Save sync authenticates with cookies the browser shares between tabs, and
 * nothing else in a request says which account it is for. Between another
 * tab's sign-in and this tab hearing of it (one `storage` event, about a
 * round trip) a PUT built for account A goes out under B's cookies and is
 * stored as B's save, and a GET answers C's save to a tab that still believes
 * it is B. Neither the revision handshake nor the staleness guard sees it:
 * both compare a save with the session's own row, and a brand-new account's
 * row is at revision 0 like every other.
 *
 * So every save response says whose save it is (`SaveResponse.accountId`),
 * and a PUT may say whose it is meant to be (`PutSaveRequest.expectedAccountId`).
 * A client discards a response for another account and reconciles again; a
 * PUT for another account is refused before it touches anything.
 */
export const SaveAccountIdSchema = z.number().int().positive();

/**
 * The roster as server rows (pmd-online `docs/design/96-roster-rows.md`,
 * written as doc 94, #7237): what a server that keeps the roster as rows
 * says on every save answer (`SaveResponse.rosterRows`).
 *
 * - `generation`: the slot's generation, its `slotRevision`. The roster
 *   routes (`roster-rows.ts`) are sent it and refuse any other with 409
 *   `SAVE_ERRORS.superseded`.
 * - `seq`: the highest row sequence number the slot holds in that
 *   generation (0: no row yet). Server-assigned, one sequence for every
 *   row, in commit order within an account.
 *
 * Absent means the server does not keep rows (today's server, or one with
 * rows switched off): the client then sends `roster` whole in every PUT and
 * calls no roster route, so a server rolled back to a build without rows
 * gets whole saves again without a client release (doc 96 §5.3).
 */
export const SaveRosterRowsSchema = z.object({
    generation: SaveRevisionSchema,
    seq: z.number().int().nonnegative(),
});
export type SaveRosterRows = z.infer<typeof SaveRosterRowsSchema>;

/**
 * `PutSaveRequest.rosterRows`: the PUT's marker that its client keeps the
 * roster as server rows (doc 96 §5.1, §9 steps 6 to 8). Only a client whose
 * last answer carried `SaveResponse.rosterRows` sends it.
 *
 * - `push`: the client pushes every roster change through
 *   `POST /pmd/roster/changes`. This body's `roster` is still the device's
 *   whole roster, but the server never applies it to the rows (a blob built
 *   a minute ago would undo a change pushed since): it only compares it with
 *   them and counts the differences, an admin signal.
 * - `held`: as `push`, and the roster is held as rows alone, so `roster` is
 *   sent EMPTY. It is not the roster: the server neither stores nor compares
 *   it. The stored save's roster is the slot's rows.
 *
 * Absent is today's PUT: `roster` is the roster, and a server that keeps rows
 * turns it into row changes behind the PUT's own guards (an old client).
 */
export const SAVE_ROSTER_ROWS_MARKERS = ['push', 'held'] as const;
export const SaveRosterRowsMarkerSchema = z.enum(SAVE_ROSTER_ROWS_MARKERS);
export type SaveRosterRowsMarker = z.infer<typeof SaveRosterRowsMarkerSchema>;

/**
 * PUT /api/pmd/save request body: the blob itself, plus the revision the
 * client last adopted. `basedOnRevision` is a top-level sibling of the blob's
 * keys so a pre-revision client's body still parses; it is request metadata,
 * not part of the save, and the server stores the blob without it.
 */
export const PutSaveRequestSchema = PmdSaveBlobSchema.extend({
    /**
     * The revision this slot's local save was last adopted at (absent = 0).
     * Below the stored `slotRevision` of the blob's slot, the PUT is refused
     * 409 `SAVE_ERRORS.superseded` (see `SaveRevisionSchema`).
     */
    basedOnRevision: SaveRevisionSchema.optional(),
    /**
     * The account the client believes it is pushing for (`SaveAccountIdSchema`).
     * Request metadata like `basedOnRevision`, never stored. Present, and not
     * the session's account, the PUT is refused 409 `SAVE_ERRORS.accountMismatch`
     * before anything is read or written. Absent, the PUT is not checked, so a
     * client from before the field keeps syncing.
     */
    expectedAccountId: SaveAccountIdSchema.optional(),
    /**
     * Rest and leave only (#6247): the run this save suspends
     * (`SuspendedRunStateSchema`). Request metadata like the two above, never
     * part of the blob. Stored, once the save itself is, per account and the
     * blob's slot, replacing any earlier one of that slot, and served back as
     * `SaveResponse.suspendedRun` on every GET of the slot until
     * `DELETE /pmd/save/suspended-run` clears it (the run ended or was
     * abandoned) or the slot is reset. A refused save stores none. Absent, the
     * stored record is left as it is: an ordinary save never clears it.
     */
    suspendedRun: SuspendedRunStateSchema.optional(),
    /**
     * The roster is held as server rows (`SaveRosterRowsMarkerSchema`):
     * `push`, the roster is sent but only compared with the rows; `held`, it
     * is sent empty. Request metadata like the fields above, never stored.
     * Absent, `roster` is the roster, as from every client before rows.
     */
    rosterRows: SaveRosterRowsMarkerSchema.optional(),
});
export type PutSaveRequest = z.infer<typeof PutSaveRequestSchema>;

/**
 * POST /api/pmd/save/reset request body (ticket 5290): the player's own reset
 * of ONE save slot, from the game's "Reset this save". Every field is
 * required, because the route destroys a save:
 *
 *  - `slot`: the slot to reset. The other slot is not touched.
 *  - `expectedAccountId`: the account the client believes it is signed in
 *    to. Not the session's, refused 409 `SAVE_ERRORS.accountMismatch` before
 *    anything is read, as on PUT: the shared cookies moved to another account.
 *  - `basedOnRevision`: the slot's `basedOnRevision`, as a PUT of that slot
 *    would send it. Below the slot's stored `slotRevision`, refused 409
 *    `SAVE_ERRORS.superseded` with the slot's current `SaveResponse`: the
 *    slot was replaced since the client last adopted it.
 *
 * Stored, the slot reads as a slot never stored (`savedAt`, `schemaVersion`
 * and `blob` null), the save it held is kept in the row's history for
 * recovery, and `revision` and that slot's `slotRevision` go up by one, so
 * every device still holding the old save of that slot is refused
 * `save.superseded` and starts it over instead of pushing it back.
 */
export const ResetSaveSlotRequestSchema = z.object({
    slot: SaveSlotIdSchema,
    expectedAccountId: SaveAccountIdSchema,
    basedOnRevision: SaveRevisionSchema,
});
export type ResetSaveSlotRequest = z.infer<typeof ResetSaveSlotRequestSchema>;

/**
 * `POST /pmd/save/export` (parent #5690): sign one slot's stored save into a
 * `pmd-online-save` file. `expectedAccountId` is the account the client
 * believes it holds; any other session's is refused 409
 * `SAVE_ERRORS.accountMismatch` before anything is read, as on a reset.
 */
export const ExportSaveRequestSchema = z.object({
    slot: SaveSlotIdSchema,
    expectedAccountId: SaveAccountIdSchema,
});
export type ExportSaveRequest = z.infer<typeof ExportSaveRequestSchema>;

/** Keyed i18n codes the save routes refuse with (the `ACQUISITION_ERRORS` convention). */
export const SAVE_ERRORS = {
    /**
     * 409: the PUT's (or reset's) `basedOnRevision` is below its slot's
     * `slotRevision`; adopt the server copy of that slot.
     */
    superseded: 'save.superseded',
    /**
     * 413, or refused before sending: the save is over `SAVE_LIMITS` (the body
     * ceiling, or a field bound the client's own parse enforces). Nothing was
     * stored; the save stays on the device, and a retry is the same refusal,
     * so the client tells the player instead of retrying in silence.
     */
    tooLarge: 'save.tooLarge',
    /**
     * 409: the PUT's (or reset's) `expectedAccountId` is not the account its
     * session is signed in to (`SaveAccountIdSchema`): the shared cookies moved to
     * another account while the push was being built. Nothing was read or
     * written, and the body carries no save. The client stops pushing and
     * reconciles once it knows whose session it holds.
     */
    accountMismatch: 'save.accountMismatch',
    /**
     * 409 (PUT): the push carries a save with no real progress
     * (`hasRealSaveProgress`) over a slot that has some: a brand-new game
     * about to replace a played one. Nothing was written; the body is
     * `SaveFreshOverProgressResponseSchema`, the stored slot's save and both
     * progress summaries, so the client can ask the player which save they
     * want. Starting over on purpose is `POST /pmd/save/reset`, then the push.
     */
    freshOverProgress: 'save.freshOverProgress',
    /**
     * 503 (`POST /pmd/save/export`): this server holds no save-signing key, so
     * it cannot sign the file. Nothing was exported; the client may still
     * write an unsigned file from its own copy, and says so.
     */
    exportUnavailable: 'save.export.unavailable',
} as const;

/**
 * Keyed reasons `PUT /pmd/save` refused a blob outright, in the shape
 * `REGISTER_SYNC_ERRORS` established: a key the client turns into a
 * `story.*` string, not a sentence it has to match on. Moved here from
 * api-time's `pmd.service.ts` (audit APIPERF-17), values unchanged.
 */
export const SAVE_SYNC_ERRORS = {
    /** The blob is stamped older than the stored one — 409, nothing written. */
    stale: 'save.sync.stale',
    /** `savedAt` is not a timestamp the server can read — 400. */
    unreadableSavedAt: 'save.sync.unreadable-saved-at',
} as const;

/**
 * Is this schema failure a SIZE refusal, every issue a `SAVE_LIMITS` bound
 * (an over-long string, an over-long array, a record or opaque field over its
 * cap), rather than a malformed save? The client asks before it PUTs: its own
 * parse of the save is the same schema, and a save that fails only on size is
 * reported to the player as `SAVE_ERRORS.tooLarge`, not lost as a silent
 * failed push. Duck-typed on `issues`, so a second bundled copy of zod's
 * error class still answers.
 */
export function isSaveSizeRefusal(error: unknown): boolean {
    const issues = (error as { issues?: unknown } | null)?.issues;
    return Array.isArray(issues) && issues.length > 0 && issues.every(isSizeIssue);
}

function isSizeIssue(issue: unknown): boolean {
    if (typeof issue !== 'object' || issue === null) return false;
    const { code, origin, params, issues } = issue as {
        code?: unknown;
        origin?: unknown;
        params?: { saveLimit?: unknown };
        issues?: unknown;
    };
    if (code === 'too_big') return origin === 'string' || origin === 'array';
    if (code === 'custom') return params?.saveLimit === true;
    // A record key over `recordKeyMax`: the key's own issues are nested.
    if (code === 'invalid_key')
        return Array.isArray(issues) && issues.length > 0 && issues.every(isSizeIssue);
    return false;
}

/** A value a clamp read or wrote: a JSON scalar, as it stood in the save. */
const SaveClampValueSchema = z.union([z.number(), z.string(), z.boolean(), z.null()]);

/**
 * One impossible value `PUT /pmd/save` clamped instead of refusing the save
 * (api-time's `clampImpossibleSave`): where it was in the blob (a dotted
 * path, `profile.gold`, `roster.3.level`), what the push carried and what was
 * stored.
 */
export const SaveClampSchema = z.object({
    path: z.string().min(1).max(200),
    before: SaveClampValueSchema,
    after: SaveClampValueSchema,
});
export type SaveClamp = z.infer<typeof SaveClampSchema>;

/**
 * PUT only: the stored save is not the pushed one, because impossible values
 * were clamped (`SaveClampSchema`). The answer's `blob` is the save as
 * stored, and the client MUST adopt it in place of its local copy, or its
 * next push carries the impossible values again.
 */
export const SaveAdjustedSchema = z.object({
    clamps: z.array(SaveClampSchema).min(1),
});
export type SaveAdjusted = z.infer<typeof SaveAdjustedSchema>;

/** GET/PUT /api/pmd/save and POST /api/pmd/save/reset response. */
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
    /**
     * PUT only: how many roster entries the server dropped from the stored
     * blob because another account holds their register row, so the client
     * can tell the player "N Pokémon are registered to another account"
     * (owner, 2026-12-19). A count, not ids: `blob` is the save as stored,
     * without them. Absent (not 0) when nothing was dropped for this reason,
     * and always absent on GET. An entry dropped because the player's own
     * other save slot holds it is not counted.
     */
    registeredToAnotherAccount: z.int().min(1).optional(),
    /** The save revision this response reflects; absent = 0 (see `SaveRevisionSchema`). */
    revision: SaveRevisionSchema.optional(),
    /**
     * The revision at which this answer's slot was last replaced by anything
     * but a push of its own: an admin write (every slot) or the player's reset
     * of this slot (`POST /pmd/save/reset`). Never above `revision`; absent =
     * `revision`. What a PUT's `basedOnRevision` is compared with, and what a
     * client on this slot compares its own with before adopting an answer
     * (see `SaveRevisionSchema`).
     */
    slotRevision: SaveRevisionSchema.optional(),
    /**
     * The save slot this response is about (`save-slots.ts`): a GET answers
     * `?slot=` (absent = 1) with that slot's view of the stored save, a PUT
     * the slot it stored. An api-time from before slots never sets it, and
     * that absence is how a client knows its other slots are not backed up:
     * it must not push them, or an old server would store them over slot 1.
     */
    slot: SaveSlotIdSchema.optional(),
    /**
     * The account this answer is about: the session's, which owns the save
     * (`SaveAccountIdSchema`). A client compares it with the account it asked
     * for and discards an answer for any other. An api-time from before the
     * field never sets it, and a client then trusts the answer as before.
     */
    accountId: SaveAccountIdSchema.optional(),
    /**
     * The lineage stamp of the save this answer carries (`SaveStampSchema`,
     * origin `cloud-save`), when the server holds a signing key. The client
     * copies it into its save as `verifiedBase`. Absent from a server without
     * a key, from one from before #5690, and when the slot holds no save.
     */
    verifiedBase: SaveStampSchema.optional(),
    /**
     * PUT only: what was clamped (`SaveAdjustedSchema`). Present, the
     * answer's `blob` is the save as stored and the client must adopt it.
     * Absent when the push was stored as sent, and always absent on GET.
     */
    adjusted: SaveAdjustedSchema.optional(),
    /**
     * The run this slot has suspended with Rest and leave (#6247,
     * `SuspendedRunRecordSchema`). A GET always says: the record, or null
     * when the server holds none. A PUT that carried `suspendedRun` answers
     * the record it stored, and a reset answers null (the reset cleared it).
     * Every other answer leaves it out, which says nothing either way, so a
     * push stays one statement. A client reads it on load (the GET) BEFORE
     * any cloud-sync prompt can replace its local save, and offers to resume
     * it. Absent from a GET of an api-time from before the field: a client
     * then keeps relying on its local quicksave alone.
     */
    suspendedRun: SuspendedRunRecordSchema.nullable().optional(),
    /**
     * This server keeps the roster as rows (`SaveRosterRowsSchema`): the
     * slot's generation and its highest row `seq`, on every GET and PUT
     * answer (and every body that carries a stored save) from such a server.
     * A client uses the roster routes, and marks its PUT
     * (`PutSaveRequest.rosterRows`), only while its last answer carried it.
     * Absent: the server keeps no rows, and the client sends `roster` whole.
     */
    rosterRows: SaveRosterRowsSchema.optional(),
});

export type SaveResponse = z.infer<typeof SaveResponseSchema>;

/**
 * The body of a 409 `save.freshOverProgress` (`PUT /pmd/save`): the push
 * carried a save with no real progress, and the slot it would replace has
 * some, so nothing was written. Beside `code` and `message` it carries the
 * stored slot's `SaveResponse` (as `save.superseded` does), so the client can
 * ask the player "Which save do you want?" without another round trip, and
 * both summaries for that prompt.
 *
 * The answers: keep the stored save (adopt `blob` at `slotRevision`), or start
 * over on purpose, which is `POST /pmd/save/reset` for that slot (the old save
 * goes to the row's history) followed by the push. `?fork=true` does not get
 * past this refusal: it answers the stale-save question, not this one.
 *
 * Here rather than beside the summary in save-progress.ts, which must not
 * import this file: the lineage stamp (`save-signature.ts`) builds on the
 * summary, and this file's blob holds the stamp.
 */
export const SaveFreshOverProgressResponseSchema = SaveResponseSchema.extend({
    code: z.literal(SAVE_ERRORS.freshOverProgress),
    message: z.string(),
    /** The stored slot's progress, the save the push would have replaced. */
    storedProgress: SaveProgressSummarySchema,
    /** The pushed save's progress. */
    incomingProgress: SaveProgressSummarySchema,
});
export type SaveFreshOverProgressResponse = z.infer<typeof SaveFreshOverProgressResponseSchema>;
