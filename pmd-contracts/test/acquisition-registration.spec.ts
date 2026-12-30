import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import {
    ACQUISITION_CATALOG,
    ACQUISITION_CATALOG_VERSION,
    ACQUISITION_CONFIG,
    ACQUISITION_ERRORS,
    ACQUISITION_ERROR_CODES,
    ACQUISITION_LIMITS,
    AcquisitionCatalogMismatchRefusalSchema,
    AcquisitionRunGrantSchema,
    COAT_NUMBER_MAX,
    OpenAcquisitionRunRequestSchema,
    PIT_BOSS_INTERVAL,
    REGISTRATION_CONFIG,
    REGISTRATION_ERROR_CODES,
    REGISTRATION_ERRORS,
    ReceiptPageSchema,
    ReceiptRequestItemSchema,
    RecruitReceiptKindSchema,
    RecruitReceiptSchema,
    RegisterReceiptsRequestSchema,
    RegisterReceiptsResponseSchema,
    RequestReceiptsRequestSchema,
    RequestReceiptsResponseSchema,
    RunNumberRequestSchema,
    RunNumberSchema,
    SAVE_LIMITS,
    acquisitionBossIn,
    acquisitionBossOnFloorIn,
    acquisitionCoatOdds,
    acquisitionPitBossIn,
    pmdRegister,
    type AcquisitionCatalog,
} from '../src';

/** A made-up uuid of one repeated digit. */
const uuidOf = (digit: string): string =>
    [digit.repeat(8), digit.repeat(4), `4${digit.repeat(3)}`, `8${digit.repeat(3)}`, digit.repeat(12)].join('-');

const runKey = uuidOf('1');
const numberKey = uuidOf('2');
const receiptKey = uuidOf('3');
const entryId = 'entry-one';
const at = '2026-12-24T12:00:00.000Z';

const joined = { entryId, runKey, gender: 'F' };
const wild = { kind: 'wild', ...joined, floor: 3, species: 'Whismur' };
const boss = { kind: 'boss', ...joined, slot: 0, shiny: false };
const pit = { kind: 'pit', ...joined, floor: 300 };
const mini = { kind: 'pit-mini', ...joined, floor: 10, species: 'Litleo', shiny: false };
const receipt = {
    receiptKey, entryId, runKey, kind: 'wild', dungeonId: 'tiny-woods', floor: 3, species: 'Whismur', dexNo: 293,
    shiny: true, gender: 'F', issuedAt: at, registerBy: '2027-01-23T12:00:00.000Z',
};
const places = { left: 6, ordinaryBossesLeft: 2 };

void describe('registering after a run: the constants', () => {
    void it('holds the owner\'s numbers (2026-12-24)', () => {
        assert.deepEqual(REGISTRATION_CONFIG, {
            registersPerDay: 8,
            ordinaryBossesPerDay: 2,
            receiptWindowMs: 30 * 24 * 60 * 60 * 1_000,
            pitFloorInterval: 100,
            receiptsPerRequest: 20,
            registersPerRequest: 8,
        });
        // One day's places, whichever way a build registers.
        assert.equal(REGISTRATION_CONFIG.registersPerDay, ACQUISITION_CONFIG.slotsPerDay);
        assert.equal(REGISTRATION_CONFIG.pitFloorInterval % PIT_BOSS_INTERVAL, 0);
    });

    void it('keys each answer once, and leaves the list older builds map alone', () => {
        assert.equal(new Set(REGISTRATION_ERROR_CODES).size, REGISTRATION_ERROR_CODES.length);
        for (const code of REGISTRATION_ERROR_CODES) assert.match(code, /^acquisition\.[a-z]+(-[a-z]+)*$/);
        assert.equal(ACQUISITION_ERROR_CODES.length, 15);
        const shared = REGISTRATION_ERROR_CODES.filter(code => (ACQUISITION_ERROR_CODES as string[]).includes(code));
        assert.deepEqual(shared, [ACQUISITION_ERRORS.runUnknown, ACQUISITION_ERRORS.dayCap, ACQUISITION_ERRORS.rosterCap]);
    });

    void it('bounds an entry id as the save does, and a group as the catalog\'s largest', () => {
        assert.equal(ACQUISITION_LIMITS.entryIdChars, SAVE_LIMITS.idMax);
        const largest = Math.max(...ACQUISITION_CATALOG.bosses!.map(b => b.count));
        assert.ok(largest - 1 <= ACQUISITION_LIMITS.maxBossSlot);
    });
});

