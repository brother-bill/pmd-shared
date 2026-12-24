import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import {
    AcceptGiftRequestSchema,
    AcceptGiftResponseSchema,
    BUG_REPORT_KINDS,
    DeclineGiftResponseSchema,
    GIFT_ERRORS,
    GIFT_ERROR_CODES,
    GIFT_LIMITS,
    GIFT_REPLY_MODES,
    GIFT_STATUSES,
    GiftAnswersSchema,
    GiftItemSchema,
    GiftPokemonSpecSchema,
    GiftReplyBodySchema,
    GiftReplyModeSchema,
    GiftsResponseSchema,
    PLAYER_REPORT_REASONS,
    PlayerGiftSchema,
    ReplyToGiftRequestSchema,
    ReplyToGiftResponseSchema,
    PmdRosterEntrySchema,
    PmdSaveBlobSchema,
    PutSaveRequestSchema,
    SAVE_ERRORS,
    SAVE_SCHEMA_VERSION,
    SaveResponseSchema,
    type GiftAnswers,
    type PlayerGift,
} from '../src';

const giftId = '5d2c3b1a-8f7e-4d6c-9b5a-1e2f3a4b5c6d';
const stamp = '2026-10-17T12:00:00.000Z';
const spec = { species: 'Eevee', dexNo: 133, shiny: true, gender: 'F', level: 10, moves: ['Tackle', 'Growl'] };
const gift = {
    id: giftId, status: 'pending', pokemon: spec, money: null, items: null, replyMode: 'none', reply: null,
    createdAt: stamp, declinedAt: null,
};
/** The uuid a client mints for its accept ledger entry (doc 81 §4). */
const ledgerEntryId = '0f1e2d3c-4b5a-4968-8776-655443322110';
const reply = { text: 'Thank you! Eevee is already on the team.', submittedAt: stamp };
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

    void it('carries a message-only gift as pokemon: null, never as an absent pokemon', () => {
        const messageOnly = { ...gift, pokemon: null, message: 'Congratulations on the tournament!' };
        assert.deepEqual(PlayerGiftSchema.parse(messageOnly), messageOnly);
        // The server requires the message when pokemon is null; the schema leaves that to it.
        assert.equal(PlayerGiftSchema.safeParse({ ...gift, pokemon: null }).success, true);
        const { pokemon: _pokemon, ...absent } = gift;
        assert.equal(PlayerGiftSchema.safeParse(absent).success, false);
        assert.equal(PlayerGiftSchema.safeParse({ ...gift, pokemon: undefined }).success, false);
        // A Pokémon gift still needs a full spec.
        assert.equal(PlayerGiftSchema.safeParse({ ...gift, pokemon: { ...spec, level: 0 } }).success, false);
    });

    void it('names the reply modes and requires one on every gift', () => {
        assert.deepEqual(GIFT_REPLY_MODES, ['none', 'freeText']);
        for (const replyMode of GIFT_REPLY_MODES) {
            assert.equal(GiftReplyModeSchema.parse(replyMode), replyMode);
            const shaped = { ...gift, replyMode };
            assert.deepEqual(PlayerGiftSchema.parse(shaped), shaped);
        }
        assert.equal(GiftReplyModeSchema.safeParse('choice').success, false);
        assert.equal(PlayerGiftSchema.safeParse({ ...gift, replyMode: 'yes' }).success, false);
        assert.equal(PlayerGiftSchema.safeParse({ ...gift, replyMode: null }).success, false);
    });

    void it('reads a gift from a server predating replies as replyMode none, reply null', () => {
        // The client and api-time deploy separately: yesterday's mailbox must still parse.
        const { replyMode: _replyMode, reply: _reply, money: _money, items: _items, ...legacy } = gift;
        assert.deepEqual(PlayerGiftSchema.parse(legacy), gift);
        assert.deepEqual(GiftsResponseSchema.parse({ gifts: [legacy] }), { gifts: [gift] });
    });

    void it('carries the reply as { text, submittedAt } or null', () => {
        const replied = { ...gift, replyMode: 'freeText', reply };
        assert.deepEqual(PlayerGiftSchema.parse(replied), replied);
        assert.equal(PlayerGiftSchema.safeParse({ ...gift, reply: { text: 'hi' } }).success, false);
        assert.equal(PlayerGiftSchema.safeParse({ ...gift, reply: { submittedAt: stamp } }).success, false);
        assert.equal(PlayerGiftSchema.safeParse({ ...gift, reply: { ...reply, text: '<b>hi</b>' } }).success, false);
    });

    void it('bounds and trims the reply body, and refuses HTML tags but not angle brackets', () => {
        assert.equal(GIFT_LIMITS.replyMax, 1000);
        assert.equal(GIFT_LIMITS.replyPerMinute, 5);
        assert.equal(GIFT_LIMITS.replyPerDay, 20);
        assert.equal(GiftReplyBodySchema.parse('  thanks  '), 'thanks');
        assert.equal(GiftReplyBodySchema.parse(`  ${'x'.repeat(1000)}  `), 'x'.repeat(1000));
        assert.equal(GiftReplyBodySchema.safeParse('x'.repeat(1001)).success, false);
        assert.equal(GiftReplyBodySchema.safeParse('').success, false);
        assert.equal(GiftReplyBodySchema.safeParse('   ').success, false);
        assert.equal(GiftReplyBodySchema.safeParse(42).success, false);
        for (const prose of ['<3 Eevee', 'a < b and b > a', 'arrows --> here', '1<2']) {
            assert.equal(GiftReplyBodySchema.safeParse(prose).success, true, prose);
        }
        for (const markup of ['<b>bold</b>', 'text </div>', '<img src=x onerror=alert(1)>', '<script>', '<a href="x">']) {
            const result = GiftReplyBodySchema.safeParse(markup);
            assert.ok(!result.success, markup);
            assert.ok(result.error.issues.some(issue => issue.message.includes('HTML')), markup);
        }
    });

    void it('shapes the reply request and response', () => {
        assert.deepEqual(ReplyToGiftRequestSchema.parse({ text: ' well met ' }), { text: 'well met' });
        assert.equal(ReplyToGiftRequestSchema.safeParse({}).success, false);
        assert.equal(ReplyToGiftRequestSchema.safeParse({ text: '' }).success, false);
        assert.equal(ReplyToGiftRequestSchema.safeParse({ text: '<i>x</i>' }).success, false);
        const replied = { ...gift, replyMode: 'freeText', reply };
        assert.deepEqual(ReplyToGiftResponseSchema.parse({ gift: replied }), { gift: replied });
        assert.equal(ReplyToGiftResponseSchema.safeParse({}).success, false);
    });

    void it('lets an admin write 1,000 characters, and reads a longer message than it knows of', () => {
        assert.equal(GIFT_LIMITS.messageMax, 1000);
        // The bound is the admin request's. A mailbox holding a message past
        // this build's maximum still parses, whole and uncut.
        const long = { ...gift, message: 'x'.repeat(GIFT_LIMITS.messageMax + 1) };
        assert.deepEqual(GiftsResponseSchema.parse({ gifts: [gift, long] }).gifts, [gift, long]);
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

        const accepted = {
            gift: { ...declined, status: 'accepted' }, pokemon: registered, alreadyAccepted: false, acceptedHere: true,
        };
        assert.deepEqual(AcceptGiftResponseSchema.parse(accepted), accepted);
        const replay = { ...accepted, alreadyAccepted: true };
        assert.deepEqual(AcceptGiftResponseSchema.parse(replay), replay);
        assert.equal(AcceptGiftResponseSchema.safeParse({ gift: accepted.gift, pokemon: registered }).success, false);
        assert.equal(AcceptGiftResponseSchema.safeParse({ ...accepted, pokemon: spec }).success, false);
        // A message-only gift mints nothing: pokemon is null, never absent.
        const messageOnly = { ...accepted, gift: { ...accepted.gift, pokemon: null, message: 'gg' }, pokemon: null };
        assert.deepEqual(AcceptGiftResponseSchema.parse(messageOnly), messageOnly);
        const { pokemon: _minted, ...noMint } = messageOnly;
        assert.equal(AcceptGiftResponseSchema.safeParse(noMint).success, false);

        assert.deepEqual(DeclineGiftResponseSchema.parse({ gift: declined }), { gift: declined });
        assert.equal(DeclineGiftResponseSchema.safeParse({}).success, false);
    });

    void it('names its refusals as keyed i18n codes', () => {
        assert.deepEqual(GIFT_ERRORS, {
            unknown: 'gift.unknown',
            withdrawn: 'gift.withdrawn',
            rosterFull: 'gift.roster-full',
            alreadyAccepted: 'gift.already-accepted',
            replyNotRequested: 'gift.reply-not-requested',
            alreadyReplied: 'gift.already-replied',
            replyRateLimited: 'gift.reply-rate-limited',
            updateRequired: 'gift.update-required',
        });
        assert.deepEqual(GIFT_ERROR_CODES, Object.values(GIFT_ERRORS));
    });
});

