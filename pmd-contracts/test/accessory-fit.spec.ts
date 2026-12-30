import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import {
    ACCESSORY_FIT_FACINGS,
    ACCESSORY_FIT_MAX_TOKENS,
    ACCESSORY_FIT_REACH,
    ACCESSORY_FIT_RULES,
    ACCESSORY_FIT_SLOTS,
    WORLD_PAYLOAD_LIMITS,
    WORLD_PRESENCE_DIRS,
    WORLD_PRESENCE_LIMITS,
    accessoryFitForFacing,
    formatAccessoryFitTokens,
    isDefaultAccessorySlotFit,
    isWorldPresenceValue,
    normalizeAccessorySlotFit,
    parseAccessoryFitTokens,
    type AccessoryFit,
    type AccessoryNudge,
    type AccessorySlotFit,
} from '../src';

/** The far corner of every range. */
const CORNER: AccessoryNudge = {
    x: ACCESSORY_FIT_RULES.x.min,
    y: ACCESSORY_FIT_RULES.y.min,
    rotation: ACCESSORY_FIT_RULES.rotation.min,
    layer: 'behind',
};

/** Every slot at that corner with no facing of its own: the longest plain tokens. */
const MAXIMAL: AccessoryFit = Object.fromEntries(ACCESSORY_FIT_SLOTS.map(slot => [slot, CORNER]));

