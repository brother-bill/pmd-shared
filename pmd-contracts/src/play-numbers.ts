import { z } from 'zod';
import { ACQUISITION_LIMITS } from './acquisition';
import { RAID_FLOORS } from './raid-gen';
import { SEEDED_RUN_FLOORS_BY_MODE } from './seeded-gen';

/**
 * Player numbers (api-time `docs/design/player-numbers.md`): the one small
 * message the game sends when a run or a minigame is over, so a dungeon can be
 * balanced on where players lose.
 *
 * `POST /pmd/play-numbers` takes up to {@link PLAY_NUMBERS_LIMITS.maxMessages}
 * of them. A guest's is added to totals and thrown away. A signed-in player's
 * is added to the same totals and also kept with the account for
 * {@link PLAY_NUMBERS_LIMITS.resultDays} days (owner, 2026-12-29).
 *
 * **They are the client's word, and decide nothing.** No reward, flag, ban or
 * other sanction may read them.
 *
 * The message never names an account: the server takes that from the session
 * alone. Nor does it carry a name, a nickname, chat, a friend, a party code, a
 * seed or a device.
 *
 * The lists of names here are what the server stores as sent. Any other name
 * becomes {@link PLAY_NAME_OTHER}. Registry dungeons, species and moves are not
 * repeated here: api-time reads them from the generated catalogs.
 */

export const PLAY_NUMBERS_LIMITS = {
    /** Messages in one request. */
    maxMessages: 10,
    /** Seconds since the run ended, at most: nothing older than 7 days is counted. */
    maxAgeSeconds: 7 * 24 * 60 * 60,
    /**
     * Messages counted in an hour for one account, or one address when nobody
     * is signed in. Past it they are dropped, and the answer is still 204.
     */
    perHour: 60,
    /** Messages a device keeps waiting while it cannot send. */
    maxWaiting: 50,
    /** Days a signed-in player's own runs are kept. */
    resultDays: 90,
    /** Days the totals are kept. */
    totalDays: 400,
    /** The deepest floor a message may name; only the Pit gets near it. */
    maxFloor: ACQUISITION_LIMITS.maxPitFloor,
    maxPlayers: 8,
    maxTeam: 8,
    maxLevel: 100,
    /** Seconds played, 100 hours. */
    maxSeconds: 360_000,
    /** Rounds in one minigame visit. */
    maxRounds: 10_000,
    /** How many of one item a run may say it carried or used. */
    maxItemCount: 999,
    /** A dungeon, species, move or item name. */
    nameMax: 64,
} as const;

/** What an unknown dungeon, species, move or item is stored as. */
export const PLAY_NAME_OTHER = 'other';

/** The kinds of run. `daily` is the Daily Descent and `weekly` the Weekly Trial. */
export const PLAY_RUN_MODES = ['expedition', 'rescue', 'story', 'pit', 'raid', 'daily', 'weekly', 'dojo', 'tutorial'] as const;
export const PlayRunModeSchema = z.enum(PLAY_RUN_MODES);
export type PlayRunMode = z.infer<typeof PlayRunModeSchema>;

/**
 * How a run ended.
 *
 * - `cleared`: the last floor or the boss.
 * - `done`: left after finishing a request or a rescue. A success, not a give-up.
 * - `lost`: the team fainted, or the wind blew it out. Also when an SOS is posted.
 * - `gave-up`: an Escape Orb, walking out, or a parked run ended from town.
 * - `left`: saved, closed or crashed, and not picked up again for 7 days.
 */
export const PLAY_RUN_ENDS = ['cleared', 'done', 'lost', 'gave-up', 'left'] as const;
export const PlayRunEndSchema = z.enum(PLAY_RUN_ENDS);
export type PlayRunEnd = z.infer<typeof PlayRunEndSchema>;

