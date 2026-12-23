import assert from 'node:assert/strict';
import { readFileSync, writeFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, it } from 'node:test';
import {
    BOARD_VARIANTS_FROM_DAY, MissionSchema, MissionTypeSchema, MissionVariantSchema, TREASURE_HUNT_BOX_ID,
    generateDailyBoard, missionVariantOf,
} from '../src';
import { generatePlainBoard } from '../src/board-gen';
import type { Mission, MissionType, MissionVariant } from '../src';

/**
 * The special jobs on the daily board, from `BOARD_VARIANTS_FROM_DAY` on.
 * Each is rolled on its notice's own stream, so a board differs from the
 * plain one in `variant` and `target` alone.
 *
 * `daily-board-<first day>.json` pins the first board that posts them
 * (`UPDATE_GOLDENS=1` rewrites it).
 */
const GOLDEN_PATH = resolve(__dirname, '../../test/goldens', `daily-board-${BOARD_VARIANTS_FROM_DAY}.json`);
const FIRST_DAY = Date.parse(`${BOARD_VARIANTS_FROM_DAY}T00:00:00Z`);

function dayKey(offset: number): string {
    return new Date(FIRST_DAY + offset * 86_400_000).toISOString().slice(0, 10);
}

/** The share of its base type's notices each variant should be. */
const RATES: Readonly<Record<MissionVariant, { type: MissionType; rate: number }>> = {
    'bodyguard': { type: 'escort', rate: 1 / 2 },
    'treasure-hunt': { type: 'find-item', rate: 1 / 2 },
    'thief': { type: 'defeat-outlaw', rate: 1 / 4 },
    'monster-house': { type: 'defeat-outlaw', rate: 1 / 4 },
    'impostor': { type: 'defeat-outlaw', rate: 1 / 4 },
};

const DAYS = Array.from({ length: 365 }, (_, i) => dayKey(i));
const missions = DAYS.flatMap(day => generateDailyBoard(day));

void describe('special jobs on the daily board', async () => {
    await it('posts none on any board of the year before, which are the plain boards', () => {
        for (let offset = -365; offset < 0; offset++) {
            const board = generateDailyBoard(dayKey(offset));
            assert.equal(JSON.stringify(board), JSON.stringify(generatePlainBoard(dayKey(offset))), dayKey(offset));
            assert.ok(board.every(notice => !Object.hasOwn(notice, 'variant')), dayKey(offset));
        }
    });

    await it('changes only variant and target, and target only where the job needs its own', () => {
        for (const day of DAYS) {
            const plain = generatePlainBoard(day);
            const board = generateDailyBoard(day);
            assert.equal(board.length, plain.length, day);
            board.forEach((notice, i) => {
                const { variant, ...rest } = notice;
                const ownTarget = variant === 'bodyguard' || variant === 'treasure-hunt';
                const stripped = ownTarget ? { ...rest, target: plain[i].target } : rest;
                // An escort names no target, so putting it back leaves an undefined key JSON drops.
                assert.equal(JSON.stringify(stripped), JSON.stringify(plain[i]), notice.id);
            });
        }
    });

    await it('posts each near its rate, and every one is played as itself', () => {
        for (const variant of MissionVariantSchema.options) {
            const { type, rate } = RATES[variant];
            const base = missions.filter(m => m.type === type);
            const share = base.filter(m => m.variant === variant).length / base.length;
            assert.ok(Math.abs(share - rate) < 0.05, `${variant}: ${share.toFixed(3)} of ${base.length}, want ${rate}`);
        }
        for (const notice of missions) {
            MissionSchema.parse(notice);
            assert.equal(missionVariantOf(notice), notice.variant, notice.id);
        }
    });

    await it('never changes a rescue or a delivery', () => {
        const changed = new Set(missions.filter(m => m.variant).map(m => m.type));
        assert.deepEqual([...changed].sort(), ['defeat-outlaw', 'escort', 'find-item']);
        assert.equal(new Set(missions.map(m => m.type)).size, MissionTypeSchema.options.length);
    });

    await it('sends every outlaw species after a bodyguard client, and a treasure hunt after the box', () => {
        const targets = (variant: MissionVariant): Set<string | undefined> =>
            new Set(missions.filter(m => m.variant === variant).map(m => m.target));
        const outlaws = new Set(missions.filter(m => m.type === 'defeat-outlaw').map(m => m.target));
        assert.deepEqual([...targets('bodyguard')].sort(), [...outlaws].sort());
        assert.deepEqual([...targets('treasure-hunt')], [TREASURE_HUNT_BOX_ID]);
    });

    await it(`pins the ${BOARD_VARIANTS_FROM_DAY} golden`, () => {
        const board = generateDailyBoard(BOARD_VARIANTS_FROM_DAY);
        if (process.env['UPDATE_GOLDENS'] === '1') writeFileSync(GOLDEN_PATH, `${JSON.stringify(board, null, 4)}\n`);
        assert.deepEqual(board, JSON.parse(readFileSync(GOLDEN_PATH, 'utf8')) as Mission[]);
        assert.ok(board.some(notice => notice.variant), 'the first day posts at least one');
    });
});
