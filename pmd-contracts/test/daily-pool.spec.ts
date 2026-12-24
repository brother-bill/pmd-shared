import assert from 'node:assert/strict';
import { readFileSync, writeFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, it } from 'node:test';
import {
    BOARD_REWARD_TUNING, CompleteBoardMissionRequestSchema, DAILY_BOARD_MAX_MISSIONS, DAILY_JOBS_MAX, DAILY_JOBS_PER_DUNGEON,
    DAILY_POOLS_FROM_DAY, DEFAULT_BOARD_DUNGEONS, MissionSchema, MissionTypeSchema, SAVE_LIMITS, TRADE_RULES, TREASURE_HUNT_BOX_ID,
    boardDifficultyFor, checkDailyJob, dailyJobPayLimit, dailyJobsFor, dungeonDailyJobs, findDailyJob, generateDailyBoard,
    missionVariantOf, mulberry32, parseDailyJobId, speciesByName,
} from '../src';
import type { Mission } from '../src';
import { DAILY_COMMON_GOODS, DAILY_DUNGEON_THEMES, DAILY_THEMES } from '../src/daily-themes';

/**
 * The daily jobs from a pool per dungeon (`daily-pool.ts`), from
 * `DAILY_POOLS_FROM_DAY` on.
 *
 * `daily-pool-<first day>.json` pins two dungeons' pools and three teams'
 * boards on the first day (`UPDATE_GOLDENS=1` rewrites it).
 */
const GOLDEN_PATH = resolve(__dirname, '../../test/goldens', `daily-pool-${DAILY_POOLS_FROM_DAY}.json`);
const START = Date.parse(`${DAILY_POOLS_FROM_DAY}T00:00:00Z`);
const dayKey = (offset: number) => new Date(START + offset * 86_400_000).toISOString().slice(0, 10);
const DAY = DAILY_POOLS_FROM_DAY;
const DAY_BEFORE = dayKey(-1);

/** The first `count` dungeons of the chain. */
const first = (count: number) => DEFAULT_BOARD_DUNGEONS.slice(0, count).map(dungeon => dungeon.id);
const ALL = first(DEFAULT_BOARD_DUNGEONS.length);
const board = (dateUtc: string, reached: readonly string[], posted: readonly string[] = []) =>
    dailyJobsFor({ dateUtc, reached, posted });
const idsOf = (jobs: readonly Mission[]) => jobs.map(job => job.id);

const YEAR = Array.from({ length: 365 }, (_, i) => dayKey(i));
const DAYS = YEAR.slice(0, 60);
const everyJob = DAYS.flatMap(day => ALL.flatMap(id => dungeonDailyJobs(day, id)));

