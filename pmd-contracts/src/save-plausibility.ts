import { z } from 'zod';
import { ACQUISITION_CATALOG } from './acquisition-catalog.generated';
import { boardMaxTargetFloor } from './board-gen';
import { BOARD_REWARD_TUNING } from './board-rewards';
import { isGiftItem } from './gift-catalog.generated';
import {
    describeLegalGate,
    guardianSourcesOf,
    isLegalLegendary,
    isLegalMove,
    legalGateOpen,
    legalitySnapshot,
    type GuardianSource,
    type LegalitySnapshot,
} from './legality';
import { LEGALITY_TABLE, legalLearnset } from './legality-table.generated';
import { MARKET_CONFIG } from './market';
import { tradeRuleFor } from './market-items.generated';
import { RAID_SCHEDULE } from './raid-gen';
import type { PmdSaveBlob } from './save-schema';
import { saveProgressSummary } from './save-progress';
import type { SaveBaseFigures } from './save-signature';
import { saveSlotOf } from './save-slots';
import { SEEDED_WEEKLY_REWARD } from './seeded-reward';
import { findSpecies } from './species-catalog';
import { pmdXpForLevel } from './transfer';
import { UNLOCK_LEDGER_CONFIG } from './unlock-ledger';

/**
 * Plausibility of an unsigned save against its verified base (parent #5690).
 *
 * A save file that is not signed (or was edited since it was) still names the
 * verified state it grew from: its lineage stamp (`verifiedBase`,
 * save-signature.ts) carries that state's figures, and the server may still
 * hold that state's blob. `checkSavePlausibility` reads the file against that
 * base and says what looks implausible about it, so a reviewer deciding
 * whether to accept an import has a list to read instead of a whole save.
 *
 * FLAGS ONLY: nothing here refuses anything. Every check has an honest
 * explanation it cannot rule out (a release shrinks the roster, a market
 * sale lands a lump of Poké, an admin override names an off-schedule raid
 * boss), so each flag says what it saw and a person decides.
 *
 * What the blob does NOT hold shapes the checks: no playtime, no IVs, no
 * stats. So rates are bounded by REAL time, `base.savedAt` to `file.savedAt`,
 * and per-Pokémon checks are about what the blob does carry (level, EXP,
 * vitamins, moves, species, origin, coat).
 *
 * Pure and browser-safe: no clock (`now` is an argument), no IO, no Node.
 */

// ── the closed set of flags ────────────────────────────────────────────────

/**
 * Every flag `checkSavePlausibility` can raise. Closed: a reader switches on
 * these, and a new check adds a code here.
 *
 * Needs a base (skipped when `base` is null):
 * - `roster-shrank`, `cleared-dungeons-shrank`, `story-beats-shrank`,
 *   `rank-points-shrank`: a figure below the base's.
 * - `pokemon-missing`: a base Pokémon not in the file (needs `base.blob`).
 * - `money-rate`, `bank-rate`, `xp-rate`: growth past `SAVE_PLAUSIBILITY_RATES`
 *   for the real time between the two saves.
 * - `saved-before-base`: the file is stamped before the save it grew from.
 * - `base-slot-mismatch`: the file is another slot than its base.
 *
 * Need no base:
 * - `level-xp-mismatch`: a level its EXP does not give (`pmdXpForLevel`).
 * - `vitamin-over-cap`: a `statBoosts` value past `SAVE_PLAUSIBILITY_VITAMIN_CAP`.
 * - `move-not-learnable`, `unknown-move`: against the legality table's
 *   learnsets (legality-table.generated.ts), every species'.
 * - `unknown-species`, `unknown-item`.
 * - `wild-not-obtainable`: a wild recruit no dungeon's pool spawns.
 * - `shiny-origin`, `legendary-origin`, `raid-not-scheduled`: a coat or a
 *   species its origin cannot produce.
 * - `boss-no-source`: a boss recruit no guardian, Pit trial or mini boss is.
 * - `not-yet-obtainable`: a boss or raid recruit the save's story progress
 *   has not opened a source for (its guardian's dungeon uncleared, the Pit
 *   or the raid not open).
 * - `shiny-not-yet`: a shiny pond catch before the save's pond opens.
 * - `saved-in-future`, `cleared-after-save`, `recruited-after-save`.
 */
export const SAVE_PLAUSIBILITY_CODES = [
    'roster-shrank',
    'pokemon-missing',
    'cleared-dungeons-shrank',
    'story-beats-shrank',
    'rank-points-shrank',
    'money-rate',
    'bank-rate',
    'xp-rate',
    'level-xp-mismatch',
    'vitamin-over-cap',
    'move-not-learnable',
    'unknown-move',
    'unknown-species',
    'unknown-item',
    'wild-not-obtainable',
    'shiny-origin',
    'legendary-origin',
    'raid-not-scheduled',
    'boss-no-source',
    'not-yet-obtainable',
    'shiny-not-yet',
    'saved-before-base',
    'saved-in-future',
    'cleared-after-save',
    'recruited-after-save',
    'base-slot-mismatch',
] as const;
export const SavePlausibilityCodeSchema = z.enum(SAVE_PLAUSIBILITY_CODES);
export type SavePlausibilityCode = (typeof SAVE_PLAUSIBILITY_CODES)[number];

const FigureSchema = z.union([z.string(), z.number()]).nullable();

/**
 * One flag:
 * - `code`: what kind (`SAVE_PLAUSIBILITY_CODES`).
 * - `field`: where in the file, as a path (`roster.3.level`, `profile.money`).
 * - `base`, `file`: the value on each side; null when a side has none (no
 *   base for a per-Pokémon check, a Pokémon missing from the file).
 * - `limit`: the bound crossed, when there is one (a rate's allowance, the
 *   vitamin cap, the level the EXP gives).
 * - `note`: one English sentence for the reviewer, with the honest
 *   explanation the check cannot rule out when there is one.
 */