void describe('money and item gifts (doc 81)', () => {
    const items = [{ itemId: 'oran_berry', qty: 10 }, { itemId: 'escape_orb', qty: 1 }];

    void it('pins the money and item limits', () => {
        assert.equal(GIFT_LIMITS.moneyMin, 1);
        assert.equal(GIFT_LIMITS.moneyMax, 1_000_000);
        assert.equal(GIFT_LIMITS.itemKindsMax, 5);
        assert.equal(GIFT_LIMITS.itemQtyMax, 99);
    });

    void it('parses an old mailbox body without money, items or a reply as a gift carrying neither', () => {
        // Exactly what a server predating money and item gifts sends: no money, no items.
        const old = {
            id: giftId, status: 'declined', pokemon: spec, replyMode: 'none', reply: null, createdAt: stamp,
            declinedAt: stamp,
        };
        const parsed = PlayerGiftSchema.parse(old);
        assert.equal(parsed.money, null);
        assert.equal(parsed.items, null);
        assert.deepEqual(parsed, { ...old, money: null, items: null });
        const messageOnly = { id: giftId, status: 'pending', pokemon: null, message: 'gg', createdAt: stamp, declinedAt: null };
        assert.deepEqual(GiftsResponseSchema.parse({ gifts: [old, messageOnly] }).gifts.map(g => [g.money, g.items]), [
            [null, null], [null, null],
        ]);
    });

    void it('carries a money gift as pokemon: null and money in GIFT_LIMITS', () => {
        const money = { ...gift, pokemon: null, money: 5000 };
        assert.deepEqual(PlayerGiftSchema.parse(money), money);
        for (const amount of [GIFT_LIMITS.moneyMin, GIFT_LIMITS.moneyMax]) {
            assert.equal(PlayerGiftSchema.safeParse({ ...money, money: amount }).success, true, String(amount));
        }
        for (const amount of [0, -5, GIFT_LIMITS.moneyMax + 1, 12.5, '5000', Number.NaN]) {
            assert.equal(PlayerGiftSchema.safeParse({ ...money, money: amount }).success, false, String(amount));
        }
    });

    void it('carries an item gift as 1 to itemKindsMax rows of 1 to itemQtyMax', () => {
        const itemGift = { ...gift, pokemon: null, items };
        assert.deepEqual(PlayerGiftSchema.parse(itemGift), itemGift);
        assert.deepEqual(GiftItemSchema.parse({ itemId: 'oran_berry', qty: 99 }), { itemId: 'oran_berry', qty: 99 });
        const five = Array.from({ length: 5 }, (_, i) => ({ itemId: `item_${i}`, qty: 1 }));
        assert.equal(PlayerGiftSchema.safeParse({ ...itemGift, items: five }).success, true);
        assert.equal(PlayerGiftSchema.safeParse({ ...itemGift, items: [...five, { itemId: 'x', qty: 1 }] }).success, false);
        assert.equal(PlayerGiftSchema.safeParse({ ...itemGift, items: [] }).success, false);
        for (const bad of [
            { itemId: 'oran_berry', qty: 0 }, { itemId: 'oran_berry', qty: 100 }, { itemId: 'oran_berry', qty: 1.5 },
            { itemId: '', qty: 1 }, { itemId: 'x'.repeat(65), qty: 1 }, { itemId: 'oran_berry' }, { qty: 1 },
        ]) {
            assert.equal(GiftItemSchema.safeParse(bad).success, false, JSON.stringify(bad));
            assert.equal(PlayerGiftSchema.safeParse({ ...itemGift, items: [bad] }).success, false, JSON.stringify(bad));
        }
    });

    void it('takes an optional accept body: { acceptKey?: uuid }', () => {
        assert.deepEqual(AcceptGiftRequestSchema.parse({ acceptKey: ledgerEntryId }), { acceptKey: ledgerEntryId });
        assert.deepEqual(AcceptGiftRequestSchema.parse({}), {});
        assert.equal(Object.hasOwn(AcceptGiftRequestSchema.parse({}), 'acceptKey'), false);
        assert.equal(AcceptGiftRequestSchema.safeParse({ acceptKey: 'not-a-uuid' }).success, false);
        assert.equal(AcceptGiftRequestSchema.safeParse({ acceptKey: null }).success, false);
    });

    void it('answers acceptedHere, true when a server predating accept keys leaves it out', () => {
        const accepted = { gift: { ...gift, status: 'accepted', pokemon: null, money: 5000 }, pokemon: null, alreadyAccepted: true };
        assert.equal(AcceptGiftResponseSchema.parse(accepted).acceptedHere, true);
        assert.equal(AcceptGiftResponseSchema.parse({ ...accepted, acceptedHere: false }).acceptedHere, false);
        assert.equal(AcceptGiftResponseSchema.safeParse({ ...accepted, acceptedHere: 'no' }).success, false);
        // An old accept answer, its gift predating money and items too, still parses.
        const { money: _money, items: _items, ...oldGift } = { ...gift, status: 'accepted' };
        const old = AcceptGiftResponseSchema.parse({ gift: oldGift, pokemon: registered, alreadyAccepted: false });
        assert.equal(old.acceptedHere, true);
        assert.equal(old.gift.money, null);
        assert.equal(old.gift.items, null);
    });

    void it('refuses a money or item gift from an old build as gift.update-required', () => {
        assert.equal(GIFT_ERRORS.updateRequired, 'gift.update-required');
        assert.ok(GIFT_ERROR_CODES.includes('gift.update-required'));
    });
});

