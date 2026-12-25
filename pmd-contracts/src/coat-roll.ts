import { mixSeed, mulberry32 } from './rng';

/**
 * The two coat formulas of pmd-online, shared so both halves read one
 * definition: a wild Pokémon's (`contentsShinyRoll`, features/dungeon/lib/
 * floor-contents.ts) and a story boss's (`storyBossShiny`, features/dungeon/
 * lib/boss/boss-variant.ts). Each gives the number its odds are compared with
 * (`isShinyRoll`); the odds are the catalog's (`acquisitionCoatOdds`).
 *
 * `coat-roll-vectors.ts` holds values computed by the game's own functions.
 * Changing a formula changes the coats of a run already under way, so the
 * game, this file and the vectors only ever change together.
 *
 * Pure: no clock, no gameplay stream, no IO.
 */

/** Salt of the stream a floor's wild coats are rolled on. */
const WILD_COAT_STREAM = 0x5a1e7c;
/** What `mulberry32` adds to its state for each draw. */
const MULBERRY_STEP = 0x6d2b79f5;

/** The largest coat number; the smallest is 1. */
export const COAT_NUMBER_MAX = 0x7fffffff;

/** The two numbers a run's coats come from. */
export interface CoatRun {
    /** The seed the run's floors are built from. */
    readonly layoutSeed: number;
    /** The run's coat number, 1 to `COAT_NUMBER_MAX`. */
    readonly coatNumber: number;
}

/**
 * A wild Pokémon's roll, in [0, 1). `draw` is its place (from 0) among the
 * floor's coat draws: the game's `EnemyEntity.coatDraw`.
 */
export function wildCoatRoll(run: CoatRun, floor: number, draw: number): number {
    const floorSeed = mixSeed(mixSeed(run.layoutSeed, floor), run.coatNumber);
    const stream = mixSeed(floorSeed, WILD_COAT_STREAM);
    // The stream's state after `draw` draws, so a late one costs one draw too.
    return mulberry32((stream + Math.imul(draw, MULBERRY_STEP)) | 0)();
}

/**
 * A story boss's roll, in [0, 1). `floor` is the boss's own floor, one past
 * the dungeon's regular ones, and `slot` its place (from 0) in its group.
 */
export function bossCoatRoll(run: CoatRun, floor: number, slot: number): number {
    const runSeed = mixSeed(run.layoutSeed, run.coatNumber);
    return (mixSeed(runSeed, floor ^ ((slot + 1) << 16)) >>> 8) / 0x1000000;
}

/** Whether a roll is a shiny one at `odds`. */
export function isShinyRoll(roll: number, odds: number): boolean {
    return roll < odds;
}