export const SavePlausibilityFlagSchema = z.object({
    code: SavePlausibilityCodeSchema,
    field: z.string(),
    base: FigureSchema,
    file: FigureSchema,
    limit: z.union([z.string(), z.number()]).optional(),
    note: z.string(),
});
export type SavePlausibilityFlag = z.infer<typeof SavePlausibilityFlagSchema>;

/**
 * The verified state a file is read against: the lineage stamp's `figures`,
 * `savedAt` and `slot`, plus that state's blob when the server still holds
 * it (it unlocks the per-Pokémon comparisons).
 */
export interface SavePlausibilityBase {
    readonly figures: SaveBaseFigures;
    readonly savedAt: string;
    readonly slot: number;
    readonly blob?: PmdSaveBlob | null;
}

export interface SavePlausibilityInput {
    readonly file: PmdSaveBlob;
    readonly base: SavePlausibilityBase | null;
    /**
     * Poké the server knows it handed this save since the base (a money
     * gift, a vault withdrawal). It is not play's income, so the money and
     * bank gains are judged without it. Each Poké counts once: the wallet
     * uses what it needs, and the bank gets the rest. Absent, or not a
     * positive number, is none.
     */
    readonly handedOverPoke?: number;
    /** The reader's clock (the server's); the file's own stamps are not trusted for it. */
    readonly now: Date;
}

// ── the numbers, and where each comes from ─────────────────────────────────

/**
 * WHY THESE ARE COPIES: the numbers live in apps/pmd-online (mostly
 * `src/app/shared/config/balance.config.ts`), which this library cannot
 * import (no cross-app imports, and the server must not carry the client's
 * 8k-line tuning file). Each is copied with the name it has there, read on
 * 2026-12-12 at pmd-online `611178ea3`. They size flags, not refusals, so a
 * drift makes a flag noisier or quieter, never refuses a save; re-read them
 * when the economy or the EXP curve is retuned.
 */
const GAME_COPY = {
    /** `BALANCE.clearMoneyPerDL`: victory money per dungeon level, paid on every clear. */
    clearMoneyPerDL: 25,
    /**
     * `BALANCE.bossStoryRewardBase`, `…Exponent`, `…RoundTo`: a boss's story
     * reward, `base · DL^exponent` rounded, paid once per save per boss.
     */
    bossStoryReward: { base: 100, exponent: 0.9, roundTo: 10 },
    /** `BALANCE.moneyPilePerDL`: a Poké pile's centre, per dungeon level. */
    moneyPilePerDL: 6,
    /** `BALANCE.moneyPileDepthBonus`: extra pile value per floor below B1F. */
    moneyPileDepthBonus: 0.003,
    /** `BALANCE.moneyPileVariance`: ± on a pile roll; the top roll is 1 + this. */
    moneyPileVariance: 0.4,
    /** `BALANCE.moneyPileChance`: share of floor item spawns that are Poké piles. */
    moneyPileChance: 0.22,
    /** `BALANCE.floorItemDensityByDL`, its last row: the most items a floor spawns (DL ≤ 100). */
    maxFloorItemDensity: 5,
    /**
     * The deepest dungeon level: `floorItemDensityByDL`'s last `maxDL`, and
     * `MAX_LEVEL`, which caps the Pit's (`pitDungeonLevel`), every regular
     * floor's enemies (`enemyLevelForFloor`) and every boss (`bossLevel`).
     */
    maxDungeonLevel: 100,
    /**
     * The deepest floor the pile depth bonus is quoted for (the
     * `moneyPileDepthBonus` comment: "the 98th floor of the last dungeon pays
     * 1.29× its first").
     */
    deepestFloor: 98,
    /**
     * The game's documented pace: the `dungeonMoneyWarnThreshold` comment's
     * mid-game run, "a DL 12 dungeon of eight floors … a run of 20 minutes",
     * so 24 floors an hour and a clear every eight floors.
     */
    documentedFloorsPerHour: 24,
    floorsPerRun: 8,
    /** `BOARD.maxAcceptedMissions` (balance.config.ts): notices a team carries at once. */
    maxAcceptedMissions: 8,
    /**
     * `BALANCE.casino` (read 2026-12-22 at pmd-online `1fb500b78`): the
     * highest stake, the hands one split makes, what doubling down multiplies
     * a hand's stake by, and what a won hand returns, its stake included.
     */
    casino: { maxBet: 50_000, maxHands: 2, doubleMultiplier: 2, winReturn: 2 },
    /** `BALANCE.goldenSeedLevels`: levels a Golden Seed gives at once. */
    goldenSeedLevels: 5,
    /**
     * `BALANCE.kecleonStats`: Kecleon's stat block, "330 HP and 255 in every
     * combat stat" (the EoS stats FAQ it cites). The strongest stat block the
     * game has; it has no speed figure.
     */
    kecleonStats: { maxHp: 330, combat: 255 },
    /**
     * The most enemies one regular floor can put in front of the team:
     * `maxEnemiesPerFloor` on arrival (`arrivalEnemyCount` caps at it), one
     * reinforcement every `reinforcementIntervalTurns` until the wind at
     * `floorTurnLimit`, one Monster House's `monsterHouseWaveSize`, and a
     * Summon Trap's `trapSummonMax` for each of its `trapSummonUses`.
     */
    killsPerFloor: { arrival: 4, reinforcementIntervalTurns: 55, floorTurnLimit: 1000, monsterHouseWave: 5, summonMax: 3, summonUses: 2 },
    /**
     * The most EoS base EXP any species pays (`EOS_BASE_EXP`, xp-engine's
     * eos-exp.generated.ts: Mewtwo's 350; `DERIVED_BASE_EXP` tops out at 144).
     */
    maxBaseExp: 350,
    /**
     * The largest share of an EoS award a run pays: `openingExpPace.scale`
     * (1, the opening's full pace; the main quest's `eosExpLadderScale` is 0.4).
     */
    maxExpLadderScale: 1,
    /**
     * EoS's total EXP at each level 1–100 (`EOS_EXP_CURVE`, eos-exp.generated.ts),
     * which `eosExpToGame` converts an award through.
     */
    eosExpCurve: [
        0, 8, 22, 38, 83, 182, 283, 530, 1066, 1604, 2447, 4517, 6591, 10276, 13964, 18099, 22239, 26837, 31438, 36042,
        40681, 46055, 51434, 56818, 63675, 71983, 81006, 90807, 101344, 112613, 124618, 137358, 152312, 168000, 184422,
        201580, 219471, 238097, 257457, 277552, 298382, 319946, 342244, 366012, 391248, 417953, 446128, 475771, 506883,
        539464, 573514, 609033, 645765, 682503, 719189, 755875, 792568, 829268, 865976, 902718, 939492, 976274, 1013064,
        1049861, 1086665, 1123477, 1160296, 1197122, 1233955, 1270796, 1307645, 1344500, 1381363, 1418233, 1455111,
        1491995, 1528888, 1565788, 1602694, 1639609, 1676531, 1713459, 1750395, 1787339, 1824291, 1861249, 1898214,
        1935188, 1972168, 2009155, 2046151, 2083153, 2120163, 2157180, 2194205, 2231236, 2268275, 2305322, 2342376,
        2379480,
    ] as readonly number[],
} as const;

