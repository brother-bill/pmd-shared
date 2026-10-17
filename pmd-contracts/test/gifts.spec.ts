import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import {
    AcceptGiftResponseSchema,
    DeclineGiftResponseSchema,
    GIFT_ERRORS,
    GIFT_ERROR_CODES,
    GIFT_LIMITS,
    GIFT_STATUSES,
    GiftPokemonSpecSchema,
    GiftsResponseSchema,
    PlayerGiftSchema,
    PmdRosterEntrySchema,
    PmdSaveBlobSchema,
    PutSaveRequestSchema,
    SAVE_ERRORS,
    SAVE_SCHEMA_VERSION,
    SaveResponseSchema,
} from '../src';

const giftId = '5d2c3b1a-8f7e-4d6c-9b5a-1e2f3a4b5c6d';
const stamp = '2026-10-17T12:00:00.000Z';
const spec = { species: 'Eevee', dexNo: 133, shiny: true, gender: 'F', level: 10, moves: ['Tackle', 'Growl'] };
const gift = { id: giftId, status: 'pending', pokemon: spec, createdAt: stamp, declinedAt: null };
const registered = {
    id: '9a8b7c6d-5e4f-4a3b-8c2d-1e0f9a8b7c6d', holder: 'roster', species: 'Eevee', dexNo: 133,
    shiny: true, gender: 'F', origin: 'event', status: 'active', mirror: null, mirrorHash: null,
    releasedAt: null, createdAt: stamp,
};
const entry = {
    id: registered.id, species: 'Eevee', dexNo: 133, level: 10, xp: 0, moves: ['Tackle'], heldItem: null,
    partySlot: -1, isBossRecruit: false, recruitedAt: stamp,
};
const blob = {
    profile: { id: 'main', teamName: 'Riverbank', money: 0, rankPoints: 0, storyFlags: {}, updatedAt: stamp },
    roster: [entry], bag: [], storage: [], missions: [], savedAt: stamp, schemaVersion: SAVE_SCHEMA_VERSION,
    progress: { id: 'main', highestUnlockedIndex: 1, clearedIds: [], updatedAt: stamp },
};

void describe('player gifts', () => {
    void it('round-trips a gift in every status, with and without a note', () => {
        assert.deepEqual(GIFT_STATUSES, ['pending', 'declined', 'accepted', 'withdrawn']);
        for (const status of GIFT_STATUSES) {
            const shaped = { ...gift, status, declinedAt: status === 'declined' ? stamp : null };
            assert.deepEqual(PlayerGiftSchema.parse(shaped), shaped);
        }
        const noted = { ...gift, message: 'Thanks for testing the raid!' };
        assert.deepEqual(PlayerGiftSchema.parse(noted), noted);
        assert.equal(Object.hasOwn(PlayerGiftSchema.parse(gift), 'message'), false);
        assert.equal(PlayerGiftSchema.safeParse({ ...gift, status: 'expired' }).success, false);
        assert.equal(PlayerGiftSchema.safeParse({ ...gift, id: 'not-a-uuid' }).success, false);
        assert.equal(PlayerGiftSchema.safeParse({ ...gift, declinedAt: undefined }).success, false);
    });

    void it('bounds the admin note at GIFT_LIMITS.messageMax', () => {
        assert.equal(GIFT_LIMITS.messageMax, 200);
        assert.equal(PlayerGiftSchema.safeParse({ ...gift, message: 'x'.repeat(200) }).success, true);
        assert.equal(PlayerGiftSchema.safeParse({ ...gift, message: 'x'.repeat(201) }).success, false);
    });

    void it('bounds the spec like a roster entry and keeps its optional extras', () => {
        const full = { ...spec, gender: null, heldItem: 'oran-berry', iq: 12, statBoosts: { atk: 2, maxHp: 5 } };
        assert.deepEqual(GiftPokemonSpecSchema.parse(full), full);
        for (const bad of [
            { ...spec, level: 0 }, { ...spec, level: 101 }, { ...spec, dexNo: 1026 },
            { ...spec, moves: ['a', 'b', 'c', 'd', 'e'] }, { ...spec, gender: 'X' }, { ...spec, iq: -1 },
            { ...spec, statBoosts: { atk: 1.5 } }, { ...spec, species: '' },
        ]) {
            assert.equal(GiftPokemonSpecSchema.safeParse(bad).success, false, JSON.stringify(bad));
        }
        // Every spec the server accepts becomes a roster entry the save accepts.
        const { gender: _gender, shiny, ...rest } = full;
        assert.equal(PmdRosterEntrySchema.safeParse({ ...entry, ...rest, shiny, origin: 'gift' }).success, true);
    });

    void it('shapes the mailbox, accept and decline responses', () => {
        const declined = { ...gift, status: 'declined', declinedAt: stamp };
        assert.deepEqual(GiftsResponseSchema.parse({ gifts: [gift, declined] }), { gifts: [gift, declined] });
        assert.deepEqual(GiftsResponseSchema.parse({ gifts: [] }), { gifts: [] });

        const accepted = { gift: { ...declined, status: 'accepted' }, pokemon: registered, alreadyAccepted: false };
        assert.deepEqual(AcceptGiftResponseSchema.parse(accepted), accepted);
        const replay = { ...accepted, alreadyAccepted: true };
        assert.deepEqual(AcceptGiftResponseSchema.parse(replay), replay);
        assert.equal(AcceptGiftResponseSchema.safeParse({ gift: accepted.gift, pokemon: registered }).success, false);
        assert.equal(AcceptGiftResponseSchema.safeParse({ ...accepted, pokemon: spec }).success, false);

        assert.deepEqual(DeclineGiftResponseSchema.parse({ gift: declined }), { gift: declined });
        assert.equal(DeclineGiftResponseSchema.safeParse({}).success, false);
    });

    void it('names its refusals as keyed i18n codes', () => {
        assert.deepEqual(GIFT_ERRORS, {
            unknown: 'gift.unknown',
            withdrawn: 'gift.withdrawn',
            rosterFull: 'gift.roster-full',
            alreadyAccepted: 'gift.already-accepted',
        });
        assert.deepEqual(GIFT_ERROR_CODES, Object.values(GIFT_ERRORS));
    });
});

