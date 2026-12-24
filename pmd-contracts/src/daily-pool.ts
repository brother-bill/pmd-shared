import {
    CLIENT_SPECIES, DAILY_BOARD_MAX_MISSIONS, MISSION_ITEMS, MISSION_TYPES, OUTLAW_SPECIES, boardDifficultyFor, generateDailyBoard,
    rollDeepTargetFloor, withVariant,
} from './board-gen';
import { rollBoardReward } from './board-rewards';
import { DAILY_COMMON_GOODS, DAILY_DUNGEON_THEMES, DAILY_THEMES } from './daily-themes';
import type { BoardDungeon, Mission } from './mission';
import { DAILY_POOLS_FROM_DAY, DEFAULT_BOARD_DUNGEONS } from './mission';
import { hashString, mulberry32, pick } from './rng';

/**
 * The daily jobs from `DAILY_POOLS_FROM_DAY` on (owner, 2026-12-24: up to
 * eight a day for each team, only in dungeons it has reached).
 *
 * Two steps, both pure:
 *
 * 1. **The pool** (`dungeonDailyJobs`): each dungeon has `DAILY_JOBS_PER_DUNGEON`
 *    jobs a day, made from the date and the dungeon alone. They are the same
 *    for everybody, so friends can do the same job.
 * 2. **The selection** (`dailyJobsFor`): which of them one team's board shows,
 *    from the dungeons it has reached and the jobs already on its board today.
 *
 * The game runs both. api-time needs neither the selection nor what a board
 * showed: any job of the day's pool in a dungeon the team has reached is a
 * real one, up to `DAILY_JOBS_MAX` paid for each day (`checkDailyJob`).
 *
 * "Reached" is the caller's to say, always as a set of dungeon ids: the game
 * leaves out a dungeon whose boss belongs to a later story step, and its jobs
 * are never shown. Nothing here knows the story.
 *
 * Never introduce Date.now(), Math.random() or locale calls here: the game and
 * the server must make byte-identical jobs from the same arguments.
 */

/** The jobs each dungeon has a day. Also what a team with one dungeon open is offered. */
export const DAILY_JOBS_PER_DUNGEON = 3;

/**
 * The most daily jobs one team is offered, and paid, for one day. Under
 * `DAILY_BOARD_MAX_MISSIONS`, which sizes the save's mission ledger.
 */
export const DAILY_JOBS_MAX = 8;

/** Of a full board's jobs, how many are in older dungeons, once the team has any. */
const OLDER_JOBS = 3;

/**
 * The newer dungeons of a team that has reached `count`: the last quarter of
 * them, and at least four. A window rather than the last few, so a team at the
 * end of the chain is not sent to the same dungeons every day.
 */
function newerDungeons(count: number): number {
    return Math.max(4, Math.ceil(count / 4));
}

/** How many jobs a team that has reached `count` dungeons is offered: 0, 3, 5, 7, then 8. */
function dailyJobCount(count: number): number {
    return count === 0 ? 0 : Math.min(DAILY_JOBS_MAX, DAILY_JOBS_PER_DUNGEON + 2 * (count - 1));
}

/** `list` without repeats, in an order drawn from `rng` (one draw an entry after the first). */
function shuffled<T>(rng: () => number, list: readonly T[]): T[] {
    const out = [...new Set(list)];
    for (let i = out.length - 1; i > 0; i--) {
        const j = Math.floor(rng() * (i + 1));
        [out[i], out[j]] = [out[j], out[i]];
    }
    return out;
}

const THEMES_BY_DUNGEON = new Map(Object.entries(DAILY_DUNGEON_THEMES));

/** The clients and items that fit a dungeon; a dungeon with no themes takes the old board's. */
function castOf(dungeonId: string): { clients: readonly string[]; goods: readonly string[]; lost: readonly string[] } {
    const themes = THEMES_BY_DUNGEON.get(dungeonId)?.map(theme => DAILY_THEMES[theme]);
    if (!themes) return { clients: CLIENT_SPECIES, goods: MISSION_ITEMS, lost: MISSION_ITEMS };
    const goods = [...DAILY_COMMON_GOODS, ...themes.flatMap(theme => theme.goods)];
    return {
        clients: themes.flatMap(theme => theme.clients),
        goods,
        lost: [...goods, ...themes.flatMap(theme => theme.keepsakes)],
    };
}

/**
 * The jobs `dungeonId` has on `dateUtc`, the same for everybody. Each is of a
 * different type, with a client, a rescue target and an item no other job of
 * the pool names. Floors, pay and special jobs follow the board's own rules
 * (`rollDeepTargetFloor`, `rollBoardReward`, `withVariant`).
 *
 * Empty before `DAILY_POOLS_FROM_DAY`, and for a dungeon `universe` does not hold.
 */
