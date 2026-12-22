import { TRADE_RULES } from './market-items.generated';
import type { TradeBand, TradeRule } from './market-items.generated';
import { pick } from './rng';

/**
 * What a bulletin-board notice pays (playtest 2026-09-12: "the dailies all
 * have the same rewards"). Two separate complaints, fixed together here:
 *
 *  1. every notice paid the flat `difficulty → {money, rp}` row, so the eight
 *     to twelve notices collapsed into five distinct offers, most of them
 *     duplicated — a board that reads as one repeated quest, not a choice;
 *  2. items were a flat 25% roll from five starter consumables, so the only
 *     thing a 5★ could hand you was the same Oran Berry a 1★ did.
 *
 * Both are now rolled per notice off the board's own seeded stream, so the
 * whole board stays reproducible — see `rollBoardReward`.
 *
 * WHY THE TUNING IS HERE AND NOT IN apps/pmd-online `balance.config.ts`:
 * this is generated CONTENT, not client behaviour. api-time re-runs
 * `generateDailyBoard` to validate a claim's RP, so the payout curve has to be
 * the one both sides read; a second copy in the app would be a preview that
 * gets the player's claim rejected. That is the same split `MARKET_CONFIG`
 * and `daily-gen`'s prize pot already document from the other side.
 */
export const BOARD_REWARD_TUNING = {
    /** Base payout for a notice at each difficulty star (doc 05 §2). */
    base: {
        1: { money: 100, rp: 10 },
        2: { money: 250, rp: 25 },
        3: { money: 500, rp: 50 },
        4: { money: 900, rp: 90 },
        5: { money: 1500, rp: 150 },
    },
    /**
     * Extra pay per floor below the first: a B5F job pays 1 + 4 × 0.12 =
     * 1.48× its B1F twin. Depth is the one difference between two notices of
     * the same star rating the player can already SEE on the row, so it is
     * what the money tracks — the jitter below is only there to break ties
     * between jobs that are genuinely equivalent.
     *
     * No cap at the deep end (`BOARD_DEEP_FLOORS_FROM_DAY`). A B98F job pays
     * 12.64× a B1F one, but takes 98 floors to reach, and pay per floor walked
     * falls as depth grows: a 5★ job is 2,220 Poké and 222 RP at B5F (44 RP a
     * floor), 12,120 and 1,212 at B60F (20 a floor), 18,960 and 1,896 at B98F
     * (19 a floor). A player's rescue reads this bonus too (pmd-online's
     * `rescueRewardRp`), so a cap here would lower those as well.
     */
    floorDepthBonus: 0.12,
    /**
     * Per-notice payout jitter (one seeded draw). Skewed slightly upward so
     * the average notice pays a touch over its base row rather than under it.
     */
    jitterSteps: [-0.15, -0.08, 0, 0.08, 0.15, 0.25],
    /** Money is rounded to this; RP stays whole points (it is audited). */
    moneyRoundTo: 10,
    /** Chance a notice carries an item at all, by difficulty. */
    itemChance: { 1: 0.35, 2: 0.45, 3: 0.55, 4: 0.7, 5: 0.85 },
    /**
     * Which price bands a notice of each difficulty may draw its item from.
     * A band repeated in a row is weighted by that repetition — a 3★ pulls
     * uncommon half the time, common and rare a quarter each.
     *
     * This is the "does not trivialise progression" line: the bands come
     * from the item's own reference price (`market-items.generated.ts`:
     * common < 100P, uncommon < 500P, rare < 2000P, unique ≥ 2000P), so a
     * trivial notice can only ever pay a trivial item, and the top of the
     * board is the only place a Joy Seed or a Max Reviver Seed appears.
     */
    itemBands: {
        1: ['common', 'common', 'common', 'uncommon'],
        2: ['common', 'common', 'uncommon'],
        3: ['common', 'uncommon', 'uncommon', 'rare'],
        4: ['uncommon', 'uncommon', 'rare', 'rare'],
        5: ['rare', 'rare', 'rare', 'unique'],
    },
} as const satisfies BoardRewardTuning;

/** Difficulty stars a notice can carry (doc 05: 1–5). */
export type BoardDifficulty = 1 | 2 | 3 | 4 | 5;

