import assert from 'node:assert/strict';
import { it } from 'node:test';
import {
    RESCUE_ERROR_CODES,
    PmdStorageEntrySchema,
    PendingRescueThanksResponseSchema,
    MISSION_MAX_TARGET_FLOOR,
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
    await it('retains pending collapse receipts on empty and credited storage rows', () => {
        for (const qty of [0, 2]) {
            const row = { itemId: 'oran_berry', qty, lockedQty: 0,
                collapseReceipts: { 'frozen-instance-a': true, 'frozen-instance-b': false } };
            assert.deepEqual(PmdStorageEntrySchema.parse(row), row);
        }
        const legacy = { itemId: 'oran_berry', qty: 0 };
        assert.deepEqual(PmdStorageEntrySchema.parse(legacy), legacy);
        assert.deepEqual(PmdStorageEntrySchema.parse({ ...legacy, collapseReceipts: {} }),
            { ...legacy, collapseReceipts: {} });
        for (const collapseReceipts of [null, [], true, 'receipt', { run: 1 }, { run: 'true' }]) {
            assert.equal(PmdStorageEntrySchema.safeParse({ ...legacy, collapseReceipts }).success, false);
        }
    });
    await it('keeps older jobs and posting-time rewards valid', () => {
        assert.deepEqual(PostRescueRequestSchema.parse(post), post);
        assert.deepEqual(RescueJobSchema.parse(job), job);
        assert.deepEqual(RescueJobsListResponseSchema.parse({ jobs: [job] }), { jobs: [job] });
        const { rewardItemId: _rewardItemId, ...withoutReward } = post;
        assert.deepEqual(PostRescueRequestSchema.parse(withoutReward), withoutReward);
        assert.equal(RescueJobSchema.safeParse({ ...job, rewardItemId: null }).success, true);
    });
    await it('takes a post from any floor a mission can target, and nothing deeper (#7017)', () => {
        for (const floor of [1, 6, 7, 23, MISSION_MAX_TARGET_FLOOR])
            assert.equal(PostRescueRequestSchema.parse({ ...post, floor }).floor, floor);
        for (const floor of [0, MISSION_MAX_TARGET_FLOOR + 1, 2.5])
            assert.equal(PostRescueRequestSchema.safeParse({ ...post, floor }).success, false);
    });
    await it('carries the friends-only flag on a post and a job, optional for older clients and servers', () => {
        for (const friendsOnly of [true, false]) {
            assert.deepEqual(PostRescueRequestSchema.parse({ ...post, friendsOnly }), { ...post, friendsOnly });
            assert.deepEqual(RescueJobSchema.parse({ ...job, friendsOnly }), { ...job, friendsOnly });
        }
        assert.equal('friendsOnly' in PostRescueRequestSchema.parse(post), false);
        assert.equal(PostRescueRequestSchema.safeParse({ ...post, friendsOnly: 'yes' }).success, false);
        assert.equal(RescueJobSchema.safeParse({ ...job, friendsOnly: null }).success, false);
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
    await it('parses the set-out and release times, and older rows without them', () => {
        for (const value of [undefined, null, '2026-10-14T12:30:00Z']) {
            const row = { ...job, status: 'claimed', startedAt: value, releasableAt: value };
            assert.deepEqual(RescueJobSchema.parse(row), row);
            assert.deepEqual(RescueJobsListResponseSchema.parse({ jobs: [row] }), { jobs: [row] });
        }
        const started = {
            ...job, status: 'claimed', claimedAt: job.createdAt, startedAt: '2026-10-14T12:10:00Z',
            claimExpiresAt: '2026-10-14T18:00:00Z', releasableAt: '2026-10-14T13:10:00Z', postedByMe: true,
        };
        assert.deepEqual(RescueJobSchema.parse(started), started);
        const legacy = RescueJobSchema.parse(job);
        assert.equal(Object.hasOwn(legacy, 'startedAt'), false);
        assert.equal(Object.hasOwn(legacy, 'releasableAt'), false);
        for (const field of ['startedAt', 'releasableAt']) {
            for (const bad of [42, true, {}]) {
                assert.equal(RescueJobSchema.safeParse({ ...job, [field]: bad }).success, false);
            }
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
    await it('parses a shared SOS from an old server (no shared fields) and a new one (every field)', () => {
        const sharedFields = ['rewardClaimed', 'rewardWon', 'rpWon', 'rescuedAt', 'closesAt', 'rescuersOnTheWay'];
        const old = RescueJobSchema.parse({ ...job, status: 'rescued', rewardItemId: 'oran_berry' });
        for (const field of sharedFields) assert.equal(Object.hasOwn(old, field), false, field);
        assert.deepEqual(RescueJobsListResponseSchema.parse({ jobs: [job] }), { jobs: [job] });

        const posterRow = {
            ...job, status: 'rescued', postedByMe: true, claimedByName: 'Brave Charizard #4821',
            rewardClaimed: true, rewardWon: true, rescuedAt: '2026-10-14T13:00:00Z',
            closesAt: '2026-10-15T13:00:00Z', rescuersOnTheWay: 2,
        };
        assert.deepEqual(RescueJobSchema.parse(posterRow), posterRow);
        const losingCompletion = {
            ...job, status: 'rescued', postedByMe: false, rewardItemId: null,
            rewardClaimed: true, rewardWon: false, rescuedAt: '2026-10-14T13:00:00Z', closesAt: null,
        };
        assert.deepEqual(RescueJobSchema.parse(losingCompletion), losingCompletion);
        // #6390: a completion past the pair caps earns no rescue points.
        const pairCapped = { ...losingCompletion, rewardWon: true, rpWon: false };
        assert.deepEqual(RescueJobSchema.parse(pairCapped), pairCapped);
        const boardRow = { ...job, rewardClaimed: false, rescuedAt: null, closesAt: '2026-10-15T12:00:00Z' };
        assert.deepEqual(RescueJobsListResponseSchema.parse({ jobs: [boardRow] }), { jobs: [boardRow] });
        // A board row counts other rescuers' live claims, and nothing names them.
        const boardRowWithRescuers = { ...job, rewardClaimed: false, rescuersOnTheWay: 3 };
        assert.equal(Object.hasOwn(boardRowWithRescuers, 'postedByMe'), false);
        assert.deepEqual(RescueJobSchema.parse(boardRowWithRescuers), boardRowWithRescuers);
        assert.deepEqual(RescueJobsListResponseSchema.parse({ jobs: [boardRowWithRescuers] }),
            { jobs: [boardRowWithRescuers] });

        // A board row says whether a guildmate posted it; an older server's row does not.
        assert.equal(Object.hasOwn(RescueJobSchema.parse(boardRow), 'fromGuildmate'), false);
        for (const fromGuildmate of [true, false]) {
            const row = { ...boardRow, fromGuildmate };
            assert.deepEqual(RescueJobsListResponseSchema.parse({ jobs: [row] }), { jobs: [row] });
        }

        for (const [field, bad] of [
            ['fromGuildmate', null], ['fromGuildmate', 'true'], ['fromGuildmate', 1],
            ['rewardClaimed', null], ['rewardClaimed', 'true'], ['rewardWon', null], ['rewardWon', 1], ['rpWon', null], ['rpWon', 'false'],
            ['rescuedAt', 42], ['closesAt', true], ['rescuersOnTheWay', -1], ['rescuersOnTheWay', 1.5],
            ['rescuersOnTheWay', null], ['rescuersOnTheWay', '2'],
        ] as const) {
            assert.equal(RescueJobSchema.safeParse({ ...job, [field]: bad }).success, false, `${field}: ${String(bad)}`);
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
            'already-thanked', 'bad-gift', 'release-too-soon', 'claim-barred',
        ]);
    });
}

runTests().catch((error: unknown) => {
    console.error(error);
    process.exitCode = 1;
});