void describe('protocol v1 with the new optional fields', () => {
    const request = { protocolVersion: 1, catalogVersion: ACQUISITION_CATALOG_VERSION, dungeonId: 'tiny-woods' };
    const grant = {
        ...request, runKey, floors: 5, grantedAt: at, slotsUntil: '2026-12-25T00:00:00.000Z',
    };
    const refusal = {
        statusCode: 400, code: ACQUISITION_ERRORS.catalogMismatch, message: ACQUISITION_ERRORS.catalogMismatch,
        catalogVersion: ACQUISITION_CATALOG_VERSION,
    };

    void it('parses what a build from before them sends and answers, unchanged', () => {
        assert.deepEqual(OpenAcquisitionRunRequestSchema.parse(request), request);
        assert.deepEqual(AcquisitionRunGrantSchema.parse(grant), grant);
        assert.deepEqual(AcquisitionCatalogMismatchRefusalSchema.parse(refusal), refusal);
    });

    void it('carries the run number in and out, and says when a catalog is not there yet', () => {
        assert.deepEqual(OpenAcquisitionRunRequestSchema.parse({ ...request, numberKey }), { ...request, numberKey });
        assert.equal(OpenAcquisitionRunRequestSchema.safeParse({ ...request, numberKey: 'n-1' }).success, false);
        const pit = { ...request, entryKind: 'pit', pitDay: '2027-01-04', pitRule: 1 };
        assert.deepEqual(OpenAcquisitionRunRequestSchema.parse(pit), pit);
        for (const key of [numberKey, null]) {
            assert.deepEqual(AcquisitionRunGrantSchema.parse({ ...grant, numberKey: key }), { ...grant, numberKey: key });
        }
        assert.equal(AcquisitionCatalogMismatchRefusalSchema.parse({ ...refusal, pending: true }).pending, true);
    });
});

void describe('a run number', () => {
    const request = { protocolVersion: 1, dungeonId: 'the-pit', layoutSeed: 3285923094 };
    const number = { protocolVersion: 1, numberKey, dungeonId: 'the-pit', coatNumber: 1, issuedAt: at };

    void it('is asked for with a dungeon and an unsigned layout seed', () => {
        for (const layoutSeed of [0, 3285923094, 2 ** 32 - 1]) {
            assert.equal(RunNumberRequestSchema.safeParse({ ...request, layoutSeed }).success, true, String(layoutSeed));
        }
        for (const layoutSeed of [-1, 2 ** 32, 1.5, '7', undefined]) {
            assert.equal(RunNumberRequestSchema.safeParse({ ...request, layoutSeed }).success, false, String(layoutSeed));
        }
        assert.equal(RunNumberRequestSchema.safeParse({ ...request, dungeonId: '' }).success, false);
        // The coat number is the server's: one that is sent is not read.
        assert.deepEqual(RunNumberRequestSchema.parse({ ...request, coatNumber: 7 }), request);
    });

    void it('names the first floor it is for when a run asks on its way, from floor 2 to the Pit\'s deepest', () => {
        for (const fromFloor of [2, 100, ACQUISITION_LIMITS.maxPitFloor]) {
            assert.deepEqual(RunNumberRequestSchema.parse({ ...request, fromFloor }), { ...request, fromFloor });
            assert.deepEqual(RunNumberSchema.parse({ ...number, fromFloor }), { ...number, fromFloor });
        }
        for (const fromFloor of [0, 1, -2, 2.5, '2', null, ACQUISITION_LIMITS.maxPitFloor + 1]) {
            assert.equal(RunNumberRequestSchema.safeParse({ ...request, fromFloor }).success, false, String(fromFloor));
        }
        // An older game sends none, and an older server answers none.
        assert.deepEqual(RunNumberRequestSchema.parse(request), request);
        assert.deepEqual(RunNumberSchema.parse(number), number);
    });

    void it('answers in the form the game\'s run start carries: 1 to 2^31 - 1', () => {
        for (const coatNumber of [1, COAT_NUMBER_MAX]) {
            assert.deepEqual(RunNumberSchema.parse({ ...number, coatNumber }), { ...number, coatNumber });
        }
        for (const coatNumber of [0, -1, COAT_NUMBER_MAX + 1, 1.5]) {
            assert.equal(RunNumberSchema.safeParse({ ...number, coatNumber }).success, false, String(coatNumber));
        }
    });
});

