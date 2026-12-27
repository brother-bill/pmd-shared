/**
 * The rescue shortcuts' test vectors: the source of truth.
 *
 * Every value is a literal, computed once with `./rescue-shortcuts.ts`
 * (2026-12-26) and frozen: nothing in this file rolls.
 * `test/rescue-shortcuts.spec.ts` reproduces each one, and pmd-online and
 * api-time can hold their own reading to the same list. A vector that moves
 * moves the shortcuts of rescues already under way: change one only on
 * purpose.
 *
 * The ids are made up, one of each kind the game has: an SOS from the board,
 * an SOS by its code, and a daily job. The empty string is one more.
 */
import type { RescueShortcut, ShortcutRescue, ShortcutRunState } from './rescue-shortcuts';

export interface RescueShortcutsVector extends ShortcutRescue {
    readonly shortcuts: readonly RescueShortcut[];
}

export interface ShortcutLengthVector extends RescueShortcut, ShortcutRunState {
    readonly targetFloor: number;
    /** 0 for no shortcut. */
    readonly length: number;
}

export interface RescueShortcutVectors {
    readonly rescues: readonly RescueShortcutsVector[];
    readonly lengths: readonly ShortcutLengthVector[];
}

export const RESCUE_SHORTCUT_VECTORS: RescueShortcutVectors = {
    rescues: [
        {
            rescueId: 'player-rescue-1',
            targetFloor: 21,
            rankTier: 5,
            shortcuts: [
                { stairsFloor: 7, lengthRoll: 0.6818714200053364 },
            ],
        },
        {
            rescueId: 'player-rescue-1',
            targetFloor: 30,
            rankTier: 5,
            shortcuts: [
                { stairsFloor: 15, lengthRoll: 0.6818714200053364 },
            ],
        },
        { rescueId: 'player-rescue-1', targetFloor: 30, rankTier: 4, shortcuts: [] },
        { rescueId: 'player-rescue-1', targetFloor: 20, rankTier: 10, shortcuts: [] },
        { rescueId: 'player-rescue-3', targetFloor: 30, rankTier: 10, shortcuts: [] },
        {
            rescueId: 'player-rescue-11',
            targetFloor: 50,
            rankTier: 7,
            shortcuts: [
                { stairsFloor: 18, lengthRoll: 0.09105397132225335 },
                { stairsFloor: 36, lengthRoll: 0.46157709043473005 },
            ],
        },
        {
            rescueId: 'player-rescue-code-7KQ2M9XWPR4TJH3VNC8F',
            targetFloor: 50,
            rankTier: 10,
            shortcuts: [
                { stairsFloor: 7, lengthRoll: 0.7152244651224464 },
            ],
        },
        {
            rescueId: 'player-rescue-code-7KQ2M9XWPR4TJH3VNC8F',
            targetFloor: 98,
            rankTier: 10,
            shortcuts: [
                { stairsFloor: 8, lengthRoll: 0.7152244651224464 },
                { stairsFloor: 49, lengthRoll: 0.9060934572480619 },
            ],
        },
        {
            rescueId: 'daily-2026-12-26-silent-chasm-3',
            targetFloor: 98,
            rankTier: 5,
            shortcuts: [
                { stairsFloor: 79, lengthRoll: 0.9770563363563269 },
            ],
        },
        {
            rescueId: 'daily-2026-12-26-silent-chasm-3',
            targetFloor: 98,
            rankTier: 10,
            shortcuts: [
                { stairsFloor: 79, lengthRoll: 0.9770563363563269 },
            ],
        },
        {
            rescueId: 'player-rescue-56',
            targetFloor: 98,
            rankTier: 10,
            shortcuts: [
                { stairsFloor: 3, lengthRoll: 0.07208527810871601 },
                { stairsFloor: 39, lengthRoll: 0.9992742463946342 },
                { stairsFloor: 62, lengthRoll: 0.3492828859016299 },
                { stairsFloor: 84, lengthRoll: 0.03329546866007149 },
            ],
        },
        {
            rescueId: 'player-rescue-56',
            targetFloor: 98,
            rankTier: 5,
            shortcuts: [
                { stairsFloor: 3, lengthRoll: 0.07208527810871601 },
                { stairsFloor: 39, lengthRoll: 0.9992742463946342 },
                { stairsFloor: 84, lengthRoll: 0.03329546866007149 },
            ],
        },
        {
            rescueId: '',
            targetFloor: 99,
            rankTier: 10,
            shortcuts: [
                { stairsFloor: 32, lengthRoll: 0.026734196348115802 },
                { stairsFloor: 58, lengthRoll: 0.041360564762726426 },
            ],
        },
    ],
    lengths: [
        { targetFloor: 21, stairsFloor: 8, lengthRoll: 0.999, skippedFloors: 0, lastLandingFloor: null, firstBlockedFloor: null, length: 10 },
        { targetFloor: 21, stairsFloor: 2, lengthRoll: 0, skippedFloors: 0, lastLandingFloor: null, firstBlockedFloor: null, length: 10 },
        { targetFloor: 30, stairsFloor: 14, lengthRoll: 0.4, skippedFloors: 0, lastLandingFloor: null, firstBlockedFloor: null, length: 11 },
        { targetFloor: 30, stairsFloor: 14, lengthRoll: 0.4, skippedFloors: 0, lastLandingFloor: null, firstBlockedFloor: 26, length: 10 },
        { targetFloor: 30, stairsFloor: 14, lengthRoll: 0.4, skippedFloors: 0, lastLandingFloor: null, firstBlockedFloor: 25, length: 0 },
        { targetFloor: 30, stairsFloor: 17, lengthRoll: 0.999, skippedFloors: 0, lastLandingFloor: null, firstBlockedFloor: null, length: 10 },
        { targetFloor: 30, stairsFloor: 18, lengthRoll: 0, skippedFloors: 0, lastLandingFloor: null, firstBlockedFloor: null, length: 0 },
        { targetFloor: 50, stairsFloor: 16, lengthRoll: 0.55, skippedFloors: 0, lastLandingFloor: null, firstBlockedFloor: null, length: 16 },
        { targetFloor: 50, stairsFloor: 29, lengthRoll: 0.7, skippedFloors: 0, lastLandingFloor: null, firstBlockedFloor: null, length: 16 },
        { targetFloor: 50, stairsFloor: 29, lengthRoll: 0.7, skippedFloors: 14, lastLandingFloor: 31, firstBlockedFloor: null, length: 0 },
        { targetFloor: 50, stairsFloor: 36, lengthRoll: 0.7, skippedFloors: 14, lastLandingFloor: 31, firstBlockedFloor: null, length: 10 },
        { targetFloor: 50, stairsFloor: 36, lengthRoll: 0.7, skippedFloors: 15, lastLandingFloor: 32, firstBlockedFloor: null, length: 0 },
        { targetFloor: 50, stairsFloor: 36, lengthRoll: 0.7, skippedFloors: 14, lastLandingFloor: 33, firstBlockedFloor: null, length: 0 },
        { targetFloor: 50, stairsFloor: 36, lengthRoll: 0.7, skippedFloors: 14, lastLandingFloor: 32, firstBlockedFloor: null, length: 10 },
        { targetFloor: 98, stairsFloor: 16, lengthRoll: 0.25, skippedFloors: 0, lastLandingFloor: null, firstBlockedFloor: null, length: 12 },
        { targetFloor: 98, stairsFloor: 47, lengthRoll: 0.45, skippedFloors: 12, lastLandingFloor: 29, firstBlockedFloor: null, length: 14 },
        { targetFloor: 98, stairsFloor: 78, lengthRoll: 0.05, skippedFloors: 26, lastLandingFloor: 62, firstBlockedFloor: null, length: 10 },
        { targetFloor: 98, stairsFloor: 78, lengthRoll: 0.999, skippedFloors: 26, lastLandingFloor: 62, firstBlockedFloor: null, length: 17 },
        { targetFloor: 98, stairsFloor: 78, lengthRoll: 0.5, skippedFloors: 39, lastLandingFloor: 62, firstBlockedFloor: null, length: 0 },
        { targetFloor: 98, stairsFloor: 5, lengthRoll: 0.999999, skippedFloors: 0, lastLandingFloor: null, firstBlockedFloor: null, length: 20 },
    ],
};
