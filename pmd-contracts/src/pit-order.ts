import { parseDayKey } from './daily-gen';
import { DEFAULT_BOARD_DUNGEONS } from './mission';
import { hashString, mulberry32 } from './rng';
import { isPitBossFloor, type UnlockRunRef } from './unlock-ledger';

/**
 * Which dungeon each floor of the Pit wears (pmd-online doc 106 §5): the
 * order of the game day a run began on, the same for everybody that day.
 *
 * A run is laid out by two values it keeps to its end, its rule and its day:
 *
 * - rule 0 (`PIT_ORDER_FIXED`): the main quest's order on every day, over and
 *   over. A run with no rule written down is one of these.
 * - rule 1 (`PIT_ORDER_DAILY`): every lap of the 104 dungeons is an order of
 *   its own, drawn from the day (`pitLapOrder`).
 *
 * A new dungeon, or a change to who may stand where, is a new rule with a new
 * number, never an edit: runs begun on an old rule are still under way. The
 * vectors (`pit-order-vectors.ts`) fail on an edit.
 *
 * Like every generator in this lib, nothing here reads a clock: the day is a
 * key (`gameDayKey`).
 */

/** The main quest's order, every day. */
export const PIT_ORDER_FIXED = 0;
/** An order of its own for every game day. */
export const PIT_ORDER_DAILY = 1;

/** Floors each dungeon lasts before the next one takes over. */
export const PIT_SEGMENT_FLOORS = 5;

/** What a run says about its order, as its record carries it (`UnlockRunRefSchema`, `OpenAcquisitionRunRequestSchema`). */
export type PitRunOrder = Pick<UnlockRunRef, 'pitDay' | 'pitRule'>;

/**
 * The dungeons both rules deal, in the main quest's order. 104 by number, so
 * a dungeon added after them joins neither rule; one added between them needs
 * these written out here, and the vectors fail until they are.
 */
const PIT_DUNGEONS: readonly string[] = /* @__PURE__ */ DEFAULT_BOARD_DUNGEONS.slice(0, 104).map(dungeon => dungeon.id);

/** The dungeons that wait below floor 100 in rule 1: many teams can hardly hurt who lives there (doc 106 §3.4). */
export const PIT_WAITING_DUNGEONS: readonly string[] = [
    'dark-wasteland',
    'spacial-cliffs',
    'buried-relic',
    'temporal-tower',
    'dusk-forest',
    'dark-hill',
    'barren-valley',
    'concealed-ruins',
];

/** The first floor one of `PIT_WAITING_DUNGEONS` can be on in rule 1. */
export const PIT_WAITING_FROM_FLOOR = 101;

/** The dungeons whose guardian is a pack, which rule 1 keeps off a trial's stretch: a trial's prize is one Pokémon. */
export const PIT_PACK_DUNGEONS: readonly string[] = ['tiny-woods', 'mt-steel'];

/**
 * The game days whose rule 1 order is shuffled again, once (doc 106 §4.2).
 * List a day before it begins and never change one that has begun: runs begun
 * on it keep their dungeons.
 */
export const PIT_RESHUFFLED_DAYS: readonly string[] = [];

/** The Pit's stretches count from 0 and never start over: lap 1 begins with stretch 104, floor 521. */
function stretchOf(floor: number): number {
    return Math.floor((floor - 1) / PIT_SEGMENT_FLOORS);
}

/** Whether rule 1 lets `dungeonId` stand on `stretch`. */
function mayStand(dungeonId: string, stretch: number): boolean {
    const firstFloor = stretch * PIT_SEGMENT_FLOORS + 1;
    if (firstFloor < PIT_WAITING_FROM_FLOOR && PIT_WAITING_DUNGEONS.includes(dungeonId)) return false;
    return !(isPitBossFloor(firstFloor + PIT_SEGMENT_FLOORS - 1) && PIT_PACK_DUNGEONS.includes(dungeonId));
}

/**
 * Rule 1's order of lap `lap` (0 is floors 1 to 520) on game day `dayKey`, a
 * dungeon id for each stretch of `PIT_SEGMENT_FLOORS` floors:
 *
 * 1. all 104 are shuffled, by the day and the lap;
 * 2. from the top down, a dungeon on a stretch it may not stand on trades
 *    places with one drawn from those where both then stand right. First the
 *    ones that wait, which go further down, then the packs.
 *
 * A day on `reshuffledDays` does this from its second shuffle; the argument is
 * for trying a day before it is listed. Null when `dayKey` is not a real
 * `YYYY-MM-DD` date or `lap` is not a whole number from 0.
 */
export function pitLapOrder(
    dayKey: string,
    lap: number,
    reshuffledDays: readonly string[] = PIT_RESHUFFLED_DAYS,
): readonly string[] | null {
    if (!parseDayKey(dayKey) || !Number.isSafeInteger(lap) || lap < 0) return null;
    const again = reshuffledDays.includes(dayKey) ? ':again' : '';
    const rng = mulberry32(hashString(`pit-order:${PIT_ORDER_DAILY}:${dayKey}:${lap}${again}`));
    const order = [...PIT_DUNGEONS];
    const trade = (a: number, b: number) => {
        [order[a], order[b]] = [order[b], order[a]];
    };
    for (let i = order.length - 1; i > 0; i--) trade(i, Math.floor(rng() * (i + 1)));

    const top = lap * order.length;
    for (const moved of [PIT_WAITING_DUNGEONS, PIT_PACK_DUNGEONS]) {
        for (let i = 0; i < order.length; i++) {
            if (!moved.includes(order[i]) || mayStand(order[i], top + i)) continue;
            const places = order.flatMap((other, j) =>
                !moved.includes(other) && mayStand(order[i], top + j) && mayStand(other, top + i) ? [j] : [],
            );
            trade(i, places[Math.floor(rng() * places.length)]);
        }
    }
    return order;
}

/**
 * The dungeon Pit floor `floor` wears on a run of `run`'s rule and day. Null
 * for anything that is no floor, a rule this build does not know, and a rule 1
 * run without a real day. A reader of many floors takes `pitLapOrder` once
 * instead.
 */
export function pitDungeonOn(run: PitRunOrder, floor: number): string | null {
    if (!Number.isSafeInteger(floor) || floor < 1) return null;
    const stretch = stretchOf(floor);
    const place = stretch % PIT_DUNGEONS.length;
    switch (run.pitRule ?? PIT_ORDER_FIXED) {
        case PIT_ORDER_FIXED:
            return PIT_DUNGEONS[place];
        case PIT_ORDER_DAILY:
            return pitLapOrder(run.pitDay ?? '', Math.floor(stretch / PIT_DUNGEONS.length))?.[place] ?? null;
        default:
            return null;
    }
}
