import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import {
    ACCESSORY_FIT_FACINGS,
    ACCESSORY_FIT_MAX_TOKENS,
    ACCESSORY_FIT_REACH,
    ACCESSORY_FIT_RULES,
    ACCESSORY_FIT_SLOTS,
    FLOWER_BOOST_MAX_MS,
    FLOWER_PLANTED_AT_MAX_MS,
    HOME_LAYOUT_RULES_MAX,
    HOME_LIMITS,
    MISSION_CLAIM_ITEMS_MAX,
    PmdMissionDocSchema,
    PmdProfileSchema,
    PmdProgressSchema,
    PmdRosterEntrySchema,
    PmdSaveBlobSchema,
    PmdStorageEntrySchema,
    PmdStoryRecordSchema,
    PutSaveRequestSchema,
    REGISTER_CONFIG,
    RESCUE_THANKS_KEEP_DAYS,
    RescueThanksJournalSchema,
    SAVE_ERRORS,
    SAVE_LIMITS,
    SAVE_SCHEMA_VERSION,
    WORLD_PRESENCE_LIMITS,
    attestationBytes,
    formatAccessoryFitTokens,
    isSaveSizeRefusal,
    serializedSaveBytes,
    settledThanksPastKeep,
    toBase64,
} from '../src';
import type { AttestationPayload, AttestationResponse } from '../src';

/**
 * Audit LIB-33: the save route's body ceiling is MEASURED here, from the
 * largest blob an honest late-game player can build, and every field bound is
 * pinned in both directions (the honest maximum parses, one past it does not).
 *
 * The worst case is built from what keeps each list bounded (its keeper,
 * `SAVE_LIMITS` in save-schema.ts), never from a guess: the client's real
 * ceilings (roster cap, largest bag, home placements), the most a catalog
 * keeper lets through (`WORST`, below), and generous stand-ins only where
 * no list is involved (story beats, settings). Every optional field is set,
 * which a test below holds the schemas to, and every string is at the longest
 * value the game produces: a 36-character uuid, the longest species name in
 * the catalogue, the longest move ids, a full `arrivedAs`, a name the player
 * types in three-byte characters.
 *
 * Two bounds (pmd-online doc 09 §2, 2027-01-01), each a share of
 * `maxBodyBytes`, past which the server refuses the request:
 *
 * - `HONEST_MAX_BYTES`, two thirds, for the worst honest save.
 * - `EXTREME_MAX_BYTES`, 80%, where api-time's daily headroom check starts to
 *   warn, for what takes thousands of presses by hand on top of it.
 *
 * Until then the bound was half, held by a save with 256 story flags where
 * an honest one can have 3,876, and with no nicknames, looks or thank-yous.
 *
 * Until 2026-12-16 the storage rows (512) and the mission history (64) were
 * guesses, and real players passed both (888 rows; 256 missions, the bound),
 * so this measured a save smaller than the ones being refused.
 */

const stamp = '2026-11-11T12:34:56.789Z';
const uuid = (n: number) => `${n.toString(16).padStart(8, '0')}-1234-4abc-8def-0123456789ab`;
/** The catalogue's longest species name is 25 characters (`Urshifu-Rapid-Strike-Gmax`). */
const species = 'Urshifu-Rapid-Strike-Gmax';
/** Long real move ids, about the longest in the game. */
const moves = [
    'ten_million_volt_thunderbolt',
    'genesis_supernova',
    'clangorous_soulblaze',
    'splintered_stormshards',
];
const item = (n: number) => `item_with_a_long_identifier_${n}`;
/**
 * The longest names a player types, in bytes: the client counts UTF-16 units
 * (32 for a team, 10 for a Pokémon), and no unit is more than three bytes.
 */
const teamName = 'ポ'.repeat(32);
const nickname = 'ポ'.repeat(10);

/** What the worst honest save may weigh. */
const HONEST_MAX_BYTES = SAVE_LIMITS.maxBodyBytes / 1.5;
/** What a save may weigh with every switch in it pressed by hand as well. */
const EXTREME_MAX_BYTES = SAVE_LIMITS.maxBodyBytes * 0.8;

/**
 * Production's largest lists on 2026-12-16 (PMD-ONLINE-CV), for scale: the
 * worst case below is at least twice each one.
 */
const PROD_MAX_2026_12_16 = { storageRows: 888, missions: 256, clearedIds: 104 };

/**
 * The most each list holds in an honest save, from its keeper:
 *
 * - storage: one row per item id, and pmd-online's `save-list-keepers.spec.ts`
 *   holds the item registry (1,136 ids on 2026-12-16) to at most half of
 *   `storageMax`. So half the bound is the most an honest save can hold.
 * - missions: the ledger's safety net drops claimed docs until it fits the
 *   bound, so a heavy player sits AT the bound (three did on 2026-12-16).
 * - dungeon ids: one per dungeon, twice production's largest (every dungeon,
 *   104, cleared).
 * - story flags: AT the bound. `STORY_FLAGS` are 3,876, and the receipts of
 *   what was paid once only grow, so a long-lived save fills the rest; the
 *   client then leaves the oldest receipts out of the copy it sends.
 * - thank-yous: settled receipts stay `RESCUE_THANKS_KEEP_DAYS` and nothing
 *   bounds how many a week brings. 200 is the busiest week that
 *   `save-list-keepers.spec.ts` imagines.
 */
const WORST = {
    storageRows: SAVE_LIMITS.storageMax / 2,
    missions: SAVE_LIMITS.missionsMax,
    dungeonIds: 2 * PROD_MAX_2026_12_16.clearedIds,
    storyFlags: SAVE_LIMITS.recordEntriesMax,
    thankYous: Math.ceil((200 * RESCUE_THANKS_KEEP_DAYS) / 7),
} as const;

const dungeonId = (n: number) => `dungeon_with_a_long_id_${n}`;
const beat = (n: number) => `act${n % 9}.a-long-beat-name-${n}`;