void describe('gift roster origin', () => {
    void it("round-trips origin 'gift' through a cloud save", () => {
        const gifted = { ...entry, origin: 'gift', registered: true, registeredAt: stamp };
        const sent = PutSaveRequestSchema.parse({ ...blob, roster: [gifted] });
        const restored = SaveResponseSchema.parse(JSON.parse(JSON.stringify({
            savedAt: stamp, schemaVersion: SAVE_SCHEMA_VERSION, blob: PmdSaveBlobSchema.parse(sent),
        }))).blob;
        assert.ok(restored);
        assert.deepEqual(restored.roster[0], gifted);
        assert.equal(PmdRosterEntrySchema.safeParse({ ...entry, origin: 'gifted' }).success, false);
    });
});

void describe('save revisions', () => {
    void it('leaves a pre-revision PUT and response unchanged (absent = 0)', () => {
        const put = PutSaveRequestSchema.parse(blob);
        assert.equal(Object.hasOwn(put, 'basedOnRevision'), false);
        const response = SaveResponseSchema.parse({ savedAt: stamp, schemaVersion: SAVE_SCHEMA_VERSION, blob });
        assert.equal(Object.hasOwn(response, 'revision'), false);
    });

    void it('carries a revision on the PUT and the response when present', () => {
        const put = PutSaveRequestSchema.parse({ ...blob, basedOnRevision: 3 });
        assert.equal(put.basedOnRevision, 3);
        // The revision is request metadata: parsing as a blob drops it.
        assert.equal(Object.hasOwn(PmdSaveBlobSchema.parse(put), 'basedOnRevision'), false);
        const response = SaveResponseSchema.parse({
            savedAt: stamp, schemaVersion: SAVE_SCHEMA_VERSION, blob, revision: 4,
        });
        assert.equal(response.revision, 4);
        assert.equal(SaveResponseSchema.parse({ savedAt: stamp, schemaVersion: 2, blob, revision: 0 }).revision, 0);
    });

    void it('accepts a null blob at a newer revision ("start over")', () => {
        const reset = { savedAt: null, schemaVersion: null, blob: null, revision: 5 };
        assert.deepEqual(SaveResponseSchema.parse(reset), reset);
    });

    void it('refuses negative or fractional revisions', () => {
        for (const value of [-1, 1.5, '2', null]) {
            assert.equal(PutSaveRequestSchema.safeParse({ ...blob, basedOnRevision: value }).success, false);
            assert.equal(SaveResponseSchema.safeParse({
                savedAt: stamp, schemaVersion: SAVE_SCHEMA_VERSION, blob, revision: value,
            }).success, false);
        }
    });

    void it('names the superseded refusal', () => {
        assert.deepEqual(SAVE_ERRORS, { superseded: 'save.superseded' });
    });
});
