import type { BoardDungeon, Mission, MissionType, MissionVariant } from './mission';
import {
    BOARD_DEEP_FLOORS_FROM_DAY, BOARD_FLOOR_RULE_FROM_DAY, BOARD_VARIANTS_FROM_DAY, DEFAULT_BOARD_DUNGEONS,
    MIN_BOARD_TARGET_FLOOR, MIN_ESCORT_FLOOR, TREASURE_HUNT_BOX_ID,
} from './mission';
import type { BoardDifficulty } from './board-rewards';
import { rollBoardReward } from './board-rewards';
import { hashString, mulberry32, pick } from './rng';

/**
 * Deterministic daily mission board (design doc 05 §2).
 *
 * seed = hash(dateUTC): the SAME pure function runs on the Angular client
 * (offline/guest fallback) and in api-time (validation + RP integrity), so
 * both must produce byte-identical boards for a given date and universe.
 * Never introduce Date.now()/locale calls here.
 */

const MIN_MISSIONS = 8;
const MAX_MISSIONS = 12;

/**
 * The most notices one day's board holds. A daily job's id carries its date
 * and index, so this is also the most claimed jobs a single board date can
 * leave in a save's mission ledger: pmd-online's ledger keepers
 * (`SAVE_LIMITS.missionsMax`) size the daily window with it. A day from
 * `DAILY_POOLS_FROM_DAY` on leaves fewer (`DAILY_JOBS_MAX`), so it still holds.
 */
export const DAILY_BOARD_MAX_MISSIONS = MAX_MISSIONS;

export const MISSION_TYPES: readonly MissionType[] = [
    'rescue',
    'defeat-outlaw',
    'find-item',
    'deliver-item',
    'escort',
];

/** Flavor species for clients/targets — fixed list keeps the lib dex-free. */
export const CLIENT_SPECIES = [
    'Pichu', 'Smoochum', 'Wooper', 'Shroomish', 'Whismur', 'Skitty', 'Budew', 'Buneary',
    'Petilil', 'Sunkern', 'Togepi', 'Azurill', 'Sentret', 'Hoothoot', 'Poochyena', 'Spearow',
];
export const OUTLAW_SPECIES = [
    'Sneasel', 'Sableye', 'Meowth', 'Zangoose', 'Seviper', 'Scyther', 'Murkrow', 'Houndour',
    'Nuzleaf', 'Gligar', 'Krokorok', 'Pawniard',
];
/**
 * OBJECTIVE items — the thing a find-item/deliver-item notice asks for. The
 * REWARD pool is a different, difficulty-tiered set derived from the mirrored
 * item registry (board-rewards.ts); these five stay a short fixed list because
 * an objective has to be something a client would plausibly lose in B3F.
 */
export const MISSION_ITEMS = ['oran_berry', 'apple_red', 'blast_seed', 'sleep_seed', 'escape_orb'];

/** Difficulty from the dungeon's position in the 104-chain (doc 05: 1–5). */
export function boardDifficultyFor(index: number): BoardDifficulty {
    if (index <= 10) return 1;
    if (index <= 30) return 2;
    if (index <= 55) return 3;
    if (index <= 85) return 4;
    return 5;
}

/**
 * The deepest floor a notice points at on a board before
 * `BOARD_DEEP_FLOORS_FROM_DAY`, whatever its dungeon. From that day on the
 * limit is the dungeon's own length: anything describing what the board pays
 * (pmd-online's wiki) reads `boardMaxTargetFloor`.
 */
export const BOARD_MAX_TARGET_FLOOR = 5;

/**
 * The deepest floor a notice of `difficulty` stars can point at: the regular
 * floors of the longest dungeon that posts notices of that many stars.
 */
export function boardMaxTargetFloor(
    difficulty: BoardDifficulty,
    universe: readonly BoardDungeon[] = DEFAULT_BOARD_DUNGEONS,
): number {
    return Math.max(...universe.filter(d => boardDifficultyFor(d.index) === difficulty).map(d => d.floors));
}

/**
 * The shallowest floor a notice of `type` on game day `dayKey`'s board may
 * point at. An escort never goes shallower than `MIN_ESCORT_FLOOR` (owner
 * ruling 2026-12-04), on every board. Every other type is held to
 * `MIN_BOARD_TARGET_FLOOR` from `BOARD_FLOOR_RULE_FROM_DAY` on (owner,
 * 2026-12-19), and keeps floor 1 on the boards before it, as they were
 * served. An omitted `dayKey` means a board under today's rule.
 */
export function minTargetFloorFor(type: MissionType, dayKey?: string): number {
    if (type === 'escort') return MIN_ESCORT_FLOOR;
    // `YYYY-MM-DD` keys order as strings.
    if (dayKey !== undefined && dayKey < BOARD_FLOOR_RULE_FROM_DAY) return 1;
    return MIN_BOARD_TARGET_FLOOR;
}