/**
 * How many times the game's documented pace (`documentedFloorsPerHour`) a
 * player may honestly play at. The game states a typical pace, not a fastest
 * one, so this is the owner's (2026-12-12): a floor can clear in 30 seconds
 * or less (spawn by the stairs, or find them in the next room), so 30 s a
 * floor sustained is the honest ceiling, 120 floors an hour, 5× the
 * documented pace; rounded loose to 6× (25 s a floor, 144 an hour), as the
 * rate flags are only meant to catch absurd saves.
 */
const PACE_MULTIPLE = 6;
const FLOORS_PER_HOUR = GAME_COPY.documentedFloorsPerHour * PACE_MULTIPLE;

/** The best notice the board can post: 5★ base × the top jitter × the deepest target floor's bonus. */
function maxNoticeMoney(): number {
    const tuning = BOARD_REWARD_TUNING;
    const topJitter = Math.max(...tuning.jitterSteps);
    // `rollBoardReward`'s depth: 1 + (floor − 1) × bonus, at the deepest floor a 5★ notice reaches.
    const depth = 1 + (boardMaxTargetFloor(5) - 1) * tuning.floorDepthBonus;
    const raw = tuning.base[5].money * depth * (1 + topJitter);
    return Math.ceil(raw / tuning.moneyRoundTo) * tuning.moneyRoundTo;
}

/**
 * The most one casino round can add to the wallet: blackjack at the highest
 * stake, split, both hands doubled and both won. More than a natural's 2.5×
 * or a coin toss at the same stake.
 */
function maxCasinoWin(): number {
    const { maxBet, maxHands, doubleMultiplier, winReturn } = GAME_COPY.casino;
    return maxBet * maxHands * doubleMultiplier * (winReturn - 1);
}

/** pmd-online's `bossStoryRewardMoney` at the deepest dungeon level. */
function maxBossStoryReward(): number {
    const { base, exponent, roundTo } = GAME_COPY.bossStoryReward;
    return Math.round((base * GAME_COPY.maxDungeonLevel ** exponent) / roundTo) * roundTo;
}

/**
 * Dungeon money an hour: `FLOORS_PER_HOUR` floors at the deepest dungeon
 * level, the densest floors, every pile at its top roll and the deepest
 * floor's bonus, and a clear (with its boss's story reward) every
 * `floorsPerRun` floors.
 */
function dungeonMoneyPerHour(): number {
    const g = GAME_COPY;
    const pile = g.moneyPilePerDL * g.maxDungeonLevel
        * (1 + g.moneyPileDepthBonus * (g.deepestFloor - 1))
        * (1 + g.moneyPileVariance);
    const piles = FLOORS_PER_HOUR * g.maxFloorItemDensity * g.moneyPileChance * pile;
    const clears = (FLOORS_PER_HOUR / g.floorsPerRun) * (g.clearMoneyPerDL * g.maxDungeonLevel + maxBossStoryReward());
    return Math.ceil(piles + clears);
}

/** The team a dungeon pays EXP to: `partySlot` 0 to 2 (save-schema.ts), every member the whole award. */
const TEAM_SIZE = 3;
/** pmd-online's `MAX_LEVEL`, and the save schema's `level` bound. */
const MAX_LEVEL = 100;

/** `GAME_COPY.killsPerFloor`, added up. */
function maxKillsPerFloor(): number {
    const k = GAME_COPY.killsPerFloor;
    const reinforcements = Math.floor((k.floorTurnLimit - 1) / k.reinforcementIntervalTurns);
    return k.arrival + reinforcements + k.monsterHouseWave + k.summonMax * k.summonUses;
}

/** EoS's `GetExp` (xp-engine's `eosKillExp`): a kill of this base EXP at this level, in EoS's units. */
function eosKillExp(baseExp: number, level: number): number {
    return baseExp + Math.floor((baseExp * (level - 1)) / 10);
}

