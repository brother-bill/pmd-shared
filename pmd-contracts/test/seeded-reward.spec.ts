import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import {
    PLAYER_BADGES,
    SEEDED_ATTEMPT_OUTCOMES,
    SEEDED_RUN_FLOORS_BY_MODE,
    SEEDED_SEALS,
    SEEDED_TRIAL_DEPTH_BADGES,
    SEEDED_WEEKLY_REWARD,
    SEEDED_WEEKLY_REWARD_STATES,
    SeededWeeklyRewardResponseSchema,
    SeededWeeklyRewardSchema,
    TRADE_RULES,
    pmdSchemas,
    seededRewardFor,
    seededSealFor,
    type SeededAttemptOutcome,
    type SeededSeal,
} from '../src';

/**
 * The one rewarded Weekly Trial attempt (pmd-online doc 87 §10, #7234,
 * approved by the owner 2026-12-20): the reward table, the seal and reward
 * helpers both sides read, and the grant's wire.
 */

const KEY = '123e4567-e89b-42d3-a456-426614174000'; // gitleaks:allow

/**
 * Golden vectors for `seededSealFor`: every boundary floor (each seal's
 * floor, one below and one above it, the run's ends), under each outcome and
 * under none (an attempt never ended). Written out by hand from doc 87
 * §10.2's table, never computed from `SEEDED_WEEKLY_REWARD`, so a change to
 * the table fails here.
 */
const SEAL_VECTORS: readonly { floor: number; cleared: SeededSeal; fainted: SeededSeal; gaveUp: SeededSeal; none: SeededSeal }[] = [
    { floor: 0, cleared: 0, fainted: 0, gaveUp: 0, none: 0 },
    { floor: 1, cleared: 0, fainted: 0, gaveUp: 0, none: 0 },
    { floor: 9, cleared: 0, fainted: 0, gaveUp: 0, none: 0 },
    { floor: 10, cleared: 1, fainted: 1, gaveUp: 1, none: 1 },
    { floor: 11, cleared: 1, fainted: 1, gaveUp: 1, none: 1 },
    { floor: 24, cleared: 1, fainted: 1, gaveUp: 1, none: 1 },
    { floor: 25, cleared: 2, fainted: 2, gaveUp: 2, none: 2 },
    { floor: 26, cleared: 2, fainted: 2, gaveUp: 2, none: 2 },
    { floor: 49, cleared: 2, fainted: 2, gaveUp: 2, none: 2 },
    { floor: 50, cleared: 3, fainted: 3, gaveUp: 3, none: 3 },
    { floor: 51, cleared: 3, fainted: 3, gaveUp: 3, none: 3 },
    { floor: 74, cleared: 3, fainted: 3, gaveUp: 3, none: 3 },
    { floor: 75, cleared: 4, fainted: 4, gaveUp: 4, none: 4 },
    { floor: 76, cleared: 4, fainted: 4, gaveUp: 4, none: 4 },
    { floor: 98, cleared: 4, fainted: 4, gaveUp: 4, none: 4 },
    // Seal V is the clear: reaching B99F without it is seal IV.
    { floor: 99, cleared: 5, fainted: 4, gaveUp: 4, none: 4 },
];

const OUTCOME_COLUMNS: readonly [SeededAttemptOutcome | null, 'cleared' | 'fainted' | 'gaveUp' | 'none'][] = [
    ['cleared', 'cleared'],
    ['fainted', 'fainted'],
    ['gave-up', 'gaveUp'],
    [null, 'none'],
];

