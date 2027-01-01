import assert from 'node:assert/strict';
import { it } from 'node:test';
import {
    GIFT_CATALOG,
    GIFT_CATALOG_SOURCE,
    GIFT_CATALOG_VERSION,
    GIFT_ITEMS_PROBLEMS,
    GIFT_ITEMS_PROBLEM_CODES,
    GIFT_LIMITS,
    GIFT_SPEC_PROBLEMS,
    GIFT_SPEC_PROBLEM_CODES,
    GIFT_SPEC_WARNINGS,
    GIFT_SPEC_WARNING_CODES,
    GiftPokemonSpecSchema,
    giftItemsProblems,
    giftLearnset,
    giftSpecies,
    giftSpecProblems,
    giftSpecWarnings,
    isGiftItem,
    isGiftMove,
    isGiftPlainItem,
    isRescueGiftItemId,
    tradeRuleFor,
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

void it('lists every item an admin may gift into the bag: the items minus key items, eggs, exclusive items and ribbons', () => {
    assert.ok(Object.isFrozen(GIFT_CATALOG.plainItems));
    assert.ok(GIFT_CATALOG.plainItems.length >= 200);
    assert.deepEqual([...GIFT_CATALOG.plainItems].sort(), [...GIFT_CATALOG.plainItems]);
    for (const item of GIFT_CATALOG.plainItems) assert.equal(isGiftItem(item), true, item);
    // A berry, a held band, a mega stone, a TM, a deposit box and a tool are all plain items.
    for (const item of [
        'oran_berry',
        'power_band',
        'charizardite_x',
        'tm_agility',
        'box_nifty',
        'watering_can',
    ]) {
        assert.equal(isGiftPlainItem(item), true, item);
    }
    // Key items, eggs, exclusive items and the held ribbons are not, nor the
    // currency; a ribbon is still a held item a gifted Pokémon may hold. Nor
    // are the items the game has withdrawn: the three retired Gracidea flowers.
    const excluded = GIFT_CATALOG.items.filter(item => !isGiftPlainItem(item));
    const named = [
        // From their own Pokémon's boss alone (pmd-online docs 109 and 113).
        'adamant_crystal',
        'blue_orb',
        'cornerstone_mask',
        'dna_splicers',
        'griseous_core',
        'hearthflame_mask',
        'lustrous_globe',
        'n_lunarizer',
        'n_solarizer',
        'red_orb',
        'rusted_shield',
        'rusted_sword',
        'wellspring_mask',
        // And Mega Zygarde's stone (doc 114).
        'zygardite',
        'egg',
        'flowers_gracidea_1',
        'flowers_gracidea_2',
        'flowers_gracidea_wild',
        'joy_ribbon',
        'keepsake_kite_string',
        'keepsake_m_shell',
        'keepsake_ribbon',
        'keepsake_teacup',
        'key',
        'link_box',
        'luminous_ribbon',
        'lunar_ribbon',
        'mirror_ribbon',
        'sun_ribbon',
    ];
    for (const item of named) assert.ok(excluded.includes(item), item);
    // pmd-online's 909 exclusive item rows (doc 88 §3), by category: the
    // catalogue carries no categories, so they are counted, and three named.
    for (const item of ['grass_silk', 'thundershard', 'chansey_lucky_charm']) {
        assert.ok(excluded.includes(item), item);
        assert.equal(isGiftItem(item), true, item);
    }
    // Nor what the game has withdrawn: it changes hands nowhere, though a save may still hold it.
    for (const item of ['wreath_ribbon', 'aquarium', 'crafting_table', 'flowers_gracidea_1']) assert.ok(excluded.includes(item), item);
    assert.equal(excluded.length, named.length + 909 + 343);
    assert.equal(isGiftItem('joy_ribbon'), true);
    assert.equal(isGiftPlainItem('poke_money'), false);
    assert.equal(isGiftPlainItem('Oran Berry'), false);
});

void it('knows the items that give a legendary another form, Ogerpon’s masks, the fusion tools, the Zygardite and the Rusted Sword and Shield too, and lets nobody gift or trade one (pmd-online docs 109, 113 and 114)', () => {
    for (const id of [
        'blue_orb', 'red_orb', 'adamant_crystal', 'lustrous_globe', 'griseous_core',
        'wellspring_mask', 'hearthflame_mask', 'cornerstone_mask',
        'dna_splicers', 'n_solarizer', 'n_lunarizer', 'zygardite',
        'rusted_sword', 'rusted_shield',
    ]) {
        // Known, so a save that holds one is not flagged with `unknown-item`.
        assert.equal(isGiftItem(id), true, id);
        assert.equal(isGiftPlainItem(id), false, id);
        assert.equal(tradeRuleFor(id), undefined, id);
        assert.equal(isRescueGiftItemId(id), false, id);
    }
});

void it('checks plain-item rows: known, once each, in a stackable quantity', () => {
    const max = GIFT_LIMITS.itemQtyMax;
    assert.deepEqual(
        giftItemsProblems([
            { itemId: 'oran_berry', qty: 1 },
            { itemId: 'apple_red', qty: max },
        ]),
        [],
    );
    assert.deepEqual(giftItemsProblems([]), []);
    assert.deepEqual(
        giftItemsProblems([
            { itemId: 'oran_berry', qty: 0 },
            { itemId: 'key', qty: 1 },
            { itemId: 'oran_berry', qty: max + 1 },
            { itemId: 'poke_money', qty: 1.5 },
            { itemId: 'key', qty: 1 },
            { itemId: 'apple_red', qty: -1 },
        ]),
        [
            { code: GIFT_ITEMS_PROBLEMS.qtyOutOfRange, field: 'items.0.qty' },
            { code: GIFT_ITEMS_PROBLEMS.unknownItem, field: 'items.1.itemId' },
            { code: GIFT_ITEMS_PROBLEMS.duplicateItem, field: 'items.2.itemId' },
            { code: GIFT_ITEMS_PROBLEMS.qtyOutOfRange, field: 'items.2.qty' },
            { code: GIFT_ITEMS_PROBLEMS.unknownItem, field: 'items.3.itemId' },
            { code: GIFT_ITEMS_PROBLEMS.qtyOutOfRange, field: 'items.3.qty' },
            // An unknown id is unknown, not also a duplicate.
            { code: GIFT_ITEMS_PROBLEMS.unknownItem, field: 'items.4.itemId' },
            { code: GIFT_ITEMS_PROBLEMS.qtyOutOfRange, field: 'items.5.qty' },
        ],
    );
    for (const qty of [Number.NaN, Number.POSITIVE_INFINITY]) {
        assert.deepEqual(giftItemsProblems([{ itemId: 'oran_berry', qty }]), [
            { code: GIFT_ITEMS_PROBLEMS.qtyOutOfRange, field: 'items.0.qty' },
        ]);
    }
    assert.deepEqual(GIFT_ITEMS_PROBLEM_CODES, [
        'gift.items.unknown-item',
        'gift.items.duplicate-item',
        'gift.items.qty-out-of-range',
    ]);
});

void it('never resolves a prototype key as a species, move or item', () => {
    for (const key of prototypeKeys) {
        assert.equal(giftSpecies(key), undefined, key);
        assert.equal(isGiftMove(key), false, key);
        assert.equal(isGiftItem(key), false, key);
        assert.equal(isGiftPlainItem(key), false, key);
        assert.deepEqual(
            giftItemsProblems([{ itemId: key, qty: 1 }]).map(p => p.field),
            ['items.0.itemId'],
            key,
        );
        assert.equal(giftLearnset(key), undefined, key);
        assert.deepEqual(giftSpecWarnings({ ...eevee, species: key }), [], key);
        assert.deepEqual(
            giftSpecProblems({ ...eevee, species: key, moves: [key], heldItem: key }).map(
                p => p.field,
            ),
            ['species', 'moves.0', 'heldItem'],
            key,
        );
    }
});

void it('passes a move outside the species learnset, and warns about it', () => {
    assert.deepEqual(giftSpecProblems(eevee), []);
    // Wish is an Eevee egg move and Volt Tackle a Pichu one: existence is all a problem checks.
    const spec = { ...eevee, moves: ['Wish', 'Volt Tackle'], heldItem: 'oran_berry' };
    assert.deepEqual(giftSpecProblems(spec), []);
    assert.deepEqual(giftSpecWarnings(spec), [
        {
            code: GIFT_SPEC_WARNINGS.moveNotLearnable,
            field: 'moves.1',
            species: 'Eevee',
            move: 'Volt Tackle',
        },
    ]);
    assert.deepEqual(giftSpecProblems({ ...eevee, moves: [], heldItem: undefined }), []);
    assert.deepEqual(giftSpecWarnings({ ...eevee, moves: [] }), []);
});

void it('holds a frozen learnset for every catalogue species', () => {
    for (const species of Object.keys(GIFT_CATALOG.species)) {
        const learnset = giftLearnset(species);
        assert.ok(learnset, species);
        assert.ok(Object.isFrozen(learnset) && Object.isFrozen(learnset.levelUp), species);
        const moves = Object.values(learnset).flat();
        assert.ok(moves.length > 0, species);
        for (const move of moves) assert.equal(isGiftMove(move), true, `${species}: ${move}`);
    }
    assert.equal(giftLearnset('Missingno'), undefined);
    assert.equal(giftLearnset('Charizard-Mega-X'), undefined);
    assert.equal(giftLearnset('Eevee'), giftLearnset('Eevee'), 'decoded once');
    // Each category by its @pkmn source: Pikachu learns Thunder Shock by level, Surf from a TM,
    // Volt Tackle from a tutor and Fly only at events; Eevee hatches knowing Wish.
    const pikachu = giftLearnset('Pikachu')!;
    assert.ok(pikachu.levelUp.includes('Thunder Shock'));
    assert.ok(pikachu.machine.includes('Surf'));
    assert.ok(pikachu.tutor.includes('Volt Tackle'));
    assert.ok(pikachu.event.includes('Fly'));
    assert.ok(giftLearnset('Eevee')!.egg.includes('Wish'));
});

void it('accepts level-up and egg moves', () => {
    assert.deepEqual(giftSpecWarnings({ ...eevee, moves: ['Tackle', 'Growl', 'Wish'] }), []);
    // A TM and a tutor move are learnable too.
    assert.deepEqual(
        giftSpecWarnings({ ...eevee, species: 'Pikachu', moves: ['Surf', 'Volt Tackle'] }),
        [],
    );
});

void it('warns about each unlearnable move by its index', () => {
    assert.deepEqual(
        giftSpecWarnings({ ...eevee, moves: ['Tackle', 'Surf', 'Wish', 'Thunderbolt'] }),
        [
            {
                code: GIFT_SPEC_WARNINGS.moveNotLearnable,
                field: 'moves.1',
                species: 'Eevee',
                move: 'Surf',
            },
            {
                code: GIFT_SPEC_WARNINGS.moveNotLearnable,
                field: 'moves.3',
                species: 'Eevee',
                move: 'Thunderbolt',
            },
        ],
    );
    assert.deepEqual(GIFT_SPEC_WARNING_CODES, ['gift.spec.move-not-learnable']);
});

void it('warns about an event-only move', () => {
    // Flying Pikachu: Fly reaches Pikachu only through events.
    assert.deepEqual(giftSpecWarnings({ ...eevee, species: 'Pikachu', moves: ['Fly'] }), [
        {
            code: GIFT_SPEC_WARNINGS.moveNotLearnable,
            field: 'moves.0',
            species: 'Pikachu',
            move: 'Fly',
        },
    ]);
});

void it("accepts a pre-evolution's moves, egg moves from the base form included", () => {
    // Vaporeon's own learnset has no Wish; Eevee's egg learnset does.
    assert.deepEqual(giftSpecWarnings({ ...eevee, species: 'Vaporeon', moves: ['Wish'] }), []);
    // Raichu's has no Volt Tackle; Pikachu's tutor and Pichu's egg learnsets do.
    assert.deepEqual(giftSpecWarnings({ ...eevee, species: 'Raichu', moves: ['Volt Tackle'] }), []);
    // Charizard has Belly Drum only from an event; Charmander as an egg move.
    assert.deepEqual(
        giftSpecWarnings({ ...eevee, species: 'Charizard', moves: ['Belly Drum'] }),
        [],
    );
    // The line runs one way: Eevee never learns what only Vaporeon does.
    assert.equal(giftSpecWarnings({ ...eevee, species: 'Eevee', moves: ['Hydro Pump'] }).length, 1);
});

void it('leaves an unknown species or move to the problems', () => {
    const unknownSpecies = { ...eevee, species: 'Missingno', moves: ['Surf'] };
    assert.deepEqual(giftSpecWarnings(unknownSpecies), []);
    assert.deepEqual(
        giftSpecProblems(unknownSpecies).map(p => p.code),
        [GIFT_SPEC_PROBLEMS.unknownSpecies],
    );
    const unknownMove = { ...eevee, moves: ['Splash Mountain', 'tackle'] };
    assert.deepEqual(giftSpecWarnings(unknownMove), []);
    assert.deepEqual(
        giftSpecProblems(unknownMove).map(p => p.code),
        [GIFT_SPEC_PROBLEMS.unknownMove, GIFT_SPEC_PROBLEMS.unknownMove],
    );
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

void it('names the PMD commit it was generated from and that commit\'s UTC date', () => {
    assert.match(GIFT_CATALOG_SOURCE.commit, /^[a-f0-9]{40}$/);
    assert.match(GIFT_CATALOG_SOURCE.committedAt, /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.000Z$/);
    assert.equal(new Date(GIFT_CATALOG_SOURCE.committedAt).toISOString(), GIFT_CATALOG_SOURCE.committedAt);
});
