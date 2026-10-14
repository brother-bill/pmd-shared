import assert from 'node:assert/strict';
import { it } from 'node:test';
import {
    isRescueGiftItemId,
    RESCUE_GIFT_ITEM_IDS,
    RESCUE_LIMITS,
    RESCUE_THANKS_POKE_CAP,
    SendRescueThanksRequestSchema,
    RescueThanksReceiptResponseSchema,
    RescueThanksJournalSchema,
    RescueThanksJournalEntrySchema,
    PendingRescueThanksResponseSchema,
    RescueJobSchema,
    PmdSaveBlobSchema,
    SAVE_SCHEMA_VERSION,
    PmdStorageEntrySchema,
} from '../src';
import type { RescueThanksJournalEntry } from '../src';

const requestId = '6cc67019-fc4d-4e88-a080-1fc395a1a1f1';
const gift = { kind: 'item' as const, itemId: 'oran_berry' };
const timestamp = '2026-10-14T12:00:00Z';
const common = { jobId: 7, gift, createdAt: timestamp, updatedAt: timestamp };
const send = {
    ...common,
    direction: 'send' as const,
    requestId,
    thanksId: null,
    phase: 'intent' as const,
};
const receive = {
    ...common,
    direction: 'receive' as const,
    thanksId: 8,
    fromName: 'Brave Charizard #4821',
    teamName: 'Lampkeepers',
    phase: 'queued' as const,
};
const itemDebit = { bagRowId: 'bag-owned-row', beforeQty: 2, afterQty: 1 };
const itemDelivery = {
    grantId: 'rescue-thanks:8',
    destination: 'storage' as const,
    rowId: 'storage-owned-row',
    beforeQty: 0,
    afterQty: 1,
};
function key(entry: RescueThanksJournalEntry): string {
    return entry.direction === 'send'
        ? `send:${entry.jobId}:${entry.requestId}`
        : `receive:${entry.thanksId}`;
}
function save(journal?: Record<string, RescueThanksJournalEntry>): unknown {
    return {
        profile: {
            id: 'local-profile',
            teamName: 'Lampkeepers',
            money: 200,
            rankPoints: 0,
            storyFlags: {},
            updatedAt: timestamp,
            ...(journal ? { rescueThanksJournal: journal } : {}),
        },
        roster: [],
        bag: [{ itemId: 'oran_berry', qty: 1 }],
        storage: [{ itemId: 'oran_berry', qty: 0, collapseReceipts: { old: true } }],
        progress: { id: 'progress', highestUnlockedIndex: 1, clearedIds: [], updatedAt: timestamp },
        savedAt: timestamp,
        schemaVersion: SAVE_SCHEMA_VERSION,
    };
}