void describe('SEEDED_WEEKLY_REWARD: the table doc 87 §10.2 sets', () => {
    void it('seals I to V at B10F, B25F, B50F, B75F and the weekly\'s clear', () => {
        assert.deepEqual(
            SEEDED_WEEKLY_REWARD.seals.map((row) => [row.seal, row.floor, row.clear]),
            [
                [1, 10, false],
                [2, 25, false],
                [3, 50, false],
                [4, 75, false],
                [5, 99, true],
            ],
        );
        assert.equal(SEEDED_WEEKLY_REWARD.seals.at(-1)?.floor, SEEDED_RUN_FLOORS_BY_MODE.weekly);
    });

    void it('pays 300, 500, 700, 1,000 and 1,500 vault Poké, and a chest roll at seals III and V', () => {
        assert.deepEqual(
            SEEDED_WEEKLY_REWARD.seals.map((row) => row.vaultPoke),
            [300, 500, 700, 1_000, 1_500],
        );
        assert.deepEqual(
            SEEDED_WEEKLY_REWARD.seals.map((row) => row.chestRolls),
            [0, 0, 1, 0, 1],
        );
    });

    void it('earns trial-explorer at II, trial-expert at III and trial-master at V', () => {
        assert.deepEqual(
            SEEDED_WEEKLY_REWARD.seals.map((row) => row.badge),
            [null, 'trial-explorer', 'trial-expert', null, 'trial-master'],
        );
        assert.deepEqual([...SEEDED_TRIAL_DEPTH_BADGES], ['trial-explorer', 'trial-expert', 'trial-master']);
    });

    void it('caps a week at every seal together: 4,000 vault Poké, two chest rolls, the Egg\'s 250 steps', () => {
        assert.deepEqual(SEEDED_WEEKLY_REWARD.caps, { vaultPoke: 4_000, chestRolls: 2, eggSteps: 250 });
        assert.equal(SEEDED_WEEKLY_REWARD.seals.reduce((sum, row) => sum + row.vaultPoke, 0), SEEDED_WEEKLY_REWARD.caps.vaultPoke);
        assert.equal(SEEDED_WEEKLY_REWARD.seals.reduce((sum, row) => sum + row.chestRolls, 0), SEEDED_WEEKLY_REWARD.caps.chestRolls);
    });

    void it('walks the Egg, and makes a veteran of ten weeks at seal II', () => {
        assert.equal(SEEDED_WEEKLY_REWARD.eggSteps, true);
        assert.equal(SEEDED_WEEKLY_REWARD.veteranWeeks, 10);
        assert.equal(SEEDED_WEEKLY_REWARD.veteranSeal, 2);
        assert.equal(SEEDED_WEEKLY_REWARD.veteranBadge, 'trial-veteran');
    });

    void it('every badge it grants is one a client shows', () => {
        const granted = [...SEEDED_TRIAL_DEPTH_BADGES, SEEDED_WEEKLY_REWARD.veteranBadge];
        for (const badge of granted) assert.ok((PLAYER_BADGES as readonly string[]).includes(badge), badge);
    });
});

void describe('SEEDED_WEEKLY_REWARD: the Trial Chest', () => {
    void it('rolls the rows doc 87 §10.2 lists, at its weights', () => {
        assert.deepEqual(
            SEEDED_WEEKLY_REWARD.trialChest.map((row) => [row.itemId, row.qty, row.weight]),
            [
                ['reviver_seed', 2, 30],
                ['max_elixir', 1, 25],
                ['joy_seed', 1, 15],
                ['all_mach_orb', 1, 10],
                ['wonder_orb', 1, 10],
                ['luminous_orb', 1, 8],
                ['golden_seed', 1, 2],
            ],
        );
    });

    void it('weighs 100 in all, so a weight is a percentage', () => {
        assert.equal(SEEDED_WEEKLY_REWARD.trialChest.reduce((sum, row) => sum + row.weight, 0), 100);
    });

    void it('holds only items the Post lists and the vault takes, each once', () => {
        const ids = SEEDED_WEEKLY_REWARD.trialChest.map((row) => row.itemId);
        assert.equal(new Set(ids).size, ids.length);
        for (const row of SEEDED_WEEKLY_REWARD.trialChest) {
            assert.ok(Object.hasOwn(TRADE_RULES, row.itemId), row.itemId);
            assert.equal(TRADE_RULES[row.itemId].vaultEligible, true, row.itemId);
            assert.ok(Number.isInteger(row.qty) && row.qty >= 1, row.itemId);
            assert.ok(Number.isInteger(row.weight) && row.weight > 0, row.itemId);
        }
    });
});

void describe('seededSealFor', () => {
    void it('matches the golden vectors over every boundary floor and each outcome', () => {
        for (const vector of SEAL_VECTORS) {
            for (const [outcome, column] of OUTCOME_COLUMNS) {
                assert.equal(seededSealFor(vector.floor, outcome), vector[column], `floor ${vector.floor}, ${String(outcome)}`);
            }
        }
    });

    void it('covers every outcome the wire takes', () => {
        assert.deepEqual(
            OUTCOME_COLUMNS.map(([outcome]) => outcome).filter((outcome) => outcome !== null),
            [...SEEDED_ATTEMPT_OUTCOMES],
        );
    });

    void it('never falls as the floor deepens, under any outcome', () => {
        for (const [outcome] of OUTCOME_COLUMNS) {
            let previous = 0;
            for (let floor = 0; floor <= SEEDED_RUN_FLOORS_BY_MODE.weekly; floor++) {
                const seal = seededSealFor(floor, outcome);
                assert.ok(seal >= previous, `floor ${floor}, ${String(outcome)}`);
                previous = seal;
            }
        }
    });

    void it('gives seal V only for a clear of B99F', () => {
        for (let floor = 0; floor < SEEDED_RUN_FLOORS_BY_MODE.weekly; floor++) {
            assert.ok(seededSealFor(floor, 'cleared') < 5, String(floor));
        }
        assert.equal(seededSealFor(99, 'cleared'), 5);
    });

    void it('refuses a floor outside 0 to 99', () => {
        for (const floor of [-1, 100, 10.5, Number.NaN, Number.POSITIVE_INFINITY]) {
            assert.throws(() => seededSealFor(floor, 'fainted'), RangeError, String(floor));
        }
    });
});

