/**
 * The Pit's order test vectors: the source of truth.
 *
 * Every value is a literal, computed once with `./pit-order.ts` (2026-12-26)
 * and frozen: nothing in this file rolls. `test/pit-order.spec.ts` reproduces
 * each one, and pmd-online and api-time can hold their own reading to the same
 * list. A vector that moves moves the dungeons of runs already under way: add
 * vectors for a new rule, and leave these.
 */
import type { PitRunOrder } from './pit-order';

/** One lap of `PIT_ORDER_DAILY`: a dungeon for each stretch of five floors. */
export interface PitLapVector {
    readonly day: string;
    /** 0 is floors 1 to 520. */
    readonly lap: number;
    /** The day as if it were on `PIT_RESHUFFLED_DAYS`. */
    readonly reshuffled: boolean;
    readonly dungeons: readonly string[];
}

export interface PitFloorVector extends PitRunOrder {
    readonly floor: number;
    /** Null where a floor, a rule or a day is none. */
    readonly dungeon: string | null;
}

export interface PitOrderVectors {
    readonly laps: readonly PitLapVector[];
    readonly floors: readonly PitFloorVector[];
}

export const PIT_ORDER_VECTORS: PitOrderVectors = {
    laps: [
        {
            day: '2027-01-04',
            lap: 0,
            reshuffled: false,
            dungeons: [
                'electric-maze', 'treeshroud-thicket', 'western-cave', 'howling-forest-depths', 'forest-path',
                'craggy-coast', 'southern-cavern', 'deep-dark-crater', 'moonlit-courtyard', 'mt-thunder',
                'future-temporal-tower', 'howling-forest', 'joyous-tower', 'mystery-jungle', 'aegis-cave-rock',
                'sky-peak-7th-pass', 'northern-range-peak', 'final-maze', 'deep-dusk-forest', 'tiny-meadow',
                'mt-horn', 'surrounded-sea', 'mt-faraway', 'northwind-field', 'uproar-forest', 'silent-chasm',
                'golden-chamber', 'waterfall-pond', 'chasm-cave-depths', 'the-nightmare', 'spacial-cliffs',
                'desert-region', 'tiny-woods', 'dark-wasteland', 'deep-sealed-ruin', 'murky-cave', 'rock-maze',
                'mt-blaze', 'magma-cavern-pit', 'northern-desert', 'crystal-cave-depths', 'treeshroud-forest',
                'grass-maze', 'crystal-crossing', 'barren-valley', 'northern-range', 'aegis-cave-steel', 'mt-steel',
                'crystal-cave', 'mt-steel-depths', 'hidden-land', 'frosty-forest', 'wish-cave', 'concealed-ruins',
                'snow-path', 'sky-tower', 'rock-path', 'sky-peak-summit', 'sky-peak-pass', 'side-path',
                'buried-relic', 'mystery-jungle-depths', 'world-abyss', 'lush-prairie', 'apple-woods',
                'foggy-forest', 'deep-limestone-cavern', 'magma-cavern', 'hidden-highland', 'buried-relic-vault',
                'temporal-tower', 'chasm-cave', 'spacial-rift', 'far-amp-plains', 'dusk-forest', 'miracle-sea',
                'dark-crater', 'dark-hill-summit', 'water-maze', 'wyvern-hill', 'deep-boulder-quarry',
                'sealed-ruin', 'steam-cave', 'great-canyon', 'mystifying-forest', 'mt-travail', 'southern-jungle',
                'murky-forest', 'dark-hill', 'lightning-field', 'aegis-cave-ice', 'ice-maze', 'amp-plains',
                'darknight-relic', 'meteor-cave', 'purity-forest', 'stormy-sea', 'vast-ice-mountain',
                'quicksand-cave', 'thunderwave-cave', 'southern-cavern-pit', 'pitfall-valley', 'solar-cave',
                'poison-maze',
            ],
        },
        {
            day: '2027-01-04',
            lap: 1,
            reshuffled: false,
            dungeons: [
                'world-abyss', 'steam-cave', 'southern-jungle', 'electric-maze', 'spacial-cliffs', 'howling-forest',
                'golden-chamber', 'far-amp-plains', 'treeshroud-forest', 'joyous-tower', 'silent-chasm',
                'mystery-jungle-depths', 'great-canyon', 'crystal-crossing', 'future-temporal-tower', 'dark-crater',
                'vast-ice-mountain', 'purity-forest', 'southern-cavern', 'deep-limestone-cavern', 'dark-wasteland',
                'southern-cavern-pit', 'foggy-forest', 'the-nightmare', 'meteor-cave', 'sky-peak-7th-pass',
                'apple-woods', 'aegis-cave-ice', 'solar-cave', 'mt-horn', 'thunderwave-cave', 'wish-cave',
                'moonlit-courtyard', 'aegis-cave-rock', 'quicksand-cave', 'deep-sealed-ruin', 'treeshroud-thicket',
                'frosty-forest', 'sky-peak-summit', 'amp-plains', 'lush-prairie', 'sealed-ruin', 'magma-cavern',
                'side-path', 'crystal-cave-depths', 'lightning-field', 'rock-path', 'northern-range',
                'deep-dusk-forest', 'deep-boulder-quarry', 'mt-faraway', 'craggy-coast', 'howling-forest-depths',
                'barren-valley', 'crystal-cave', 'chasm-cave-depths', 'aegis-cave-steel', 'dark-hill-summit',
                'magma-cavern-pit', 'stormy-sea', 'hidden-highland', 'spacial-rift', 'mt-steel', 'tiny-woods',
                'rock-maze', 'final-maze', 'temporal-tower', 'wyvern-hill', 'surrounded-sea', 'chasm-cave',
                'sky-peak-pass', 'ice-maze', 'dark-hill', 'deep-dark-crater', 'poison-maze', 'buried-relic',
                'hidden-land', 'mystifying-forest', 'mt-steel-depths', 'uproar-forest', 'mt-travail',
                'murky-forest', 'northwind-field', 'murky-cave', 'dusk-forest', 'water-maze', 'darknight-relic',
                'tiny-meadow', 'snow-path', 'western-cave', 'pitfall-valley', 'grass-maze', 'northern-desert',
                'forest-path', 'northern-range-peak', 'mt-blaze', 'desert-region', 'concealed-ruins', 'mt-thunder',
                'mystery-jungle', 'miracle-sea', 'sky-tower', 'waterfall-pond', 'buried-relic-vault',
            ],
        },
        {
            day: '2027-01-05',
            lap: 0,
            reshuffled: false,
            dungeons: [
                'dark-hill-summit', 'chasm-cave-depths', 'aegis-cave-rock', 'snow-path', 'mystery-jungle',
                'deep-limestone-cavern', 'poison-maze', 'lush-prairie', 'tiny-woods', 'southern-jungle',
                'joyous-tower', 'ice-maze', 'golden-chamber', 'world-abyss', 'northern-desert', 'foggy-forest',
                'great-canyon', 'deep-dark-crater', 'mt-faraway', 'sky-peak-summit', 'howling-forest-depths',
                'northwind-field', 'buried-relic', 'northern-range', 'future-temporal-tower', 'rock-path',
                'barren-valley', 'amp-plains', 'dark-wasteland', 'purity-forest', 'concealed-ruins',
                'crystal-crossing', 'stormy-sea', 'hidden-land', 'waterfall-pond', 'mt-steel-depths',
                'aegis-cave-steel', 'surrounded-sea', 'temporal-tower', 'treeshroud-thicket', 'electric-maze',
                'northern-range-peak', 'silent-chasm', 'forest-path', 'lightning-field', 'dark-hill',
                'deep-dusk-forest', 'sky-peak-7th-pass', 'frosty-forest', 'side-path', 'sky-tower', 'murky-cave',
                'sky-peak-pass', 'vast-ice-mountain', 'dusk-forest', 'miracle-sea', 'dark-crater',
                'southern-cavern', 'wyvern-hill', 'spacial-rift', 'buried-relic-vault', 'water-maze',
                'quicksand-cave', 'sealed-ruin', 'pitfall-valley', 'wish-cave', 'craggy-coast', 'howling-forest',
                'grass-maze', 'southern-cavern-pit', 'thunderwave-cave', 'rock-maze', 'crystal-cave-depths',
                'deep-sealed-ruin', 'mt-horn', 'the-nightmare', 'magma-cavern-pit', 'mystery-jungle-depths',
                'apple-woods', 'hidden-highland', 'aegis-cave-ice', 'western-cave', 'desert-region', 'meteor-cave',
                'magma-cavern', 'mt-steel', 'final-maze', 'darknight-relic', 'tiny-meadow', 'steam-cave',
                'chasm-cave', 'uproar-forest', 'spacial-cliffs', 'mt-thunder', 'mt-travail', 'murky-forest',
                'mystifying-forest', 'deep-boulder-quarry', 'mt-blaze', 'moonlit-courtyard', 'solar-cave',
                'far-amp-plains', 'treeshroud-forest', 'crystal-cave',
            ],
        },
        {
            day: '2027-01-05',
            lap: 0,
            reshuffled: true,
            dungeons: [
                'water-maze', 'stormy-sea', 'purity-forest', 'electric-maze', 'dark-hill-summit', 'solar-cave',
                'sky-peak-7th-pass', 'mt-thunder', 'quicksand-cave', 'steam-cave', 'waterfall-pond', 'poison-maze',
                'final-maze', 'wyvern-hill', 'craggy-coast', 'howling-forest-depths', 'deep-dark-crater',
                'grass-maze', 'mt-horn', 'crystal-cave', 'darknight-relic', 'miracle-sea', 'northern-desert',
                'aegis-cave-steel', 'western-cave', 'golden-chamber', 'dusk-forest', 'the-nightmare', 'dark-hill',
                'southern-cavern-pit', 'barren-valley', 'treeshroud-forest', 'ice-maze', 'concealed-ruins',
                'mystery-jungle-depths', 'mt-blaze', 'mystery-jungle', 'hidden-highland', 'murky-cave',
                'crystal-crossing', 'mt-steel', 'northern-range-peak', 'world-abyss', 'howling-forest',
                'southern-jungle', 'mystifying-forest', 'mt-steel-depths', 'aegis-cave-ice', 'meteor-cave',
                'deep-sealed-ruin', 'joyous-tower', 'dark-wasteland', 'magma-cavern', 'mt-travail', 'sky-tower',
                'deep-dusk-forest', 'temporal-tower', 'silent-chasm', 'foggy-forest', 'deep-boulder-quarry',
                'forest-path', 'buried-relic-vault', 'thunderwave-cave', 'chasm-cave', 'mt-faraway', 'lush-prairie',
                'wish-cave', 'aegis-cave-rock', 'tiny-meadow', 'sealed-ruin', 'magma-cavern-pit', 'apple-woods',
                'frosty-forest', 'sky-peak-summit', 'far-amp-plains', 'side-path', 'northern-range',
                'southern-cavern', 'lightning-field', 'pitfall-valley', 'tiny-woods', 'sky-peak-pass',
                'murky-forest', 'spacial-rift', 'dark-crater', 'uproar-forest', 'deep-limestone-cavern',
                'northwind-field', 'treeshroud-thicket', 'great-canyon', 'desert-region', 'future-temporal-tower',
                'surrounded-sea', 'spacial-cliffs', 'rock-path', 'buried-relic', 'crystal-cave-depths',
                'amp-plains', 'snow-path', 'rock-maze', 'hidden-land', 'chasm-cave-depths', 'moonlit-courtyard',
                'vast-ice-mountain',
            ],
        },
    ],
    floors: [
        // Rule 0, and a run with no rule written down.
        { pitRule: 0, floor: 1, dungeon: 'tiny-woods' },
        { pitRule: 0, floor: 5, dungeon: 'tiny-woods' },
        { pitRule: 0, floor: 6, dungeon: 'frosty-forest' },
        { pitRule: 0, floor: 50, dungeon: 'surrounded-sea' },
        { pitRule: 0, floor: 100, dungeon: 'sky-tower' },
        { pitRule: 0, floor: 520, dungeon: 'silent-chasm' },
        { pitRule: 0, floor: 521, dungeon: 'tiny-woods' },
        { pitRule: 0, floor: 2600, dungeon: 'silent-chasm' },
        { floor: 50, dungeon: 'surrounded-sea' },
        { pitDay: '2027-01-04', floor: 50, dungeon: 'surrounded-sea' },
        { pitDay: '2027-01-04', pitRule: 0, floor: 100, dungeon: 'sky-tower' },
        // Rule 1. Floor 521 begins the second lap.
        { pitDay: '2027-01-04', pitRule: 1, floor: 1, dungeon: 'electric-maze' },
        { pitDay: '2027-01-04', pitRule: 1, floor: 5, dungeon: 'electric-maze' },
        { pitDay: '2027-01-04', pitRule: 1, floor: 6, dungeon: 'treeshroud-thicket' },
        { pitDay: '2027-01-04', pitRule: 1, floor: 50, dungeon: 'mt-thunder' },
        { pitDay: '2027-01-04', pitRule: 1, floor: 100, dungeon: 'tiny-meadow' },
        { pitDay: '2027-01-04', pitRule: 1, floor: 101, dungeon: 'mt-horn' },
        { pitDay: '2027-01-04', pitRule: 1, floor: 150, dungeon: 'the-nightmare' },
        { pitDay: '2027-01-04', pitRule: 1, floor: 520, dungeon: 'poison-maze' },
        { pitDay: '2027-01-04', pitRule: 1, floor: 521, dungeon: 'world-abyss' },
        { pitDay: '2027-01-04', pitRule: 1, floor: 570, dungeon: 'joyous-tower' },
        { pitDay: '2027-01-04', pitRule: 1, floor: 1040, dungeon: 'buried-relic-vault' },
        { pitDay: '2027-01-04', pitRule: 1, floor: 1041, dungeon: 'poison-maze' },
        { pitDay: '2027-01-04', pitRule: 1, floor: 100000, dungeon: 'world-abyss' },
        { pitDay: '2027-01-05', pitRule: 1, floor: 1, dungeon: 'dark-hill-summit' },
        { pitDay: '2027-01-05', pitRule: 1, floor: 50, dungeon: 'southern-jungle' },
        { pitDay: '2027-01-05', pitRule: 1, floor: 100, dungeon: 'sky-peak-summit' },
        { pitDay: '2027-03-14', pitRule: 1, floor: 1, dungeon: 'thunderwave-cave' },
        { pitDay: '2027-03-14', pitRule: 1, floor: 50, dungeon: 'howling-forest-depths' },
        { pitDay: '2027-03-14', pitRule: 1, floor: 100, dungeon: 'far-amp-plains' },
        { pitDay: '2028-02-29', pitRule: 1, floor: 1, dungeon: 'deep-sealed-ruin' },
        { pitDay: '2028-02-29', pitRule: 1, floor: 50, dungeon: 'final-maze' },
        { pitDay: '2028-02-29', pitRule: 1, floor: 100, dungeon: 'magma-cavern' },
        // No day, no real day, a rule nobody knows yet, and no floor.
        { pitRule: 1, floor: 50, dungeon: null },
        { pitDay: '2027-02-29', pitRule: 1, floor: 50, dungeon: null },
        { pitDay: '2027-01-04', pitRule: 2, floor: 50, dungeon: null },
        { pitDay: '2027-01-04', pitRule: 1, floor: 0, dungeon: null },
        { pitRule: 0, floor: 2.5, dungeon: null },
    ],
};