void describe('the daily pool of a dungeon', async () => {
    await it('is a fixed list, the same however it is asked for', () => {
        for (const id of ALL) {
            const pool = dungeonDailyJobs(DAY, id);
            assert.equal(pool.length, DAILY_JOBS_PER_DUNGEON, id);
            assert.equal(JSON.stringify(dungeonDailyJobs(DAY, id)), JSON.stringify(pool), id);
            // The rest of the universe, and its order, has no say in it.
            const alone = DEFAULT_BOARD_DUNGEONS.filter(dungeon => dungeon.id === id);
            assert.equal(JSON.stringify(dungeonDailyJobs(DAY, id, alone)), JSON.stringify(pool), id);
        }
        assert.notDeepEqual(dungeonDailyJobs(DAY, 'tiny-woods'), dungeonDailyJobs(dayKey(1), 'tiny-woods'));
    });

    await it('has none before the first day, or for a dungeon there is not', () => {
        assert.deepEqual(dungeonDailyJobs(DAY_BEFORE, 'tiny-woods'), []);
        assert.deepEqual(dungeonDailyJobs(DAY, 'no-such-place'), []);
        assert.deepEqual(dungeonDailyJobs(DAY, 'constructor'), []);
    });

    await it('holds real jobs: the schema, the dungeon’s stars and floors, and ids a claim can carry', () => {
        const dungeons = new Map(DEFAULT_BOARD_DUNGEONS.map(dungeon => [dungeon.id, dungeon]));
        assert.equal(new Set(idsOf(everyJob)).size, everyJob.length);
        for (const job of everyJob) {
            assert.deepEqual(MissionSchema.parse(job), job);
            const dungeon = dungeons.get(job.dungeonId)!;
            assert.equal(job.difficulty, boardDifficultyFor(dungeon.index), job.id);
            assert.ok(job.targetFloor >= 2 && job.targetFloor <= dungeon.floors, `${job.id} B${job.targetFloor}F`);
            assert.equal(missionVariantOf(job), job.variant, job.id);
            assert.equal(job.target === undefined, job.type === 'escort' && !job.variant, job.id);
            CompleteBoardMissionRequestSchema.parse({ boardDate: job.id.slice(6, 16), missionId: job.id });
        }
    });

    await it('never repeats a type, a person or an item in one pool', () => {
        for (const day of DAYS) {
            for (const id of ALL) {
                const pool = dungeonDailyJobs(day, id);
                assert.equal(new Set(pool.map(job => job.type)).size, pool.length, `${day} ${id}`);
                const people = [...pool.map(job => job.client), ...pool.filter(job => job.type === 'rescue').map(job => job.target)];
                assert.equal(new Set(people).size, people.length, `${day} ${id}`);
                const items = pool.filter(job => job.type === 'find-item' || job.type === 'deliver-item').map(job => job.target);
                assert.equal(new Set(items).size, items.length, `${day} ${id}`);
            }
        }
        const share = (type: string) => everyJob.filter(job => job.type === type).length / everyJob.length;
        for (const type of MissionTypeSchema.options) assert.ok(Math.abs(share(type) - 0.2) < 0.02, `${type}: ${share(type)}`);
    });
});

void describe('who asks, and what they lost', async () => {
    await it('gives every dungeon a theme, and only real dungeons one', () => {
        assert.deepEqual(Object.keys(DAILY_DUNGEON_THEMES), ALL);
        for (const [id, themes] of Object.entries(DAILY_DUNGEON_THEMES)) assert.ok(themes.length > 0, id);
    });

    await it('fits the dungeon', () => {
        for (const job of everyJob) {
            const themes = DAILY_DUNGEON_THEMES[job.dungeonId].map(theme => DAILY_THEMES[theme]);
            const clients = themes.flatMap(theme => theme.clients);
            const goods = [...DAILY_COMMON_GOODS, ...themes.flatMap(theme => theme.goods)];
            assert.ok(clients.includes(job.client), `${job.id}: ${job.client}`);
            if (job.type === 'rescue') assert.ok(clients.includes(job.target!), `${job.id}: ${String(job.target)}`);
            if (job.type === 'deliver-item') assert.ok(goods.includes(job.target!), `${job.id}: ${String(job.target)}`);
            if (job.type === 'find-item' && !job.variant) {
                assert.ok([...goods, ...themes.flatMap(theme => theme.keepsakes)].includes(job.target!), `${job.id}: ${String(job.target)}`);
            }
        }
    });

    await it('uses every client and item it lists, many more than the old board', () => {
        const themes = Object.values(DAILY_THEMES);
        const listed = new Set(themes.flatMap(theme => theme.clients));
        assert.deepEqual(new Set(everyJob.map(job => job.client)), listed);
        assert.ok(listed.size > 100, String(listed.size));
        const items = new Set(everyJob.filter(job => job.type === 'find-item').map(job => job.target));
        items.delete(TREASURE_HUNT_BOX_ID);
        assert.deepEqual(items, new Set([...DAILY_COMMON_GOODS, ...themes.flatMap(theme => [...theme.goods, ...theme.keepsakes])]));
    });

    await it('names species and items the catalogues know: first stages, and nothing dear', () => {
        for (const theme of Object.values(DAILY_THEMES)) {
            for (const name of theme.clients) {
                const species = speciesByName(name);
                assert.ok(species && species.forme === '' && species.prevo === null && species.evos.length > 0, name);
            }
            for (const id of [...DAILY_COMMON_GOODS, ...theme.goods, ...theme.keepsakes]) {
                assert.ok(Object.hasOwn(TRADE_RULES, id), id);
                assert.ok(TRADE_RULES[id].refBuy <= 150, `${id} costs ${TRADE_RULES[id].refBuy}`);
            }
        }
    });

    await it('falls back on the old board’s names for a dungeon with no theme', () => {
        const pool = dungeonDailyJobs(DAY, 'new-place', [{ id: 'new-place', index: 40, floors: 20 }]);
        assert.equal(pool.length, DAILY_JOBS_PER_DUNGEON);
        for (const job of pool) MissionSchema.parse(job);
    });
});