void describe('seededRewardFor', () => {
    void it('pays the running totals of every seal up to it', () => {
        assert.deepEqual(
            SEEDED_SEALS.map((seal) => {
                const reward = seededRewardFor(seal);
                return [reward.seal, reward.vaultPoke, reward.chestRolls, [...reward.badges]];
            }),
            [
                [0, 0, 0, []],
                [1, 300, 0, []],
                [2, 800, 0, ['trial-explorer']],
                [3, 1_500, 1, ['trial-explorer', 'trial-expert']],
                [4, 2_500, 1, ['trial-explorer', 'trial-expert']],
                [5, 4_000, 2, ['trial-explorer', 'trial-expert', 'trial-master']],
            ],
        );
    });

    void it('walks the Egg at every seal, none included', () => {
        for (const seal of SEEDED_SEALS) assert.equal(seededRewardFor(seal).eggSteps, true, String(seal));
    });

    void it('never pays past the week\'s caps', () => {
        const top = seededRewardFor(5);
        assert.equal(top.vaultPoke, SEEDED_WEEKLY_REWARD.caps.vaultPoke);
        assert.equal(top.chestRolls, SEEDED_WEEKLY_REWARD.caps.chestRolls);
    });

    void it('refuses a seal outside 0 to 5', () => {
        for (const seal of [-1, 6, 2.5]) assert.throws(() => seededRewardFor(seal as SeededSeal), RangeError, String(seal));
    });
});

void describe('the grant\'s wire', () => {
    const reward = {
        seal: 3,
        vaultPoke: 1_500,
        items: [{ itemId: 'reviver_seed', qty: 2 }],
        badges: ['trial-expert'],
        eggSteps: true,
    };

    void it('parses a grant', () => {
        assert.deepEqual(SeededWeeklyRewardSchema.parse(reward), reward);
        assert.deepEqual(SeededWeeklyRewardSchema.parse({ ...reward, seal: 0, vaultPoke: 0, items: [], badges: [] }).items, []);
    });

    void it('refuses a seal, Poké or chest beyond the table', () => {
        for (const bad of [
            { ...reward, seal: 6 },
            { ...reward, seal: -1 },
            { ...reward, vaultPoke: SEEDED_WEEKLY_REWARD.caps.vaultPoke + 1 },
            { ...reward, items: [reward.items[0], reward.items[0], reward.items[0]] },
            { ...reward, items: [{ itemId: 'reviver_seed', qty: 0 }] },
        ]) {
            assert.equal(SeededWeeklyRewardSchema.safeParse(bad).success, false, JSON.stringify(bad));
        }
    });

    void it('says where the week stands: unspent, in play, or granted', () => {
        assert.deepEqual([...SEEDED_WEEKLY_REWARD_STATES], ['unspent', 'in-play', 'granted']);
        const unspent = { weekKey: '2026-W52', state: 'unspent' };
        const inPlay = { weekKey: '2026-W52', state: 'in-play', attemptKey: KEY };
        const granted = { weekKey: '2026-W52', state: 'granted', attemptKey: KEY, reward };
        for (const ok of [unspent, inPlay, granted]) {
            assert.deepEqual(SeededWeeklyRewardResponseSchema.parse(ok), ok);
        }
    });

    void it('says a paid week has a fresh ranked attempt after a restart (doc 87 §12)', () => {
        const paid = { weekKey: '2026-W53', state: 'granted', attemptKey: KEY, reward, again: true };
        assert.deepEqual(SeededWeeklyRewardResponseSchema.parse(paid), paid);
        assert.equal(SeededWeeklyRewardResponseSchema.safeParse({ ...paid, again: false }).success, false, 'absent, never false');
    });

    void it('holds the attempt key and the reward to the state', () => {
        for (const bad of [
            { weekKey: '2026-W52', state: 'unspent', attemptKey: KEY },
            { weekKey: '2026-W52', state: 'unspent', reward },
            { weekKey: '2026-W52', state: 'in-play' },
            { weekKey: '2026-W52', state: 'in-play', attemptKey: KEY, reward },
            { weekKey: '2026-W52', state: 'granted', attemptKey: KEY },
            { weekKey: '2026-W52', state: 'granted', reward },
            { weekKey: '2026-12-20', state: 'unspent' },
            { weekKey: '2026-W52', state: 'spent' },
        ]) {
            assert.equal(SeededWeeklyRewardResponseSchema.safeParse(bad).success, false, JSON.stringify(bad));
        }
    });

    void it('are components of the document', () => {
        assert.equal(pmdSchemas.PmdSeededWeeklyReward, SeededWeeklyRewardSchema);
        assert.equal(pmdSchemas.PmdSeededWeeklyRewardResponse, SeededWeeklyRewardResponseSchema);
    });
});