async function runTests(): Promise<void> {
    await it('keeps legacy requests, adds UUID intents, and rejects malformed nonces and gifts', () => {
        assert.deepEqual(SendRescueThanksRequestSchema.parse({ gift }), { gift });
        assert.deepEqual(SendRescueThanksRequestSchema.parse({ gift, requestId }), {
            gift,
            requestId,
        });
        for (const nonce of ['', 'opaque-account', null, 42]) {
            assert.equal(
                SendRescueThanksRequestSchema.safeParse({ gift, requestId: nonce }).success,
                false,
            );
        }
        for (const bad of [
            { kind: 'item', itemId: '' },
            { kind: 'poke', amount: 0 },
            { kind: 'poke', amount: 1.5 },
        ]) {
            assert.equal(SendRescueThanksRequestSchema.safeParse({ gift: bad }).success, false);
        }
        assert.equal(RESCUE_THANKS_POKE_CAP, 1000);
        assert.equal(RESCUE_LIMITS.thanksPokeCap, RESCUE_THANKS_POKE_CAP);
    });

    await it('provides nullable sender receipts and keeps nonce/account IDs off recipient and public results', () => {
        const receipt = { jobId: 7, thanksId: 8, requestId, gift };
        assert.deepEqual(RescueThanksReceiptResponseSchema.parse({ receipt }), { receipt });
        assert.deepEqual(RescueThanksReceiptResponseSchema.parse({ receipt: null }), {
            receipt: null,
        });
        assert.equal(
            RescueThanksReceiptResponseSchema.safeParse({
                receipt: { ...receipt, requestId: null },
            }).success,
            true,
        );
        for (const bad of [
            { ...receipt, jobId: 0 },
            { ...receipt, thanksId: -1 },
            { ...receipt, requestId: 'bad' },
            { ...receipt, accountId: 'secret' },
        ]) {
            assert.equal(
                RescueThanksReceiptResponseSchema.safeParse({ receipt: bad }).success,
                false,
            );
        }
        const recipient = {
            id: 8,
            jobId: 7,
            gift,
            fromName: receive.fromName,
            teamName: receive.teamName,
            createdAt: timestamp,
        };
        assert.deepEqual(
            PendingRescueThanksResponseSchema.parse({
                thanks: [{ ...recipient, requestId, accountId: 'secret' }],
            }),
            { thanks: [recipient] },
        );
        const job = {
            id: 7,
            dungeonId: 'tiny_woods',
            dungeonIndex: 1,
            floor: 1,
            seed: 'seed',
            teamName: 'Lampkeepers',
            leaderSpecies: 'charmander',
            status: 'rescued',
            createdAt: timestamp,
        };
        assert.deepEqual(RescueJobSchema.parse({ ...job, requestId, accountId: 'secret' }), job);
    });

    await it('round-trips every recovery phase and permanent receipt through server save parsing and JSON export/import', () => {
        const entries: RescueThanksJournalEntry[] = [send, receive];
        for (const phase of ['intent', 'accepted', 'debiting', 'debited'] as const) {
            entries.push({
                ...send,
                gift: { kind: 'poke', amount: 1000 },
                phase,
                thanksId: phase === 'intent' ? null : 8,
            });
        }
        for (const phase of ['queued', 'delivering', 'applied', 'collected'] as const) {
            entries.push({ ...receive, gift: { kind: 'poke', amount: 1000 }, phase });
        }
        for (const phase of ['accepted', 'debiting', 'debited'] as const) {
            entries.push({ ...send, phase, thanksId: 8, itemDebit });
        }
        for (const phase of ['delivering', 'applied', 'collected'] as const) {
            entries.push({ ...receive, phase, itemDelivery });
        }
        for (const entry of entries) {
            const journal = { [key(entry)]: entry };
            const parsed = PmdSaveBlobSchema.parse(JSON.parse(JSON.stringify(save(journal))));
            assert.deepEqual(parsed.profile.rescueThanksJournal, journal);
            assert.deepEqual(parsed.storage[0].collapseReceipts, { old: true });
            assert.deepEqual(
                PmdSaveBlobSchema.parse(JSON.parse(JSON.stringify(parsed))).profile
                    .rescueThanksJournal,
                journal,
            );
        }
        const permanent = {
            [key({ ...send, phase: 'debited', thanksId: 8 })]: {
                ...send,
                phase: 'debited' as const,
                thanksId: 8,
                itemDebit,
            },
            [key(receive)]: { ...receive, phase: 'collected' as const, itemDelivery },
        };
        assert.deepEqual(
            PmdSaveBlobSchema.parse(save(permanent)).profile.rescueThanksJournal,
            permanent,
        );
        assert.equal(
            Object.hasOwn(PmdSaveBlobSchema.parse(save()).profile, 'rescueThanksJournal'),
            false,
        );
        assert.equal(SAVE_SCHEMA_VERSION, 2);
        assert.deepEqual(
            PmdStorageEntrySchema.parse({
                itemId: 'oran_berry',
                qty: 0,
                collapseReceipts: { old: true },
            }).collapseReceipts,
            { old: true },
        );
    });

    await it('fails closed on corrupt or newer journals, mismatched keys and exact-stack receipts', () => {
        for (const entry of [
            { ...send, requestId: 'bad' },
            { ...send, jobId: 0 },
            { ...send, createdAt: 'yesterday' },
            { ...send, phase: 'future-phase' },
            { ...send, futureReceipt: true },
            { ...send, gift: { ...gift, futureReceipt: true } },
            { ...send, phase: 'accepted' },
            { ...send, gift: { kind: 'poke', amount: 50 }, itemDebit },
            { ...send, itemDebit: { ...itemDebit, afterQty: 2 } },
            { ...receive, itemDelivery: { ...itemDelivery, grantId: 'rescue-thanks:9' } },
            { ...receive, itemDelivery: { ...itemDelivery, beforeQty: -1 } },
        ]) {
            assert.equal(RescueThanksJournalEntrySchema.safeParse(entry).success, false);
            assert.equal(
                PmdSaveBlobSchema.safeParse(
                    save({ [key(send)]: entry as RescueThanksJournalEntry }),
                ).success,
                false,
            );
        }
        for (const wrong of ['8', 'receive:7', `send:9:${requestId}`]) {
            assert.equal(RescueThanksJournalSchema.safeParse({ [wrong]: send }).success, false);
        }
    });

    await it('retains the complete known catalog including materials, tools and crafted-only goods', () => {
        assert.ok(RESCUE_GIFT_ITEM_IDS.length > 200);
        assert.deepEqual([...RESCUE_GIFT_ITEM_IDS].sort(), RESCUE_GIFT_ITEM_IDS);
        assert.equal(new Set(RESCUE_GIFT_ITEM_IDS).size, RESCUE_GIFT_ITEM_IDS.length);
        for (const id of ['oran_berry', 'watering_can', 'toolbox', 'wood', 'craft_barrel_of_wood'])
            assert.equal(isRescueGiftItemId(id), true, id);
        for (const id of ['', 'poke_money', 'unknown_item'])
            assert.equal(isRescueGiftItemId(id), false);
    });
}

runTests().catch((error: unknown) => {
    console.error(error);
    process.exitCode = 1;
});
