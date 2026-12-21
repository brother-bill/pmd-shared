import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import {
    ACCESSORY_FIT_RULES,
    ACCESSORY_FIT_SLOTS,
    WORLD_PRESENCE_DIRS,
    WORLD_PRESENCE_LIMITS,
    formatAccessoryFitTokens,
    isWorldPresenceValue,
    parseAccessoryFitTokens,
    type AccessoryFit,
} from '../src';

/** Every slot at the far corner of every range, the longest tokens there are. */
const MAXIMAL: AccessoryFit = Object.fromEntries(
    ACCESSORY_FIT_SLOTS.map(slot => [
        slot,
        {
            x: ACCESSORY_FIT_RULES.x.min,
            y: ACCESSORY_FIT_RULES.y.min,
            rotation: ACCESSORY_FIT_RULES.rotation.min,
            layer: 'behind',
        },
    ]),
);

const ID_RE = new RegExp(`^[a-z0-9][a-z0-9_-]{0,${WORLD_PRESENCE_LIMITS.accessoryIdMaxChars - 1}}$`);

void describe('accessory fit: the rules (parent #7316, option A)', () => {
    void it('keeps the decided numbers in one block', () => {
        assert.deepEqual(ACCESSORY_FIT_RULES.slots, ['hat', 'face', 'neck']);
        assert.deepEqual(ACCESSORY_FIT_RULES.x, { min: -6, max: 6, step: 1 });
        assert.deepEqual(ACCESSORY_FIT_RULES.y, { min: -8, max: 8, step: 1 });
        assert.deepEqual(ACCESSORY_FIT_RULES.rotation, { min: -30, max: 30, step: 5 });
        assert.deepEqual(ACCESSORY_FIT_RULES.layers, ['auto', 'front', 'behind']);
        assert.equal(ACCESSORY_FIT_SLOTS, ACCESSORY_FIT_RULES.slots);
    });

    void it('mirrors x on the left side and straight up, and keeps it on the right side and straight down', () => {
        assert.deepEqual([...ACCESSORY_FIT_RULES.facingsAsStored].sort(), [
            'down',
            'down-right',
            'right',
            'up-right',
        ]);
        assert.deepEqual([...ACCESSORY_FIT_RULES.facingsMirrored].sort(), [
            'down-left',
            'left',
            'up',
            'up-left',
        ]);
        // Every facing is one or the other, never both.
        assert.deepEqual(
            [...ACCESSORY_FIT_RULES.facingsAsStored, ...ACCESSORY_FIT_RULES.facingsMirrored].sort(),
            [...WORLD_PRESENCE_DIRS].sort(),
        );
    });
});

void describe('accessory fit: tokens', () => {
    void it('writes the documented example', () => {
        assert.deepEqual(
            formatAccessoryFitTokens({ hat: { x: 2, y: -1, rotation: 15, layer: 'behind' } }),
            ['hat_2_-1_b_r15'],
        );
        assert.deepEqual(parseAccessoryFitTokens(['hat_2_-1_b_r15']), {
            hat: { x: 2, y: -1, rotation: 15, layer: 'behind' },
        });
    });

    void it('leaves out the parts at their default, and writes nothing for a default nudge', () => {
        assert.deepEqual(
            formatAccessoryFitTokens({
                hat: { x: 0, y: 0, rotation: 0, layer: 'auto' },
                face: { x: 1, y: 0, rotation: 0, layer: 'auto' },
                neck: { x: 0, y: 0, rotation: -5, layer: 'front' },
            }),
            ['face_1_0', 'neck_0_0_f_r-5'],
        );
        assert.deepEqual(formatAccessoryFitTokens({}), []);
        assert.deepEqual(formatAccessoryFitTokens({ hat: { x: 0.2, y: -0.4, rotation: 2, layer: 'auto' } }), []);
    });

    void it('writes slots in slot order, whatever order the object holds them in', () => {
        assert.deepEqual(
            formatAccessoryFitTokens({
                neck: { x: 1, y: 1, rotation: 0, layer: 'auto' },
                hat: { x: 2, y: 2, rotation: 0, layer: 'auto' },
            }),
            ['hat_2_2', 'neck_1_1'],
        );
    });

    void it('round-trips every value on every slot', () => {
        for (const slot of ACCESSORY_FIT_SLOTS) {
            for (const layer of ACCESSORY_FIT_RULES.layers) {
                for (let x: number = ACCESSORY_FIT_RULES.x.min; x <= ACCESSORY_FIT_RULES.x.max; x++) {
                    for (let y: number = ACCESSORY_FIT_RULES.y.min; y <= ACCESSORY_FIT_RULES.y.max; y++) {
                        for (
                            let rotation: number = ACCESSORY_FIT_RULES.rotation.min;
                            rotation <= ACCESSORY_FIT_RULES.rotation.max;
                            rotation += ACCESSORY_FIT_RULES.rotation.step
                        ) {
                            const fit: AccessoryFit = { [slot]: { x, y, rotation, layer } };
                            const tokens = formatAccessoryFitTokens(fit);
                            const isDefault = x === 0 && y === 0 && rotation === 0 && layer === 'auto';
                            assert.deepEqual(parseAccessoryFitTokens(tokens), isDefault ? {} : fit);
                            assert.equal(tokens.length, isDefault ? 0 : 1);
                        }
                    }
                }
            }
        }
    });

    void it('round-trips all three slots at once', () => {
        const fit: AccessoryFit = {
            hat: { x: -3, y: 4, rotation: 0, layer: 'front' },
            face: { x: 0, y: 1, rotation: 0, layer: 'auto' },
            neck: { x: 6, y: -8, rotation: 30, layer: 'behind' },
        };
        assert.deepEqual(parseAccessoryFitTokens(formatAccessoryFitTokens(fit)), fit);
    });

    void it('spells every token as a relay accessory id, never one a catalog id could be', () => {
        const tokens = formatAccessoryFitTokens(MAXIMAL);
        assert.equal(tokens.length, ACCESSORY_FIT_SLOTS.length);
        for (const token of tokens) {
            assert.match(token, ID_RE);
            assert.ok(token.includes('_'), token);
        }
        assert.deepEqual(tokens, ['hat_-6_-8_b_r-30', 'face_-6_-8_b_r-30', 'neck_-6_-8_b_r-30']);
        // A list of a worn id and a token per slot fits the relay's count.
        assert.ok(ACCESSORY_FIT_SLOTS.length * 2 <= WORLD_PRESENCE_LIMITS.accessoriesMax);
        assert.equal(
            isWorldPresenceValue('accessories', ['straw-hat', 'round-specs', 'gold-pendant', ...tokens].join(',')),
            true,
        );
    });
});

