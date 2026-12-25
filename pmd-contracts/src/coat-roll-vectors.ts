/**
 * The coat formulas' test vectors: the source of truth.
 *
 * Every value is a literal, read once from pmd-online's own functions
 * (`contentsShinyRoll` and `storyBossShiny`, 2026-12-24) and frozen: nothing
 * in this file rolls. `test/coat-roll.spec.ts` reproduces each one with
 * `./coat-roll.ts`, and pmd-online's spec holds its functions to the same
 * list. Change one only together with the game.
 *
 * `shiny` is the roll at the odds in `odds`. The layout seeds include 0, 2^31
 * and 2^32 - 1, and -1, which is that last one as a signed number.
 */
import type { CoatRun } from './coat-roll';

export interface WildCoatVector extends CoatRun {
    readonly floor: number;
    readonly draw: number;
    readonly roll: number;
    readonly shiny: boolean;
}

export interface BossCoatVector extends CoatRun {
    readonly floor: number;
    readonly slot: number;
    readonly roll: number;
    readonly shiny: boolean;
}

export interface CoatRollVectors {
    /** The odds `shiny` was read at. */
    readonly odds: { readonly wild: number; readonly boss: number };
    readonly wild: readonly WildCoatVector[];
    readonly boss: readonly BossCoatVector[];
}

export const COAT_ROLL_VECTORS: CoatRollVectors = {
    odds: { wild: 1 / 1024, boss: 1 / 256 },
    wild: [
        { layoutSeed: 0, coatNumber: 1, floor: 1, draw: 0, roll: 0.06972162495367229, shiny: false },
        { layoutSeed: 1, coatNumber: 1, floor: 1, draw: 0, roll: 0.2734555930364877, shiny: false },
        { layoutSeed: 123456789, coatNumber: 987654321, floor: 3, draw: 0, roll: 0.7962306793779135, shiny: false },
        { layoutSeed: 123456789, coatNumber: 987654321, floor: 3, draw: 1, roll: 0.16446308651939034, shiny: false },
        { layoutSeed: 123456789, coatNumber: 987654321, floor: 3, draw: 41, roll: 0.3219938692636788, shiny: false },
        { layoutSeed: 2147483648, coatNumber: 2147483647, floor: 99, draw: 7, roll: 0.18847685120999813, shiny: false },
        { layoutSeed: 4294967295, coatNumber: 2147483647, floor: 1, draw: 255, roll: 0.40217805933207273, shiny: false },
        { layoutSeed: -1, coatNumber: 2147483647, floor: 1, draw: 255, roll: 0.40217805933207273, shiny: false },
        { layoutSeed: 3285923094, coatNumber: 12, floor: 4, draw: 5, roll: 0.0004969495348632336, shiny: true },
        { layoutSeed: 3285923094, coatNumber: 81, floor: 4, draw: 12, roll: 0.00014769146218895912, shiny: true },
        { layoutSeed: 3285923094, coatNumber: 163, floor: 4, draw: 0, roll: 0.0004546486306935549, shiny: true },
    ],
    boss: [
        { layoutSeed: 0, coatNumber: 1, floor: 4, slot: 0, roll: 0.6618644595146179, shiny: false },
        { layoutSeed: 1, coatNumber: 1, floor: 4, slot: 0, roll: 0.2829406261444092, shiny: false },
        { layoutSeed: 4242, coatNumber: 11037, floor: 4, slot: 1, roll: 0.3842269778251648, shiny: false },
        { layoutSeed: 123456789, coatNumber: 987654321, floor: 16, slot: 3, roll: 0.9867309927940369, shiny: false },
        { layoutSeed: 2147483648, coatNumber: 2147483647, floor: 100, slot: 0, roll: 0.19443100690841675, shiny: false },
        { layoutSeed: 4294967295, coatNumber: 2147483647, floor: 100, slot: 0, roll: 0.7904249429702759, shiny: false },
        { layoutSeed: -1, coatNumber: 2147483647, floor: 100, slot: 0, roll: 0.7904249429702759, shiny: false },
        { layoutSeed: 3285923094, coatNumber: 27, floor: 16, slot: 3, roll: 0.00005233287811279297, shiny: true },
        { layoutSeed: 3285923094, coatNumber: 172, floor: 16, slot: 3, roll: 0.001044929027557373, shiny: true },
        { layoutSeed: 3285923094, coatNumber: 235, floor: 16, slot: 0, roll: 0.0009183883666992188, shiny: true },
    ],
};