interface BoardRewardTuning {
    base: Record<BoardDifficulty, { money: number; rp: number }>;
    floorDepthBonus: number;
    jitterSteps: readonly number[];
    moneyRoundTo: number;
    itemChance: Record<BoardDifficulty, number>;
    itemBands: Record<BoardDifficulty, readonly TradeBand[]>;
}

/**
 * Categories a board notice never pays out. Furniture is an ordinary item in
 * every other respect (doc 22 §5.1) and is 80% of the eligible id space, so
 * left in it would swamp the pools and answer "rescue this Pichu" with a
 * wallpaper.
 *
 * `material` and `tool` are crafting items (pmd-online design doc 53 §9),
 * excluded for the same reason: about 35 common-band ids would swamp the
 * pools, and answer the same Pichu with a stack of sand. Today the generator
 * keeps those rows out of `TRADE_RULES` entirely (doc 53 §1.4), so this is a
 * no-op. It holds the line on the day that filter is deleted, because adding
 * ids to a pool reorders it, and the pool order is part of the determinism
 * contract between this client and api-time.
 */
const EXCLUDED_REWARD_CATEGORIES: readonly string[] = ['furniture', 'material', 'tool'];

/**
 * The reward pools, derived from the mirrored item registry rather than a
 * hand-kept list — a second list is a list that drifts.
 *
 * `vaultEligible` is reused deliberately: it already means "not
 * progression-bound" (the generated file derives it as `!megaStone &&
 * !evolutionItem && id !== 'poke_money'`), which is exactly the set a daily
 * must never hand out. `validate:market-items` keeps the mirror honest
 * against `ITEM_REGISTRY`, so these pools inherit that guard for free.
 *
 * Sorted by id: the pools are indexed by a seeded draw, so their ORDER is
 * part of the determinism contract between this client and api-time.
 */
export const BOARD_REWARD_POOLS: Readonly<Record<TradeBand, readonly string[]>> =
    buildBoardRewardPools(TRADE_RULES);

/**
 * The derivation behind `BOARD_REWARD_POOLS`, over any `TRADE_RULES`-shaped
 * table. Exported for the spec, which feeds it rows the generated file does
 * not hold yet.
 */
export function buildBoardRewardPools(
    rules: Readonly<Record<string, TradeRule>>,
): Readonly<Record<TradeBand, readonly string[]>> {
    const pools: Record<TradeBand, string[]> = {
        common: [],
        uncommon: [],
        rare: [],
        unique: [],
    };
    for (const rule of Object.values(rules)) {
        if (!rule.vaultEligible) continue;
        if (EXCLUDED_REWARD_CATEGORIES.includes(rule.category)) continue;
        pools[rule.band].push(rule.id);
    }
    for (const band of Object.keys(pools) as TradeBand[]) {
        pools[band].sort();
    }
    return Object.freeze(pools);
}

/**
 * Draws `rollBoardReward` takes off the stream, ALWAYS — the item draws
 * happen even when the chance roll said no, so retuning `itemChance` can
 * never shift what the rest of the board generates. Asserted by the spec.
 */
export const BOARD_REWARD_DRAWS = 4;

export interface BoardReward {
    money: number;
    rp: number;
    item?: string;
}

/**
 * One notice's payout. Consumes exactly `BOARD_REWARD_DRAWS` draws from the
 * board's seeded stream (never `Math.random`) so the client's offline board
 * and the server's are byte-identical.
 *
 * @param difficulty - the notice's star rating
 * @param targetFloor - the floor the objective sits on (deeper pays more)
 */
export function rollBoardReward(
    rng: () => number,
    difficulty: BoardDifficulty,
    targetFloor: number,
): BoardReward {
    const tuning = BOARD_REWARD_TUNING;
    const base = tuning.base[difficulty];

    const jitter = pick(rng, tuning.jitterSteps);
    const hasItem = rng() < tuning.itemChance[difficulty];
    const band = pick(rng, tuning.itemBands[difficulty]);
    const item = pick(rng, BOARD_REWARD_POOLS[band]);

    const depth = 1 + (Math.max(1, targetFloor) - 1) * tuning.floorDepthBonus;
    const scale = depth * (1 + jitter);
    const money =
        Math.max(1, Math.round((base.money * scale) / tuning.moneyRoundTo)) * tuning.moneyRoundTo;

    return {
        money,
        rp: Math.max(1, Math.round(base.rp * scale)),
        ...(hasItem ? { item } : {}),
    };
}
