import type { BoardDungeon, Mission, MissionType } from './mission';
import { DEFAULT_BOARD_DUNGEONS } from './mission';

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
const MISSION_ITEMS = ['oran_berry', 'apple_red', 'blast_seed', 'sleep_seed', 'escape_orb'];

function hashString(s: string): number {
    let h = 2166136261;
    for (let i = 0; i < s.length; i++) {
        h ^= s.charCodeAt(i);
        h = Math.imul(h, 16777619);
    }
    return h >>> 0;
}

function mulberry32(seed: number): () => number {
    let a = seed;
    return () => {
        a |= 0;
        a = (a + 0x6d2b79f5) | 0;
        let t = Math.imul(a ^ (a >>> 15), 1 | a);
        t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
        return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
    };
}

function pick<T>(rng: () => number, list: readonly T[]): T {
    return list[Math.floor(rng() * list.length)];
}

/** Difficulty from the dungeon's position in the 104-chain (doc 05: 1–5). */
function difficultyFor(index: number): 1 | 2 | 3 | 4 | 5 {
    if (index <= 10) return 1;
    if (index <= 30) return 2;
    if (index <= 55) return 3;
    if (index <= 85) return 4;
    return 5;
}

const REWARD_TABLE: Record<number, { money: number; rp: number }> = {
    1: { money: 100, rp: 10 },
    2: { money: 250, rp: 25 },
    3: { money: 500, rp: 50 },
    4: { money: 900, rp: 90 },
    5: { money: 1500, rp: 150 },
};

/**
 * The day's mission board: 8–12 missions spanning difficulty 1–5.
 *
 * @param dateUtc - 'YYYY-MM-DD' (UTC); boards reset at 00:00 UTC
 * @param universe - dungeon pool; defaults to the shared registry snapshot
 */
export function generateDailyBoard(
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
        const reward = REWARD_TABLE[difficulty];
        const targetFloor = 1 + Math.floor(rng() * 5);

        const mission: Mission = {
            id: `daily-${dateUtc}-${i}`,
            kind: 'daily',
            type,
            dungeonId: dungeon.id,
            targetFloor,
            client: pick(rng, CLIENT_SPECIES),
            difficulty,
            reward: {
                money: reward.money,
                rp: reward.rp,
                ...(rng() < 0.25 ? { item: pick(rng, MISSION_ITEMS) } : {}),
            },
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