void describe('receipts', () => {
    void it('are asked for by kind, each with what that kind needs', () => {
        for (const item of [wild, { ...wild, coatDraw: 0 }, boss, { ...boss, slot: 3, shiny: true }, { ...boss, floor: 20 }, pit, { ...pit, gender: null }, mini, { ...mini, floor: 99_990, shiny: true }]) {
            assert.deepEqual(ReceiptRequestItemSchema.parse(item), item);
        }
        for (const bad of [
            { ...wild, kind: 'pond' },
            { ...wild, species: undefined },
            { ...wild, floor: ACQUISITION_LIMITS.maxFloor + 1 },
            { ...wild, coatDraw: -1 },
            { ...wild, gender: 'N' },
            { ...wild, entryId: '' },
            { ...wild, runKey: 'run-1' },
            { ...boss, slot: undefined },
            { ...boss, shiny: undefined },
            { ...boss, floor: 0 },
            { ...boss, floor: ACQUISITION_LIMITS.maxFloor + 2 },
            { ...pit, floor: 0 },
            { ...mini, floor: 0 },
            { ...mini, floor: ACQUISITION_LIMITS.maxPitFloor + 1 },
            { ...mini, species: undefined },
            { ...mini, shiny: undefined },
        ]) {
            assert.equal(ReceiptRequestItemSchema.safeParse(bad).success, false, JSON.stringify(bad));
        }
    });

    void it('never read a boss\'s or a prize\'s species off the request', () => {
        assert.deepEqual(ReceiptRequestItemSchema.parse({ ...boss, species: 'Mew' }), boss);
        assert.deepEqual(ReceiptRequestItemSchema.parse({ ...pit, species: 'Mew', shiny: true }), pit);
    });

    void it('take 1 to 20 at once', () => {
        const ask = (n: number) => RequestReceiptsRequestSchema.safeParse({ protocolVersion: 1, items: Array(n).fill(wild) }).success;
        assert.deepEqual([0, 1, 20, 21].map(ask), [false, true, true, false]);
    });

    void it('are answered item by item, and a code a build does not know leaves the rest readable', () => {
        const answer = {
            protocolVersion: 1,
            results: [
                { outcome: 'issued', entryId, receipt },
                { outcome: 'refused', entryId, code: REGISTRATION_ERRORS.tryLater },
                { outcome: 'refused', entryId, code: 'acquisition.from-a-later-server' },
            ],
        };
        assert.deepEqual(RequestReceiptsResponseSchema.parse(answer), answer);
        assert.equal(RequestReceiptsResponseSchema.safeParse({ ...answer, results: [{ outcome: 'issued', entryId }] }).success, false);
    });

    void it('come back as a boss\'s for a mini boss, in the kinds a build from before them reads', () => {
        assert.deepEqual(RecruitReceiptKindSchema.options, ['wild', 'boss', 'pit']);
        const page = { items: [{ ...receipt, kind: 'boss', dungeonId: 'the-pit', floor: 10 }, receipt], nextCursor: null, hasMore: false, places };
        assert.deepEqual(ReceiptPageSchema.parse(page), page);
        assert.equal(RecruitReceiptSchema.safeParse({ ...receipt, kind: 'pit-mini' }).success, false);
    });

    void it('are listed a page at a time with the places left', () => {
        const page = { items: [receipt], nextCursor: null, hasMore: false, places };
        assert.deepEqual(ReceiptPageSchema.parse(page), page);
        assert.equal(ReceiptPageSchema.safeParse({ ...page, places: undefined }).success, false);
        assert.equal(ReceiptPageSchema.safeParse({ ...page, places: { ...places, left: -1 } }).success, false);
    });
});