/**
 * The most story flags of each kind the game or the roster bounds, as
 * pmd-online's `save-list-keepers.spec.ts` adds them up (3,876 on
 * 2027-01-01), each name about as long as its kind's longest.
 */
const STORY_FLAGS: Record<string, { count: number; name: (i: number) => string }> = {
    /** Each beat is mirrored to a flag, dashes for its dots. */
    beats: { count: 1024, name: i => beat(i).replace('.', '-') },
    /** Two for each Pokémon of a full roster. */
    campsAsked: { count: REGISTER_CONFIG.rosterCap, name: i => `camp.asked.${uuid(i)}` },
    formsFixed: { count: REGISTER_CONFIG.rosterCap, name: i => `hour-form-fixed:${uuid(i)}` },
    /** Three for each of 104 dungeons, and ten wins at each of five bosses. */
    dungeons: { count: 3 * 104, name: i => `boss-reward.paid.${dungeonId(i)}` },
    bossWins: { count: 5 * 10, name: i => `forme-item.miss.${dungeonId(i % 5)}.${4_294_967_295 - i}` },
    /** Ranks (20), quests (68), camps (57), notices (18) and flags with a name of their own (128). */
    named: { count: 20 + 68 + 57 + 18 + 128, name: i => `flag.story.with.a.long.name.${i}` },
    /** What a copy of the save adds: items on their way home, and the prize walls' (23). */
    copy: { count: 80 + 64 + 32, name: i => `due.${i.toString(36).padStart(8, '0')}.abcdefg` },
    prizes: { count: 23, name: i => `given.prize_with_a_long_identifier_${i}` },
};
const STORY_FLAGS_BOUNDED = Object.values(STORY_FLAGS).reduce((sum, { count }) => sum + count, 0);

/** `STORY_FLAGS`, and a receipt of a run that is over, in every place left. */
function fullStoryFlags(): Record<string, boolean> {
    return {
        ...Object.assign({}, ...Object.values(STORY_FLAGS).map(({ count, name }) => record(count, name, true))),
        ...record(WORST.storyFlags - STORY_FLAGS_BOUNDED, i => `parked.items.${dungeonId(i)}@${stamp}`, true),
    };
}

/**
 * Pending collapse credits (`collapseReceipts`) on a storage row: transient,
 * cleared when the profile's receipt lands, so only the rows a collapse is
 * crediting carry them. Generously, a bag's worth.
 */
const ROWS_WITH_COLLAPSE_RECEIPTS = 56;
/**
 * Move ranks (pmd-online doc 87 §5): every damaging move gen 9 has, 471 of
 * them (`@pkmn/dex`, 2026-12-12), each at the cap. Their ids carry no
 * separators and the longest is 15 characters, so every key here is that long.
 */
const DAMAGING_MOVES_GEN9 = 471;
const moveRankId = (n: number) => `damaging${n.toString().padStart(7, '0')}`;

/**
 * A rescuer's thank-yous, each an item that was collected: the largest receipt
 * there is, as a send names nobody. The longest item id a thank-you can be,
 * and a pseudonym at its 27 characters.
 */
function fullThanksJournal() {
    const itemId = 'swatch_floor_deeplimestonecavern';
    return Object.fromEntries(
        Array.from({ length: WORST.thankYous }, (_, i) => {
            const thanksId = 2_147_483_647 - i;
            return [
                `receive:${thanksId}`,
                {
                    jobId: 2_147_483_647 - i,
                    gift: { kind: 'item', itemId },
                    createdAt: stamp,
                    updatedAt: stamp,
                    direction: 'receive',
                    thanksId,
                    fromName: 'P'.repeat(27),
                    teamName,
                    phase: 'collected',
                    itemDelivery: {
                        grantId: `rescue-thanks:${thanksId}`,
                        destination: 'storage',
                        rowId: uuid(i),
                        beforeQty: 998,
                        afterQty: 999,
                    },
                },
            ];
        }),
    );
}

/** The lineage stamp (`verifiedBase`) of a full save; the signature is a stand-in, nothing verifies it. */
function fullStamp() {
    return {
        v: 1,
        origin: 'cloud-save',
        accountId: 2_147_483_647,
        slot: 2,
        revision: 999_999,
        savedAt: stamp,
        blobHash: 'f'.repeat(64),
        stampedAt: stamp,
        figures: {
            storyBeats: 1024,
            clearedDungeons: WORST.dungeonIds,
            rosterSize: REGISTER_CONFIG.rosterCap,
            money: 9_999_999,
            bankMoney: 999_999_999,
            rankPoints: 9_999_999,
            totalXp: 9_999_999 * REGISTER_CONFIG.rosterCap,
            shinyCount: REGISTER_CONFIG.rosterCap,
            highestUnlockedIndex: 105,
        },
        keyId: '2026-12',
        signature: toBase64(new Uint8Array(64)),
    };
}

/**
 * `iqSkillsOff` at its longest: a Pokémon is offered the skills of its own IQ
 * group, 24 for every group in pmd-online's table (2026-12-24), and the
 * longest skill name there is 21 characters.
 */
const everyIqSkillOff = Array.from({ length: 24 }, (_, i) => `skill ${i}`.padEnd(21, 'x'));

function rosterEntry(n: number) {
    return {
        id: uuid(n),
        species,
        dexNo: 1025,
        level: 100,
        xp: 9_999_999,
        moves,
        pp: [40, 40, 40, 40],
        moveLinks: [false, false, false],
        heldItem: 'choice_specs_of_the_wise',
        heldItemSticky: true,
        arrivedAs: { id: 'x'.repeat(40), name: 'X'.repeat(64) },
        nickname,
        favorite: true,
        look: 9,
        forme: 'f'.repeat(24),
        partySlot: n < 3 ? n : -1,
        isBossRecruit: true,
        shiny: true,
        iq: 999,
        gender: 'F',
        statBoosts: { atk: 255, def: 255, spAtk: 255, spDef: 255, speed: 255, maxHp: 255 },
        origin: 'minecraft',
        vaultId: 'v'.repeat(64),
        acquisitionKey: uuid(n + 1_000_000),
        registered: true,
        registeredAt: stamp,
        recruitedAt: stamp,
    };
}

