import { z } from 'zod';

/** Minimal dungeon universe the board generator draws from. */
export interface BoardDungeon {
    id: string;
    /** Main-quest unlock index (1..104) — proxies difficulty. */
    index: number;
    /** Regular floors, the boss floor not counted: the deepest a notice here can point. */
    floors: number;
}

/**
 * Snapshot of the client's dungeon registry (id, index and regular floors).
 * MUST stay in step with apps/pmd-online dungeon-registry.ts (`floors` is its
 * `DUNGEON_FLOORS`) — the client's validate-dungeon-registry script and its
 * pmd-contracts.spec.ts assert equality. Server-side board generation uses
 * this list so both sides produce identical boards.
 *
 * Every board from `BOARD_DEEP_FLOORS_FROM_DAY` on reads `floors`, past ones
 * too: a dungeon made longer or shorter moves the floors of notices already
 * served, and an Egg from one is checked against its floor for as long as it
 * waits. Changing a length is a change to the generator, with a from-day of
 * its own.
 */
export const DEFAULT_BOARD_DUNGEONS: readonly BoardDungeon[] = [
    { id: 'tiny-woods', index: 1, floors: 3 },
    { id: 'frosty-forest', index: 2, floors: 4 },
    { id: 'mt-thunder', index: 3, floors: 5 },
    { id: 'mt-blaze', index: 4, floors: 5 },
    { id: 'western-cave', index: 5, floors: 5 },
    { id: 'buried-relic', index: 6, floors: 6 },
    { id: 'lightning-field', index: 7, floors: 7 },
    { id: 'deep-dark-crater', index: 8, floors: 8 },
    { id: 'northwind-field', index: 9, floors: 9 },
    { id: 'surrounded-sea', index: 10, floors: 10 },
    { id: 'mt-faraway', index: 11, floors: 11 },
    { id: 'purity-forest', index: 12, floors: 12 },
    { id: 'aegis-cave-rock', index: 13, floors: 8 },
    { id: 'aegis-cave-ice', index: 14, floors: 9 },
    { id: 'aegis-cave-steel', index: 15, floors: 10 },
    { id: 'pitfall-valley', index: 16, floors: 14 },
    { id: 'northern-range', index: 17, floors: 16 },
    { id: 'stormy-sea', index: 18, floors: 17 },
    { id: 'magma-cavern', index: 19, floors: 22 },
    { id: 'sky-tower', index: 20, floors: 24 },
    { id: 'wish-cave', index: 21, floors: 15 },
    { id: 'meteor-cave', index: 22, floors: 19 },
    { id: 'foggy-forest', index: 23, floors: 13 },
    { id: 'quicksand-cave', index: 24, floors: 11 },
    { id: 'crystal-crossing', index: 25, floors: 13 },
    { id: 'temporal-tower', index: 26, floors: 23 },
    { id: 'spacial-rift', index: 27, floors: 23 },
    { id: 'magma-cavern-pit', index: 28, floors: 18 },
    { id: 'concealed-ruins', index: 29, floors: 22 },
    { id: 'world-abyss', index: 30, floors: 24 },
    { id: 'the-nightmare', index: 31, floors: 17 },
    { id: 'miracle-sea', index: 32, floors: 12 },
    { id: 'waterfall-pond', index: 33, floors: 12 },
    { id: 'dark-crater', index: 34, floors: 26 },
    { id: 'sky-peak-summit', index: 35, floors: 25 },
    { id: 'hidden-land', index: 36, floors: 23 },
    { id: 'final-maze', index: 37, floors: 24 },
    { id: 'mt-steel-depths', index: 38, floors: 18 },
    { id: 'great-canyon', index: 39, floors: 19 },
    { id: 'lush-prairie', index: 40, floors: 20 },
    { id: 'sky-peak-pass', index: 41, floors: 25 },
    { id: 'amp-plains', index: 42, floors: 22 },
    { id: 'wyvern-hill', index: 43, floors: 27 },
    { id: 'far-amp-plains', index: 44, floors: 24 },
    { id: 'northern-desert', index: 45, floors: 25 },
    { id: 'vast-ice-mountain', index: 46, floors: 26 },
    { id: 'craggy-coast', index: 47, floors: 20 },
    { id: 'mystifying-forest', index: 48, floors: 22 },
    { id: 'darknight-relic', index: 49, floors: 28 },
    { id: 'treeshroud-forest', index: 50, floors: 24 },
    { id: 'dark-wasteland', index: 51, floors: 26 },
    { id: 'southern-cavern', index: 52, floors: 28 },
    { id: 'crystal-cave', index: 53, floors: 25 },
    { id: 'deep-sealed-ruin', index: 54, floors: 27 },
    { id: 'steam-cave', index: 55, floors: 28 },
    { id: 'electric-maze', index: 56, floors: 30 },
    { id: 'joyous-tower', index: 57, floors: 34 },
    { id: 'grass-maze', index: 58, floors: 30 },
    { id: 'water-maze', index: 59, floors: 30 },
    { id: 'sky-peak-7th-pass', index: 60, floors: 34 },
    { id: 'spacial-cliffs', index: 61, floors: 32 },
    { id: 'solar-cave', index: 62, floors: 33 },
    { id: 'moonlit-courtyard', index: 63, floors: 35 },
    { id: 'poison-maze', index: 64, floors: 30 },
    { id: 'southern-jungle', index: 65, floors: 31 },
    { id: 'mystery-jungle', index: 66, floors: 32 },
    { id: 'thunderwave-cave', index: 67, floors: 36 },
    { id: 'hidden-highland', index: 68, floors: 38 },
    { id: 'treeshroud-thicket', index: 69, floors: 38 },
    { id: 'murky-cave', index: 70, floors: 40 },
    { id: 'dark-hill', index: 71, floors: 41 },
    { id: 'buried-relic-vault', index: 72, floors: 42 },
    { id: 'murky-forest', index: 73, floors: 42 },
    { id: 'chasm-cave', index: 74, floors: 43 },
    { id: 'chasm-cave-depths', index: 75, floors: 45 },
    { id: 'rock-maze', index: 76, floors: 44 },
    { id: 'dark-hill-summit', index: 77, floors: 46 },
    { id: 'northern-range-peak', index: 78, floors: 47 },
    { id: 'mt-steel', index: 79, floors: 46 },
    { id: 'deep-boulder-quarry', index: 80, floors: 48 },
    { id: 'howling-forest', index: 81, floors: 48 },
    { id: 'howling-forest-depths', index: 82, floors: 50 },
    { id: 'barren-valley', index: 83, floors: 52 },
    { id: 'mt-travail', index: 84, floors: 40 },
    { id: 'mt-horn', index: 85, floors: 42 },
    { id: 'mystery-jungle-depths', index: 86, floors: 52 },
    { id: 'sealed-ruin', index: 87, floors: 54 },
    { id: 'southern-cavern-pit', index: 88, floors: 56 },
    { id: 'snow-path', index: 89, floors: 54 },
    { id: 'dusk-forest', index: 90, floors: 56 },
    { id: 'apple-woods', index: 91, floors: 58 },
    { id: 'tiny-meadow', index: 92, floors: 55 },
    { id: 'deep-dusk-forest', index: 93, floors: 60 },
    { id: 'ice-maze', index: 94, floors: 60 },
    { id: 'desert-region', index: 95, floors: 62 },
    { id: 'golden-chamber', index: 96, floors: 64 },
    { id: 'deep-limestone-cavern', index: 97, floors: 68 },
    { id: 'future-temporal-tower', index: 98, floors: 72 },
    { id: 'rock-path', index: 99, floors: 74 },
    { id: 'side-path', index: 100, floors: 76 },
    { id: 'forest-path', index: 101, floors: 80 },
    { id: 'uproar-forest', index: 102, floors: 84 },
    { id: 'crystal-cave-depths', index: 103, floors: 90 },
    { id: 'silent-chasm', index: 104, floors: 98 },
];