void describe('registering receipts', () => {
    const pokemon = {
        id: runKey, holder: 'roster', species: 'Whismur', dexNo: 293, shiny: true, gender: 'F',
        origin: 'recruit', status: 'active', mirror: null, mirrorHash: null, releasedAt: null, createdAt: at,
    };

    void it('names receipts only, 1 to 8 at once', () => {
        const ask = (n: number) => RegisterReceiptsRequestSchema.safeParse({ protocolVersion: 1, receiptKeys: Array(n).fill(receiptKey) }).success;
        assert.deepEqual([0, 1, 8, 9].map(ask), [false, true, true, false]);
        const request = { protocolVersion: 1, receiptKeys: [receiptKey] };
        assert.deepEqual(RegisterReceiptsRequestSchema.parse({ ...request, shiny: true }), request);
    });

    void it('answers each with its row or its code, and the places left', () => {
        const answer = {
            protocolVersion: 1,
            results: [
                { outcome: 'registered', receiptKey, entryId, pokemon, alreadyRegistered: false },
                { outcome: 'refused', receiptKey, code: REGISTRATION_ERRORS.dayCap },
            ],
            places: { left: 0, ordinaryBossesLeft: 0 },
        };
        assert.deepEqual(RegisterReceiptsResponseSchema.parse(answer), answer);
    });
});

void describe('the routes of registering after a run', () => {
    const routes = [pmdRegister.pmdCreateRunNumber, pmdRegister.pmdRequestReceipts, pmdRegister.pmdListReceipts, pmdRegister.pmdRegisterReceipts];

    void it('sit beside protocol v1\'s three', () => {
        assert.deepEqual(routes.map(route => `${route.method} ${route.path}`), [
            'post /pmd/registry/acquisition/numbers',
            'post /pmd/registry/acquisition/receipts',
            'get /pmd/registry/acquisition/receipts',
            'post /pmd/registry/acquisition/register',
        ]);
        for (const route of [pmdRegister.pmdOpenAcquisitionRun, pmdRegister.pmdReserveAcquisitionSlot, pmdRegister.pmdRedeemAcquisition, ...routes]) {
            assert.ok(pmdRegister.pmdRegisterRoutes.includes(route), route.operationId);
        }
    });

    void it('name every code an item may be answered with', () => {
        const said = `${pmdRegister.pmdRequestReceipts.description} ${pmdRegister.pmdRegisterReceipts.description}`;
        for (const code of REGISTRATION_ERROR_CODES) assert.ok(said.includes(`\`${code}\``), code);
    });
});

