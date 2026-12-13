import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import {
    ACQUISITION_CATALOG,
    ACQUISITION_CATALOG_VERSION,
    ACQUISITION_CONFIG,
    ACQUISITION_ERROR_CODES,
    ACQUISITION_ERRORS,
    ACQUISITION_LIMITS,
    ACQUISITION_PROTOCOL_VERSION,
    ACQUISITION_SOURCES,
    AcquisitionRunGrantSchema,
    AcquisitionRunParamsSchema,
    AcquisitionSlotGrantSchema,
    AcquisitionSourceSchema,
    MintResponseSchema,
    OpenAcquisitionRunRequestSchema,
    RedeemAcquisitionRequestSchema,
    RedeemAcquisitionResponseSchema,
    RegisterOriginSchema,
    ReserveAcquisitionSlotRequestSchema,
    acquisitionEligibility,
} from '../src';

const runKey = '0b7c2f8e-4a51-4d0e-9c3a-6f1e2d4b8a90';
const slotKey = '5d1e9a3c-7b2f-4e6a-8d0c-1f3b5a7c9e2d';
const acquisitionKey = '9e8d7c6b-5a49-4382-a170-6f5e4d3c2b1a';
const at = '2026-10-16T12:00:00.000Z';
const otherCatalog = 'f'.repeat(64);
const prototypeKeys = ['__proto__', 'constructor', 'toString', 'hasOwnProperty', 'valueOf', 'prototype'];
const badKeys = ['', 'not-a-uuid', runKey.toUpperCase().replace(/-/g, ''), `${runKey}x`, 1, null, undefined];

const runRequest = { protocolVersion: 1, catalogVersion: ACQUISITION_CATALOG_VERSION, dungeonId: 'tiny-woods' };
const runGrant = {
    protocolVersion: 1, catalogVersion: ACQUISITION_CATALOG_VERSION, runKey, dungeonId: 'tiny-woods',
    floors: 5, grantedAt: at, slotsUntil: '2026-10-17T00:00:00.000Z',
};
const slotRequest = { protocolVersion: 1, catalogVersion: ACQUISITION_CATALOG_VERSION, floor: 3, species: 'Whismur' };
const slotGrant = {
    protocolVersion: 1, catalogVersion: ACQUISITION_CATALOG_VERSION, runKey, slotKey, acquisitionKey,
    species: 'Whismur', dexNo: 293, shiny: false, gender: 'F', floor: 3, grantedAt: at,
    redeemBy: '2026-10-18T12:00:00.000Z',
};
const redeemRequest = { protocolVersion: 1, slotKey, acquisitionKey };