/**
 * A notice's target floor from its ONE floor draw `u` (in [0, 1)), on a board
 * before `BOARD_DEEP_FLOORS_FROM_DAY`.
 *
 * The draw lands on floor 1 + floor(u * 5), as the board always has; a
 * floor shallower than the notice's minimum (`minTargetFloorFor`) is moved.
 * Only that shallow slice of the draw moves, spread evenly over the floors
 * the notice may take by where the draw fell inside the slice. The draw
 * count is unchanged, so every other field of every notice stays as it was
 * (only `reward`, which reads the floor, follows it), and a notice that
 * already rolled deep enough keeps its floor.
 *
 * @param dayKey - the board's game day; omitted means under the floor rule
 */
export function rollTargetFloor(u: number, type: MissionType, dayKey?: string): number {
    const floor = 1 + Math.floor(u * BOARD_MAX_TARGET_FLOOR);
    const min = minTargetFloorFor(type, dayKey);
    if (floor >= min) return floor;
    // u fell in the shallow slice [0, (min - 1) / 5): rescale it to [0, 1)
    // over that slice and lay it across the floors this notice may take.
    // Multiplied out rather than divided by the slice, which is not a binary
    // fraction.
    const within = (u * BOARD_MAX_TARGET_FLOOR) / (min - 1);
    const span = BOARD_MAX_TARGET_FLOOR - min + 1;
    return Math.min(BOARD_MAX_TARGET_FLOOR, min + Math.floor(within * span));
}

/**
 * The share of notices that point into the deeper half of their dungeon, from
 * `BOARD_DEEP_FLOORS_FROM_DAY` on. The rest point into the shallower half.
 */
export const BOARD_DEEP_HALF_SHARE = 2 / 3;

/**
 * A notice's target floor from its ONE floor draw `u` (in [0, 1)), on a board
 * from `BOARD_DEEP_FLOORS_FROM_DAY` on: any regular floor of its dungeon from
 * the notice's minimum (`minTargetFloorFor`) down. `BOARD_DEEP_HALF_SHARE` of
 * the draw lies evenly over the deeper half of the dungeon and the rest evenly
 * over the shallower half, the middle floor of an odd length counted as deep.
 * A dungeon too short to have a shallow floor a notice may take (Tiny Woods)
 * spreads the whole draw over its deeper half.
 *
 * One draw, as `rollTargetFloor` takes, so every other field of the board is
 * what it would have been.
 *
 * @param floors - the dungeon's regular floors (`BoardDungeon.floors`)
 */
export function rollDeepTargetFloor(u: number, type: MissionType, floors: number): number {
    const min = Math.min(minTargetFloorFor(type), floors);
    const deepFrom = Math.max(min, Math.floor(floors / 2) + 1);
    const shallowShare = deepFrom > min ? 1 - BOARD_DEEP_HALF_SHARE : 0;
    const [from, to, within] = u < shallowShare
        ? [min, deepFrom - 1, u / shallowShare]
        : [deepFrom, floors, (u - shallowShare) / (1 - shallowShare)];
    // The clamp is for a rounded-up `within` of 1.
    return Math.min(to, from + Math.floor(within * (to - from + 1)));
}

/**
 * The average of `rollDeepTargetFloor` over its draw, in a dungeon of `floors`
 * regular floors. Every type's minimum is the same floor, so it takes none.
 */
export function averageDeepTargetFloor(floors: number): number {
    const min = Math.min(MIN_BOARD_TARGET_FLOOR, floors);
    const deepFrom = Math.max(min, Math.floor(floors / 2) + 1);
    const deep = (deepFrom + floors) / 2;
    return deepFrom > min ? BOARD_DEEP_HALF_SHARE * deep + (1 - BOARD_DEEP_HALF_SHARE) * (min + deepFrom - 1) / 2 : deep;
}

/**
 * What a notice of each type may be posted as, each entry equally likely
 * (undefined is the plain job): half the escorts are bodyguard jobs, half the
 * find-item notices are treasure hunts, and an outlaw notice is any of its
 * four. A type not listed is always plain.
 */
const VARIANT_ROLLS: Readonly<Partial<Record<MissionType, readonly (MissionVariant | undefined)[]>>> = {
    'escort': [undefined, 'bodyguard'],
    'find-item': [undefined, 'treasure-hunt'],
    'defeat-outlaw': [undefined, 'thief', 'monster-house', 'impostor'],
};

/**
 * A notice with its special job rolled. The roll has a stream of its own
 * (`seed`), never the one the notice came off, so nothing but `variant` and
 * `target` can differ from the plain notice, on this one or any other. For the
 * daily generators only (`daily-pool.ts` is the other one).
 */