export function dungeonDailyJobs(
    dateUtc: string,
    dungeonId: string,
    universe: readonly BoardDungeon[] = DEFAULT_BOARD_DUNGEONS,
): Mission[] {
    const dungeon = universe.find(entry => entry.id === dungeonId);
    // `YYYY-MM-DD` keys order as strings.
    if (!dungeon || dateUtc < DAILY_POOLS_FROM_DAY) return [];

    const rng = mulberry32(hashString(`daily-pool:${dateUtc}:${dungeonId}`));
    const cast = castOf(dungeonId);
    const types = shuffled(rng, MISSION_TYPES);
    const people = shuffled(rng, cast.clients);
    const goods = shuffled(rng, cast.goods);
    const lost = shuffled(rng, cast.lost);
    const difficulty = boardDifficultyFor(dungeon.index);

    return Array.from({ length: DAILY_JOBS_PER_DUNGEON }, (_, i): Mission => {
        const type = types[i];
        const targetFloor = rollDeepTargetFloor(rng(), type, dungeon.floors);
        const mission: Mission = {
            id: `daily-${dateUtc}-${dungeonId}-${i}`,
            kind: 'daily',
            type,
            dungeonId,
            targetFloor,
            client: people[i],
            difficulty,
            reward: rollBoardReward(rng, difficulty, targetFloor),
            expiresAt: `${dateUtc}T23:59:59.999Z`,
        };
        // Drawn for every job, so what one job is never moves the next one's draws.
        const outlaw = pick(rng, OUTLAW_SPECIES);
        if (type === 'defeat-outlaw') mission.target = outlaw;
        // The one after the clients: nobody is asked to rescue the client.
        else if (type === 'rescue') mission.target = people[DAILY_JOBS_PER_DUNGEON];
        else if (type === 'deliver-item') mission.target = goods[0];
        // The day's delivery here asks for `goods[0]`, so the lost item is another one.
        else if (type === 'find-item') mission.target = lost.find(item => item !== goods[0]);
        return withVariant(mission, `${mission.id}:variant`);
    });
}

/** What a daily job's id says. `dungeonId` is null for a job of the old board, whose id carries none. */
export interface DailyJobId {
    dateUtc: string;
    dungeonId: string | null;
    index: number;
}

/**
 * Reads a daily job's id: `daily-<date>-<dungeon>-<index>`, or the old
 * board's `daily-<date>-<index>`. Null for anything else. An id that reads
 * well need not be a job: `findDailyJob` says whether it is.
 */
export function parseDailyJobId(id: string): DailyJobId | null {
    const match = /^daily-(\d{4}-\d{2}-\d{2})-(?:([a-z0-9-]+)-)?(0|[1-9]\d?)$/.exec(id);
    if (!match) return null;
    return { dateUtc: match[1], dungeonId: (match[2] as string | undefined) ?? null, index: Number(match[3]) };
}

/**
 * The daily job with this id, made again from the id alone, or null when no
 * such job was ever posted. Answers for the old board's days too.
 */
export function findDailyJob(id: string, universe: readonly BoardDungeon[] = DEFAULT_BOARD_DUNGEONS): Mission | null {
    const parsed = parseDailyJobId(id);
    if (!parsed) return null;
    const { dateUtc, dungeonId } = parsed;
    const day = dateUtc < DAILY_POOLS_FROM_DAY
        ? generateDailyBoard(dateUtc, universe)
        : dungeonDailyJobs(dateUtc, dungeonId ?? '', universe);
    return day.find(job => job.id === id) ?? null;
}

/**
 * A fresh board for a team that has reached `reached` (newest first): `count`
 * jobs, `OLDER_JOBS` of them in older dungeons and the rest in newer ones,
 * newer first.
 *
 * Which dungeons stand for each half is an order of the DAY's, never the
 * team's, so two teams that have come about as far are mostly offered the same
 * jobs. The newest dungeon is always first, and a dungeon gets a second job
 * only once every other in its half has one.
 */
function freshBoard(dateUtc: string, reached: readonly BoardDungeon[], universe: readonly BoardDungeon[]): Mission[] {
    const count = dailyJobCount(reached.length);
    const turns = new Map(reached.map(dungeon => [dungeon.id, mulberry32(hashString(`daily-turn:${dateUtc}:${dungeon.id}`))()]));
    const byTurn = (a: BoardDungeon, b: BoardDungeon) => turns.get(a.id)! - turns.get(b.id)! || a.index - b.index;

    const window = newerDungeons(reached.length);
    const newer = [...reached.slice(0, 1), ...reached.slice(1, window).sort(byTurn)];
    const older = reached.slice(window).sort(byTurn).slice(0, OLDER_JOBS);

    const jobsIn = (dungeons: readonly BoardDungeon[], wanted: number): Mission[] => {
        const pools = dungeons.map(dungeon => dungeonDailyJobs(dateUtc, dungeon.id, universe));
        return Array.from({ length: DAILY_JOBS_PER_DUNGEON }, (_, i) => pools.map(pool => pool[i])).flat().slice(0, wanted);
    };
    return [...jobsIn(newer, count - older.length), ...jobsIn(older, older.length)];
}