/** Every minigame a visit is reported for. */
export const PLAY_MINIGAMES = [
    'coin-toss',
    'blackjack',
    'daily-dig',
    'rock-paper-scissors',
    'chess',
    'gummi-drop',
    'concentration',
    'rhythm',
    'fishing',
    'cafe-shift',
    'colosseum',
    'sentry-duty',
    'sparring',
] as const;
export const PlayMinigameSchema = z.enum(PLAY_MINIGAMES);
export type PlayMinigame = z.infer<typeof PlayMinigameSchema>;

/** How a minigame visit ended; `done` is one with no winner. */
export const PLAY_MINIGAME_ENDS = ['won', 'lost', 'drawn', 'done', 'left'] as const;
export const PlayMinigameEndSchema = z.enum(PLAY_MINIGAME_ENDS);
export type PlayMinigameEnd = z.infer<typeof PlayMinigameEndSchema>;

/**
 * The runs that are in no dungeon list: each mode's own ids, and its last
 * floor with the boss's. A registry dungeon's are the acquisition catalog's.
 */
export const PLAY_SPECIAL_RUNS = {
    story: { 'rascal-chase': 4, 'skyreach-bell': 2 },
    pit: { 'the-pit': ACQUISITION_LIMITS.maxPitFloor },
    raid: { 'weekly-raid': RAID_FLOORS + 1 },
    daily: { 'seeded-daily': SEEDED_RUN_FLOORS_BY_MODE.daily + 1 },
    weekly: { 'seeded-weekly': SEEDED_RUN_FLOORS_BY_MODE.weekly + 1 },
    dojo: {
        'marowak-first': 1,
        'bidoof-gang': 1,
        'magnemite-patrol': 1,
        'kecleon-dispute': 1,
        'team-rascal': 1,
        'team-alakazam': 1,
        'marowak-last': 1,
    },
    tutorial: { 'tiny-woods-tutorial': 2 },
} as const satisfies Partial<Record<PlayRunMode, Readonly<Record<string, number>>>>;

/** The traps, as the game names them in its log. */
export const PLAY_TRAPS = [
    'Warp Trap',
    'Spin Trap',
    'Poison Trap',
    'Trip Trap',
    'Mud Trap',
    'Grimy Trap',
    'Summon Trap',
    'Pitfall Trap',
    'Gust Trap',
    'Slumber Trap',
    'Slow Trap',
    'Seal Trap',
    'Self-Destruct Trap',
    'Explosion Trap',
    'PP-Zero Trap',
    'Chestnut Trap',
    'Pokémon Trap',
    'Random Trap',
    'Sticky Trap',
    'Trigger Trap',
    'Grudge Trap',
] as const;

/**
 * What else can deal the last hit, or say how it was dealt: the game's
 * `DEFEAT_SOURCE` words, the wind, the weathers that hurt, and the statuses
 * that can take the last HP (by the game's `StatusType`).
 */
export const PLAY_HIT_CAUSES = [
    'starvation',
    'recoil',
    'crash',
    'contact',
    'trap',
    'wind',
    'weather',
    'sandstorm',
    'hail',
    'poison',
    'badPoison',
    'burn',
    'leechSeed',
    'curse',
    'nightmare',
    'immobilized',
    'perishSong',
    'counter',
    'mirrorCoat',
    'metalBurst',
    'shellTrap',
] as const;

/** The 24 common items a run reports, by the game's item id. */
export const PLAY_ITEMS = [
    'oran_berry',
    'sitrus_berry',
    'lum_berry',
    'leppa_berry',
    'heal_seed',
    'reviver_seed',
    'max_reviver_seed',
    'sleep_seed',
    'stun_seed',
    'blast_seed',
    'warp_seed',
    'quick_seed',
    'elixir',
    'max_elixir',
    'apple_red',
    'big_apple',
    'huge_apple',
    'escape_orb',
    'petrify_orb',
    'foe_hold_orb',
    'slumber_orb',
    'all_protect_orb',
    'cleanse_orb',
    'gravelerock',
] as const;

