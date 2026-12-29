import { z } from 'zod';
import type { PlayerBadge } from './home';
import type { SeededAttemptOutcome } from './seeded-attempt';
import { SEEDED_RUN_FLOORS_BY_MODE } from './seeded-gen';

/**
 * The one rewarded Weekly Trial attempt (pmd-online doc 87 §10, #7234),
 * approved by the owner on 2026-12-20 (§10.8: Q-W1 to Q-W5 as written).
 *
 * - **One a week, marked before it opens.** The player chooses "this one
 *   counts" at the gate, and the open carries `rewarded: true`
 *   (`OpenSeededAttemptRequestSchema`). A second rewarded open in the same
 *   game week is `seeded.reward-spent`; the daily refuses the field.
 * - **It pays seals by depth.** Every seal up to the deepest floor the
 *   server ACCEPTED for the attempt (a checkpoint, or the end's own floor),
 *   never a refused one. A seal is banked when its checkpoint is accepted;
 *   a faint never takes it back. Opened is spent, however it ends, and an
 *   attempt never ended pays its deepest accepted checkpoint.
 * - **Every reward is the server's.** api-time grants from this table and
 *   rolls the Trial Chest itself, into the Post Vault, as the raid claim's
 *   credit is (§10.4). The grant reads only the attempt's server record,
 *   never the bag or the save: the Weekly Trial's floor loot never comes
 *   home, rewarded or not (§10.1).
 * - **The client shows from it**: the gate, the banked-seal line in the run,
 *   the result screen, and what a practice attempt would have paid at its
 *   depth (§10.2). Both sides read `seededSealFor` and `seededRewardFor`, so
 *   neither restates a number.
 */

/** A seal: 0 is none (below B10F), 1 to 5 are seals I to V. */
export const SEEDED_SEALS = [0, 1, 2, 3, 4, 5] as const;
export type SeededSeal = (typeof SEEDED_SEALS)[number];

/** One seal of the table: where it is reached and what it adds. */
export interface SeededSealRow {
    readonly seal: Exclude<SeededSeal, 0>;
    /** The deepest accepted floor that reaches it. */
    readonly floor: number;
    /** True when the seal needs the run cleared, not only its floor reached (seal V). */
    readonly clear: boolean;
    /** Vault Poké this seal adds on top of the seals below it. */
    readonly vaultPoke: number;
    /** Trial Chest rolls this seal adds. */
    readonly chestRolls: number;
    /** The depth badge this seal earns, once per account; null for none. */
    readonly badge: PlayerBadge | null;
}

/** One row of the Trial Chest: an item the Post already lists, how many, and its weight. */
export interface SeededTrialChestRow {
    /** A vault-eligible id of `market-items.generated.ts`. */
    readonly itemId: string;
    /** How many of the item one roll of this row deposits. */
    readonly qty: number;
    /** Its weight among the chest's rows (the weights sum to 100). */
    readonly weight: number;
}

/** The shape of `SEEDED_WEEKLY_REWARD`. */
export interface SeededWeeklyRewardTable {
    /** Seals I to V, shallowest first. */
    readonly seals: readonly SeededSealRow[];
    readonly trialChest: readonly SeededTrialChestRow[];
    readonly caps: { readonly vaultPoke: number; readonly chestRolls: number; readonly eggSteps: number };
    readonly eggSteps: boolean;
    readonly veteranWeeks: number;
    readonly veteranSeal: SeededSeal;
    readonly veteranBadge: PlayerBadge;
}

/**
 * The reward table (doc 87 §10.2), the one place its numbers live. api-time
 * grants from it; pmd-online shows from it.
 *
 * | Seal | Reached | Vault Poké (running total) | Trial Chest roll | Badge |
 * |---|---|---|---|---|
 * | I | B10F | 300 (300) | | |
 * | II | B25F | +500 (800) | | `trial-explorer` |
 * | III | B50F | +700 (1,500) | one | `trial-expert` |
 * | IV | B75F | +1,000 (2,500) | | |
 * | V | B99F cleared | +1,500 (4,000) | a second | `trial-master` (and the Trial Laurel) |
 *
 * - `caps` is the most one account takes in one game week: every seal's Poké
 *   and rolls together, and the Egg's own step cap
 *   (pmd-online's `BALANCE.eggs.hatchSteps`, 250). A reviver_seed roll
 *   deposits two seeds as its one item.
 * - `eggSteps`: the rewarded attempt walks the Egg waiting in the town bag.
 *   The steps are the client's, as in every dungeon (doc 91 §2.2), so the
 *   server grants none; it only says the attempt walks one.
 * - `veteranWeeks` / `veteranSeal`: `trial-veteran` is held by an account
 *   whose rewarded attempt reached seal II in ten different game weeks (the
 *   rotation is eight presets, so every preset at least once).
 * - The card shows the highest depth badge only, plus `trial-veteran`.
 *   Badges and the Laurel are granted once per account, ever.
 */