export const MissionTypeSchema = z.enum([
    'rescue',
    'defeat-outlaw',
    'find-item',
    'deliver-item',
    'escort',
]);
export type MissionType = z.infer<typeof MissionTypeSchema>;

/**
 * The special jobs a mission can be on top of its `type`. They are a field of
 * their own, never more `MissionTypeSchema` values: pmd-online switches
 * exhaustively over the type, and an older peer refuses a whole mission list
 * holding a type it does not know, while it plays a variant it has never
 * heard of as the plain base job. `generateDailyBoard` posts them from
 * `BOARD_VARIANTS_FROM_DAY` on.
 */
export const MissionVariantSchema = z.enum([
    'bodyguard',
    'treasure-hunt',
    'thief',
    'monster-house',
    'impostor',
]);
export type MissionVariant = z.infer<typeof MissionVariantSchema>;

/**
 * The box a treasure hunt asks for, as its `target`. This deposit box never
 * lies on an ordinary floor (`onFloors: false` in pmd-online), so the one the
 * job places is the only one a player can find on the way.
 */
export const TREASURE_HUNT_BOX_ID = 'box_deluxe';

/**
 * The deepest floor a mission may point at: as deep as a dungeon goes, so a
 * player rescue posted from a deep floor keeps its floor (player report
 * 2026-12-15, "even if someone faints on the 23rd floor, the rescue will be
 * at B5 max"; owner 2026-12-16: "90floor rescues are meant to exist"). The
 * registry's deepest dungeon is pmd-online's (`MAX_DUNGEON_FLOORS`, 98
 * regular floors), and its boss floor is 99, the same depth as
 * `SEEDED_RUN_MAX_FLOORS`. A daily board notice goes no deeper than its own
 * dungeon's regular floors (`boardMaxTargetFloor`).
 */