void describe('the report a gift answers (#7515)', () => {
    const ticket: GiftAnswers = {
        type: 'ticket', ticketId: 7515, kind: 'bug', quote: 'The stairs vanished on floor 3.', reportedAt: stamp,
    };
    const playerReport: GiftAnswers = { type: 'player-report', reason: 'chat', reportedAt: stamp };
    const answer = { ...gift, pokemon: null, message: 'Fixed in the next update. Thank you!' };

    void it('leaves a gift that answers nothing as it was: absent stays absent, null stays null', () => {
        assert.equal(Object.hasOwn(PlayerGiftSchema.parse(gift), 'answers'), false);
        assert.deepEqual(PlayerGiftSchema.parse({ ...gift, answers: null }), { ...gift, answers: null });
        // Compiles only while `answers` is optional on the output type.
        const built: PlayerGift = {
            id: giftId, status: 'pending', pokemon: null, money: null, items: null, replyMode: 'none', reply: null,
            createdAt: stamp, declinedAt: null,
        };
        assert.deepEqual(PlayerGiftSchema.parse(built), built);
    });

    void it('carries each type through the mailbox', () => {
        const gifts = [{ ...answer, answers: ticket }, { ...answer, answers: playerReport }, gift];
        assert.deepEqual(GiftsResponseSchema.parse({ gifts }), { gifts });
        for (const kind of BUG_REPORT_KINDS) {
            assert.deepEqual(GiftAnswersSchema.parse({ ...ticket, kind }), { ...ticket, kind });
        }
        for (const reason of PLAYER_REPORT_REASONS) {
            assert.deepEqual(GiftAnswersSchema.parse({ ...playerReport, reason }), { ...playerReport, reason });
        }
    });

    void it('quotes up to answerQuoteMax characters, or null when the report had no text', () => {
        assert.equal(GIFT_LIMITS.answerQuoteMax, 500);
        const longest = { ...ticket, quote: 'x'.repeat(GIFT_LIMITS.answerQuoteMax) };
        assert.deepEqual(GiftAnswersSchema.parse(longest), longest);
        assert.equal(GiftAnswersSchema.safeParse({ ...ticket, quote: `${longest.quote}x` }).success, false);
        assert.deepEqual(GiftAnswersSchema.parse({ ...ticket, quote: null }), { ...ticket, quote: null });
        // Null, never absent.
        assert.equal(GiftAnswersSchema.safeParse({ ...ticket, quote: undefined }).success, false);
    });

    void it('refuses an unknown type and a malformed reference', () => {
        for (const bad of [
            { ...ticket, type: 'guild-report' }, { ticketId: 1, reportedAt: stamp }, { ...ticket, ticketId: 0 },
            { ...ticket, ticketId: 1.5 }, { ...ticket, kind: 'praise' }, { ...ticket, reportedAt: 'yesterday' },
            { ...playerReport, reason: 'smell' }, { ...playerReport, reportedAt: undefined },
        ]) {
            assert.equal(GiftAnswersSchema.safeParse(bad).success, false, JSON.stringify(bad));
            assert.equal(PlayerGiftSchema.safeParse({ ...answer, answers: bad }).success, false, JSON.stringify(bad));
        }
    });

    void it('strips everything but the reason and the time from a player report', () => {
        const leaky = {
            ...playerReport, quote: 'Riverbank said it', note: 'Riverbank said it', ticketId: 12, reportId: 12,
            userId: 34, reportedName: 'Riverbank',
        };
        assert.deepEqual(GiftAnswersSchema.parse(leaky), playerReport);
        assert.deepEqual(PlayerGiftSchema.parse({ ...answer, answers: leaky }), { ...answer, answers: playerReport });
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

    void it('names the keyed save refusals', () => {
        assert.deepEqual(SAVE_ERRORS, {
            superseded: 'save.superseded',
            tooLarge: 'save.tooLarge',
            accountMismatch: 'save.accountMismatch',
            freshOverProgress: 'save.freshOverProgress',
            exportUnavailable: 'save.export.unavailable',
        });
    });
});