export function withVariant(mission: Mission, seed: string): Mission {
    const rolls = VARIANT_ROLLS[mission.type];
    if (!rolls) return mission;
    const rng = mulberry32(hashString(seed));
    const variant = pick(rng, rolls);
    if (!variant) return mission;
    // The attacker, the box, or the outlaw the notice already names.
    if (variant === 'bodyguard') return { ...mission, variant, target: pick(rng, OUTLAW_SPECIES) };
    if (variant === 'treasure-hunt') return { ...mission, variant, target: TREASURE_HUNT_BOX_ID };
    return { ...mission, variant };
}

/**
 * The day's mission board: 8–12 missions spanning difficulty 1–5. Never an
 * escort to floor 1 (`isUnfinishableEscort`), and from
 * `BOARD_FLOOR_RULE_FROM_DAY` on no notice of any type there
 * (`rollTargetFloor`). From `BOARD_VARIANTS_FROM_DAY` on, some notices are
 * special jobs (`withVariant`), and from `BOARD_DEEP_FLOORS_FROM_DAY` on a
 * notice reaches as deep as its dungeon (`rollDeepTargetFloor`).
 *
 * The board is one for everybody, so it never asks who is reading it. Depth
 * follows a player's progress all the same: each notice comes from its own
 * stretch of the dungeon chain, whose dungeons grow longer, so the dungeons a
 * player has opened are what decides how deep a job they can take.
 *
 * A day's jobs are this board only before `DAILY_POOLS_FROM_DAY`. From then on
 * they come from the dungeons' pools: read `dailyJobsFor` (`daily-pool.ts`),
 * which answers for days on either side.
 *
 * @param dateUtc - 'YYYY-MM-DD' (UTC); boards reset at 00:00 UTC
 * @param universe - dungeon pool; defaults to the shared registry snapshot
 */
export function generateDailyBoard(
    dateUtc: string,
    universe: readonly BoardDungeon[] = DEFAULT_BOARD_DUNGEONS,
): Mission[] {
    const board = generatePlainBoard(dateUtc, universe);
    // `YYYY-MM-DD` keys order as strings.
    if (dateUtc < BOARD_VARIANTS_FROM_DAY) return board;
    return board.map((mission, i) => withVariant(mission, `${dateUtc}:variant:${i}`));
}

/**
 * The day's board before any special job, every field off the board's one
 * stream. Exported for the spec, which holds `generateDailyBoard` to it;
 * everything else reads that.
 */
export function generatePlainBoard(
    dateUtc: string,
    universe: readonly BoardDungeon[] = DEFAULT_BOARD_DUNGEONS,
): Mission[] {
    const rng = mulberry32(hashString(dateUtc));
    const count = MIN_MISSIONS + Math.floor(rng() * (MAX_MISSIONS - MIN_MISSIONS + 1));

    const missions: Mission[] = [];
    for (let i = 0; i < count; i++) {
        // Spread across the whole range: stripe the universe into `count` bands
        const bandStart = Math.floor((i * universe.length) / count);
        const bandEnd = Math.max(bandStart + 1, Math.floor(((i + 1) * universe.length) / count));
        const dungeon = universe[bandStart + Math.floor(rng() * (bandEnd - bandStart))];

        const type = pick(rng, MISSION_TYPES);
        const difficulty = boardDifficultyFor(dungeon.index);
        const floorDraw = rng();
        // `YYYY-MM-DD` keys order as strings.
        const targetFloor = dateUtc < BOARD_DEEP_FLOORS_FROM_DAY
            ? rollTargetFloor(floorDraw, type, dateUtc)
            : rollDeepTargetFloor(floorDraw, type, dungeon.floors);

        const mission: Mission = {
            id: `daily-${dateUtc}-${i}`,
            kind: 'daily',
            type,
            dungeonId: dungeon.id,
            targetFloor,
            client: pick(rng, CLIENT_SPECIES),
            difficulty,
            // Rolled per notice off this same stream (board-rewards.ts): two
            // 3★ jobs are no longer the same offer, and what they pay scales
            // with how deep and how hard they are.
            reward: rollBoardReward(rng, difficulty, targetFloor),
            expiresAt: `${dateUtc}T23:59:59.999Z`,
        };

        if (type === 'defeat-outlaw') {
            mission.target = pick(rng, OUTLAW_SPECIES);
        } else if (type === 'find-item' || type === 'deliver-item') {
            mission.target = pick(rng, MISSION_ITEMS);
        } else if (type === 'rescue') {
            mission.target = pick(rng, CLIENT_SPECIES);
        }

        missions.push(mission);
    }

    return missions;
}