/** xp-engine's `eosTotal`: EoS's total EXP at a level, extended past 100 by its last step. */
function eosTotal(level: number): number {
    const curve = GAME_COPY.eosExpCurve;
    if (level <= 1) return 0;
    if (level <= MAX_LEVEL) return curve[level - 1];
    return curve[MAX_LEVEL - 1] + (level - MAX_LEVEL) * (curve[MAX_LEVEL - 1] - curve[MAX_LEVEL - 2]);
}

/** xp-engine's `eosExpToGame`: an EoS award to a receiver holding `receiverXp`, in this game's EXP. */
function eosExpToGame(receiverXp: number, eosExp: number): number {
    let level = 1;
    while (pmdXpForLevel(level + 1) <= receiverXp) level++;
    const from = pmdXpForLevel(level);
    const share = (receiverXp - from) / (pmdXpForLevel(level + 1) - from);
    const position = eosTotal(level) + share * (eosTotal(level + 1) - eosTotal(level)) + eosExp;
    let to = 1;
    while (eosTotal(to + 1) <= position) to++;
    const into = (position - eosTotal(to)) / (eosTotal(to + 1) - eosTotal(to));
    const reached = pmdXpForLevel(to) + into * (pmdXpForLevel(to + 1) - pmdXpForLevel(to));
    return Math.max(1, Math.round(reached - receiverXp));
}

/**
 * The most game EXP one kill can pay one team member: the largest EoS award
 * (`maxBaseExp` at the deepest level, at `maxExpLadderScale`), converted for
 * whichever receiver level it is worth the most raw EXP to.
 */
function maxKillXp(): number {
    const award = eosKillExp(GAME_COPY.maxBaseExp, GAME_COPY.maxDungeonLevel) * GAME_COPY.maxExpLadderScale;
    let most = 0;
    for (let level = 1; level < MAX_LEVEL; level++) most = Math.max(most, eosExpToGame(pmdXpForLevel(level), award));
    return most;
}

/** EXP for the top `levels` levels of the curve: where a level costs the most. */
function topOfCurveXp(levels: number): number {
    return pmdXpForLevel(MAX_LEVEL) - pmdXpForLevel(MAX_LEVEL - levels);
}

/**
 * How fast money, the Persian Bank and the roster's total EXP can honestly
 * grow, per hour of REAL time between the base and the file, plus a `burst`
 * one sitting can land at once whatever the time. A file whose growth passes
 * `burst + perHour × hours` is flagged. The game has no clock of its own to
 * bound play by, so every rate is per floor, at `FLOORS_PER_HOUR`.
 *
 * - **Money** (`profile.money`). `perHour`: `dungeonMoneyPerHour`. `burst`:
 *   a full board turned in at once, `maxAcceptedMissions` of the best notice
 *   (`BOARD_REWARD_TUNING`, board-rewards.ts), and one top-stake casino win
 *   (`maxCasinoWin`; a longer streak is still flagged). What the bank lost
 *   in the meantime is added to the allowance (a withdrawal is a move, not
 *   income).
 *   Loot sold to the counters is income no game number bounds, and the
 *   honest explanation of a `money-rate` flag the flag's note names.
 * - **Bank** (`profile.bankMoney`). The bank pays no interest (pmd-online's
 *   Persian Bank dialog: "no interest"); it grows by a deposit of earned Poké
 *   or by a withdrawal from the Post's vault, which lands there. So
 *   `perHour` is money's, and `burst` is a full board plus the vault's post
 *   credits a sitting can collect (`MARKET_CONFIG`: the raid claim, a rescue
 *   and the coin flip; and the Weekly Trial's grant, `SEEDED_WEEKLY_REWARD`).
 *   A casino win pays the wallet, so it is not in it. What the wallet lost is
 *   added to the allowance (a deposit).
 *   A market sale withdrawn from the vault is not bounded by anything here,
 *   and is the honest explanation of a large `bank-rate` flag.
 * - **Total EXP** (every roster entry's `xp`). `perHour`: every team member
 *   paid for every kill (`TEAM_SIZE`), `maxKillsPerFloor` kills a floor, each
 *   worth `maxKillXp`. `burst`: one Golden Seed each, at the top of the curve.
 *   Pokémon new since the base are left out (their EXP is the recruit's, and
 *   other checks read it).
 */
export const SAVE_PLAUSIBILITY_RATES = {
    money: {
        perHour: dungeonMoneyPerHour(),
        burst: GAME_COPY.maxAcceptedMissions * maxNoticeMoney() + maxCasinoWin(),
    },
    bank: {
        perHour: dungeonMoneyPerHour(),
        burst:
            GAME_COPY.maxAcceptedMissions * maxNoticeMoney()
            + MARKET_CONFIG.raidPostCreditPoke
            + MARKET_CONFIG.rescuePostCreditPoke
            + MARKET_CONFIG.coinFlipPostCreditPoke
            + SEEDED_WEEKLY_REWARD.caps.vaultPoke,
    },
    xp: {
        perHour: FLOORS_PER_HOUR * TEAM_SIZE * maxKillsPerFloor() * maxKillXp(),
        burst: TEAM_SIZE * topOfCurveXp(GAME_COPY.goldenSeedLevels),
    },
} as const;