export const MISSION_MAX_TARGET_FLOOR = 99;

/** Doc 05 §1 mission model (daily missions; story/rescue reuse the shape). */
export const MissionSchema = z.object({
    id: z.string(),
    kind: z.enum(['daily', 'story', 'player-rescue']),
    type: MissionTypeSchema,
    /**
     * The special job this is, if any; read it through `missionVariantOf`.
     * One this build does not know (a newer peer's or server's) parses as
     * undefined, so the mission plays as its base job rather than failing.
     */
    variant: MissionVariantSchema.optional().catch(undefined),
    dungeonId: z.string(),
    targetFloor: z.number().int().min(1).max(MISSION_MAX_TARGET_FLOOR),
    client: z.string(),
    target: z.string().optional(),
    difficulty: z.number().int().min(1).max(5),
    reward: z.object({
        money: z.number().int().nonnegative(),
        rp: z.number().int().nonnegative(),
        item: z.string().optional(),
        /**
         * Rescue thank-you (2026-07-21): an item the FALLEN player attached
         * when posting the SOS — paid to the rescuer on top of `item`.
         * Riding inside the Mission means it replicates P2P for free.
         */
        bonusItem: z.string().optional(),
    }),
    expiresAt: z.string().optional(),
});
export type Mission = z.infer<typeof MissionSchema>;

/** The base type each variant is played on, and whether it needs a `target`. */
const MISSION_VARIANT_BASE: Readonly<Record<MissionVariant, { type: MissionType; needsTarget: boolean }>> = {
    // The target is the attacker's species.
    'bodyguard': { type: 'escort', needsTarget: true },
    // The target is the box (`TREASURE_HUNT_BOX_ID`).
    'treasure-hunt': { type: 'find-item', needsTarget: true },
    'thief': { type: 'defeat-outlaw', needsTarget: false },
    'monster-house': { type: 'defeat-outlaw', needsTarget: false },
    'impostor': { type: 'defeat-outlaw', needsTarget: false },
};

