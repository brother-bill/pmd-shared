import assert from 'node:assert/strict';
import { it } from 'node:test';
import {
    GIFT_CATALOG,
    GIFT_CATALOG_VERSION,
    GIFT_SPEC_PROBLEMS,
    GIFT_SPEC_PROBLEM_CODES,
    GiftPokemonSpecSchema,
    giftSpecies,
    giftSpecProblems,
    isGiftItem,
    isGiftMove,
    type GiftSpecCheck,
} from '../src';

const prototypeKeys = [
    '__proto__',
    'constructor',
    'toString',
    'hasOwnProperty',
    'valueOf',
    'prototype',
];

const eevee: GiftSpecCheck = {
    species: 'Eevee',
    dexNo: 133,
    gender: 'F',
    moves: ['Tackle', 'Growl'],
    heldItem: null,
};

void it('names a 64-hex version and is deeply frozen', () => {
    assert.match(GIFT_CATALOG_VERSION, /^[a-f0-9]{64}$/);
    assert.ok(Object.isFrozen(GIFT_CATALOG));
    assert.ok(Object.isFrozen(GIFT_CATALOG.species));
    assert.ok(Object.isFrozen(GIFT_CATALOG.species.Eevee));
    assert.ok(Object.isFrozen(GIFT_CATALOG.moves));
    assert.ok(Object.isFrozen(GIFT_CATALOG.items));
    assert.throws(() => {
        (GIFT_CATALOG.moves as string[]).push('Splash Mountain');
    }, TypeError);
});

void it('holds every renderable species with a dex number and gender rule the spec schema accepts', () => {
    const entries = Object.entries(GIFT_CATALOG.species);
    assert.ok(entries.length >= 1000);
    for (const [name, species] of entries) {
        assert.ok(Number.isInteger(species.dexNo) && species.dexNo >= 1 && species.dexNo <= 1025);
        const { gender } = species;
        if (typeof gender === 'string') assert.ok(['N', 'M', 'F'].includes(gender), name);
        else assert.ok(gender.male > 0 && gender.male < 1, name);
        const spec = { ...eevee, species: name, dexNo: species.dexNo };
        assert.ok(GiftPokemonSpecSchema.safeParse({ ...spec, shiny: false, level: 5 }).success);
    }
    assert.deepEqual(giftSpecies('Pikachu'), { dexNo: 25, gender: { male: 0.5 } });
    assert.deepEqual(giftSpecies('Magnemite'), { dexNo: 81, gender: 'N' });
    assert.deepEqual(giftSpecies('Chansey'), { dexNo: 113, gender: 'F' });
    assert.deepEqual(giftSpecies('Tauros'), { dexNo: 128, gender: 'M' });
    // Regional and alternate formes render; battle-only formes are not roster species.
    assert.equal(giftSpecies('Rotom-Wash')?.dexNo, 479);
    assert.equal(giftSpecies('Raichu-Alola')?.dexNo, 26);
    for (const forme of ['Charizard-Mega-X', 'Charizard-Gmax', 'Darmanitan-Zen', 'Missingno']) {
        assert.equal(giftSpecies(forme), undefined, forme);
    }
});

void it('knows moves by their roster name, Z-moves and Max moves excepted', () => {
    assert.ok(GIFT_CATALOG.moves.length >= 700);
    assert.deepEqual([...GIFT_CATALOG.moves].sort(), [...GIFT_CATALOG.moves]);
    for (const move of ['Tackle', 'Dragon Ascent', 'Cut', 'Volt Tackle', 'Tera Blast']) {
        assert.equal(isGiftMove(move), true, move);
    }
    // Ids and the Tackle fallback's free text are not roster names.
    for (const move of ['tackle', 'Max Flare', 'Breakneck Blitz', 'Splash Mountain', '']) {
        assert.equal(isGiftMove(move), false, move);
    }
});

void it('knows every holdable item id but the currency', () => {
    assert.ok(GIFT_CATALOG.items.length >= 200);
    for (const item of ['oran_berry', 'reviver_seed', 'charizardite_x']) {
        assert.equal(isGiftItem(item), true, item);
    }
    assert.equal(isGiftItem('poke_money'), false);
    assert.equal(isGiftItem('Oran Berry'), false);
});

void it('never resolves a prototype key as a species, move or item', () => {
    for (const key of prototypeKeys) {
        assert.equal(giftSpecies(key), undefined, key);
        assert.equal(isGiftMove(key), false, key);
        assert.equal(isGiftItem(key), false, key);
        assert.deepEqual(
            giftSpecProblems({ ...eevee, species: key, moves: [key], heldItem: key }).map(
                p => p.field,
            ),
            ['species', 'moves.0', 'heldItem'],
            key,
        );
    }
});

void it('passes a valid spec, including a move outside the species learnset', () => {
    assert.deepEqual(giftSpecProblems(eevee), []);
    // Wish is an Eevee egg move and Volt Tackle a Pichu one: existence is all it checks.
    assert.deepEqual(
        giftSpecProblems({ ...eevee, moves: ['Wish', 'Volt Tackle'], heldItem: 'oran_berry' }),
        [],
    );
    assert.deepEqual(giftSpecProblems({ ...eevee, moves: [], heldItem: undefined }), []);
});

void it('keys every problem by code and field, in field order', () => {
    assert.deepEqual(
        giftSpecProblems({
            species: 'Eevee',
            dexNo: 134,
            gender: null,
            moves: ['Tackle', 'Splash Mountain', 'tackle'],
            heldItem: 'poke_money',
        }),
        [
            { code: GIFT_SPEC_PROBLEMS.dexNoMismatch, field: 'dexNo' },
            { code: GIFT_SPEC_PROBLEMS.invalidGender, field: 'gender' },
            { code: GIFT_SPEC_PROBLEMS.unknownMove, field: 'moves.1' },
            { code: GIFT_SPEC_PROBLEMS.unknownMove, field: 'moves.2' },
            { code: GIFT_SPEC_PROBLEMS.unknownItem, field: 'heldItem' },
        ],
    );
    // An unknown species cannot be dex- or gender-checked.
    assert.deepEqual(giftSpecProblems({ ...eevee, species: 'Missingno', dexNo: 0 }), [
        { code: GIFT_SPEC_PROBLEMS.unknownSpecies, field: 'species' },
    ]);
    assert.equal(new Set(GIFT_SPEC_PROBLEM_CODES).size, 5);
});

void it('applies each gender rule', () => {
    const genderProblem = (species: string, gender: 'M' | 'F' | null): boolean => {
        const { dexNo } = giftSpecies(species)!;
        return giftSpecProblems({ ...eevee, species, dexNo, gender }).some(
            p => p.code === GIFT_SPEC_PROBLEMS.invalidGender,
        );
    };
    // Genderless: null only.
    assert.equal(genderProblem('Magnemite', null), false);
    assert.equal(genderProblem('Magnemite', 'M'), true);
    // Fixed gender: that gender only.
    assert.equal(genderProblem('Chansey', 'F'), false);
    assert.equal(genderProblem('Chansey', 'M'), true);
    assert.equal(genderProblem('Chansey', null), true);
    assert.equal(genderProblem('Tauros', 'M'), false);
    assert.equal(genderProblem('Tauros', 'F'), true);
    // A ratio: either gender, never genderless, however lopsided.
    assert.equal(genderProblem('Charizard', 'F'), false);
    assert.equal(genderProblem('Charizard', 'M'), false);
    assert.equal(genderProblem('Charizard', null), true);
});