/**
 * The most a `statBoosts` value can plausibly be, per stat.
 *
 * pmd-online has NO vitamin cap: `SaveService.applyStatBoost` adds each
 * vitamin's +1 (a Life Seed's +5 HP, `BALANCE.lifeSeedMaxHp`) with no
 * ceiling. So this is the ceiling of the stat block itself: a boost alone
 * past the strongest stats in the game (`BALANCE.kecleonStats`: 255 in every
 * combat stat, 330 HP) is not one a player drank (owner, 2026-12-12). Speed
 * is capped at 0: nothing in the game raises Speed permanently (owner,
 * 2026-12-12; no `permanent-stat` item names it). A negative boost is
 * flagged too: nothing in the game lowers a stat for good.
 */
export const SAVE_PLAUSIBILITY_VITAMIN_CAP = {
    atk: GAME_COPY.kecleonStats.combat,
    def: GAME_COPY.kecleonStats.combat,
    spAtk: GAME_COPY.kecleonStats.combat,
    spDef: GAME_COPY.kecleonStats.combat,
    speed: 0,
    maxHp: GAME_COPY.kecleonStats.maxHp,
} as const;

/** The weekly raid's rotation (`RAID_SCHEDULE`, raid-gen.ts): every species a raid prize can be. */
const RAID_BOSSES: ReadonlySet<string> = new Set(RAID_SCHEDULE.map(week => week.boss));

/**
 * Origins that cannot produce a shiny: the quiz starter and the partner join
 * plain (`SaveService.completeQuiz`, the partner pick). Every other origin
 * can: a wild coat (`ACQUISITION_CATALOG.rareCoatChance`), a pond catch, a
 * shiny guardian or Pit prize (`boss`), the raid (always shiny), and what
 * arrives sealed from elsewhere (vault, brobot, Minecraft, a gift), whose coat
 * the register vouches for. `unfiled` predates origins and is not judged.
 */
const NO_SHINY_ORIGINS: ReadonlySet<string> = new Set(['quiz', 'partner']);

/**
 * Origins that cannot produce a legendary: the quiz and partner picks and the
 * pond. A legendary comes from a boss (a story guardian, a Pit trial), the
 * raid, or sealed from elsewhere; a wild one is the wild check's to judge.
 */
const NO_LEGENDARY_ORIGINS: ReadonlySet<string> = new Set(['quiz', 'partner', 'pond']);

const MS_PER_HOUR = 3_600_000;

// ── the check ───────────────────────────────────────────────────────────────

/**
 * Every plausibility flag for `file` against `base`, in a stable order:
 * base comparisons, rates, then each Pokémon, the items, the stamps. Empty
 * means nothing looked off. With `base` null, only the checks that need no
 * base run.
 */
export function checkSavePlausibility(input: SavePlausibilityInput): SavePlausibilityFlag[] {
    const { file, base, now, handedOverPoke } = input;
    const flags: SavePlausibilityFlag[] = [];
    if (base) {
        flags.push(...progressFlags(file, base));
        flags.push(...rateFlags(file, base, wholeOf(handedOverPoke)));
    }
    flags.push(...rosterFlags(file));
    flags.push(...itemFlags(file));
    flags.push(...timeFlags(file, base, now));
    return flags;
}

// ── progress going backwards ───────────────────────────────────────────────

function progressFlags(file: PmdSaveBlob, base: SavePlausibilityBase): SavePlausibilityFlag[] {
    const flags: SavePlausibilityFlag[] = [];
    const now = saveProgressSummary(file);
    const was = base.figures;

    if (saveSlotOf(file) !== base.slot) {
        flags.push({
            code: 'base-slot-mismatch', field: 'slot', base: base.slot, file: saveSlotOf(file),
            note: 'The file is a different save slot from the verified save it names as its base.',
        });
    }
    if (now.rosterSize < was.rosterSize) {
        flags.push({
            code: 'roster-shrank', field: 'roster', base: was.rosterSize, file: now.rosterSize,
            note: 'Fewer Pokémon than the verified base; a release explains it honestly.',
        });
    }
    if (base.blob) {
        for (const missing of missingPokemon(base.blob, file)) {
            flags.push({
                code: 'pokemon-missing', field: 'roster', base: missing.id, file: null,
                note: `${missing.species} (${missing.id}) was in the verified base and is not in the file.`,
            });
        }
    }
    if (now.clearedDungeons < was.clearedDungeons) {
        flags.push({
            code: 'cleared-dungeons-shrank', field: 'progress.clearedIds', base: was.clearedDungeons, file: now.clearedDungeons,
            note: 'Fewer cleared dungeons than the verified base; a clear is never undone in play.',
        });
    }
    if (now.storyBeats < was.storyBeats) {
        flags.push({
            code: 'story-beats-shrank', field: 'profile.story.beats', base: was.storyBeats, file: now.storyBeats,
            note: 'Fewer completed story beats than the verified base; a beat is never undone in play.',
        });
    }
    const rankPoints = wholeOf(file.profile.rankPoints);
    if (rankPoints < was.rankPoints) {
        flags.push({
            code: 'rank-points-shrank', field: 'profile.rankPoints', base: was.rankPoints, file: rankPoints,
            note: 'Fewer rank points than the verified base; a Kecleon theft penalty is the one honest loss.',
        });
    }
    return flags;
}

type RosterEntry = PmdSaveBlob['roster'][number];

/**
 * Base Pokémon the file no longer holds. Matched by id, then by its
 * `recruitedAt` and species line: a register mint re-ids an entry (its id
 * becomes the register uuid) and an evolution renames it, and neither is a
 * Pokémon gone.
 */
