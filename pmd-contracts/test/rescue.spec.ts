import assert from 'node:assert/strict';
import { it } from 'node:test';
import {
    RESCUE_ERROR_CODES,
    PendingRescueThanksResponseSchema,
    PostRescueRequestSchema,
    RescueJobSchema,
    RescueJobStatusSchema,
    RescueJobsListResponseSchema,
    RescueThanksGiftSchema,
    RescueThanksSchema,
    SendRescueThanksRequestSchema,
} from '../src';

const post = {
    dungeonId: 'tiny_woods', dungeonIndex: 1, floor: 2, seed: 'rescue-seed',
    teamName: 'Lampkeepers', leaderSpecies: 'charmander', rewardItemId: 'oran_berry',
};
const job = { ...post, id: 7, status: 'open', createdAt: '2026-10-14T12:00:00Z' };
const thanks = {
    id: 8, jobId: job.id, fromName: 'Brave Charizard #4821', teamName: post.teamName,
    gift: { kind: 'item', itemId: 'oran_berry' }, createdAt: job.createdAt,
};

async function runTests(): Promise<void> {
    await it('keeps older jobs and posting-time rewards valid', () => {
        assert.deepEqual(PostRescueRequestSchema.parse(post), post);
        assert.deepEqual(RescueJobSchema.parse(job), job);
        assert.deepEqual(RescueJobsListResponseSchema.parse({ jobs: [job] }), { jobs: [job] });
        const { rewardItemId: _rewardItemId, ...withoutReward } = post;
        assert.deepEqual(PostRescueRequestSchema.parse(withoutReward), withoutReward);
        assert.equal(RescueJobSchema.safeParse({ ...job, rewardItemId: null }).success, true);
    });
    await it('accepts cancelled jobs and optional nullable claim details', () => {
        for (const status of ['open', 'claimed', 'rescued', 'expired', 'cancelled']) {
            assert.equal(RescueJobStatusSchema.parse(status), status);
            assert.equal(RescueJobSchema.safeParse({ ...job, status }).success, true);
        }
        assert.equal(RescueJobStatusSchema.safeParse('unknown').success, false);
        for (const value of [undefined, null, job.createdAt]) {
            const claimed = {
                ...job, claimedAt: value, claimExpiresAt: value, claimedByName: value,
            };
            assert.deepEqual(RescueJobSchema.parse(claimed), claimed);
        }
        const claimed = {
            ...job, status: 'claimed', claimedAt: job.createdAt,
            claimExpiresAt: '2026-10-14T13:00:00Z', claimedByName: 'Brave Charizard #4821',
        };
        assert.deepEqual(RescueJobSchema.parse(claimed), claimed);
        for (const field of ['claimedAt', 'claimExpiresAt', 'claimedByName']) {
            assert.equal(RescueJobSchema.safeParse({ ...job, [field]: 42 }).success, false);
        }
    });
    await it('preserves an optional private mine ownership hint without guessing old ownership', () => {
        for (const postedByMe of [true, false]) {
            const mine = { ...job, postedByMe };
            assert.deepEqual(RescueJobSchema.parse(mine), mine);
            assert.deepEqual(RescueJobsListResponseSchema.parse({ jobs: [mine] }), { jobs: [mine] });
        }
        const legacy = RescueJobSchema.parse(job);
        assert.deepEqual(legacy, job);
        assert.equal(Object.hasOwn(legacy, 'postedByMe'), false);
        assert.deepEqual(RescueJobSchema.parse({ ...job, postedByMe: undefined }),
            { ...job, postedByMe: undefined });
        for (const postedByMe of [null, 0, 1, 'true', 'false', [], {}]) {
            assert.equal(RescueJobSchema.safeParse({ ...job, postedByMe }).success, false);
            assert.equal(RescueJobsListResponseSchema.safeParse({ jobs: [{ ...job, postedByMe }] }).success, false);
        }
    });
    await it('round-trips item and Poke gifts in sends, thanks and pending responses', () => {
        for (const gift of [
            { kind: 'item', itemId: 'oran_berry' },
            { kind: 'item', itemId: 'a'.repeat(64) },
            { kind: 'poke', amount: 1 },
            { kind: 'poke', amount: 750 },
        ]) {
            assert.deepEqual(RescueThanksGiftSchema.parse(gift), gift);
            assert.deepEqual(SendRescueThanksRequestSchema.parse({ gift }), { gift });
            const row = { ...thanks, gift };
            assert.deepEqual(RescueThanksSchema.parse(row), row);
            assert.deepEqual(PendingRescueThanksResponseSchema.parse({ thanks: [row] }),
                { thanks: [row] });
        }
        assert.deepEqual(PendingRescueThanksResponseSchema.parse({ thanks: [] }), { thanks: [] });
    });
    await it('rejects invalid gifts in every thank-you schema', () => {
        for (const gift of [
            { kind: 'item', itemId: 'a'.repeat(65) },
            { kind: 'item', itemId: 42 },
            { kind: 'item' },
            { kind: 'poke', amount: 0 },
            { kind: 'poke', amount: -1 },
            { kind: 'poke', amount: 1.5 },
            { kind: 'poke', amount: '1' },
            { kind: 'poke' },
            { kind: 'pokemon', itemId: 'oran_berry' },
            null,
        ]) {
            assert.equal(RescueThanksGiftSchema.safeParse(gift).success, false);
            assert.equal(SendRescueThanksRequestSchema.safeParse({ gift }).success, false);
            const row = { ...thanks, gift };
            assert.equal(RescueThanksSchema.safeParse(row).success, false);
            assert.equal(PendingRescueThanksResponseSchema.safeParse({ thanks: [row] }).success, false);
        }
    });
    await it('exports the shared rescue error vocabulary', () => {
        assert.deepEqual(RESCUE_ERROR_CODES, [
            'rescue-withdrawn', 'claim-expired', 'not-your-job', 'not-rescued',
            'already-thanked', 'bad-gift',
        ]);
    });
}

runTests().catch((error: unknown) => {
    console.error(error);
    process.exitCode = 1;
});