void describe('dailyJobsFor: one team’s board', async () => {
    await it('offers 3, 5, 7, then the full 8 from four dungeons on', () => {
        const sizes = [0, 1, 2, 3, 4, 5, 8, 12, 30, 104].map(count => board(DAY, first(count)).length);
        assert.deepEqual(sizes, [0, 3, 5, 7, 8, 8, 8, 8, 8, 8]);
        assert.equal(DAILY_JOBS_MAX, 8);
    });

    await it('only names dungeons in the set it is given, which need not be the first ones', () => {
        const reached = ['tiny-woods', 'mt-thunder', 'western-cave', 'sky-tower', 'ice-maze', 'mt-horn'];
        for (const day of DAYS) {
            const jobs = board(day, [...reached, 'no-such-place']);
            assert.equal(jobs.length, DAILY_JOBS_MAX);
            for (const job of jobs) assert.ok(reached.includes(job.dungeonId), job.id);
            // The order the caller holds them in has no say.
            assert.deepEqual(idsOf(jobs), idsOf(board(day, [...reached].reverse())));
        }
    });

    await it('puts newer dungeons first, the newest always, with a few older ones', () => {
        for (const count of [12, 30, 104]) {
            const newest = ALL[count - 1];
            const newer = new Set(ALL.slice(count - Math.max(4, Math.ceil(count / 4)), count));
            const olderSeen = new Set<string>();
            for (const day of YEAR) {
                const jobs = board(day, first(count));
                assert.equal(jobs[0].dungeonId, newest);
                assert.deepEqual(jobs.map(job => newer.has(job.dungeonId)), [true, true, true, true, true, false, false, false]);
                assert.equal(new Set(jobs.slice(5).map(job => job.dungeonId)).size, 3, 'older ones in three places');
                for (const job of jobs.slice(5)) olderSeen.add(job.dungeonId);
            }
            assert.equal(olderSeen.size, count - newer.size, `every older dungeon of ${count} has its day`);
        }
    });

    await it('offers two teams that have come about as far mostly the same jobs', () => {
        let shared = 0;
        for (const day of DAYS) {
            const other = new Set(idsOf(board(day, first(29))));
            shared += board(day, first(30)).filter(job => other.has(job.id)).length;
        }
        assert.ok(shared / DAYS.length > 5, String(shared / DAYS.length));
    });

    await it('adds the jobs of a dungeon opened at noon, and takes none off', () => {
        for (const day of DAYS) {
            const morning = idsOf(board(day, first(1)));
            const noon = board(day, first(2), morning);
            assert.deepEqual(idsOf(noon).slice(0, 3), morning);
            assert.deepEqual(noon.slice(3).map(job => job.dungeonId), ['frosty-forest', 'frosty-forest']);
            // An older dungeon opened late counts the same.
            const gap = ['tiny-woods', 'mt-blaze'];
            const late = board(day, [...gap, 'frosty-forest'], idsOf(board(day, gap)));
            assert.deepEqual(late.slice(5).map(job => job.dungeonId), ['frosty-forest', 'frosty-forest']);
        }
    });

    await it('keeps every job through any order of unlocks, never past eight', () => {
        const rng = mulberry32(7704);
        for (const day of DAYS) {
            const reached: string[] = [];
            let posted: string[] = [];
            for (let step = 0; step < 12; step++) {
                const opened = 1 + Math.floor(rng() * 5);
                for (let i = 0; i < opened; i++) reached.push(ALL[Math.floor(rng() * ALL.length)]);
                const next = idsOf(board(day, reached, posted));
                assert.deepEqual(next.slice(0, posted.length), posted, `${day} step ${step}`);
                assert.equal(next.length, Math.min(DAILY_JOBS_MAX, 1 + 2 * new Set(reached).size), `${day} step ${step}`);
                assert.equal(new Set(next).size, next.length);
                assert.deepEqual(idsOf(board(day, reached, next)), next, 'asked again, the same board');
                posted = next;
            }
        }
    });

    await it('keeps a posted job even where its dungeon is not in the set, and ignores ids that are no job of the day', () => {
        const posted = idsOf(board(DAY, ['mt-horn']));
        assert.deepEqual(idsOf(board(DAY, ['tiny-woods'], posted)), posted);
        const strays = [`daily-${DAY}-0`, `daily-${DAY}-tiny-woods-9`, `daily-${dayKey(1)}-tiny-woods-0`, `daily-${DAY_BEFORE}-0`, 'story-1', ''];
        assert.deepEqual(idsOf(board(DAY, first(4), strays)), idsOf(board(DAY, first(4))));
        assert.equal(board(DAY, first(4), idsOf(ALL.flatMap(id => dungeonDailyJobs(DAY, id)))).length, DAILY_JOBS_MAX);
    });
});