function missingPokemon(baseBlob: PmdSaveBlob, file: PmdSaveBlob): RosterEntry[] {
    const fileIds = new Set(file.roster.map(entry => entry.id));
    const byRecruitedAt = new Map<string, RosterEntry[]>();
    for (const entry of file.roster) {
        const list = byRecruitedAt.get(entry.recruitedAt) ?? [];
        list.push(entry);
        byRecruitedAt.set(entry.recruitedAt, list);
    }
    return baseBlob.roster.filter(entry => {
        if (fileIds.has(entry.id)) return false;
        const sameMoment = byRecruitedAt.get(entry.recruitedAt) ?? [];
        return !sameMoment.some(other => sameLine(entry.species, other.species));
    });
}

/** The same species, or one `to` is reachable from by evolution or forme. */
function sameLine(from: string, to: string): boolean {
    if (from === to) return true;
    return lineOf(to).has(from);
}

/**
 * Names `species` could have been before: itself, its base forme, and each
 * of their pre-evolutions, as `@pkmn` names. Unknown species: just itself.
 */
function lineOf(species: string): Set<string> {
    const names = new Set<string>([species]);
    const start = findSpecies(species);
    if (!start) return names;
    const frontier = [start];
    for (let steps = 0; frontier.length > 0 && steps < 16; steps++) {
        const entry = frontier.pop()!;
        names.add(entry.name);
        const next = [entry.prevo, entry.baseSpecies !== entry.id ? entry.baseSpecies : null];
        for (const id of next) {
            const found = id ? findSpecies(id) : undefined;
            if (found && !names.has(found.name)) frontier.push(found);
        }
    }
    return names;
}

// ── rates ───────────────────────────────────────────────────────────────────

function rateFlags(file: PmdSaveBlob, base: SavePlausibilityBase, handedOver: number): SavePlausibilityFlag[] {
    const flags: SavePlausibilityFlag[] = [];
    const hours = hoursBetween(base.savedAt, file.savedAt);
    const was = base.figures;
    const money = wholeOf(file.profile.money);
    const bank = wholeOf(file.profile.bankMoney);
    const rates = SAVE_PLAUSIBILITY_RATES;

    const moneyEarned = was.money + rates.money.burst + rates.money.perHour * hours + Math.max(0, was.bankMoney - bank);
    const moneyLimit = moneyEarned + handedOver;
    if (money > moneyLimit) {
        flags.push({
            code: 'money-rate', field: 'profile.money', base: was.money, file: money, limit: Math.floor(moneyLimit),
            note: `Poké on hand grew faster than play could earn in ${describeHours(hours)}; loot sold to the counters explains it honestly.`,
        });
    }
    // The bank gets only what the wallet's growth did not use up, so no handed-over Poké excuses two gains.
    const handedToBank = Math.max(0, handedOver - Math.max(0, money - moneyEarned));
    const bankLimit = was.bankMoney + rates.bank.burst + rates.bank.perHour * hours + Math.max(0, was.money - money) + handedToBank;
    if (bank > bankLimit) {
        flags.push({
            code: 'bank-rate', field: 'profile.bankMoney', base: was.bankMoney, file: bank, limit: Math.floor(bankLimit),
            note: `The Persian Bank grew faster than play could earn in ${describeHours(hours)}; a market sale withdrawn from the vault explains it honestly.`,
        });
    }

    const growth = xpGrowth(file, base);
    const xpLimit = rates.xp.burst + rates.xp.perHour * hours;
    if (growth.gained > xpLimit) {
        flags.push({
            code: 'xp-rate', field: 'roster', base: growth.before, file: growth.after, limit: Math.floor(growth.before + xpLimit),
            note: `The roster's EXP (Pokémon new since the base left out) grew faster than play could earn in ${describeHours(hours)}.`,
        });
    }
    return flags;
}

/**
 * EXP gained by the Pokémon the base already held.
 *
 * With the base blob: per Pokémon, matched by id, each side's EXP floored at
 * its level's threshold (a recruit joins at `xp: 0`, and its first EXP
 * starts from its level's floor, which is no gain). Without it: the file's
 * total less what Pokémon recruited after the base hold, against the base
 * figure; Pokémon released since make it read low, never high.
 */
function xpGrowth(file: PmdSaveBlob, base: SavePlausibilityBase): { before: number; after: number; gained: number } {
    if (base.blob) {
        const before = new Map(base.blob.roster.map(entry => [entry.id, effectiveXp(entry)]));
        let was = 0;
        let now = 0;
        for (const entry of file.roster) {
            const prior = before.get(entry.id);
            if (prior === undefined) continue;
            was += prior;
            now += effectiveXp(entry);
        }
        return { before: was, after: now, gained: now - was };
    }
    const baseMs = Date.parse(base.savedAt);
    const kept = file.roster.filter(entry => !(Date.parse(entry.recruitedAt) > baseMs));
    const now = kept.reduce((sum, entry) => sum + wholeOf(entry.xp), 0);
    return { before: base.figures.totalXp, after: now, gained: now - base.figures.totalXp };
}

function effectiveXp(entry: RosterEntry): number {
    return Math.max(wholeOf(entry.xp), pmdXpForLevel(entry.level));
}

/** Real hours from `from` to `to`; 0 when either is unreadable or `to` is earlier. */
function hoursBetween(from: string, to: string): number {
    const start = Date.parse(from);
    const end = Date.parse(to);
    if (!Number.isFinite(start) || !Number.isFinite(end) || end <= start) return 0;
    return (end - start) / MS_PER_HOUR;
}

function describeHours(hours: number): string {
    if (hours <= 0) return 'no time at all';
    if (hours < 1) return `${Math.max(1, Math.round(hours * 60))} minutes`;
    return `${Math.round(hours * 10) / 10} hours`;
}

// ── each Pokémon ────────────────────────────────────────────────────────────