/**
 * The longest look a Pokémon wears (pmd-online `accessories:<rosterId>`): a
 * catalog-style id as long as the relay takes in every slot, and the most fit
 * tokens there are (parent #7316): every slot at the far corner of the reach,
 * every facing holding its own.
 */
function worstLook(): string {
    const ids = ACCESSORY_FIT_SLOTS.map(
        slot => `${slot}-${'x'.repeat(WORLD_PRESENCE_LIMITS.accessoryIdMaxChars - slot.length - 1)}`,
    );
    const corner = {
        x: ACCESSORY_FIT_REACH.x.max,
        y: ACCESSORY_FIT_REACH.y.max,
        rotation: ACCESSORY_FIT_RULES.rotation.max,
        layer: 'behind',
    } as const;
    const facings = Object.fromEntries(ACCESSORY_FIT_FACINGS.map(facing => [facing, corner]));
    const tokens = formatAccessoryFitTokens(
        Object.fromEntries(ACCESSORY_FIT_SLOTS.map(slot => [slot, { ...corner, facings }])),
        ACCESSORY_FIT_REACH,
    );
    return [...ids, ...tokens].join(',');
}

function record<V>(count: number, key: (i: number) => string, value: V): Record<string, V> {
    return Object.fromEntries(Array.from({ length: count }, (_, i) => [key(i), value]));
}

/** A home at the shared ceiling: every placement used, every optional field set. */
function fullHome() {
    const placed = Array.from({ length: HOME_LIMITS.maxPlaced }, (_, i) => ({
        furnitureId: `furniture_${'f'.repeat(40)}_${i}`,
        x: 12.5,
        y: 7.25,
        z: 16,
        rot: 3,
        heading: 270.5,
        layer: 'l'.repeat(16),
        // #4876: the layout rules stamp at its widest (three digits).
        rules: HOME_LAYOUT_RULES_MAX,
        instanceId: uuid(i),
        state: {
            genes: 'g'.repeat(8),
            stage: 's'.repeat(16),
            wateredDay: '2026-11-11',
            birthDay: '2026-11-01',
            // #4607: both growth fields at their widest serialisation. The
            // ceiling 8.64e15 prints as 16 digits, and boostMs at seven days
            // as 9.
            plantedAt: FLOWER_PLANTED_AT_MAX_MS,
            boostMs: FLOWER_BOOST_MAX_MS,
        },
    }));
    const surface = {
        sheet: 's'.repeat(64),
        fps: 60,
        tileset: 't'.repeat(64),
        variant: 'v'.repeat(64),
    };
    return [
        {
            id: 'main',
            tier: HOME_LIMITS.maxTier,
            visibility: 'friends',
            terrain: 't'.repeat(32),
            house: 'h'.repeat(32),
            seededTerrains: Array.from({ length: 16 }, (_, i) => `terrain_${i}`),
            rooms: Array.from({ length: HOME_LIMITS.maxRooms }, () => ({
                wallpaper: surface,
                floor: surface,
            })),
            placed,
            residents: Array.from({ length: HOME_LIMITS.maxResidents }, (_, i) => uuid(i)),
            updatedAt: stamp,
        },
    ];
}

/**
 * Town records (pmd-online's `pmdTownRecords`, one `main` doc): tickets, muted
 * peers and a standings map per facility. Sixteen facilities of 64 entries
 * each is several times what the town has.
 *
 * No `attestation`: the client keeps its cached guild attestation on the
 * device and leaves it out of the save (pmd-online doc 93 §6 A0), because a
 * full one alone outgrows `townRecordsBytes` (`fullAttestation`, below).
 */
function fullTownRecords() {
    return [
        {
            id: 'main',
            tickets: 9_999,
            ticketDay: '2026-11-11',
            quickChatUnlocked: Array.from(
                { length: 128 },
                (_, i) => `phrase.category.a-long-phrase-${i}`,
            ),
            mutedPeers: Array.from({ length: 256 }, (_, i) => uuid(i)),
            chatOptIn: true,
            ...record(
                16,
                i => `facility_${i}`,
                record(64, k => `record_${k}`, { best: 9_999, count: 9_999, at: stamp }),
            ),
            updatedAt: stamp,
        },
    ];
}

/**
 * The signed guild attestation at its largest (doc 28 §5, doc 62 §3): one
 * row per sealed Pokémon, every Pokémon on a full roster sealed, every
 * string at its longest, and the holder key the POST signs in. The payload
 * travels as base64 of its canonical bytes, the signature as base64 of 64
 * Ed25519 bytes (a stand-in here: nothing verifies it). About 315 bytes a
 * row once stored (pmd-online doc 93 §3.1).
 */
function fullAttestation(sealed: number = REGISTER_CONFIG.rosterCap): AttestationResponse {
    const payload: AttestationPayload = {
        user: 2_147_483_647,
        teamName: 'T'.repeat(SAVE_LIMITS.teamNameMax),
        rankTier: 99,
        issuedAt: stamp,
        expiresAt: stamp,
        pokemon: Array.from({ length: sealed }, (_, i) => ({
            id: uuid(i),
            species,
            dexNo: 1025,
            shiny: true,
            mirrorHash: 'f'.repeat(64),
            level: 100,
            moves,
        })),
        holder: { alg: 'Ed25519', key: `${'A'.repeat(43)}=` },
    };
    return { payload: toBase64(attestationBytes(payload)), sig: toBase64(new Uint8Array(64)) };
}

/**
 * The device's parked runs (`suspendedRuns`, job 9023): pmd-online keeps one
 * per activity, so the worst honest case is one each of an expedition, the
 * Pit, a raid and a story descent, each on a deep floor with a full 56-slot
 * bag, a full party and a floor's worth of looted tiles. The shape is
 * pmd-online's `PmdRunState`, opaque to the schema.
 */