void describe(`the days before ${DAILY_POOLS_FROM_DAY}`, async () => {
    await it('keep the old board, less the dungeons not reached', () => {
        for (let offset = -365; offset < 0; offset++) {
            const day = dayKey(offset);
            const old = generateDailyBoard(day);
            assert.equal(JSON.stringify(board(day, ALL)), JSON.stringify(old), day);
            const reached = new Set(first(12));
            assert.deepEqual(board(day, first(12)), old.filter(job => reached.has(job.dungeonId)), day);
            assert.deepEqual(board(day, [], [old[3].id]), [old[3]], day);
        }
    });

    await it('keep their ids, which are none of a later day’s', () => {
        for (const job of generateDailyBoard(DAY_BEFORE)) {
            assert.deepEqual(parseDailyJobId(job.id), { dateUtc: DAY_BEFORE, dungeonId: null, index: Number(job.id.slice(17)) });
            assert.deepEqual(findDailyJob(job.id), job);
        }
        assert.equal(findDailyJob(`daily-${DAY}-0`), null);
        assert.equal(findDailyJob(`daily-${DAY_BEFORE}-tiny-woods-0`), null);
    });
});

void describe('ids', async () => {
    await it('carry the date, the dungeon and the index, and find their job', () => {
        for (const job of dungeonDailyJobs(DAY, 'sky-peak-7th-pass')) assert.deepEqual(findDailyJob(job.id), job);
        assert.deepEqual(parseDailyJobId('daily-2027-02-03-sky-peak-7th-pass-2'), {
            dateUtc: '2027-02-03', dungeonId: 'sky-peak-7th-pass', index: 2,
        });
        for (const job of everyJob.slice(0, 3 * ALL.length)) {
            assert.deepEqual(parseDailyJobId(job.id), { dateUtc: DAY, dungeonId: job.dungeonId, index: Number(job.id.at(-1)) });
        }
    });

    await it('are read exactly', () => {
        for (const id of [
            '', 'daily-', 'story-mt-horn', `daily-${DAY}`, `daily-${DAY}-tiny-woods`, `daily-${DAY}-tiny-woods-01`,
            `daily-${DAY}-tiny-woods-1 `, `daily-${DAY}-Tiny-Woods-1`, `xdaily-${DAY}-1`,
        ]) assert.equal(parseDailyJobId(id), null, id);
        assert.equal(findDailyJob(`daily-${DAY}-tiny-woods-3`), null);
        assert.equal(findDailyJob(`daily-${DAY}-tiny-woods--1`), null);
    });
});

