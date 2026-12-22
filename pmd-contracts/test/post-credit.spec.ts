import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import {
    CompleteBoardMissionResponseSchema,
    MintResponseSchema,
    POST_CREDIT_REASONS,
    PostCreditSchema,
    RAID_ERRORS,
    RescueJobSchema,
    isPostCreditReason,
    pmdRegister,
} from '../src';

/**
 * What a claim paid into the Post Vault, and why it paid nothing (pmd-online
 * doc 100 §6): one optional field on the board, rescue and raid answers.
 */

const answers = {
    board: {
        schema: CompleteBoardMissionResponseSchema,
        before: CompleteBoardMissionResponseSchema.omit({ postCredit: true }),
        answer: { rpAwarded: 20, moneyAwarded: 400, alreadyCompleted: false },
    },
    rescue: {
        schema: RescueJobSchema,
        before: RescueJobSchema.omit({ postCredit: true }),
        answer: {
            id: 7,
            dungeonId: 'tiny-woods',
            dungeonIndex: 1,
            floor: 2,
            seed: 'seed',
            teamName: 'Lampkeepers',
            leaderSpecies: 'charmander',
            status: 'rescued',
            rewardWon: true,
            createdAt: '2026-12-22T12:00:00.000Z',
        },
    },
    raid: {
        schema: MintResponseSchema,
        before: MintResponseSchema.omit({ postCredit: true }),
        answer: {
            pokemon: {
                id: '6cc67019-fc4d-4e88-a080-1fc395a1a1f1',
                holder: 'roster',
                species: 'Lugia',
                dexNo: 249,
                shiny: true,
                gender: null,
                origin: 'raid',
                status: 'active',
                mirror: null,
                mirrorHash: null,
                releasedAt: null,
                createdAt: '2026-12-22T12:00:00.000Z',
            },
            alreadyMinted: false,
        },
    },
};

void describe('postCredit on the paid claims', () => {
    for (const [name, { schema, before, answer }] of Object.entries(answers)) {
        void it(`${name}: an answer without it still parses, unchanged`, () => {
            const parsed = schema.parse(answer);
            assert.deepEqual(parsed, answer);
            assert.equal('postCredit' in parsed, false);
        });

        void it(`${name}: carries what was paid, or why nothing was`, () => {
            for (const postCredit of [
                { paid: 750, reason: null },
                { paid: 0, reason: 'no-run' },
                { paid: 0, reason: null },
            ]) {
                assert.deepEqual(schema.parse({ ...answer, postCredit }), { ...answer, postCredit });
            }
        });

        void it(`${name}: a client from before it drops the field, never the answer`, () => {
            assert.deepEqual(before.parse({ ...answer, postCredit: { paid: 750, reason: null } }), answer);
        });
    }

    void it('a reason added later parses, and a client has no words for it', () => {
        assert.deepEqual(PostCreditSchema.parse({ paid: 0, reason: 'some-later-reason' }), {
            paid: 0,
            reason: 'some-later-reason',
        });
        assert.equal(isPostCreditReason('some-later-reason'), false);
    });

    void it('every listed reason is a well-formed wire id', () => {
        assert.deepEqual([...POST_CREDIT_REASONS], ['no-run', 'daily-cap', 'pair-cap', 'reward-taken']);
        for (const reason of POST_CREDIT_REASONS) {
            assert.equal(isPostCreditReason(reason), true, reason);
            assert.equal(PostCreditSchema.safeParse({ paid: 0, reason }).success, true, reason);
        }
    });

    void it('refuses a negative or fractional amount, and a reason that is prose', () => {
        for (const bad of [
            { paid: -1, reason: null },
            { paid: 1.5, reason: null },
            { paid: 0 },
            { paid: 0, reason: 'No run found' },
            { paid: 0, reason: '' },
        ]) {
            assert.equal(PostCreditSchema.safeParse(bad).success, false, JSON.stringify(bad));
        }
    });
});

void describe('the raid claim with no run', () => {
    void it('is a documented 409 of its own', () => {
        assert.deepEqual(RAID_ERRORS, { noRun: 'raid.no-run' });
        assert.match(pmdRegister.pmdClaimRaid.responses[409].description, /`raid\.no-run`/);
    });
});