function fullSuspendedRuns() {
    const member = (n: number) => ({
        rosterId: uuid(n),
        hp: 999,
        maxHp: 999,
        level: 100,
        xp: 9_999_999,
        moves,
        pp: [40, 40, 40, 40],
        heldItem: 'choice_specs_of_the_wise',
        statusEffects: ['burned', 'confused'],
    });
    const run = (dungeonId: string, extra: Record<string, unknown>) => ({
        id: dungeonId,
        dungeonId,
        runSeed: 4_294_967_295,
        floorNumber: 99,
        belly: 199.5,
        inventory: Array.from({ length: 56 }, (_, i) => ({ itemKey: item(i), count: 99, sticky: true })),
        party: Array.from({ length: 4 }, (_, i) => member(i)),
        turnCount: 99_999,
        turnsOnFloor: 9_999,
        shopHostile: false,
        shopTheftValue: 99_999,
        status: 'active',
        lootedTiles: Array.from({ length: 96 }, (_, i) => `${100 + i},${200 + i}`),
        trapUses: record(16, i => `${i},${i}`, 3),
        money: 9_999_999,
        restedBellyBonus: 50,
        maxBellyRaise: 1000,
        cafeMeal: { dish: 'd'.repeat(32), floorsLeft: 100 },
        updatedAt: stamp,
        ...extra,
    });
    return [
        run('dungeon_with_a_long_id_0', {}),
        run('the-pit', { mode: 'pit', pitParty: Array.from({ length: 4 }, (_, i) => member(10 + i)) }),
        run('raid_with_a_long_id_0', { raidWeekKey: '2026-W50' }),
        run('dungeon_with_a_long_id_1', { mode: 'story', storyDescentBeat: 'spine.act9.a-long-beat-name' }),
    ];
}

/**
 * One mission doc at its largest: a `Mission` (what `missionJson` carries)
 * with every field set at its longest. A rescue's client is the fallen
 * team's name and its reward carries both items; the id is a code rescue's,
 * the longest prefix.
 */
function missionDoc(i: number, dungeonIds: readonly string[]) {
    const id = `player-rescue-code-${uuid(i)}`;
    return {
        id,
        boardDate: '2026-11-11',
        missionJson: {
            id,
            kind: 'player-rescue',
            type: 'deliver-item',
            dungeonId: dungeonIds[i % dungeonIds.length],
            targetFloor: 5,
            client: teamName,
            target: species,
            difficulty: 5,
            reward: {
                money: 9_999_999,
                rp: 9_999,
                item: 'choice_specs_of_the_wise',
                bonusItem: 'choice_specs_of_the_wise',
            },
            expiresAt: stamp,
        },
        status: 'claimed',
        // The game writes one or two steps (`found`, a rescue's `reached`); room for eight.
        progress: record(8, k => `objective_step_${k}`, true),
        acceptedAt: stamp,
        // What the turn-in paid (doc 82 §9), every field set: the reward
        // item, the SOS offer and a treasure, an Egg and a vault share.
        claim: {
            at: stamp,
            via: 'arrival',
            money: 9_999_999,
            rp: 9_999,
            rewardItemIds: Array.from({ length: MISSION_CLAIM_ITEMS_MAX }, () => 'choice_specs_of_the_wise'),
            egg: 'holding',
            vaultPoke: 9_999_999,
        },
    };
}

/**
 * The run a Rest and leave sends beside the save: the first of
 * `fullSuspendedRuns` again, its bag as rows, all of it loot (a run that set
 * out with nothing), and the rest of the row as `detail`.
 */
function restAndLeaveRun() {
    const { id: _id, dungeonId, floorNumber, belly, inventory, status: _status, updatedAt, ...detail } = fullSuspendedRuns()[0];
    const bag = inventory.map(({ itemKey, count }) => ({ itemId: itemKey, qty: count }));
    return { dungeonId, floor: floorNumber, belly, loot: bag, bag, runKey: uuid(0), suspendedAt: updatedAt, detail };
}

/** The largest honest save one PUT carries. */
function worstCaseBlob() {
    const dungeonIds = Array.from({ length: WORST.dungeonIds }, (_, i) => dungeonId(i));
    return {
        profile: {
            id: 'main',
            teamName,
            quizCompletedAt: stamp,
            quizNature: 'naive',
            money: 9_999_999,
            bankMoney: 999_999_999,
            rankPoints: 9_999_999,
            storyFlags: fullStoryFlags(),
            story: {
                beats: record(STORY_FLAGS['beats'].count, i => `spine.${beat(i)}`, true),
                choices: record(128, i => `spine.choice-with-a-long-name-${i}`, 'option-key-long'),
                witnessed: record(256, i => `spine.witnessed-scene-name-${i}`, true),
                lantern: { word: 'rainy-afternoon', writtenAt: stamp, dayKey: '2026-11-11', sentAt: stamp },
            },
            heroRosterId: uuid(0),
            partnerRosterId: uuid(1),
            rescueThanksJournal: fullThanksJournal(),
            // One accessory setting per Pokémon (`accessorySettingsKey`), each the
            // longest look, the two lists of starred ids, which the client and its
            // keepers hold to half a setting's value, plus the ordinary ones.
            settings: {
                ...record(REGISTER_CONFIG.rosterCap, i => `accessories:${uuid(i)}`, worstLook()),
                favoriteItems: 'i'.repeat(SAVE_LIMITS.settingValueMax / 2),
                favoriteDungeons: 'd'.repeat(SAVE_LIMITS.settingValueMax / 2),
                ...record(64, i => `setting.${i}`, 'x'.repeat(32)),
            },
            moveRanks: record(DAMAGING_MOVES_GEN9, moveRankId, SAVE_LIMITS.moveRankPointsMax),
            updatedAt: stamp,
        },
        roster: Array.from({ length: REGISTER_CONFIG.rosterCap }, (_, i) => rosterEntry(i)),
        bag: Array.from({ length: 56 }, (_, i) => ({ itemId: item(i), qty: 99 })),
        storage: Array.from({ length: WORST.storageRows }, (_, i) => ({
            itemId: item(i),
            qty: 999,
            lockedQty: 999,
            ...(i < ROWS_WITH_COLLAPSE_RECEIPTS ? { collapseReceipts: record(4, k => uuid(k), true) } : {}),
        })),
        progress: {
            id: 'main',
            highestUnlockedIndex: 105,
            clearedIds: dungeonIds,
            unlockedIds: dungeonIds,
            arrivedRegionIds: Array.from({ length: 32 }, (_, i) => `region_${i}`),
            firstClearedAt: record(WORST.dungeonIds, i => dungeonIds[i], stamp),
            updatedAt: stamp,
        },
        missions: Array.from({ length: WORST.missions }, (_, i) => missionDoc(i, dungeonIds)),
        home: fullHome(),
        townRecords: fullTownRecords(),
        suspendedRuns: fullSuspendedRuns(),
        savedAt: stamp,
        schemaVersion: SAVE_SCHEMA_VERSION,
        slot: 2,
        verifiedBase: fullStamp(),
    };
}