export const SEEDED_WEEKLY_REWARD: SeededWeeklyRewardTable = {
    seals: [
        { seal: 1, floor: 10, clear: false, vaultPoke: 300, chestRolls: 0, badge: null },
        { seal: 2, floor: 25, clear: false, vaultPoke: 500, chestRolls: 0, badge: 'trial-explorer' },
        { seal: 3, floor: 50, clear: false, vaultPoke: 700, chestRolls: 1, badge: 'trial-expert' },
        { seal: 4, floor: 75, clear: false, vaultPoke: 1_000, chestRolls: 0, badge: null },
        { seal: 5, floor: SEEDED_RUN_FLOORS_BY_MODE.weekly, clear: true, vaultPoke: 1_500, chestRolls: 1, badge: 'trial-master' },
    ],
    /** The Trial Chest's weighted rows, rolled on the server at the grant. */
    trialChest: [
        { itemId: 'reviver_seed', qty: 2, weight: 30 },
        { itemId: 'max_elixir', qty: 1, weight: 25 },
        { itemId: 'joy_seed', qty: 1, weight: 15 },
        { itemId: 'all_mach_orb', qty: 1, weight: 10 },
        { itemId: 'wonder_orb', qty: 1, weight: 10 },
        { itemId: 'luminous_orb', qty: 1, weight: 8 },
        { itemId: 'golden_seed', qty: 1, weight: 2 },
    ],
    /** The most one account takes per game week. */
    caps: { vaultPoke: 4_000, chestRolls: 2, eggSteps: 250 },
    /** The rewarded attempt walks the Egg waiting in the town bag. */
    eggSteps: true,
    /** `trial-veteran`: this many different game weeks whose rewarded attempt reached `veteranSeal`. */
    veteranWeeks: 10,
    veteranSeal: 2,
    veteranBadge: 'trial-veteran',
};

/** The depth badges, shallowest first: the card shows only the deepest held. */
export const SEEDED_TRIAL_DEPTH_BADGES = ['trial-explorer', 'trial-expert', 'trial-master'] as const satisfies readonly PlayerBadge[];

/**
 * The seal a rewarded Weekly Trial attempt earns: from its deepest ACCEPTED
 * floor (0 when none was accepted) and how it ended (null for an attempt
 * never ended, settled from its deepest accepted checkpoint).
 *
 * Seals I to IV are reached by depth alone (B10F, B25F, B50F, B75F), so a
 * faint or a give-up keeps them. Seal V needs `cleared` on the weekly's last
 * floor (99); reaching B99F without the clear is seal IV.
 *
 * @throws RangeError for a floor that is not an integer from 0 to the
 *   weekly's last.
 */
export function seededSealFor(floor: number, outcome: SeededAttemptOutcome | null): SeededSeal {
    if (!Number.isInteger(floor) || floor < 0 || floor > SEEDED_RUN_FLOORS_BY_MODE.weekly) {
        throw new RangeError(`seededSealFor: floor ${floor} is not 0 to ${SEEDED_RUN_FLOORS_BY_MODE.weekly}`);
    }
    let seal: SeededSeal = 0;
    for (const row of SEEDED_WEEKLY_REWARD.seals) {
        if (floor < row.floor) break;
        if (row.clear && outcome !== 'cleared') break;
        seal = row.seal;
    }
    return seal;
}

/** What one seal pays by the table: the running totals of every seal up to it. */
export interface SeededSealReward {
    readonly seal: SeededSeal;
    /** Vault Poké for every seal up to this one. */
    readonly vaultPoke: number;
    /** Trial Chest rolls for every seal up to this one. */
    readonly chestRolls: number;
    /** The depth badges every seal up to this one earns, shallowest first (before "once per account"). */
    readonly badges: readonly PlayerBadge[];
    /** Whether the attempt walks the Egg (`SEEDED_WEEKLY_REWARD.eggSteps`). */
    readonly eggSteps: boolean;
}

/**
 * What the table pays for a seal: the running totals of every seal up to
 * it. Pure, so the client shows the same figure the server grants (and a
 * practice attempt's result what the rewarded one would have paid). The
 * chest's items and which badges are new to the account are the grant's,
 * not this table's.
 *
 * @throws RangeError for a seal outside 0 to 5.
 */
export function seededRewardFor(seal: SeededSeal): SeededSealReward {
    if (!(SEEDED_SEALS as readonly number[]).includes(seal)) {
        throw new RangeError(`seededRewardFor: seal ${String(seal)} is not 0 to 5`);
    }
    let vaultPoke = 0;
    let chestRolls = 0;
    const badges: PlayerBadge[] = [];
    for (const row of SEEDED_WEEKLY_REWARD.seals) {
        if (row.seal > seal) break;
        vaultPoke += row.vaultPoke;
        chestRolls += row.chestRolls;
        if (row.badge) badges.push(row.badge);
    }
    return { seal, vaultPoke, chestRolls, badges, eggSteps: SEEDED_WEEKLY_REWARD.eggSteps };
}