const L = PLAY_NUMBERS_LIMITS;
const name = () => z.string().min(1).max(L.nameMax);
const itemCount = () => z.int().min(0).max(L.maxItemCount);

/** What a run's message and a minigame's share. */
const common = {
    id: z.uuid({ version: 'v4' }).meta({ description: 'Made for this message, and the same when it is sent again: a resend counts once.' }),
    ago: z.int().min(0).max(L.maxAgeSeconds).meta({ description: 'Seconds since it ended. The server works out the day, so a wrong clock on the device does no harm.' }),
    sec: z.int().min(0).max(L.maxSeconds).meta({ description: 'Seconds played, idle time left out.' }),
    players: z.int().min(1).max(L.maxPlayers).meta({ description: 'Players in the party, or at the table.' }),
    nth: z.int().min(1).max(L.maxRounds).meta({ description: 'Which one this is for this device, here, today. The totals count a player when it is 1.' }),
    guest: z.literal(true).optional().meta({ description: 'Played signed out: totals only, whoever sends it. Left out for a signed-in player\'s.' }),
};

/** A finished run. */
export const PlayRunMessageSchema = z.object({
    ...common,
    mode: PlayRunModeSchema,
    dungeon: name().meta({ description: 'The dungeon\'s id, or the Pit\'s, the raid\'s, the seeded run\'s or the bout\'s.' }),
    end: PlayRunEndSchema,
    floor: z.int().min(1).max(L.maxFloor).meta({ description: 'The floor it ended on.' }),
    boss: z.boolean().meta({ description: 'Whether that was the boss\'s floor.' }),
    team: z.int().min(1).max(L.maxTeam).meta({ description: 'This player\'s own Pokémon at the start.' }),
    level: z.int().min(1).max(L.maxLevel).meta({ description: 'The average level of that team, as it fights.' }),
    first: z.literal(true).optional().meta({ description: 'This save had not cleared the dungeon before.' }),
    again: z.literal(true).optional().meta({ description: 'This run was counted once already: a rescue brought it back, or it was picked up after `left`.' }),
    hit: z.array(name()).min(1).max(2).optional().meta({ description: 'A lost run\'s last hit: a species and its move, or a trap or cause (`PLAY_TRAPS`, `PLAY_HIT_CAUSES`).' }),
    items: z.record(name(), z.tuple([itemCount(), itemCount()])).optional().meta({ description: 'Common items (`PLAY_ITEMS`): how many were carried in, and how many used.' }),
});
export type PlayRunMessage = z.infer<typeof PlayRunMessageSchema>;

/** One visit to a minigame, however many rounds. */
export const PlayMinigameMessageSchema = z.object({
    ...common,
    game: PlayMinigameSchema,
    end: PlayMinigameEndSchema,
    rounds: z.int().min(0).max(L.maxRounds),
});
export type PlayMinigameMessage = z.infer<typeof PlayMinigameMessageSchema>;

export type PlayMessage = PlayRunMessage | PlayMinigameMessage;

/**
 * One message, or null when it is not one. The server reads each on its own,
 * so a bad one never refuses those beside it.
 */
export function parsePlayMessage(value: unknown): PlayMessage | null {
    const isGame = typeof value === 'object' && value !== null && 'game' in value;
    const parsed = (isGame ? PlayMinigameMessageSchema : PlayRunMessageSchema).safeParse(value);
    return parsed.success ? parsed.data : null;
}

/**
 * `POST /pmd/play-numbers`. The messages are open objects here and read one by
 * one with {@link parsePlayMessage}; build each as a {@link PlayMessage}.
 */
export const PlayNumbersRequestSchema = z.object({
    messages: z.array(z.record(z.string().max(L.nameMax), z.unknown())).min(1).max(L.maxMessages),
});
export type PlayNumbersRequest = z.infer<typeof PlayNumbersRequestSchema>;