/** The PUT of `blob`, with everything a request says beside the save. */
function putOf<B extends object>(blob: B) {
    return {
        ...blob,
        basedOnRevision: 999_999,
        expectedAccountId: 2_147_483_647,
        suspendedRun: restAndLeaveRun(),
    };
}

void describe('save size (audit LIB-33)', () => {
    void it('builds its worst case at least twice the largest lists production has held', () => {
        assert.ok(WORST.storageRows >= 2 * PROD_MAX_2026_12_16.storageRows);
        assert.ok(WORST.missions >= PROD_MAX_2026_12_16.missions, 'the ledger is held AT its bound');
        assert.ok(WORST.dungeonIds >= 2 * PROD_MAX_2026_12_16.clearedIds);
    });

    void it('counts every story flag an honest save can have, and a week of thank-yous', () => {
        assert.equal(STORY_FLAGS_BOUNDED, 3876);
        const { storyFlags, rescueThanksJournal } = worstCaseBlob().profile;
        // No two kinds share a name, so the count is the record's own.
        assert.equal(Object.keys(storyFlags).length, SAVE_LIMITS.recordEntriesMax);
        assert.equal(Object.keys(rescueThanksJournal).length, WORST.thankYous);
        // Receipts the client would keep to the end of the window.
        const journal = RescueThanksJournalSchema.parse(rescueThanksJournal);
        const windowEnd = Date.parse(stamp) + RESCUE_THANKS_KEEP_DAYS * 24 * 60 * 60 * 1000;
        assert.deepEqual(settledThanksPastKeep(journal, windowEnd), []);
        assert.equal(settledThanksPastKeep(journal, windowEnd + 1).length, WORST.thankYous);
    });

    void it('sets every field the schemas have, but for the ones named here', () => {
        const blob = worstCaseBlob();
        const put = putOf(blob);
        const parts: [string, { shape: object }, object, string[]][] = [
            // `rosterRows` goes with a roster that is not sent (measured below).
            // `slots` is the server's own: a client's copy is ignored.
            ['put', PutSaveRequestSchema, put, ['slots', 'rosterRows']],
            ['profile', PmdProfileSchema, blob.profile, []],
            ['story', PmdStoryRecordSchema, blob.profile.story, []],
            // The first two are the extreme cases below. A spot seed is a
            // Spinda's alone, whose short name and lack of a forme save more.
            ['roster', PmdRosterEntrySchema, blob.roster[0], ['fusedWith', 'iqSkillsOff', 'spotSeed']],
            ['storage', PmdStorageEntrySchema, blob.storage[0], []],
            ['progress', PmdProgressSchema, blob.progress, []],
            ['mission', PmdMissionDocSchema, blob.missions[0], []],
        ];
        for (const [name, schema, value, leftOut] of parts) {
            const unset = Object.keys(schema.shape).filter(key => !(key in value));
            assert.deepEqual(
                unset.sort(),
                leftOut.sort(),
                `${name}: a field was added to the save. Set it at its largest in the worst case here, or say why not`,
            );
        }
    });

    void it('measures the worst honest save, which parses', () => {
        const blob = worstCaseBlob();
        const parsed = PmdSaveBlobSchema.safeParse(blob);
        assert.equal(
            parsed.success,
            true,
            parsed.success ? '' : JSON.stringify(parsed.error.issues.slice(0, 3)),
        );
        const put = putOf(blob);
        assert.equal(PutSaveRequestSchema.safeParse(put).success, true);
        const bytes = serializedSaveBytes(put);
        // Recorded so a change in the number is visible in the test output.
        console.info(
            `[save-size] worst honest PUT body: ${bytes} bytes (ceiling ${SAVE_LIMITS.maxBodyBytes})`,
        );
        for (const [key, value] of Object.entries(put))
            console.info(`[save-size]   ${key}: ${serializedSaveBytes(value)}`);
        // The 100 kb default parser was never going to carry it.
        assert.ok(bytes > 100 * 1024 * 5, `${bytes}`);
        // It fits in two thirds of the ceiling…
        assert.ok(bytes <= HONEST_MAX_BYTES, `${bytes} bytes is over two thirds of the ceiling`);
        // …which is not so loose that it bounds nothing (at most 4x).
        assert.ok(
            bytes * 4 >= SAVE_LIMITS.maxBodyBytes,
            `${bytes} bytes is under a quarter of the ceiling`,
        );
    });

    void it('still fits with every IQ skill switched off on every Pokémon of a full roster', () => {
        // Kept out of the honest worst case above: skills start on and are
        // switched off one at a time by hand, so this is 24,000 presses. It
        // may go past that bound, never past the extreme one.
        const blob = worstCaseBlob();
        const roster = blob.roster.map(entry => ({ ...entry, iqSkillsOff: everyIqSkillOff }));
        const put = putOf({ ...blob, roster });
        assert.equal(PutSaveRequestSchema.safeParse(put).success, true);
        const bytes = serializedSaveBytes(put);
        console.info(`[save-size] with every IQ skill off: ${bytes} bytes (ceiling ${SAVE_LIMITS.maxBodyBytes})`);
        assert.ok(bytes <= EXTREME_MAX_BYTES, `${bytes} bytes is over 80% of the ceiling`);
    });

    void it('still fits with half of a full roster fused with the other half, every IQ skill off too', () => {
        // Kept out of the honest worst case for the IQ skills' reason. A fusion
        // takes two of the roster, both legendaries a boss gave (pmd-online
        // doc 113 §4), so 500 notes is 1,000 of them and nothing else. The
        // name is the longest a partner has (doc 113 §11).
        const blob = worstCaseBlob();
        const roster = blob.roster.map((entry, i, all) => ({
            ...entry,
            iqSkillsOff: everyIqSkillOff,
            ...(i % 2 === 0 && all[i + 1] ? { fusedWith: { id: all[i + 1].id, species: 'Glastrier' } } : {}),
        }));
        assert.equal(roster.filter(entry => 'fusedWith' in entry).length, REGISTER_CONFIG.rosterCap / 2);
        const put = putOf({ ...blob, roster });
        assert.equal(PutSaveRequestSchema.safeParse(put).success, true);
        const bytes = serializedSaveBytes(put);
        console.info(`[save-size] with half the roster fused and every IQ skill off: ${bytes} bytes (ceiling ${SAVE_LIMITS.maxBodyBytes})`);
        assert.ok(bytes <= EXTREME_MAX_BYTES, `${bytes} bytes is over 80% of the ceiling`);
    });

    void it('measures the wire save without its roster, which the roster rows carry instead (doc 96 §9 step 8)', () => {
        const blob = worstCaseBlob();
        const full = putOf(blob);
        // `held`: the roster is held as rows, so the PUT sends it empty.
        const held = { ...full, roster: [], rosterRows: 'held' as const };
        const parsed = PutSaveRequestSchema.safeParse(held);
        assert.equal(parsed.success, true, parsed.success ? '' : JSON.stringify(parsed.error.issues.slice(0, 3)));
        const fullBytes = serializedSaveBytes(full);
        const rosterBytes = serializedSaveBytes(blob.roster);
        const heldBytes = serializedSaveBytes(held);
        console.info(`[save-size] worst honest PUT body without its roster: ${heldBytes} bytes (with it ${fullBytes}; the roster ${rosterBytes})`);
        // Exactly the roster's bytes fewer, for `[]` and the marker.
        assert.equal(heldBytes, fullBytes - rosterBytes + '[]'.length + ',"rosterRows":"held"'.length);
        // What an ordinary checkpoint sends keeps 2x headroom, the flags and all.
        assert.ok(heldBytes * 2 <= SAVE_LIMITS.maxBodyBytes, `${heldBytes} bytes leaves under 2x headroom`);
    });

    void it('builds the longest look from three ids and five maximal fit tokens', () => {
        const entries = worstLook().split(',');
        assert.equal(entries.length, ACCESSORY_FIT_SLOTS.length + ACCESSORY_FIT_MAX_TOKENS);
        assert.equal(entries.length, WORLD_PRESENCE_LIMITS.accessoriesMax);
        for (const entry of entries.slice(0, ACCESSORY_FIT_SLOTS.length))
            assert.equal(entry.length, WORLD_PRESENCE_LIMITS.accessoryIdMaxChars, entry);
        // Four full pieces of the wide nudges and the last.
        assert.deepEqual(entries.slice(ACCESSORY_FIT_SLOTS.length).map(entry => entry.length), [32, 32, 32, 32, 12]);
        assert.ok(worstLook().length <= SAVE_LIMITS.settingValueMax);
    });

    void it('fits a full home and full town records under their own caps with headroom', () => {
        assert.ok(serializedSaveBytes(fullHome()) * 2 <= SAVE_LIMITS.homeBytes);
        assert.ok(serializedSaveBytes(fullTownRecords()) * 2 <= SAVE_LIMITS.townRecordsBytes);
    });

    void it('keeps the cached attestation out of the town records: a full one alone outgrows their cap', () => {
        // pmd-online doc 93 §3.1: from about 830 sealed Pokémon the cached
        // attestation alone passed `townRecordsBytes`, and the contract
        // refused the whole save. The client leaves it out of `townRecords`
        // (§6 A0), so the worst town records above carry none and still
        // have their 2x headroom; this pins why it has to stay out.
        const attestation = fullAttestation();
        const bytes = serializedSaveBytes(attestation);
        console.info(
            `[save-size] a ${REGISTER_CONFIG.rosterCap}-row attestation: ${bytes} bytes (town records cap ${SAVE_LIMITS.townRecordsBytes})`,
        );
        assert.ok(bytes > 300 * REGISTER_CONFIG.rosterCap, `${bytes} bytes`);
        assert.ok(bytes > SAVE_LIMITS.townRecordsBytes, `${bytes} bytes`);

        const blob = worstCaseBlob();
        const withIt = [{ ...blob.townRecords[0], attestation }];
        assert.equal(PmdSaveBlobSchema.safeParse({ ...blob, townRecords: withIt }).success, false);
        assert.equal(PmdSaveBlobSchema.safeParse(blob).success, true);
    });

    void it('fits the parked runs under their cap many times over, and a full cap under the body ceiling', () => {
        const runs = serializedSaveBytes(fullSuspendedRuns());
        // One parked run is about 6 KB: the cap holds dozens.
        assert.ok(runs * 8 <= SAVE_LIMITS.suspendedRunsBytes, `${runs} bytes`);
        // Even a save whose parked runs fill the cap is a body api-time accepts.
        const blob = worstCaseBlob();
        const atCap = serializedSaveBytes(blob) - runs + SAVE_LIMITS.suspendedRunsBytes;
        assert.ok(atCap <= SAVE_LIMITS.maxBodyBytes, `${atCap} bytes`);
    });

    void it('carries the parked runs as an optional, opaque top-level field', () => {
        const blob = worstCaseBlob();
        // Opaque: kept exactly as sent, unknown keys and all.
        const runs = [{ ...fullSuspendedRuns()[0], fieldFromALaterClient: { x: 1 } }];
        assert.deepEqual(PmdSaveBlobSchema.parse({ ...blob, suspendedRuns: runs }).suspendedRuns, runs);
        // Absent is a save from before the field, or with none parked.
        const { suspendedRuns: _runs, ...older } = blob;
        const parsed = PmdSaveBlobSchema.parse(older);
        assert.equal('suspendedRuns' in parsed, false);
        // A PUT carries it like the rest of the save.
        assert.equal(PutSaveRequestSchema.safeParse({ ...blob, basedOnRevision: 3 }).success, true);
    });

    void it('stores two slots in at most two bodies: a parked slot is capped at the ceiling', () => {
        const blob = worstCaseBlob();
        const parked = { ...blob, slot: 1 };
        const stored = PmdSaveBlobSchema.parse({ ...blob, slots: { '1': parked } });
        assert.ok(serializedSaveBytes(stored) <= 2 * SAVE_LIMITS.maxBodyBytes);

        const huge = { padding: 'x'.repeat(SAVE_LIMITS.maxBodyBytes) };
        assert.equal(PmdSaveBlobSchema.safeParse({ ...blob, slots: { '1': huge } }).success, false);
        assert.equal(
            PmdSaveBlobSchema.safeParse({
                ...blob,
                slots: { '1': parked, '2': parked, '3': parked },
            }).success,
            false,
        );
    });

    void it('caps the opaque fields by serialized size', () => {
        const blob = worstCaseBlob();
        const pad = (bytes: number) => [{ padding: 'x'.repeat(bytes) }];
        assert.equal(
            PmdSaveBlobSchema.safeParse({ ...blob, home: pad(SAVE_LIMITS.homeBytes) }).success,
            false,
        );
        assert.equal(
            PmdSaveBlobSchema.safeParse({ ...blob, townRecords: pad(SAVE_LIMITS.townRecordsBytes) })
                .success,
            false,
        );
        assert.equal(
            PmdSaveBlobSchema.safeParse({
                ...blob,
                suspendedRuns: pad(SAVE_LIMITS.suspendedRunsBytes),
            }).success,
            false,
        );
        const mission = {
            ...blob.missions[0],
            missionJson: { text: 'x'.repeat(SAVE_LIMITS.missionJsonBytes) },
        };
        assert.equal(PmdSaveBlobSchema.safeParse({ ...blob, missions: [mission] }).success, false);
        // `.passthrough()` story keys are bounded too, as part of the record's size.
        const story = { ...blob.profile.story, standing: 'x'.repeat(SAVE_LIMITS.storyBytes) };
        assert.equal(
            PmdSaveBlobSchema.safeParse({ ...blob, profile: { ...blob.profile, story } }).success,
            false,
        );
        // An unknown story key under the cap still survives the round trip.
        const kept = PmdSaveBlobSchema.parse({
            ...blob,
            profile: { ...blob.profile, story: { ...blob.profile.story, standing: { guild: 3 } } },
        });
        assert.deepEqual((kept.profile.story as unknown as { standing: unknown }).standing, {
            guild: 3,
        });
    });

    void it('bounds every string and array at its limit, and refuses one past it', () => {
        const blob = worstCaseBlob();
        const cases: [string, (n: number) => unknown][] = [
            ['teamName', n => ({ ...blob, profile: { ...blob.profile, teamName: 'T'.repeat(n) } })],
            ['roster id', n => ({ ...blob, roster: [{ ...blob.roster[0], id: 'i'.repeat(n) }] })],
            [
                'species',
                n => ({ ...blob, roster: [{ ...blob.roster[0], species: 's'.repeat(n) }] }),
            ],
            ['move', n => ({ ...blob, roster: [{ ...blob.roster[0], moves: ['m'.repeat(n)] }] })],
            [
                'heldItem',
                n => ({ ...blob, roster: [{ ...blob.roster[0], heldItem: 'h'.repeat(n) }] }),
            ],
            ['bag itemId', n => ({ ...blob, bag: [{ itemId: 'b'.repeat(n), qty: 1 }] })],
            ['storage itemId', n => ({ ...blob, storage: [{ itemId: 'b'.repeat(n), qty: 1 }] })],
            ['savedAt', n => ({ ...blob, savedAt: 's'.repeat(n) })],
        ];
        const limits: Record<string, number> = {
            teamName: SAVE_LIMITS.teamNameMax,
            'roster id': SAVE_LIMITS.idMax,
            species: SAVE_LIMITS.nameMax,
            move: SAVE_LIMITS.nameMax,
            heldItem: SAVE_LIMITS.nameMax,
            'bag itemId': SAVE_LIMITS.nameMax,
            'storage itemId': SAVE_LIMITS.nameMax,
            savedAt: SAVE_LIMITS.stampMax,
        };
        for (const [name, build] of cases) {
            assert.equal(
                PmdSaveBlobSchema.safeParse(build(limits[name])).success,
                true,
                `${name} at its limit`,
            );
            assert.equal(
                PmdSaveBlobSchema.safeParse(build(limits[name] + 1)).success,
                false,
                `${name} past it`,
            );
        }

        const arrays: [string, number, (n: number) => unknown][] = [
            [
                'roster',
                REGISTER_CONFIG.rosterCap,
                n => ({ ...blob, roster: Array.from({ length: n }, (_, i) => rosterEntry(i)) }),
            ],
            [
                'bag',
                SAVE_LIMITS.bagMax,
                n => ({
                    ...blob,
                    bag: Array.from({ length: n }, (_, i) => ({ itemId: item(i), qty: 1 })),
                }),
            ],
            [
                'storage',
                SAVE_LIMITS.storageMax,
                n => ({
                    ...blob,
                    storage: Array.from({ length: n }, (_, i) => ({ itemId: item(i), qty: 1 })),
                }),
            ],
            [
                'missions',
                SAVE_LIMITS.missionsMax,
                n => ({ ...blob, missions: Array.from({ length: n }, () => blob.missions[0]) }),
            ],
            [
                'clearedIds',
                SAVE_LIMITS.dungeonIdsMax,
                n => ({
                    ...blob,
                    progress: {
                        ...blob.progress,
                        clearedIds: Array.from({ length: n }, (_, i) => `d${i}`),
                    },
                }),
            ],
            [
                'unlockedIds',
                SAVE_LIMITS.dungeonIdsMax,
                n => ({
                    ...blob,
                    progress: {
                        ...blob.progress,
                        unlockedIds: Array.from({ length: n }, (_, i) => `d${i}`),
                    },
                }),
            ],
            [
                'storyFlags',
                SAVE_LIMITS.recordEntriesMax,
                n => ({
                    ...blob,
                    profile: { ...blob.profile, storyFlags: record(n, i => `f${i}`, true) },
                }),
            ],
            [
                'story beats',
                SAVE_LIMITS.recordEntriesMax,
                n => ({
                    ...blob,
                    profile: {
                        ...blob.profile,
                        story: { ...blob.profile.story, beats: record(n, i => `b${i}`, true) },
                    },
                }),
            ],
        ];
        for (const [name, max, build] of arrays) {
            assert.equal(
                PmdSaveBlobSchema.safeParse(build(max)).success,
                true,
                `${name} at ${max}`,
            );
            assert.equal(
                PmdSaveBlobSchema.safeParse(build(max + 1)).success,
                false,
                `${name} at ${max + 1}`,
            );
        }
    });

    void it('the PUT body schema carries the same bounds', () => {
        const blob = worstCaseBlob();
        assert.equal(PutSaveRequestSchema.safeParse({ ...blob, basedOnRevision: 3 }).success, true);
        assert.equal(
            PutSaveRequestSchema.safeParse({
                ...blob,
                bag: Array.from({ length: SAVE_LIMITS.bagMax + 1 }, () => blob.bag[0]),
            }).success,
            false,
        );
    });

    void it('names the refusal with a keyed code', () => {
        assert.equal(SAVE_ERRORS.tooLarge, 'save.tooLarge');
    });
});