// ── wire ────────────────────────────────────────────────────────────────────

/** A seal on the wire: 0 (none) to 5 (seal V). */
export const SeededSealSchema = z.int().min(0).max(5);

/** One item the grant deposited in the Post Vault: a Trial Chest roll. */
export const SeededRewardItemSchema = z.object({
    itemId: z.string().max(64),
    qty: z.int().min(1),
});
export type SeededRewardItem = z.infer<typeof SeededRewardItemSchema>;

/**
 * The grant of one rewarded attempt, as api-time recorded it: what reached
 * the Post Vault and the card. One per account and game week, idempotent: a
 * replay answers the stored grant.
 */
export const SeededWeeklyRewardSchema = z.object({
    /** The seal reached (`seededSealFor` of the deepest accepted floor). */
    seal: SeededSealSchema,
    /**
     * Vault Poké credited: `seededRewardFor(seal).vaultPoke`, at most
     * `caps.vaultPoke`. 0, with no `items`, for an account banned or frozen
     * when the attempt was settled: the seal stands, the credit is withheld.
     */
    vaultPoke: z.int().min(0).max(SEEDED_WEEKLY_REWARD.caps.vaultPoke),
    /** The Trial Chest's rolled items, deposited in the Post Vault; one per roll, at most `caps.chestRolls`. */
    items: z.array(SeededRewardItemSchema).max(SEEDED_WEEKLY_REWARD.caps.chestRolls),
    /**
     * The badges this grant earned the account for the first time (a badge
     * is granted once per account, ever): depth badges, and `trial-veteran`
     * on the tenth week at seal II. Empty when it earned none new.
     */
    badges: z.array(z.string()).max(SEEDED_TRIAL_DEPTH_BADGES.length + 1),
    /** True: the attempt walked the Egg waiting in the town bag (steps are the client's). */
    eggSteps: z.boolean(),
});
export type SeededWeeklyReward = z.infer<typeof SeededWeeklyRewardSchema>;

// ── GET /pmd/seeded/weekly-reward ───────────────────────────────────────────

/**
 * This game week's reward, for the caller:
 *
 * - `unspent`: no rewarded attempt opened this week; the gate offers one.
 * - `in-play`: the rewarded attempt is open and not yet settled; `attemptKey`
 *   names it.
 * - `granted`: it is settled (ended, or never ended and past the week's
 *   `closesAt`); `attemptKey` and the stored `reward` say what it paid.
 *
 * A week that started again on new floors (doc 87 §12) reads the attempts
 * since, so an attempt it cut short leaves the state `unspent`. A week pays
 * once: `granted` stays `granted`, and `again` says a fresh ranked attempt is
 * still to be had, which pays nothing.
 */
export const SEEDED_WEEKLY_REWARD_STATES = ['unspent', 'in-play', 'granted'] as const;
export type SeededWeeklyRewardState = (typeof SEEDED_WEEKLY_REWARD_STATES)[number];

/** `GET /pmd/seeded/weekly-reward`: the caller's reward for the server's game week. */
export const SeededWeeklyRewardResponseSchema = z
    .object({
        /** The server's game week key (`2026-W51`). */
        weekKey: z.string().regex(/^\d{4}-W\d{2}$/),
        state: z.enum(SEEDED_WEEKLY_REWARD_STATES),
        /** The week's rewarded attempt: present when `in-play` or `granted`. */
        attemptKey: z.uuid().optional(),
        /** What it paid: present when `granted`. */
        reward: SeededWeeklyRewardSchema.optional(),
        /**
         * `true` when `granted` and the week has started again since the
         * account's last rewarded attempt: it may open another
         * (`rewarded: true`), which ranks and pays nothing. Absent otherwise.
         */
        again: z.literal(true).optional(),
    })
    .superRefine((value, ctx) => {
        const wantsKey = value.state !== 'unspent';
        const wantsReward = value.state === 'granted';
        if (wantsKey !== (value.attemptKey !== undefined)) {
            ctx.addIssue({ code: 'custom', path: ['attemptKey'], message: `attemptKey is ${wantsKey ? 'required' : 'absent'} when ${value.state}` });
        }
        if (wantsReward !== (value.reward !== undefined)) {
            ctx.addIssue({ code: 'custom', path: ['reward'], message: `reward is ${wantsReward ? 'required' : 'absent'} when ${value.state}` });
        }
    });
export type SeededWeeklyRewardResponse = z.infer<typeof SeededWeeklyRewardResponseSchema>;