void describe('acquisition protocol constants', () => {
    void it('is protocol v1 with wild as its only source', () => {
        assert.equal(ACQUISITION_PROTOCOL_VERSION, 1);
        assert.deepEqual(ACQUISITION_SOURCES, ['wild']);
        assert.equal(AcquisitionSourceSchema.safeParse('wild').success, true);
        for (const source of ['pond', 'boss', 'raid', 'recruit', '']) {
            assert.equal(AcquisitionSourceSchema.safeParse(source).success, false, source);
        }
    });

    void it('holds the doc 28 §3.1.6 caps and windows', () => {
        assert.deepEqual(ACQUISITION_CONFIG, {
            slotsPerRun: 3,
            slotsPerDay: 8,
            rareCoatsPerDay: 1,
            runGrantsPerDay: 60,
            loadoutRunsPerDay: 60,
            paceMsPerFloor: 15_000,
            runWindowMs: 12 * 60 * 60 * 1_000,
            redeemWindowMs: 48 * 60 * 60 * 1_000,
            retentionMs: 14 * 24 * 60 * 60 * 1_000,
        });
    });

    void it('bounds the floor at least as deep as every catalog dungeon', () => {
        const deepest = Math.max(...Object.values(ACQUISITION_CATALOG.dungeons).map(d => d.floors));
        assert.ok(deepest <= ACQUISITION_LIMITS.maxFloor, `catalog depth ${deepest}`);
        const longest = Math.max(...Object.keys(ACQUISITION_CATALOG.dungeons).map(id => id.length));
        assert.ok(longest <= ACQUISITION_LIMITS.idChars);
        const longestSpecies = Math.max(...Object.keys(ACQUISITION_CATALOG.species).map(s => s.length));
        assert.ok(longestSpecies <= ACQUISITION_LIMITS.speciesChars);
    });

    void it('keys every refusal as a distinct acquisition.* i18n key', () => {
        assert.equal(new Set(ACQUISITION_ERROR_CODES).size, ACQUISITION_ERROR_CODES.length);
        for (const code of ACQUISITION_ERROR_CODES) assert.match(code, /^acquisition\.[a-z]+(-[a-z]+)*$/);
        assert.deepEqual(ACQUISITION_ERROR_CODES, [
            'acquisition.protocol-unsupported',
            'acquisition.catalog-mismatch',
            'acquisition.dungeon-unknown',
            'acquisition.run-day-cap',
            'acquisition.run-unknown',
            'acquisition.run-expired',
            'acquisition.floor-out-of-range',
            'acquisition.floor-regressed',
            'acquisition.pace',
            'acquisition.species-not-in-pool',
            'acquisition.run-cap',
            'acquisition.day-cap',
            'acquisition.grant-unknown',
            'acquisition.grant-expired',
            'acquisition.roster-cap',
        ]);
    });

    void it('reuses the existing recruit register origin', () => {
        assert.equal(RegisterOriginSchema.safeParse('recruit').success, true);
    });
});

void describe('open a run', () => {
    void it('accepts a request, with or without a party run id', () => {
        assert.deepEqual(OpenAcquisitionRunRequestSchema.parse(runRequest), runRequest);
        const party = { ...runRequest, partyRunId: 'p'.repeat(64) };
        assert.deepEqual(OpenAcquisitionRunRequestSchema.parse(party), party);
    });

    void it('parses any positive protocol version and any well-formed catalog hash, so the refusal is keyed', () => {
        for (const protocolVersion of [1, 2, 99]) {
            assert.equal(OpenAcquisitionRunRequestSchema.safeParse({ ...runRequest, protocolVersion }).success, true);
        }
        assert.equal(OpenAcquisitionRunRequestSchema.safeParse({ ...runRequest, catalogVersion: otherCatalog }).success, true);
    });

    void it('rejects malformed versions, dungeon ids and party run ids', () => {
        for (const protocolVersion of [0, -1, 1.5, '1', null]) {
            assert.equal(OpenAcquisitionRunRequestSchema.safeParse({ ...runRequest, protocolVersion }).success, false);
        }
        for (const catalogVersion of ['', 'a'.repeat(63), 'a'.repeat(65), 'A'.repeat(64), 'g'.repeat(64), undefined]) {
            assert.equal(OpenAcquisitionRunRequestSchema.safeParse({ ...runRequest, catalogVersion }).success, false);
        }
        for (const dungeonId of ['', 'd'.repeat(65), 7, undefined]) {
            assert.equal(OpenAcquisitionRunRequestSchema.safeParse({ ...runRequest, dungeonId }).success, false);
        }
        for (const partyRunId of ['', 'p'.repeat(65), 3, null]) {
            assert.equal(OpenAcquisitionRunRequestSchema.safeParse({ ...runRequest, partyRunId }).success, false);
        }
    });

    void it('strips a client timestamp or seed: nothing the server could read as evidence', () => {
        const parsed = OpenAcquisitionRunRequestSchema.parse({ ...runRequest, startedAt: at, seed: 42 });
        assert.deepEqual(parsed, runRequest);
    });

    void it('answers with server receipt and expiry times and the speaking versions', () => {
        assert.deepEqual(AcquisitionRunGrantSchema.parse(runGrant), runGrant);
        for (const bad of [
            { protocolVersion: 2 },
            { catalogVersion: 'x' },
            { runKey: 'run-1' },
            { floors: 0 },
            { floors: ACQUISITION_LIMITS.maxFloor + 1 },
            { grantedAt: 'yesterday' },
            { slotsUntil: undefined },
        ]) {
            assert.equal(AcquisitionRunGrantSchema.safeParse({ ...runGrant, ...bad }).success, false, JSON.stringify(bad));
        }
    });
});