function rosterFlags(file: PmdSaveBlob): SavePlausibilityFlag[] {
    const flags: SavePlausibilityFlag[] = [];
    const pools = wildPools();
    const progress = legalitySnapshot(file);
    file.roster.forEach((entry, index) => {
        const at = `roster.${index}`;
        const who = `${entry.species} (${entry.id})`;

        const species = findSpecies(entry.species);
        if (!species) {
            flags.push({
                code: 'unknown-species', field: `${at}.species`, base: null, file: entry.species,
                note: `${who}: no species by this name.`,
            });
        }

        const level = levelForXp(entry.xp);
        if (wholeOf(entry.xp) > 0 && level !== entry.level) {
            flags.push({
                code: 'level-xp-mismatch', field: `${at}.level`, base: null, file: entry.level, limit: level,
                note: `${who}: ${entry.xp} EXP is level ${level}, not ${entry.level}.`,
            });
        }

        for (const [stat, cap] of Object.entries(SAVE_PLAUSIBILITY_VITAMIN_CAP) as [keyof typeof SAVE_PLAUSIBILITY_VITAMIN_CAP, number][]) {
            const boost = entry.statBoosts?.[stat];
            if (typeof boost === 'number' && (boost > cap || boost < 0)) {
                flags.push({
                    code: 'vitamin-over-cap', field: `${at}.statBoosts.${stat}`, base: null, file: boost, limit: cap,
                    note: `${who}: a permanent ${stat} boost of ${boost} is outside 0 to ${cap}.`,
                });
            }
        }

        const learnset = legalLearnset(entry.species);
        const learnable = learnset ? new Set(learnset.learnable) : null;
        entry.moves.forEach((move, slot) => {
            if (!isLegalMove(move)) {
                flags.push({
                    code: 'unknown-move', field: `${at}.moves.${slot}`, base: null, file: move,
                    note: `${who}: no move by this name.`,
                });
            } else if (learnable && !learnable.has(move)) {
                flags.push({
                    code: 'move-not-learnable', field: `${at}.moves.${slot}`, base: null, file: move,
                    note: `${who} cannot learn ${move} by level-up, egg, TM or tutor.`,
                });
            }
        });

        if (entry.origin === 'wild' && !wildObtainable(entry.species, pools)) {
            flags.push({
                code: 'wild-not-obtainable', field: `${at}.species`, base: null, file: entry.species,
                note: `${who} is a wild recruit, and no dungeon spawns its line.`,
            });
        }
        if (entry.shiny === true && entry.origin && NO_SHINY_ORIGINS.has(entry.origin)) {
            flags.push({
                code: 'shiny-origin', field: `${at}.shiny`, base: null, file: entry.origin,
                note: `${who} is shiny, and a ${entry.origin} Pokémon never is.`,
            });
        }
        if (entry.origin && NO_LEGENDARY_ORIGINS.has(entry.origin) && isLegendary(entry.species)) {
            flags.push({
                code: 'legendary-origin', field: `${at}.origin`, base: null, file: entry.origin,
                note: `${who} is a legendary, and the ${entry.origin} never gives one.`,
            });
        }
        if (entry.origin === 'raid' && !isRaidBoss(entry.species)) {
            flags.push({
                code: 'raid-not-scheduled', field: `${at}.species`, base: null, file: entry.species,
                note: `${who} is a raid prize, and no week of the raid rotation is this species; an admin override for a week explains it honestly.`,
            });
        }
        flags.push(...progressGateFlags(entry, at, who, progress));
    });
    return flags;
}

/**
 * The checks against the save's story progress (legality.ts): a boss recruit
 * needs a guardian, Pit trial or mini boss of its line whose gate the save has opened,
 * a raid prize the raid open, and a shiny pond catch the pond open. Read
 * against the file's own progress, which can only have grown since the
 * Pokémon joined: a gate shut now was shut then.
 */
function progressGateFlags(entry: RosterEntry, at: string, who: string, progress: LegalitySnapshot): SavePlausibilityFlag[] {
    const opens = LEGALITY_TABLE.opens;
    if (entry.origin === 'boss') {
        const shiny = entry.shiny === true;
        const sources: GuardianSource[] = [];
        for (const name of lineOf(entry.species)) {
            for (const source of guardianSourcesOf(name)) {
                // A Pit trial's prize and a group boss's recruit are always shiny; a mini boss joins in either coat.
                if (source.joins === 'shiny' && !shiny) continue;
                sources.push(source);
            }
        }
        if (sources.length === 0) {
            return [{
                code: 'boss-no-source', field: `${at}.species`, base: null, file: entry.species,
                note: `${who} is a ${shiny ? 'shiny' : 'plain'} boss recruit, and no guardian${shiny ? ', Pit trial' : ''} or Pit mini boss joins in that coat as this species or one it evolves from.`,
            }];
        }
        if (sources.some(source => legalGateOpen(source.gate, progress))) return [];
        return [{
            code: 'not-yet-obtainable', field: `${at}.origin`, base: null, file: entry.origin,
            limit: sources.map(source => describeLegalGate(source.gate)).filter(unique).join(' or '),
            note: `${who} is a boss recruit, and the save has opened none of its sources: ${sources.map(describeSource).join('; ')}.`,
        }];
    }
    if (entry.origin === 'raid' && !legalGateOpen(opens.raid, progress)) {
        return [{
            code: 'not-yet-obtainable', field: `${at}.origin`, base: null, file: entry.origin,
            limit: describeLegalGate(opens.raid),
            note: `${who} is a raid prize, and the weekly raid opens only with ${describeLegalGate(opens.raid)}.`,
        }];
    }
    if (entry.origin === 'pond' && entry.shiny === true && !legalGateOpen(opens.pond, progress)) {
        return [{
            code: 'shiny-not-yet', field: `${at}.shiny`, base: null, file: entry.origin,
            limit: describeLegalGate(opens.pond),
            note: `${who} is a shiny pond catch, and the pond opens only with ${describeLegalGate(opens.pond)}.`,
        }];
    }
    return [];
}