void describe('the catalog\'s bosses, Pit and odds', () => {
    const { bosses, pitSegmentFloors } = ACQUISITION_CATALOG;
    // A catalog from before these fields, as the previous one may be.
    const old: AcquisitionCatalog = { rareCoatChance: 1 / 1024, dungeons: ACQUISITION_CATALOG.dungeons, species: ACQUISITION_CATALOG.species };

    void it('lists a boss for every dungeon, at that dungeon\'s depth', () => {
        assert.ok(bosses && bosses.length >= 100);
        assert.equal(new Set(bosses.map(b => b.dungeonId)).size, bosses.length);
        for (const [id, dungeon] of Object.entries(ACQUISITION_CATALOG.dungeons)) {
            assert.equal(acquisitionBossIn(ACQUISITION_CATALOG, id)?.floors, dungeon.floors, id);
        }
        const groups = bosses.filter(b => b.count > 1).map(b => [b.dungeonId, b.species, b.count]);
        assert.deepEqual(groups, [['tiny-woods', 'Bidoof', 2], ['mt-steel', 'Meltan', 4]]);
        assert.equal(acquisitionBossIn(ACQUISITION_CATALOG, 'constructor'), undefined);
        assert.ok(Object.isFrozen(bosses[0]));
    });

    void it('finds a boss on the floor of its dungeon, and of the story descent of it', () => {
        const descents = ACQUISITION_CATALOG.storyDescents!;
        assert.equal(descents.length, 8);
        for (const { dungeonId, floors, crew } of descents) {
            const own = acquisitionBossIn(ACQUISITION_CATALOG, dungeonId)!;
            assert.ok(floors < own.floors, dungeonId);
            assert.equal(acquisitionBossOnFloorIn(ACQUISITION_CATALOG, dungeonId, own.floors + 1), own, dungeonId);
            assert.deepEqual(
                acquisitionBossOnFloorIn(ACQUISITION_CATALOG, dungeonId, floors + 1),
                crew ? undefined : { ...own, floors },
                dungeonId,
            );
            for (const floor of [floors, floors + 2, own.floors, own.floors + 2]) {
                assert.equal(acquisitionBossOnFloorIn(ACQUISITION_CATALOG, dungeonId, floor), undefined, `${dungeonId} ${floor}`);
            }
        }
        assert.deepEqual(descents.filter(d => d.crew).map(d => d.dungeonId), ['silent-chasm']);
        // A dungeon with no descent has its one floor.
        assert.equal(acquisitionBossOnFloorIn(ACQUISITION_CATALOG, 'mt-thunder', 20), undefined);
    });

    void it('fits every boss floor in a request', () => {
        for (const { dungeonId, floors } of bosses!) {
            assert.ok(ReceiptRequestItemSchema.safeParse({ ...boss, floor: floors + 1 }).success, dungeonId);
        }
    });

    void it('finds the boss of a Pit trial, lap after lap, and none between trials', () => {
        assert.equal(pitSegmentFloors, 5);
        // Floor 50 is the 10th segment's last floor, floor 100 the 20th's.
        assert.equal(acquisitionPitBossIn(ACQUISITION_CATALOG, 50), bosses![9]);
        assert.equal(acquisitionPitBossIn(ACQUISITION_CATALOG, 100), bosses![19]);
        const lap = 5 * bosses!.length;
        const later = 100 + lap * PIT_BOSS_INTERVAL;
        assert.equal(acquisitionPitBossIn(ACQUISITION_CATALOG, later), bosses![19]);
        for (const floor of [0, -50, 1, 49, 51, 50.5, Number.NaN]) {
            assert.equal(acquisitionPitBossIn(ACQUISITION_CATALOG, floor), undefined, String(floor));
        }
    });

    void it('gives a legendary its own odds, wild or a boss', () => {
        const { coatOdds } = ACQUISITION_CATALOG;
        assert.deepEqual(coatOdds, { wild: 1 / 1024, boss: 1 / 256, legendary: 1 / 1024 });
        assert.equal(coatOdds.wild, ACQUISITION_CATALOG.rareCoatChance);
        assert.equal(acquisitionCoatOdds(ACQUISITION_CATALOG, 'wild', 'Whismur'), 1 / 1024);
        assert.equal(acquisitionCoatOdds(ACQUISITION_CATALOG, 'boss', 'Bidoof'), 1 / 256);
        assert.equal(acquisitionCoatOdds(ACQUISITION_CATALOG, 'boss', 'Groudon'), 1 / 1024);
        const custom: AcquisitionCatalog = { ...ACQUISITION_CATALOG, coatOdds: { wild: 0.1, boss: 0.2, legendary: 0.3 } };
        assert.equal(acquisitionCoatOdds(custom, 'wild', 'Mew'), 0.3);
        assert.equal(acquisitionCoatOdds(custom, 'boss', 'Bidoof'), 0.2);
    });

    void it('answers nothing for a catalog without them', () => {
        assert.equal(acquisitionBossIn(old, 'tiny-woods'), undefined);
        assert.equal(acquisitionBossOnFloorIn(old, 'tiny-woods', 4), undefined);
        assert.equal(acquisitionPitBossIn(old, 100), undefined);
        // One with bosses and no story descents knows a dungeon's own floor only.
        const { storyDescents, ...before } = ACQUISITION_CATALOG;
        const { dungeonId, floors } = storyDescents![0];
        assert.equal(acquisitionBossOnFloorIn(before, dungeonId, floors + 1), undefined);
        assert.ok(acquisitionBossOnFloorIn(before, dungeonId, acquisitionBossIn(before, dungeonId)!.floors + 1));
        assert.equal(acquisitionCoatOdds(old, 'wild', 'Whismur'), undefined);
    });
});
