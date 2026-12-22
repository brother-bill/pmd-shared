import type { BoardDungeon, Mission, MissionType, MissionVariant } from './mission';
import {
    BOARD_FLOOR_RULE_FROM_DAY, BOARD_VARIANTS_FROM_DAY, DEFAULT_BOARD_DUNGEONS, MIN_BOARD_TARGET_FLOOR,
    MIN_ESCORT_FLOOR, TREASURE_HUNT_BOX_ID,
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
 * (`SAVE_LIMITS.missionsMax`) size the daily window with it.
 */
export const DAILY_BOARD_MAX_MISSIONS = MAX_MISSIONS;

const MISSION_TYPES: MissionType[] = [
    'rescue',
    'defeat-outlaw',
    'find-item',
    'deliver-item',
    'escort',
];

/** Flavor species for clients/targets — fixed list keeps the lib dex-free. */
const CLIENT_SPECIES = [
    'Pichu', 'Smoochum', 'Wooper', 'Shroomish', 'Whismur', 'Skitty', 'Budew', 'Buneary',
    'Petilil', 'Sunkern', 'Togepi', 'Azurill', 'Sentret', 'Hoothoot', 'Poochyena', 'Spearow',
];
const OUTLAW_SPECIES = [
    'Sneasel', 'Sableye', 'Meowth', 'Zangoose', 'Seviper', 'Scyther', 'Murkrow', 'Houndour',
    'Nuzleaf', 'Gligar', 'Krokorok', 'Pawniard',
];
/**
 * OBJECTIVE items — the thing a find-item/deliver-item notice asks for. The
 * REWARD pool is a different, difficulty-tiered set derived from the mirrored
 * item registry (board-rewards.ts); these five stay a short fixed list because
 * an objective has to be something a client would plausibly lose in B3F.
 */
const MISSION_ITEMS = ['oran_berry', 'apple_red', 'blast_seed', 'sleep_seed', 'escape_orb'];

/** Difficulty from the dungeon's position in the 104-chain (doc 05: 1–5). */
function difficultyFor(index: number): BoardDifficulty {
    if (index <= 10) return 1;
    if (index <= 30) return 2;
    if (index <= 55) return 3;
    if (index <= 85) return 4;
    return 5;
}

/**
 * Floors a daily board notice can point at: 1 to this. Narrower than the
 * schema's `MISSION_MAX_TARGET_FLOOR`, which a player rescue from a deep
 * floor needs: raising that cap left the board's own roll as it was.
 * Anything describing what the BOARD pays (pmd-online's
 * wiki) reads this, never the schema's cap.
 */
export const BOARD_MAX_TARGET_FLOOR = 5;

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
 * A notice's target floor from its ONE floor draw `u` (in [0, 1)).
 *
 * The draw lands on floor 1 + floor(u * 5), as the board always has; a
 * floor shallower than the notice's minimum (`minTargetFloorFor`) is moved.
 * Only that shallow slice of the draw moves, spread evenly over the floors
 * the notice may take by where the draw fell inside the slice. The draw
 * count is unchanged, so every other field of every notice stays as it was
 * (only `reward`, which reads the floor, follows it), and a notice that
 * already rolled deep enough keeps its floor.
 *
 * @param dayKey - the board's game day; omitted means today's rule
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
 * Notice `i` of `dateUtc`'s board with its special job rolled. The roll has a
 * stream of its own, never the board's, so nothing but `variant` and
 * `target` can differ from the plain notice, on this one or any other.
 */
function withVariant(mission: Mission, dateUtc: string, i: number): Mission {
    const rolls = VARIANT_ROLLS[mission.type];
    if (!rolls) return mission;
    const rng = mulberry32(hashString(`${dateUtc}:variant:${i}`));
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
 * special jobs (`withVariant`).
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
    return board.map((mission, i) => withVariant(mission, dateUtc, i));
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
        const difficulty = difficultyFor(dungeon.index);
        const targetFloor = rollTargetFloor(rng(), type, dateUtc);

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