/** Every slot with that corner in every facing: the longest packed tokens. */
const MAXIMAL_FACINGS: AccessoryFit = Object.fromEntries(
    ACCESSORY_FIT_SLOTS.map(slot => [
        slot,
        {
            ...CORNER,
            facings: Object.fromEntries(ACCESSORY_FIT_FACINGS.map(facing => [facing, CORNER])),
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

void describe('accessory fit: a facing of its own (owner, 2026-12-23)', () => {
    const BASE: AccessoryNudge = { x: 2, y: -1, rotation: 15, layer: 'auto' };
    const HIGH: AccessoryNudge = { x: -3, y: -4, rotation: -10, layer: 'front' };

    void it('lists every facing once, down first and then as a sprite sheet goes', () => {
        assert.deepEqual([...ACCESSORY_FIT_FACINGS].sort(), [...WORLD_PRESENCE_DIRS].sort());
        assert.deepEqual(ACCESSORY_FIT_FACINGS, [
            'down',
            'down-right',
            'right',
            'up-right',
            'up',
            'up-left',
            'left',
            'down-left',
        ]);
    });

    void it('draws the "all directions" nudge in a facing with none of its own, x mirrored as before', () => {
        for (const slotFit of [BASE, { ...BASE, facings: { 'up-right': HIGH } }] as AccessorySlotFit[]) {
            assert.deepEqual(accessoryFitForFacing(slotFit, 'right'), BASE);
            assert.deepEqual(accessoryFitForFacing(slotFit, 'left'), { ...BASE, x: -2 });
        }
        for (const facing of ACCESSORY_FIT_RULES.facingsAsStored)
            assert.equal(accessoryFitForFacing(BASE, facing).x, 2, facing);
        for (const facing of ACCESSORY_FIT_RULES.facingsMirrored)
            assert.equal(accessoryFitForFacing(BASE, facing).x, -2, facing);
        // A nudge of 0 mirrors to 0, never -0.
        assert.ok(Object.is(accessoryFitForFacing({ ...BASE, x: 0 }, 'left').x, 0));
        // The drawn nudge is one facing's: the others do not ride along.
        assert.equal('facings' in accessoryFitForFacing({ ...BASE, facings: { up: HIGH } }, 'down'), false);
    });

    void it('draws a facing’s own nudge as stored, never mirrored, on every side', () => {
        for (const facing of ACCESSORY_FIT_FACINGS)
            assert.deepEqual(accessoryFitForFacing({ ...BASE, facings: { [facing]: HIGH } }, facing), HIGH, facing);
    });

    void it('round-trips one facing, with the "all directions" nudge beside it', () => {
        for (const slot of ACCESSORY_FIT_SLOTS) {
            for (const facing of ACCESSORY_FIT_FACINGS) {
                const fit: AccessoryFit = { [slot]: { ...BASE, facings: { [facing]: HIGH } } };
                const tokens = formatAccessoryFitTokens(fit);
                assert.equal(tokens.length, 1);
                assert.deepEqual(parseAccessoryFitTokens(tokens), fit);
            }
        }
    });

    void it('round-trips all 8 facings, each different, and keeps the "all directions" nudge under them', () => {
        const facings = Object.fromEntries(
            ACCESSORY_FIT_FACINGS.map((facing, i) => [
                facing,
                { x: i - 4, y: 8 - i, rotation: 5 * (i - 4), layer: ACCESSORY_FIT_RULES.layers[i % 3] },
            ]),
        );
        const fit: AccessoryFit = { face: { ...BASE, facings } };
        assert.deepEqual(parseAccessoryFitTokens(formatAccessoryFitTokens(fit)), fit);
    });

    void it('round-trips every value a facing may hold', () => {
        const { x: xs, y: ys, rotation: turns, layers } = ACCESSORY_FIT_RULES;
        for (const layer of layers)
            for (let x: number = xs.min; x <= xs.max; x += xs.step)
                for (let y: number = ys.min; y <= ys.max; y += ys.step)
                    for (let rotation: number = turns.min; rotation <= turns.max; rotation += turns.step) {
                        const nudge: AccessoryNudge = { x, y, rotation, layer };
                        const fit: AccessoryFit = { hat: { ...nudge, facings: { 'up-left': nudge } } };
                        assert.deepEqual(parseAccessoryFitTokens(formatAccessoryFitTokens(fit)), fit);
                    }
    });

    void it('pins the packed bytes, which saves already hold', () => {
        // 69j is 8118 + 1 (15 * 25 * 21 + 11 * 21 + 12), ebb is 18550 + 1.
        const token = 'hat_69j000000000ebb000000000000';
        const fit: AccessoryFit = {
            hat: { x: 2, y: -1, rotation: 15, layer: 'auto', facings: { 'up-right': HIGH } },
        };
        assert.deepEqual(formatAccessoryFitTokens(fit), [token]);
        assert.deepEqual(parseAccessoryFitTokens([token]), fit);
    });

    void it('mixes with plain tokens: only the slot with a facing of its own is packed', () => {
        const fit: AccessoryFit = {
            hat: { x: 0, y: 0, rotation: 0, layer: 'auto', facings: { 'down-left': HIGH } },
            face: { x: 1, y: 0, rotation: 0, layer: 'auto' },
            neck: { x: 0, y: 2, rotation: 0, layer: 'behind' },
        };
        const tokens = formatAccessoryFitTokens(fit);
        assert.match(tokens[0], /^hat_[0-9a-z]{27}$/);
        assert.deepEqual(tokens.slice(1), ['face_1_0', 'neck_0_2_b']);
        assert.deepEqual(parseAccessoryFitTokens(['straw-hat', ...tokens]), fit);
    });

    void it('keeps a facing held on the usual seat, whatever the "all directions" nudge is', () => {
        const still: AccessoryNudge = { x: 0, y: 0, rotation: 0, layer: 'auto' };
        for (const base of [BASE, still]) {
            const slotFit: AccessorySlotFit = { ...base, facings: { down: still } };
            assert.equal(isDefaultAccessorySlotFit(slotFit), false);
            assert.deepEqual(parseAccessoryFitTokens(formatAccessoryFitTokens({ hat: slotFit })), { hat: slotFit });
        }
    });

    void it('writes the plain token, and no facings, when none is held', () => {
        for (const facings of [{}, { up: undefined }]) {
            assert.deepEqual(formatAccessoryFitTokens({ hat: { ...BASE, facings } }), ['hat_2_-1_r15']);
            assert.deepEqual(normalizeAccessorySlotFit({ ...BASE, facings }), BASE);
        }
        // A facing this contract does not know is none.
        const junk = { ...BASE, facings: { sideways: HIGH } } as unknown as AccessorySlotFit;
        assert.deepEqual(normalizeAccessorySlotFit(junk), BASE);
    });

    void it('clamps and snaps each facing on write', () => {
        const wild = {
            ...BASE,
            facings: { up: { x: 40, y: -99, rotation: 13, layer: 'sideways' } },
        } as unknown as AccessorySlotFit;
        assert.deepEqual(parseAccessoryFitTokens(formatAccessoryFitTokens({ hat: wild })), {
            hat: { ...BASE, facings: { up: { x: 6, y: -8, rotation: 15, layer: 'auto' } } },
        });
    });

    void it('clamps a packed value past ±6 and ±8 on read, as it always did, and reads a cell no nudge has as no value', () => {
        // Cell 001 is the packing's own corner, x -10, y -12, -60°, `auto`.
        const none = '000';
        assert.deepEqual(parseAccessoryFitTokens([`hat_001001${none.repeat(7)}`]), {
            hat: {
                x: -6,
                y: -8,
                rotation: -30,
                layer: 'auto',
                facings: { down: { x: -6, y: -8, rotation: -30, layer: 'auto' } },
            },
        });
        // The packing has 39,375 values; a cell past the last is junk.
        const last = (39_375).toString(36);
        const past = (39_376).toString(36);
        assert.deepEqual(parseAccessoryFitTokens([`neck_${none}${last}${past}zzz${none.repeat(5)}`]), {
            neck: {
                x: 0,
                y: 0,
                rotation: 0,
                layer: 'auto',
                facings: { down: { x: 6, y: 8, rotation: 30, layer: 'behind' } },
            },
        });
        assert.deepEqual(parseAccessoryFitTokens([`hat_${none.repeat(9)}`, 'hat_1_1']), {});
    });

    void it('skips what is not a packed token, and takes the first of either kind for a slot', () => {
        const [packed] = formatAccessoryFitTokens({ hat: { ...BASE, facings: { up: HIGH } } });
        for (const junk of [
            packed.slice(0, -1),
            `${packed}0`,
            packed.toUpperCase(),
            packed.replace('hat', 'cape'),
            packed.replace('_', '-'),
            ` ${packed}`,
        ])
            assert.deepEqual(parseAccessoryFitTokens([junk]), {}, junk);
        assert.deepEqual(parseAccessoryFitTokens([packed, 'hat_1_1']).hat?.facings, { up: HIGH });
        assert.deepEqual(parseAccessoryFitTokens(['hat_1_1', packed]), {
            hat: { x: 1, y: 1, rotation: 0, layer: 'auto' },
        });
    });

    void it('holds the turns and the layers inside what a token carries', () => {
        // Past these no token can say the value: it needs a new one.
        const { rotation, layers } = ACCESSORY_FIT_RULES;
        for (const turn of [rotation.min, rotation.max]) assert.ok(Math.abs(turn) <= 60);
        assert.equal(rotation.step % 5, 0);
        assert.deepEqual(layers, ['auto', 'front', 'behind']);
    });

    void it('spells every worst case as a relay accessory id, and fits three beside three ids', () => {
        const tokens = formatAccessoryFitTokens(MAXIMAL_FACINGS);
        assert.deepEqual(
            tokens.map(token => token.length),
            [31, 32, 32],
        );
        const top: AccessoryNudge = {
            x: ACCESSORY_FIT_RULES.x.max,
            y: ACCESSORY_FIT_RULES.y.max,
            rotation: ACCESSORY_FIT_RULES.rotation.max,
            layer: 'behind',
        };
        const oneFacing = ACCESSORY_FIT_SLOTS.flatMap(slot =>
            ACCESSORY_FIT_FACINGS.flatMap(facing =>
                formatAccessoryFitTokens({ [slot]: { ...top, facings: { [facing]: top } } }),
            ),
        );
        assert.equal(oneFacing.length, ACCESSORY_FIT_SLOTS.length * ACCESSORY_FIT_FACINGS.length);
        for (const token of [...tokens, ...oneFacing]) {
            assert.match(token, ID_RE);
            assert.ok(token.includes('_'), token);
        }
        const id = (slot: string) => slot.padEnd(WORLD_PRESENCE_LIMITS.accessoryIdMaxChars, '-x');
        const list = [...ACCESSORY_FIT_SLOTS.map(id), ...tokens].join(',');
        assert.equal(isWorldPresenceValue('accessories', list), true, list);
        assert.deepEqual(parseAccessoryFitTokens(list.split(',')), MAXIMAL_FACINGS);
    });

    void it('writes every plain token back byte for byte', () => {
        for (const token of ['hat_2_-1_b_r15', 'face_-6_8', 'neck_0_0_f_r-5', 'neck_-6_-8_b_r-30'])
            assert.deepEqual(formatAccessoryFitTokens(parseAccessoryFitTokens([token])), [token]);
    });
});

void describe('accessory fit: anywhere inside the sprite (owner, 2026-12-30)', () => {
    const { x: X, y: Y } = ACCESSORY_FIT_REACH;
    /** The far corner of the reach. */
    const FAR: AccessoryNudge = { x: X.max, y: Y.max, rotation: ACCESSORY_FIT_RULES.rotation.max, layer: 'behind' };
    const NEAR: AccessoryNudge = { x: 2, y: -1, rotation: 15, layer: 'auto' };
    const HIGH: AccessoryNudge = { x: -20, y: -31, rotation: -10, layer: 'front' };
    /** A game that lets a piece go anywhere in the sprite. */
    const write = (fit: AccessoryFit) => formatAccessoryFitTokens(fit, ACCESSORY_FIT_REACH);
    const everyFacing = (nudge: AccessoryNudge): AccessorySlotFit => ({
        ...nudge,
        facings: Object.fromEntries(ACCESSORY_FIT_FACINGS.map(facing => [facing, nudge])),
    });
    const everySlot = (slotFit: AccessorySlotFit): AccessoryFit =>
        Object.fromEntries(ACCESSORY_FIT_SLOTS.map(slot => [slot, slotFit]));
    const roundTrips = (fit: AccessoryFit) =>
        assert.deepEqual(parseAccessoryFitTokens(write(fit)), fit);
    /** The entries a game from before the wide tokens knew as tokens. */
    const olderTokens = (entries: readonly string[]) =>
        entries.filter(entry => /^(hat|face|neck)_(-?\d{1,3}_-?\d{1,3}(_[fb])?(_r-?\d{1,3})?|[0-9a-z]{27})$/.test(entry));

    void it('reaches the largest sprite cell the game draws, 264 by 328', () => {
        assert.deepEqual(X, { min: -264, max: 264, step: 1 });
        assert.deepEqual(Y, { min: -328, max: 328, step: 1 });
    });

    void it('round-trips every x, every y and every turn and layer, shared or one facing’s own', () => {
        const nudges: AccessoryNudge[] = [];
        for (let x: number = X.min; x <= X.max; x++) nudges.push({ ...HIGH, x });
        for (let y: number = Y.min; y <= Y.max; y++) nudges.push({ ...HIGH, y });
        for (let rotation = -30; rotation <= 30; rotation += 5)
            for (const layer of ACCESSORY_FIT_RULES.layers) nudges.push({ ...HIGH, rotation, layer });
        nudges.forEach((nudge, index) => {
            const slot = ACCESSORY_FIT_SLOTS[index % ACCESSORY_FIT_SLOTS.length];
            const facing = ACCESSORY_FIT_FACINGS[index % ACCESSORY_FIT_FACINGS.length];
            roundTrips({ [slot]: nudge });
            roundTrips({ [slot]: { ...NEAR, facings: { [facing]: nudge } } });
            roundTrips({ [slot]: { ...nudge, facings: { [facing]: NEAR } } });
        });
    });

    void it('round-trips nine different nudges in each of three slots', () => {
        const slotFit = (seed: number): AccessorySlotFit => {
            const nudge = (i: number): AccessoryNudge => ({
                x: ((seed * 97 + i * 61) % 529) - 264,
                y: ((seed * 131 + i * 73) % 657) - 328,
                rotation: ((seed + i) % 13) * 5 - 30,
                layer: ACCESSORY_FIT_RULES.layers[(seed + i) % 3],
            });
            return {
                ...nudge(0),
                facings: Object.fromEntries(ACCESSORY_FIT_FACINGS.map((facing, i) => [facing, nudge(i + 1)])),
            };
        };
        for (let seed = 0; seed < 200; seed++)
            roundTrips({ hat: slotFit(seed), face: slotFit(seed + 1), neck: slotFit(seed + 2) });
    });

    void it('writes the older token right up to ±6 and ±8, and the wide one from a pixel past', () => {
        for (const [x, y, token] of [
            [6, 8, 'hat_6_8'],
            [-6, -8, 'hat_-6_-8'],
        ] as const) {
            const near: AccessoryNudge = { x, y, rotation: 0, layer: 'auto' };
            assert.deepEqual(write({ hat: near }), [token]);
            assert.match(write({ hat: { ...near, facings: { up: near } } })[0], /^hat_[0-9a-z]{27}$/);
            for (const past of [
                { ...near, x: x + Math.sign(x) },
                { ...near, y: y + Math.sign(y) },
            ])
                for (const slotFit of [past, { ...near, facings: { up: past } }]) {
                    const tokens = write({ hat: slotFit });
                    assert.deepEqual(olderTokens(tokens), []);
                    assert.deepEqual(parseAccessoryFitTokens(tokens), { hat: slotFit });
                }
        }
    });

    void it('pins the wide digits, which saves will hold', () => {
        // Lowest digit first. 1 (hat is wide), no facing of its own (8 bits), then
        // x 244 of 529, y 297 of 657, turn 10 of 25, layer 1 of 3, no face, no neck, and the 1 on top.
        const number = 1 + 2 ** 9 * (244 + 529 * (297 + 657 * (10 + 25 * (1 + 3 * (2 * 2)))));
        const digits = [...number.toString(36)].reverse().join('');
        assert.deepEqual(write({ hat: HIGH }), [`${digits[0]}_${digits.slice(1)}`]);
        assert.deepEqual(write({ hat: HIGH }), ['9_i3l7fr']);
        assert.deepEqual(write(everySlot({ ...HIGH, facings: { down: NEAR, 'down-left': FAR } })), [
            'fd6rup401xutq0dlg03t97h7jn0izao_',
            'l_1w3ji5a0y26f5r8u2',
        ]);
    });

    void it('leaves the slots that fit the older tokens to them, first, for an older game to draw', () => {
        const fit: AccessoryFit = {
            hat: HIGH,
            face: { ...NEAR, facings: { left: NEAR } },
            neck: { x: 1, y: 0, rotation: 0, layer: 'auto' },
        };
        const tokens = write(fit);
        assert.deepEqual(parseAccessoryFitTokens(tokens), fit);
        // An older game reads those two and skips the rest: the hat sits on its usual seat.
        assert.deepEqual(olderTokens(tokens), tokens.slice(0, 2));
        assert.deepEqual(parseAccessoryFitTokens(tokens.slice(0, 2)), { face: fit.face, neck: fit.neck });
    });

    void it('holds nine nudges in three slots in five entries beside three ids, every one a relay id', () => {
        const longest = write(everySlot(everyFacing(FAR)));
        assert.deepEqual(longest.map(token => token.length), [32, 32, 32, 32, 12]);
        assert.equal(longest.length, ACCESSORY_FIT_MAX_TOKENS);
        assert.equal(ACCESSORY_FIT_SLOTS.length + ACCESSORY_FIT_MAX_TOKENS, WORLD_PRESENCE_LIMITS.accessoriesMax);
        // Every mix of a slot bare, plain, packed, wide and wide in every facing.
        const corner = { x: X.min, y: Y.min, rotation: -30, layer: 'auto' } as const;
        const kinds = [undefined, NEAR, everyFacing(NEAR), FAR, corner, everyFacing(FAR), everyFacing(corner)];
        const ids = ACCESSORY_FIT_SLOTS.map(slot => slot.padEnd(WORLD_PRESENCE_LIMITS.accessoryIdMaxChars, '-x'));
        for (const hat of kinds)
            for (const face of kinds)
                for (const neck of kinds) {
                    const fit = Object.fromEntries(
                        Object.entries({ hat, face, neck }).filter(([, slotFit]) => slotFit),
                    ) as AccessoryFit;
                    const tokens = write(fit);
                    assert.ok(tokens.length <= ACCESSORY_FIT_MAX_TOKENS);
                    for (const token of tokens) {
                        assert.match(token, ID_RE);
                        assert.ok(token.includes('_'), token);
                    }
                    const list = [...ids, ...tokens].join(',');
                    assert.equal(isWorldPresenceValue('accessories', list), true, list);
                    assert.ok(list.length <= WORLD_PAYLOAD_LIMITS.maxStringChars);
                    assert.deepEqual(parseAccessoryFitTokens(list.split(',')), fit);
                }
    });

    void it('writes no wide token for a caller that names no reach', () => {
        assert.deepEqual(formatAccessoryFitTokens({ hat: HIGH, neck: NEAR }), ['hat_-6_-8_f_r-10', 'neck_2_-1_r15']);
    });

    void it('clamps to the reach named on write, and never past what a token holds', () => {
        const frame = { x: { min: -12, max: 15, step: 1 }, y: { min: -9, max: 24, step: 1 } };
        assert.deepEqual(parseAccessoryFitTokens(formatAccessoryFitTokens({ neck: FAR }, frame)), {
            neck: { ...FAR, x: 15, y: 24 },
        });
        const past = { x: { min: -5_000, max: 5_000, step: 1 }, y: { min: -5_000, max: 5_000, step: 1 } };
        assert.deepEqual(
            parseAccessoryFitTokens(formatAccessoryFitTokens({ neck: { ...FAR, x: 4_000, y: -4_000 } }, past)),
            { neck: { ...FAR, y: Y.min } },
        );
        assert.deepEqual(
            parseAccessoryFitTokens(
                write({ neck: { x: 9_999, y: -9_999, rotation: 120, layer: 'front' } }),
            ),
            { neck: { x: X.max, y: Y.min, rotation: 30, layer: 'front' } },
        );
    });

    void it('reads wide pieces as all or nothing, and never touches the other slots', () => {
        const tokens = write({ hat: everyFacing(FAR), face: everyFacing(HIGH), neck: NEAR });
        const [neck, ...pieces] = tokens;
        assert.equal(pieces.length, 3);
        const { neck: kept, ...wide } = parseAccessoryFitTokens(tokens);
        assert.deepEqual(kept, NEAR);
        // The pieces keep their order; what stands between them does not matter.
        const mixed = ['straw-hat', pieces[0], neck, pieces[1], 'junk', pieces[2], '1_1'];
        assert.deepEqual(parseAccessoryFitTokens(mixed), { ...wide, neck: NEAR });
        for (const broken of [
            pieces.slice(0, 2),
            pieces.slice(0, 1),
            [pieces[0], pieces[0], pieces[1], pieces[2]],
            [...Array.from({ length: 5_000 }, () => pieces[0]), pieces[2]],
            ['z_zzz'],
            [`${pieces[2].slice(0, -1)}`],
            [pieces[0], pieces[1], pieces[2].slice(0, -1)],
            [pieces[0], pieces[1], `${pieces[2]}1`],
            [pieces[0], pieces[2]],
            ['0_'],
            ['z'.repeat(32)],
            pieces.map(piece => piece.toUpperCase()),
        ])
            assert.deepEqual(parseAccessoryFitTokens([neck, ...broken]), { neck: NEAR }, broken.slice(0, 4).join());
    });

    void it('keeps a slot’s own token over a wide nudge for it, wherever each stands', () => {
        const wide = write({ hat: HIGH, face: HIGH });
        for (const entries of [
            ['hat_1_1', ...wide],
            [...wide, 'hat_1_1'],
        ])
            assert.deepEqual(parseAccessoryFitTokens(entries), {
                hat: { x: 1, y: 1, rotation: 0, layer: 'auto' },
                face: HIGH,
            });
    });

    void it('normalizes to the reach the caller names, each facing too, and to ±6 and ±8 when it names none', () => {
        const slotFit: AccessorySlotFit = { ...HIGH, facings: { up: { ...FAR } } };
        // A sprite's own frame may leave more room one way than the other.
        const frame = { x: { min: -12, max: 15, step: 1 }, y: { min: -9, max: 24, step: 1 } };
        assert.deepEqual(normalizeAccessorySlotFit(slotFit, frame), {
            ...HIGH,
            x: -12,
            y: -9,
            facings: { up: { ...FAR, x: 15, y: 24 } },
        });
        assert.deepEqual(normalizeAccessorySlotFit(slotFit, ACCESSORY_FIT_REACH), slotFit);
        assert.deepEqual(normalizeAccessorySlotFit(slotFit), {
            ...HIGH,
            x: -6,
            y: -8,
            facings: { up: { ...FAR, x: 6, y: 8 } },
        });
    });

    void it('mirrors a wide "all directions" x as any other', () => {
        assert.equal(accessoryFitForFacing(HIGH, 'right').x, -20);
        assert.equal(accessoryFitForFacing(HIGH, 'left').x, 20);
    });
});
