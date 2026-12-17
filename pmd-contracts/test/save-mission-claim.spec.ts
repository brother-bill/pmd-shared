import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import {
    MISSION_CLAIM_ITEMS_MAX,
    PmdMissionClaimSchema,
    PmdMissionDocSchema,
    PmdSaveBlobSchema,
    SAVE_SCHEMA_VERSION,
    saveBlobHash,
} from '../src';
import type { PmdMissionClaim } from '../src';

/**
 * pmd-online doc 82 §9: a claimed mission doc may carry what its turn-in
 * paid. Optional, so every save from before (none has one) still parses.
 */

const stamp = '2026-12-17T09:00:00.000Z';

const doc = {
    id: 'daily-2026-12-17-0',
    boardDate: '2026-12-17',
    missionJson: { id: 'daily-2026-12-17-0', kind: 'daily' },
    status: 'claimed' as const,
    progress: { found: true },
    acceptedAt: stamp,
};

const claim: PmdMissionClaim = {
    at: stamp,
    via: 'arrival',
    money: 300,
    rp: 20,
    rewardItemIds: ['oran_berry', 'reviver_seed', 'gold_ribbon'],
    egg: 'storage',
    vaultPoke: 150,
};

const blob = {
    profile: { id: 'main', teamName: 'Team', money: 0, rankPoints: 0, storyFlags: {}, updatedAt: stamp },
    roster: [],
    bag: [],
    storage: [],
    progress: { id: 'main', highestUnlockedIndex: 1, clearedIds: [], updatedAt: stamp },
    savedAt: stamp,
    schemaVersion: SAVE_SCHEMA_VERSION,
};

const parsesWith = (value: Record<string, unknown>) =>
    PmdMissionDocSchema.safeParse({ ...doc, claim: { ...claim, ...value } }).success;

void describe('mission claim record (doc 82 §9)', () => {
    void it('parses a doc with no claim, as every save in the wild is', () => {
        const parsed = PmdMissionDocSchema.parse(doc);
        assert.equal('claim' in parsed, false);
    });

    void it('parses a doc with a full claim, and one with only the required fields', () => {
        assert.deepEqual(PmdMissionDocSchema.parse({ ...doc, claim }).claim, claim);
        // "Points only" and "rank points withheld" are zeros, not fields.
        const bare = { at: stamp, via: 'board', money: 0, rp: 0, rewardItemIds: [] };
        assert.deepEqual(PmdMissionDocSchema.parse({ ...doc, claim: bare }).claim, bare);
    });

    void it('takes each Egg outcome and each way in', () => {
        for (const egg of ['bag', 'storage', 'holding']) assert.ok(parsesWith({ egg }), egg);
        for (const via of ['arrival', 'board']) assert.ok(parsesWith({ via }), via);
    });

    void it('refuses more items than one turn-in pays', () => {
        assert.equal(MISSION_CLAIM_ITEMS_MAX, 3);
        const rewardItemIds = Array.from({ length: MISSION_CLAIM_ITEMS_MAX + 1 }, (_, i) => `item_${i}`);
        assert.equal(parsesWith({ rewardItemIds }), false);
        assert.equal(parsesWith({ rewardItemIds: rewardItemIds.slice(0, MISSION_CLAIM_ITEMS_MAX) }), true);
    });

    void it('accepts no `items`: the Trade Post speaks that word, the save does not', () => {
        // The field was `items` before it shipped (#95); nothing stored carries it.
        const { rewardItemIds, ...rest } = claim;
        assert.equal(PmdMissionClaimSchema.safeParse({ ...rest, items: rewardItemIds }).success, false);
        const parsed = PmdMissionClaimSchema.parse({ ...claim, items: rewardItemIds });
        assert.equal('items' in parsed, false);
    });

    void it('refuses a negative or fractional amount', () => {
        for (const key of ['money', 'rp', 'vaultPoke']) {
            assert.equal(parsesWith({ [key]: -1 }), false, `${key} -1`);
            assert.equal(parsesWith({ [key]: 1.5 }), false, `${key} 1.5`);
        }
    });

    void it('refuses an unknown way in or Egg outcome, and a missing required field', () => {
        assert.equal(parsesWith({ via: 'mail' }), false);
        assert.equal(parsesWith({ egg: 'duplicate' }), false);
        for (const key of ['at', 'via', 'money', 'rp', 'rewardItemIds'] as const) {
            const { [key]: _dropped, ...rest } = claim;
            assert.equal(PmdMissionClaimSchema.safeParse(rest).success, false, key);
        }
    });

    void it('round-trips the record through a save blob', async () => {
        const withClaim = { ...blob, missions: [{ ...doc, claim }, doc] };
        const parsed = PmdSaveBlobSchema.parse(JSON.parse(JSON.stringify(withClaim)));
        assert.deepEqual(parsed.missions[0]?.claim, claim);
        assert.equal(parsed.missions[1]?.claim, undefined);
        const again = PmdSaveBlobSchema.parse(JSON.parse(JSON.stringify(parsed)));
        assert.deepEqual(again, parsed);
        // The record is part of the save, so it is part of the save's hash.
        const without = PmdSaveBlobSchema.parse({ ...blob, missions: [doc, doc] });
        assert.notEqual(await saveBlobHash(parsed), await saveBlobHash(without));
    });
});
