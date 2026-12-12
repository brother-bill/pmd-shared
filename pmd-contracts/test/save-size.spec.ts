import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import {
    FLOWER_BOOST_MAX_MS,
    FLOWER_PLANTED_AT_MAX_MS,
    HOME_LAYOUT_RULES_MAX,
    HOME_LIMITS,
    PmdSaveBlobSchema,
    PutSaveRequestSchema,
    REGISTER_CONFIG,
    SAVE_ERRORS,
    SAVE_LIMITS,
    SAVE_SCHEMA_VERSION,
    isSaveSizeRefusal,
    serializedSaveBytes,
} from '../src';

/**
 * Audit LIB-33: the save route's body ceiling is MEASURED here, from the
 * largest blob an honest late-game player can build, and every field bound is
 * pinned in both directions (the honest maximum parses, one past it does not).
 *
 * The worst case is built from the client's real ceilings where it has one
 * (roster cap, largest bag, accepted missions, home placements) and from
 * generous stand-ins where it has none (story beats, settings, storage rows,
 * mission history), with every optional field set and every string at the
 * longest value the game produces: a 36-character uuid, the longest species
 * name in the catalogue, the longest move ids, a full `arrivedAs`.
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
 * Move ranks (pmd-online doc 87 §5): every damaging move gen 9 has, 471 of
 * them (`@pkmn/dex`, 2026-12-12), each at the cap. Their ids carry no
 * separators and the longest is 15 characters, so every key here is that long.
 */
const DAMAGING_MOVES_GEN9 = 471;
const moveRankId = (n: number) => `damaging${n.toString().padStart(7, '0')}`;

function rosterEntry(n: number) {
    return {
        id: uuid(n),
        species,
        dexNo: 1025,
        level: 100,
        xp: 9_999_999,
        moves,
        pp: [40, 40, 40, 40],
        heldItem: 'choice_specs_of_the_wise',
        heldItemSticky: true,
        arrivedAs: { id: 'x'.repeat(40), name: 'X'.repeat(64) },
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

/** The largest honest save one PUT carries. */
function worstCaseBlob() {
    const dungeonIds = Array.from({ length: 128 }, (_, i) => `dungeon_with_a_long_id_${i}`);
    return {
        profile: {
            id: 'main',
            teamName: 'T'.repeat(32),
            quizCompletedAt: stamp,
            quizNature: 'naive',
            money: 9_999_999,
            bankMoney: 999_999_999,
            rankPoints: 9_999_999,
            storyFlags: record(256, i => `flag.story.with.a.long.name.${i}`, true),
            story: {
                beats: record(1024, i => `spine.act${i % 9}.a-long-beat-name-${i}`, true),
                choices: record(128, i => `spine.choice-with-a-long-name-${i}`, 'option-key-long'),
                witnessed: record(256, i => `spine.witnessed-scene-name-${i}`, true),
            },
            heroRosterId: uuid(0),
            partnerRosterId: uuid(1),
            // One accessory setting per Pokémon (`accessorySettingsKey`), plus the ordinary ones.
            settings: {
                ...record(
                    REGISTER_CONFIG.rosterCap,
                    i => `accessory.${uuid(i)}`,
                    'accessory_long_id',
                ),
                ...record(64, i => `setting.${i}`, 'x'.repeat(32)),
            },
            moveRanks: record(DAMAGING_MOVES_GEN9, moveRankId, SAVE_LIMITS.moveRankPointsMax),
            updatedAt: stamp,
        },
        roster: Array.from({ length: REGISTER_CONFIG.rosterCap }, (_, i) => rosterEntry(i)),
        bag: Array.from({ length: 56 }, (_, i) => ({ itemId: item(i), qty: 99 })),
        storage: Array.from({ length: 512 }, (_, i) => ({
            itemId: item(i),
            qty: 999,
            lockedQty: 999,
            collapseReceipts: record(4, k => uuid(k), true),
        })),
        progress: {
            id: 'main',
            highestUnlockedIndex: 105,
            clearedIds: dungeonIds,
            unlockedIds: dungeonIds,
            arrivedRegionIds: Array.from({ length: 32 }, (_, i) => `region_${i}`),
            firstClearedAt: record(128, i => dungeonIds[i], stamp),
            updatedAt: stamp,
        },
        missions: Array.from({ length: 64 }, (_, i) => ({
            id: uuid(i),
            boardDate: '2026-11-11',
            missionJson: {
                title: 'mission.title.a-long-key',
                client: species,
                target: species,
                dungeonId: dungeonIds[i],
                floor: 99,
                rewards: Array.from({ length: 8 }, (_, k) => ({ itemId: item(k), qty: 9 })),
                text: 'x'.repeat(512),
            },
            status: 'accepted',
            progress: record(8, k => `step_${k}`, true),
            acceptedAt: stamp,
        })),
        home: fullHome(),
        townRecords: fullTownRecords(),
        savedAt: stamp,
        schemaVersion: SAVE_SCHEMA_VERSION,
        slot: 2,
    };
}

void describe('save size (audit LIB-33)', () => {
    void it('measures the worst honest save, which parses', () => {
        const blob = worstCaseBlob();
        const parsed = PmdSaveBlobSchema.safeParse(blob);
        assert.equal(
            parsed.success,
            true,
            parsed.success ? '' : JSON.stringify(parsed.error.issues.slice(0, 3)),
        );
        const bytes = serializedSaveBytes({ ...blob, basedOnRevision: 999_999 });
        // Recorded so a change in the number is visible in the test output.
        console.info(
            `[save-size] worst honest PUT body: ${bytes} bytes (ceiling ${SAVE_LIMITS.maxBodyBytes})`,
        );
        for (const [key, value] of Object.entries(blob))
            console.info(`[save-size]   ${key}: ${serializedSaveBytes(value)}`);
        // The 100 kb default parser was never going to carry it.
        assert.ok(bytes > 100 * 1024 * 5, `${bytes}`);
        // The ceiling keeps at least 2x headroom over it…
        assert.ok(bytes * 2 <= SAVE_LIMITS.maxBodyBytes, `${bytes} bytes leaves under 2x headroom`);
        // …and is not so loose that it bounds nothing (at most 4x).
        assert.ok(
            bytes * 4 >= SAVE_LIMITS.maxBodyBytes,
            `${bytes} bytes is under a quarter of the ceiling`,
        );
    });

    void it('fits a full home and full town records under their own caps with headroom', () => {
        assert.ok(serializedSaveBytes(fullHome()) * 2 <= SAVE_LIMITS.homeBytes);
        assert.ok(serializedSaveBytes(fullTownRecords()) * 2 <= SAVE_LIMITS.townRecordsBytes);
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