function describeSource(source: GuardianSource): string {
    if (source.kind === 'revisit') return `a revisit of ${source.dungeon} (${describeLegalGate(source.gate)})`;
    const what = source.kind === 'pit' ? 'trial' : 'mini boss';
    const where = source.floor === undefined ? '' : `on floor ${source.floor} or `;
    return `the Pit's ${what} ${where}in an order of the day (the Pit opens with ${describeLegalGate(source.gate)})`;
}

function unique<T>(value: T, index: number, list: readonly T[]): boolean {
    return list.indexOf(value) === index;
}

/** The level `xp` reaches on the level³ curve (pmd-online's `levelForXp`), in integers. */
function levelForXp(xp: number): number {
    let level = 1;
    while (level < MAX_LEVEL && pmdXpForLevel(level + 1) <= xp) level++;
    return level;
}

let wildPoolSpecies: ReadonlySet<string> | undefined;

/**
 * Every species any dungeon's wild pool spawns (`ACQUISITION_CATALOG`), built
 * on first use. Every dungeon, not only the ones this save has unlocked: a
 * party guest may recruit in a host's dungeon the guest has not unlocked
 * (owner, 2026-12-12).
 */
function wildPools(): ReadonlySet<string> {
    if (!wildPoolSpecies) {
        const species = new Set<string>();
        for (const dungeon of Object.values(ACQUISITION_CATALOG.dungeons)) {
            for (const entry of dungeon.pool) species.add(entry.species);
        }
        wildPoolSpecies = species;
    }
    return wildPoolSpecies;
}

/** A wild recruit's species, or anything it evolved from, is in one of the pools. */
function wildObtainable(species: string, pools: ReadonlySet<string>): boolean {
    for (const name of lineOf(species)) if (pools.has(name)) return true;
    return false;
}

/** A legendary or mythical (pmd-online's `isLegendarySpecies`), or one it evolved from. */
function isLegendary(species: string): boolean {
    for (const name of lineOf(species)) if (isLegalLegendary(name)) return true;
    return false;
}

function isRaidBoss(species: string): boolean {
    for (const name of lineOf(species)) if (RAID_BOSSES.has(name)) return true;
    return false;
}

// ── items ───────────────────────────────────────────────────────────────────

/** An item id the client knows: the gift catalogue's items or the market's rows. */
function isKnownItem(itemId: string): boolean {
    return isGiftItem(itemId) || tradeRuleFor(itemId) !== undefined;
}

function itemFlags(file: PmdSaveBlob): SavePlausibilityFlag[] {
    const flags: SavePlausibilityFlag[] = [];
    const unknown = (field: string, itemId: string) =>
        flags.push({ code: 'unknown-item', field, base: null, file: itemId, note: `No item has the id ${itemId}.` });
    file.roster.forEach((entry, index) => {
        if (entry.heldItem != null && !isKnownItem(entry.heldItem)) unknown(`roster.${index}.heldItem`, entry.heldItem);
    });
    file.bag.forEach((row, index) => {
        if (!isKnownItem(row.itemId)) unknown(`bag.${index}.itemId`, row.itemId);
    });
    file.storage.forEach((row, index) => {
        if (!isKnownItem(row.itemId)) unknown(`storage.${index}.itemId`, row.itemId);
    });
    return flags;
}

// ── time ────────────────────────────────────────────────────────────────────

function timeFlags(file: PmdSaveBlob, base: SavePlausibilityBase | null, now: Date): SavePlausibilityFlag[] {
    const flags: SavePlausibilityFlag[] = [];
    const savedAt = Date.parse(file.savedAt);
    if (Number.isFinite(savedAt)) {
        if (base) {
            const baseAt = Date.parse(base.savedAt);
            if (Number.isFinite(baseAt) && savedAt < baseAt) {
                flags.push({
                    code: 'saved-before-base', field: 'savedAt', base: base.savedAt, file: file.savedAt,
                    note: 'The file is stamped before the verified save it grew from.',
                });
            }
        }
        // The unlock ledger's tolerance: devices are wrong by minutes, not by hours.
        const latest = now.getTime() + UNLOCK_LEDGER_CONFIG.clockSkewToleranceMs;
        if (savedAt > latest) {
            flags.push({
                code: 'saved-in-future', field: 'savedAt', base: null, file: file.savedAt, limit: new Date(latest).toISOString(),
                note: 'The file is stamped later than now, past any clock skew.',
            });
        }
        for (const [dungeonId, stamp] of Object.entries(file.progress.firstClearedAt ?? {})) {
            if (Date.parse(stamp) > savedAt) {
                flags.push({
                    code: 'cleared-after-save', field: `progress.firstClearedAt.${dungeonId}`, base: null, file: stamp, limit: file.savedAt,
                    note: `${dungeonId} was first cleared after the save was stamped.`,
                });
            }
        }
        file.roster.forEach((entry, index) => {
            if (Date.parse(entry.recruitedAt) > savedAt) {
                flags.push({
                    code: 'recruited-after-save', field: `roster.${index}.recruitedAt`, base: null, file: entry.recruitedAt, limit: file.savedAt,
                    note: `${entry.species} (${entry.id}) was recruited after the save was stamped.`,
                });
            }
        });
    }
    return flags;
}

function wholeOf(value: unknown): number {
    return typeof value === 'number' && Number.isFinite(value) && value > 0 ? value : 0;
}