/**
 * The variant a mission is played as: its `variant` when that fits the
 * mission's type and has the target it needs, otherwise undefined, and the
 * mission is the plain base job. Takes only the fields it reads, so a stored
 * job's loose JSON can be asked too: a variant this build does not know is
 * undefined there as well.
 */
export function missionVariantOf(
    mission: Pick<Mission, 'type' | 'target' | 'variant'>,
): MissionVariant | undefined {
    const variant = MissionVariantSchema.safeParse(mission.variant).data;
    if (!variant) return undefined;
    const base = MISSION_VARIANT_BASE[variant];
    if (mission.type !== base.type) return undefined;
    return base.needsTarget && !mission.target ? undefined : variant;
}

/**
 * The shallowest floor a daily board notice of any type may point at. An
 * escort to floor 1 cannot be completed (player report; owner ruling
 * 2026-12-04: an escort to floor 1 should not exist), and no other notice
 * belongs there either (owner, 2026-12-19: a daily rescue on the first floor
 * "shouldn't be possible"). `generateDailyBoard` posts no escort to floor 1
 * on any board, and no notice of any type there on a board from
 * `BOARD_FLOOR_RULE_FROM_DAY` on.
 */
export const MIN_BOARD_TARGET_FLOOR = 2;

/**
 * The first game day (`YYYY-MM-DD`) whose board holds every notice type to
 * `MIN_BOARD_TARGET_FLOOR`. Earlier boards keep their floor-1 rescues,
 * find-item, deliver-item and outlaw notices exactly as they were served,
 * because api-time regenerates a past board to check what it was handed: a
 * turn-in by the notice's id, and an Egg's hatch against the notice's floor
 * (`mintEgg`, for an Egg of any age), which a moved floor would refuse.
 *
 * The deploy rule of the seeded generator pin (`SEEDED_GENERATOR_PINS`, doc
 * 87 §4.3) applies: this day must not start before a deploy carrying it is
 * live on both the client and api-time. It is the day the owner set for the
 * next deploy's generator pin (2026-12-19, for 20; generator 21's row took
 * it on 2026-12-20, #7345); if that deploy slips past it, move both before
 * deploying. Never move it to a day already played.
 */
export const BOARD_FLOOR_RULE_FROM_DAY = '2026-12-23';

/**
 * The first game day (`YYYY-MM-DD`) whose board posts the special jobs
 * (`MissionVariantSchema`, pmd-online #7152). Earlier boards hold none and
 * stay exactly as they were served.
 *
 * `BOARD_FLOOR_RULE_FROM_DAY`'s deploy rule applies: this day must not start
 * before a deploy carrying it is live on both the client and api-time. If
 * that deploy slips past it, move it before deploying. Never move it to a day
 * already played.
 */
export const BOARD_VARIANTS_FROM_DAY = '2026-12-28';

/**
 * The first game day (`YYYY-MM-DD`) whose board points its notices across
 * their dungeon's own floors (`rollDeepTargetFloor`) instead of floors 1 to
 * `BOARD_MAX_TARGET_FLOOR` in every dungeon (owner, 2026-12-19: "there should
 * be larger floor missions that scale with what you unlock"). Earlier boards
 * stay exactly as they were served, for the reasons
 * `BOARD_FLOOR_RULE_FROM_DAY` gives.
 *
 * The same day as `BOARD_VARIANTS_FROM_DAY`, so one deploy covers both, but a
 * constant of its own: neither rule reads the other's day. The same deploy
 * rule applies: it must not start before a deploy carrying it is live on both
 * the client and api-time; if that deploy slips past it, move it before
 * deploying. Never move it to a day already played.
 */
export const BOARD_DEEP_FLOORS_FROM_DAY = '2026-12-28';