void describe('accessory fit: clamping and snapping', () => {
    void it('clamps x, y and rotation to their ranges on write and on read', () => {
        const wild: AccessoryFit = { hat: { x: 40, y: -99, rotation: 120, layer: 'front' } };
        assert.deepEqual(formatAccessoryFitTokens(wild), ['hat_6_-8_f_r30']);
        assert.deepEqual(parseAccessoryFitTokens(['hat_40_-99_f_r120']), {
            hat: { x: 6, y: -8, rotation: 30, layer: 'front' },
        });
        assert.deepEqual(parseAccessoryFitTokens(['face_-7_9_r-45']), {
            face: { x: -6, y: 8, rotation: -30, layer: 'auto' },
        });
    });

    void it('snaps rotation to its 5° step, the same either side of zero', () => {
        const turned = (rotation: number) =>
            parseAccessoryFitTokens([`hat_1_0_r${rotation}`]).hat?.rotation;
        assert.equal(turned(12), 10);
        assert.equal(turned(13), 15);
        assert.equal(turned(-12), -10);
        assert.equal(turned(-13), -15);
        assert.equal(turned(-2), 0);
        assert.deepEqual(
            formatAccessoryFitTokens({ neck: { x: 0, y: 0, rotation: 7.5, layer: 'auto' } }),
            ['neck_0_0_r10'],
        );
        assert.deepEqual(
            formatAccessoryFitTokens({ neck: { x: 0, y: 0, rotation: -7.5, layer: 'auto' } }),
            ['neck_0_0_r-10'],
        );
    });

    void it('rounds x and y to whole pixels and never spells -0', () => {
        assert.deepEqual(
            formatAccessoryFitTokens({ face: { x: -0.4, y: 2.6, rotation: -1, layer: 'auto' } }),
            ['face_0_3'],
        );
        assert.deepEqual(parseAccessoryFitTokens(['face_-0_-0_r-0', 'hat_-0_1']), {
            hat: { x: 0, y: 1, rotation: 0, layer: 'auto' },
        });
        assert.ok(Object.is(parseAccessoryFitTokens(['hat_-0_1']).hat?.x, 0));
    });

    void it('reads a non-finite number or an unknown layer as the default', () => {
        const fit = { hat: { x: Number.NaN, y: Infinity, rotation: 10, layer: 'sideways' } } as unknown as AccessoryFit;
        assert.deepEqual(formatAccessoryFitTokens(fit), ['hat_0_0_r10']);
    });
});

void describe('accessory fit: what is not a token', () => {
    void it('skips catalog ids, junk and malformed tokens', () => {
        assert.deepEqual(
            parseAccessoryFitTokens([
                'straw-hat',
                'gold-pendant',
                '',
                'hat',
                'hat_1',
                'hat_1_2_3',
                'hat_a_b',
                'hat_1_2_x',
                'hat_1_2_r',
                'hat_1_2_r15_b',
                'hat_1_2__b',
                'hat_1.5_2',
                'cape_1_2',
                'Hat_1_2',
                ' hat_1_2',
                'hat_1_2 ',
                'hat_1234_2',
                'hat_1_2_b_r15,face_1_1',
            ]),
            {},
        );
        assert.deepEqual(parseAccessoryFitTokens([7, null, undefined, { hat: 1 }, ['hat_1_1']]), {});
        assert.deepEqual(parseAccessoryFitTokens([]), {});
    });

    void it('takes the first token for a slot and ignores the rest', () => {
        assert.deepEqual(parseAccessoryFitTokens(['hat_1_1', 'hat_2_2_b', 'face_3_3', 'face_-1_0']), {
            hat: { x: 1, y: 1, rotation: 0, layer: 'auto' },
            face: { x: 3, y: 3, rotation: 0, layer: 'auto' },
        });
        // A default first token still wins its slot: the later one is a duplicate.
        assert.deepEqual(parseAccessoryFitTokens(['neck_0_0', 'neck_4_4']), {});
        // A malformed token is not the first: it never counted.
        assert.deepEqual(parseAccessoryFitTokens(['neck_x_4', 'neck_4_4']), {
            neck: { x: 4, y: 4, rotation: 0, layer: 'auto' },
        });
    });
});