/**
 * One team's daily jobs for `dateUtc`, at most `DAILY_JOBS_MAX`.
 *
 * Give back as `posted` the ids this answered earlier the same day, and the
 * board is stable: every job already on it stays, in its place, and a dungeon
 * reached since adds jobs after them while there is room. A full board takes
 * no more until tomorrow, so every job a team is shown can be paid. Without
 * `posted` the answer is the board of a team that had this reach all day.
 *
 * Before `DAILY_POOLS_FROM_DAY` this is the old board, unchanged, less the
 * jobs in dungeons the team has not reached.
 *
 * @param reached - ids of the dungeons whose jobs the team may be shown
 * @param posted - ids of the jobs already on this team's board today; ids that
 *   are no job of the day are ignored
 */
export function dailyJobsFor(
    { dateUtc, reached, posted }: { dateUtc: string; reached: Iterable<string>; posted: Iterable<string> },
    universe: readonly BoardDungeon[] = DEFAULT_BOARD_DUNGEONS,
): Mission[] {
    const inReach = new Set(reached);
    const shown = new Set(posted);
    if (dateUtc < DAILY_POOLS_FROM_DAY) {
        return generateDailyBoard(dateUtc, universe).filter(job => inReach.has(job.dungeonId) || shown.has(job.id));
    }

    const kept = [...shown]
        .filter(id => parseDailyJobId(id)?.dateUtc === dateUtc)
        .flatMap(id => findDailyJob(id, universe) ?? [])
        .slice(0, DAILY_JOBS_MAX);
    const keptIds = new Set(kept.map(job => job.id));
    const keptDungeons = new Set(kept.map(job => job.dungeonId));

    const newestFirst = universe.filter(dungeon => inReach.has(dungeon.id)).sort((a, b) => b.index - a.index);
    const fresh = freshBoard(dateUtc, newestFirst, universe).filter(job => !keptIds.has(job.id));
    // A dungeon with nothing on the board yet goes first: it is the one just reached.
    const added = [
        ...fresh.filter(job => !keptDungeons.has(job.dungeonId)),
        ...fresh.filter(job => keptDungeons.has(job.dungeonId)),
    ].slice(0, Math.max(0, dailyJobCount(newestFirst.length) - kept.length));
    return [...kept, ...added];
}

/** The most daily jobs a team is paid for `dateUtc`: every one of the old board's, or `DAILY_JOBS_MAX`. */
export function dailyJobPayLimit(dateUtc: string): number {
    return dateUtc < DAILY_POOLS_FROM_DAY ? DAILY_BOARD_MAX_MISSIONS : DAILY_JOBS_MAX;
}

/**
 * Why a daily job is not paid:
 *
 * - `unknown`: no such job on that day;
 * - `not-reached`: its dungeon is not one the team has reached;
 * - `already-paid`: this job was paid before;
 * - `day-full`: the day's jobs are all paid (`dailyJobPayLimit`).
 */
export type DailyJobRefusal = 'unknown' | 'not-reached' | 'already-paid' | 'day-full';

/** `checkDailyJob`'s answer. `paidCount` is how many of the day's jobs were paid before this one. */
export type DailyJobCheck =
    | { ok: true; mission: Mission; paidCount: number }
    | { ok: false; reason: DailyJobRefusal; paidCount: number };

/**
 * Whether `missionId` is a real job of `dateUtc` this team can be paid for.
 * The job answered is made here from the id: pay from it, never from anything
 * a client sent. Answers for the old board's days too.
 *
 * Which jobs the team's board showed is not asked. A pool job in a dungeon the
 * team has reached is always real, so an accepted job stays valid whatever the
 * team reaches later that day, on whichever device.
 *
 * @param reached - ids of the dungeons the team has reached
 * @param paidIds - ids of the daily jobs this team was already paid for; those
 *   of other days are not counted, so a job of yesterday's counts for yesterday
 */
export function checkDailyJob(
    { dateUtc, missionId, reached, paidIds }: {
        dateUtc: string;
        missionId: string;
        reached: Iterable<string>;
        paidIds: Iterable<string>;
    },
    universe: readonly BoardDungeon[] = DEFAULT_BOARD_DUNGEONS,
): DailyJobCheck {
    const paid = new Set([...paidIds].filter(id => parseDailyJobId(id)?.dateUtc === dateUtc));
    const paidCount = paid.size;
    const refuse = (reason: DailyJobRefusal): DailyJobCheck => ({ ok: false, reason, paidCount });

    const mission = parseDailyJobId(missionId)?.dateUtc === dateUtc ? findDailyJob(missionId, universe) : null;
    if (!mission) return refuse('unknown');
    if (paid.has(missionId)) return refuse('already-paid');
    if (!new Set(reached).has(mission.dungeonId)) return refuse('not-reached');
    if (paidCount >= dailyJobPayLimit(dateUtc)) return refuse('day-full');
    return { ok: true, mission, paidCount };
}