void describe('reserve a slot', () => {
    void it('takes the run key as a uuid path parameter', () => {
        assert.deepEqual(AcquisitionRunParamsSchema.parse({ runKey }), { runKey });
        for (const key of badKeys) assert.equal(AcquisitionRunParamsSchema.safeParse({ runKey: key }).success, false);
    });

    void it('asks with a floor and a species only, stripping any claimed coat or gender', () => {
        assert.deepEqual(ReserveAcquisitionSlotRequestSchema.parse(slotRequest), slotRequest);
        const parsed = ReserveAcquisitionSlotRequestSchema.parse({ ...slotRequest, shiny: true, gender: 'F', dexNo: 1 });
        assert.deepEqual(parsed, slotRequest);
    });

    void it('bounds the floor and species', () => {
        for (const floor of [0, -1, 2.5, ACQUISITION_LIMITS.maxFloor + 1, '3', null]) {
            assert.equal(ReserveAcquisitionSlotRequestSchema.safeParse({ ...slotRequest, floor }).success, false);
        }
        assert.equal(ReserveAcquisitionSlotRequestSchema.safeParse({ ...slotRequest, floor: ACQUISITION_LIMITS.maxFloor }).success, true);
        for (const species of ['', 's'.repeat(41), 25]) {
            assert.equal(ReserveAcquisitionSlotRequestSchema.safeParse({ ...slotRequest, species }).success, false);
        }
    });

    void it('grants a server-authored identity under server-minted keys', () => {
        assert.deepEqual(AcquisitionSlotGrantSchema.parse(slotGrant), slotGrant);
        for (const gender of ['M', 'F', null]) {
            assert.equal(AcquisitionSlotGrantSchema.safeParse({ ...slotGrant, gender }).success, true);
        }
        for (const key of ['runKey', 'slotKey', 'acquisitionKey'] as const) {
            for (const value of badKeys) {
                assert.equal(AcquisitionSlotGrantSchema.safeParse({ ...slotGrant, [key]: value }).success, false, key);
            }
        }
        for (const bad of [
            { gender: 'N' },
            { gender: undefined },
            { dexNo: 0 },
            { dexNo: 1026 },
            { shiny: 'yes' },
            { protocolVersion: 2 },
            { redeemBy: '2026-10-18' },
        ]) {
            assert.equal(AcquisitionSlotGrantSchema.safeParse({ ...slotGrant, ...bad }).success, false, JSON.stringify(bad));
        }
    });
});

void describe('redeem a grant', () => {
    void it('names keys only: a posted identity is stripped', () => {
        assert.deepEqual(RedeemAcquisitionRequestSchema.parse(redeemRequest), redeemRequest);
        const parsed = RedeemAcquisitionRequestSchema.parse({
            ...redeemRequest, species: 'Mew', shiny: true, gender: 'M', level: 100, catalogVersion: otherCatalog,
        });
        assert.deepEqual(parsed, redeemRequest);
        for (const key of ['slotKey', 'acquisitionKey'] as const) {
            for (const value of badKeys) {
                assert.equal(RedeemAcquisitionRequestSchema.safeParse({ ...redeemRequest, [key]: value }).success, false, key);
            }
        }
    });

    void it('answers with the existing MintResponse', () => {
        assert.equal(RedeemAcquisitionResponseSchema, MintResponseSchema);
        const minted = {
            pokemon: {
                id: acquisitionKey, holder: 'roster', species: 'Whismur', dexNo: 293, shiny: false, gender: 'F',
                origin: 'recruit', status: 'active', mirror: null, mirrorHash: null, releasedAt: null, createdAt: at,
            },
            alreadyMinted: false,
        };
        assert.deepEqual(RedeemAcquisitionResponseSchema.parse(minted), minted);
    });
});