/**
 * The first game day (`YYYY-MM-DD`) whose daily jobs come from a pool per
 * dungeon (`daily-pool.ts`; owner, 2026-12-24) instead of the one board for
 * everybody. Every board before it stays exactly as it was served, and its
 * ids stay valid.
 *
 * `BOARD_FLOOR_RULE_FROM_DAY`'s deploy rule applies: this day must not start
 * before a deploy whose client AND api-time both read `dailyJobsFor` and
 * `checkDailyJob` is live. If that deploy slips past it, move it before
 * deploying. Never move it to a day already played.
 */
export const DAILY_POOLS_FROM_DAY = '2027-01-04';

/**
 * The shallowest floor an escort may lead to, on every board: the same floor
 * as `MIN_BOARD_TARGET_FLOOR`, kept under its own name for its importers
 * (pmd-online) and `isUnfinishableEscort`.
 */
export const MIN_ESCORT_FLOOR = MIN_BOARD_TARGET_FLOOR;

/**
 * An escort whose destination is shallower than `MIN_ESCORT_FLOOR`: a job
 * nobody can finish. The board no longer posts one, and a client drops any
 * already taken (pmd-online's load-time mission pass). Takes only the two
 * fields it reads, so a stored job's loose JSON can be asked too.
 */
export function isUnfinishableEscort(mission: Pick<Mission, 'type' | 'targetFloor'>): boolean {
    return mission.type === 'escort' && mission.targetFloor < MIN_ESCORT_FLOOR;
}

/** GET /pmd/board — every daily job of one game day, as the server generated them. */
export const BoardResponseSchema = z.object({
    date: z.string(),
    missions: z.array(MissionSchema),
});

/** POST /pmd/board/complete — one of those jobs, by its id. */
export const CompleteBoardMissionRequestSchema = z.object({
    boardDate: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
    missionId: z.string().max(64),
});

/**
 * Why a claim paid no Post credit, for the ids a client has words for:
 *
 * - `no-run`: the server has no run on record that fits the claim (it was
 *   played offline, say);
 * - `daily-cap`: the account has earned the day's credits of this kind, or been
 *   paid the day's jobs (`dailyJobPayLimit`);
 * - `pair-cap`: these two players have rescued each other as often as counts;
 * - `reward-taken`: the reward went to rescuers who set out earlier.
 */
export const POST_CREDIT_REASONS = ['no-run', 'daily-cap', 'pair-cap', 'reward-taken'] as const;
export type PostCreditReason = (typeof POST_CREDIT_REASONS)[number];

/** True for a reason this client has words for (`POST_CREDIT_REASONS`). */
export function isPostCreditReason(reason: string): reason is PostCreditReason {
    return (POST_CREDIT_REASONS as readonly string[]).includes(reason);
}

/**
 * What a claim paid into the Post Vault, and why it paid nothing (pmd-online
 * doc 100 §6). An optional `postCredit` on the board, rescue and raid answers;
 * absent means the answer does not say, as from an older server.
 */
export const PostCreditSchema = z.object({
    /** Vault Poké this claim was paid; 0 when it was paid none. */
    paid: z.number().int().nonnegative(),
    /**
     * Why `paid` is 0; null when it was paid, or when no reason is given. Any
     * well-formed id parses, so a reason added later never fails an older
     * client: show words only for `isPostCreditReason`.
     */
    reason: z.string().regex(/^[a-z][a-z0-9-]{0,31}$/).nullable(),
});
export type PostCredit = z.infer<typeof PostCreditSchema>;

/** What completing it paid; `alreadyCompleted` replays pay nothing. */
export const CompleteBoardMissionResponseSchema = z.object({
    rpAwarded: z.number().int(),
    moneyAwarded: z.number().int(),
    alreadyCompleted: z.boolean(),
    /** The vault's share of the reward; absent from an older server. */
    postCredit: PostCreditSchema.optional(),
});