void describe('serializedSaveBytes', () => {
    void it('counts UTF-8 bytes of the JSON, as a body parser does', () => {
        assert.equal(serializedSaveBytes({ a: 1 }), '{"a":1}'.length);
        assert.equal(serializedSaveBytes('é'), 4); // quotes + 2 bytes
        assert.equal(serializedSaveBytes('ポ'), 5); // quotes + 3 bytes
        assert.equal(serializedSaveBytes('💰'), 6); // quotes + a 4-byte pair
        assert.equal(serializedSaveBytes(undefined), 0);
        const sample = { team: 'Équipe ポケ 💰', n: [1, 2, 3] };
        assert.equal(
            serializedSaveBytes(sample),
            Buffer.byteLength(JSON.stringify(sample), 'utf8'),
        );
    });
});

void describe('isSaveSizeRefusal', () => {
    const blob = worstCaseBlob();
    const refusal = (value: unknown) => {
        const parsed = PmdSaveBlobSchema.safeParse(value);
        assert.equal(parsed.success, false);
        return parsed.error;
    };

    void it('is true when every issue is a size bound', () => {
        const over = (bytes: number) => [{ padding: 'x'.repeat(bytes) }];
        assert.equal(
            isSaveSizeRefusal(refusal({ ...blob, home: over(SAVE_LIMITS.homeBytes) })),
            true,
        );
        assert.equal(
            isSaveSizeRefusal(
                refusal({
                    ...blob,
                    bag: Array.from({ length: SAVE_LIMITS.bagMax + 1 }, () => blob.bag[0]),
                }),
            ),
            true,
        );
        assert.equal(
            isSaveSizeRefusal(
                refusal({
                    ...blob,
                    profile: { ...blob.profile, teamName: 'T'.repeat(SAVE_LIMITS.teamNameMax + 1) },
                }),
            ),
            true,
        );
        const longKey = { ['k'.repeat(SAVE_LIMITS.recordKeyMax + 1)]: true };
        assert.equal(
            isSaveSizeRefusal(
                refusal({ ...blob, profile: { ...blob.profile, storyFlags: longKey } }),
            ),
            true,
        );
        const manyKeys = Object.fromEntries(
            Array.from({ length: SAVE_LIMITS.recordEntriesMax + 1 }, (_, i) => [`f${i}`, true]),
        );
        assert.equal(
            isSaveSizeRefusal(
                refusal({ ...blob, profile: { ...blob.profile, storyFlags: manyKeys } }),
            ),
            true,
        );
        const roster = Array.from({ length: REGISTER_CONFIG.rosterCap + 1 }, () => blob.roster[0]);
        assert.equal(isSaveSizeRefusal(refusal({ ...blob, roster })), true);
    });

    void it('is false for a malformed save, or one with a size issue beside another', () => {
        assert.equal(isSaveSizeRefusal(refusal({ ...blob, savedAt: 42 })), false);
        assert.equal(
            isSaveSizeRefusal(refusal({ ...blob, roster: [{ ...blob.roster[0], level: 101 }] })),
            false,
        );
        assert.equal(
            isSaveSizeRefusal(
                refusal({
                    ...blob,
                    savedAt: 42,
                    home: [{ padding: 'x'.repeat(SAVE_LIMITS.homeBytes) }],
                }),
            ),
            false,
        );
        assert.equal(isSaveSizeRefusal(new Error('network')), false);
        assert.equal(isSaveSizeRefusal(null), false);
    });
});
