import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import {
    BoardResponseSchema, MissionSchema, MissionTypeSchema, MissionVariantSchema,
    TREASURE_HUNT_BOX_ID, generateDailyBoard, missionVariantOf, tradeRuleFor,
} from '../src';
import type { Mission, MissionType, MissionVariant } from '../src';

/** Each variant's base type, written out here so a wrong table row fails. */
const BASE: Readonly<Record<MissionVariant, MissionType>> = {
    'bodyguard': 'escort',
    'treasure-hunt': 'find-item',
    'thief': 'defeat-outlaw',
    'monster-house': 'defeat-outlaw',
    'impostor': 'defeat-outlaw',
};
const NEEDS_TARGET: readonly MissionVariant[] = ['bodyguard', 'treasure-hunt'];

/** A mission as it arrives, before any parse: `extra` may hold anything. */
function wire(type: MissionType, extra: Readonly<Record<string, unknown>> = {}): Record<string, unknown> {
    return {
        id: 'daily-1', kind: 'daily', type, dungeonId: 'tiny-woods', targetFloor: 3,
        client: 'Caterpie', difficulty: 1, reward: { money: 100, rp: 10 }, ...extra,
    };
}

function mission(type: MissionType, extra: Readonly<Record<string, unknown>> = {}): Mission {
    return MissionSchema.parse(wire(type, extra));
}

void describe('mission variants', async () => {
    await it('knows the five special jobs, and adds no mission type', () => {
        assert.deepEqual([...MissionVariantSchema.options].sort(), Object.keys(BASE).sort());
        assert.deepEqual(MissionTypeSchema.options, ['rescue', 'defeat-outlaw', 'find-item', 'deliver-item', 'escort']);
    });

    for (const variant of MissionVariantSchema.options) {
        await it(`${variant}: a variant of ${BASE[variant]} and of nothing else`, () => {
            for (const type of MissionTypeSchema.options) {
                const job = mission(type, { variant, target: 'Rattata' });
                assert.equal(job.variant, variant, 'the field itself survives the parse');
                assert.equal(missionVariantOf(job), type === BASE[variant] ? variant : undefined, type);
            }
        });

        const needsTarget = NEEDS_TARGET.includes(variant);
        await it(`${variant}: ${needsTarget ? 'plays as the base job' : 'still holds'} without a target`, () => {
            const expected = needsTarget ? undefined : variant;
            assert.equal(missionVariantOf(mission(BASE[variant], { variant })), expected);
            assert.equal(missionVariantOf(mission(BASE[variant], { variant, target: '' })), expected);
        });
    }

    await it('reads a treasure hunt for the box, which is a real item', () => {
        assert.ok(tradeRuleFor(TREASURE_HUNT_BOX_ID));
        const hunt = mission('find-item', { variant: 'treasure-hunt', target: TREASURE_HUNT_BOX_ID });
        assert.equal(missionVariantOf(hunt), 'treasure-hunt');
    });

    await it('parses a variant it does not know as no variant, on a mission and on a board', () => {
        for (const variant of ['gold-rush', 'constructor', '', 7, null, {}]) {
            const raw = wire('escort', { variant, target: 'Rattata' });
            const parsed = MissionSchema.parse(raw);
            assert.equal(parsed.variant, undefined, String(variant));
            assert.equal(missionVariantOf(parsed), undefined);
            // On the wire again it is the mission without the field.
            assert.equal(JSON.stringify(parsed), JSON.stringify(mission('escort', { target: 'Rattata' })));

            const board = BoardResponseSchema.parse({ date: '2026-12-22', missions: [raw, wire('rescue')] });
            assert.equal(board.missions.length, 2);
        }
    });

    await it('reads an unknown variant on an unparsed job as no variant', () => {
        for (const variant of ['gold-rush', 'constructor']) {
            const stored = wire('escort', { variant, target: 'Rattata' }) as unknown as Mission;
            assert.equal(missionVariantOf(stored), undefined, variant);
        }
    });

    await it('parses a mission with no variant exactly as before, with no new key', () => {
        for (const type of MissionTypeSchema.options) {
            const raw = wire(type, { target: 'Rattata' });
            const parsed = MissionSchema.parse(raw);
            assert.deepStrictEqual(parsed, raw);
            assert.ok(!Object.hasOwn(parsed, 'variant'));
            assert.equal(missionVariantOf(parsed), undefined);
        }
    });

    await it('is on no daily board notice yet', () => {
        for (const date of ['2026-01-04', '2026-12-22', '2026-12-23', '2027-03-01']) {
            for (const notice of generateDailyBoard(date)) {
                assert.ok(!Object.hasOwn(notice, 'variant'), `${date} ${notice.id}`);
            }
        }
    });
});