void describe('checkDailyJob', async () => {
    const reached = first(12);
    const jobs = board(DAY, reached);
    const check = (missionId: string, paidIds: readonly string[] = [], dateUtc = DAY) =>
        checkDailyJob({ dateUtc, missionId, reached, paidIds });

    await it('answers the job as made here, and how many were paid before it', () => {
        jobs.forEach((job, i) => {
            assert.deepEqual(check(job.id, idsOf(jobs.slice(0, i))), { ok: true, mission: job, paidCount: i });
        });
    });

    await it('takes any job of the pool in a reached dungeon, so an accepted one stays valid', () => {
        for (const id of reached) for (const job of dungeonDailyJobs(DAY, id)) assert.equal(check(job.id).ok, true, job.id);
    });

    await it('refuses, each with its reason', () => {
        const reason = (answer: ReturnType<typeof check>) => (answer.ok ? 'ok' : answer.reason);
        assert.equal(reason(check(`daily-${DAY}-tiny-woods-3`)), 'unknown');
        assert.equal(reason(check(`daily-${DAY}-0`)), 'unknown');
        assert.equal(reason(check('nonsense')), 'unknown');
        assert.equal(reason(check(jobs[0].id, [], dayKey(1))), 'unknown', 'another day’s job');
        assert.equal(reason(check(`daily-${DAY}-silent-chasm-0`)), 'not-reached');
        assert.equal(reason(check(jobs[0].id, [jobs[0].id])), 'already-paid');
        const ninth = dungeonDailyJobs(DAY, 'tiny-woods').find(job => !idsOf(jobs).includes(job.id))!;
        assert.deepEqual(check(ninth.id, idsOf(jobs)), { ok: false, reason: 'day-full', paidCount: DAILY_JOBS_MAX });
    });

    await it('counts each paid job of the day once, and none of another day', () => {
        const yesterday = idsOf(generateDailyBoard(DAY_BEFORE));
        const paid = [jobs[1].id, jobs[1].id, ...yesterday, 'story-1'];
        assert.deepEqual(check(jobs[0].id, paid), { ok: true, mission: jobs[0], paidCount: 1 });
    });

    await it('pays the whole of an old board', () => {
        const daysBack = Array.from({ length: 60 }, (_, i) => dayKey(-1 - i));
        const day = daysBack.find(key => generateDailyBoard(key).length === DAILY_BOARD_MAX_MISSIONS)!;
        const old = generateDailyBoard(day);
        assert.equal(dailyJobPayLimit(day), old.length);
        const last = old[old.length - 1];
        assert.deepEqual(
            checkDailyJob({ dateUtc: day, missionId: last.id, reached: ALL, paidIds: idsOf(old.slice(0, -1)) }),
            { ok: true, mission: last, paidCount: old.length - 1 },
        );
    });
});

void describe('what the save and the pay curve are sized for', async () => {
    await it('leaves fewer claimed jobs a day than the ledger’s window counts on', () => {
        assert.equal(DAILY_BOARD_MAX_MISSIONS, 12);
        assert.ok(dailyJobPayLimit(DAY) <= dailyJobPayLimit(DAY_BEFORE));
        // pmd-online keeps claimed jobs of eight board days.
        assert.ok(8 * DAILY_BOARD_MAX_MISSIONS <= SAVE_LIMITS.missionsMax / 2);
    });

    await it('pays by the board’s own curve', () => {
        const { base, floorDepthBonus, jitterSteps, moneyRoundTo } = BOARD_REWARD_TUNING;
        for (const job of everyJob) {
            const flat = base[job.difficulty as 1].money * (1 + (job.targetFloor - 1) * floorDepthBonus);
            assert.ok(job.reward.money >= flat * (1 + Math.min(...jitterSteps)) - moneyRoundTo, job.id);
            assert.ok(job.reward.money <= flat * (1 + Math.max(...jitterSteps)) + moneyRoundTo, job.id);
        }
    });

    await it(`pins the ${DAILY_POOLS_FROM_DAY} golden`, () => {
        const made = {
            pools: { 'tiny-woods': dungeonDailyJobs(DAY, 'tiny-woods'), 'silent-chasm': dungeonDailyJobs(DAY, 'silent-chasm') },
            boards: { 1: idsOf(board(DAY, first(1))), 12: idsOf(board(DAY, first(12))), 104: idsOf(board(DAY, ALL)) },
        };
        const text = JSON.stringify(made, null, 4);
        if (process.env['UPDATE_GOLDENS'] === '1') writeFileSync(GOLDEN_PATH, `${text}\n`);
        assert.deepEqual(JSON.parse(text), JSON.parse(readFileSync(GOLDEN_PATH, 'utf8')));
    });
});