void describe('acquisitionEligibility', () => {
    const query = { catalogVersion: ACQUISITION_CATALOG_VERSION, dungeonId: 'tiny-woods', floor: 3, species: 'Whismur' };

    void it('returns the catalog dex number and gender rule for a pool member', () => {
        assert.deepEqual(acquisitionEligibility(query), { eligible: true, dexNo: 293, gender: { male: 0.5 } });
    });

    void it('refuses another catalog before reading anything else', () => {
        for (const catalogVersion of [otherCatalog, '', ACQUISITION_CATALOG_VERSION.toUpperCase()]) {
            assert.deepEqual(acquisitionEligibility({ ...query, catalogVersion, dungeonId: 'nowhere' }), {
                eligible: false, code: ACQUISITION_ERRORS.catalogMismatch,
            });
        }
    });

    void it('refuses a dungeon outside the catalog, prototype keys included', () => {
        for (const dungeonId of ['nowhere', '', ...prototypeKeys]) {
            assert.deepEqual(acquisitionEligibility({ ...query, dungeonId }), {
                eligible: false, code: ACQUISITION_ERRORS.dungeonUnknown,
            }, dungeonId);
        }
    });

    void it('refuses a floor outside the dungeon depth, the boss floor included', () => {
        const depth = ACQUISITION_CATALOG.dungeons['tiny-woods'].floors;
        for (const floor of [0, -1, depth + 1, 2.5, Number.NaN, Number.POSITIVE_INFINITY]) {
            assert.deepEqual(acquisitionEligibility({ ...query, floor }), {
                eligible: false, code: ACQUISITION_ERRORS.floorOutOfRange,
            }, String(floor));
        }
        assert.equal(acquisitionEligibility({ ...query, floor: 1 }).eligible, true);
        assert.equal(acquisitionEligibility({ ...query, floor: depth }).eligible, true);
    });

    void it('refuses a species outside the floor pool, prototype keys included', () => {
        for (const species of ['Mew', 'whismur', '', ...prototypeKeys]) {
            assert.deepEqual(acquisitionEligibility({ ...query, species }), {
                eligible: false, code: ACQUISITION_ERRORS.speciesNotInPool,
            }, species);
        }
    });

    void it('honours a pool entry floor band', () => {
        const band = { ...query, dungeonId: 'amp-plains', species: 'Ampharos' };
        // Ampharos spawns on B20F-B22F of the 22-floor Amp Plains: the band's
        // low edge and the last regular floor admit it, the floor below does not.
        for (const floor of [20, 22]) {
            assert.deepEqual(acquisitionEligibility({ ...band, floor }), {
                eligible: true, dexNo: 181, gender: { male: 0.5 },
            });
        }
        for (const floor of [1, 19]) {
            assert.deepEqual(acquisitionEligibility({ ...band, floor }), {
                eligible: false, code: ACQUISITION_ERRORS.speciesNotInPool,
            });
        }
    });

    void it('admits every catalog pool entry at both ends of its band within the regular depth', () => {
        for (const [dungeonId, dungeon] of Object.entries(ACQUISITION_CATALOG.dungeons)) {
            for (const entry of dungeon.pool) {
                const [min, max] = entry.floors ?? [1, dungeon.floors];
                // A band may reach the boss floor past the regular depth; that floor fails closed.
                if (min > dungeon.floors) {
                    assert.equal(acquisitionEligibility({ ...query, dungeonId, floor: min, species: entry.species }).eligible, false);
                    continue;
                }
                for (const floor of [min, Math.min(max, dungeon.floors)]) {
                    const result = acquisitionEligibility({ ...query, dungeonId, floor, species: entry.species });
                    assert.deepEqual(result, {
                        eligible: true,
                        dexNo: ACQUISITION_CATALOG.species[entry.species].dexNo,
                        gender: ACQUISITION_CATALOG.species[entry.species].gender,
                    }, `${dungeonId} ${floor} ${entry.species}`);
                }
            }
        }
    });
});
