import { parseDayKey } from './daily-gen';
import { DEFAULT_BOARD_DUNGEONS } from './mission';
import { parseRaidWeekKey, raidWeekMonday } from './raid-gen';
import { hashString, mulberry32 } from './rng';

/**
 * Seeded runs, phase 1 (pmd-online design doc 87 §4.1 and §4.2): the Daily
 * Descent, one seed per game day, and the Weekly Trial, one seed per game
 * week played with the week's preset team and kit.
 *
 * The SAME pure functions run on the Angular client and, from phase 2, in
 * api-time, like `generateDailyBoard` and `raidForWeekKey`. Never introduce
 * Date.now() or locale calls in here: the day or week arrives as a key
 * (`gameDayKey`, `gameWeekKey` from game-day.ts), never as an instant.
 *
 * What is public and what is not. Everything here is a function of a public
 * key, so anyone can compute tomorrow's seed (doc 87 §4.2). Phase 1 ranks
 * nothing, so that costs nothing. Phase 2 replaces ONLY the seed with a
 * server-held one; the rest of a run's definition stays public and pure.
 * That is why the segment order is drawn from the key's own stream and never
 * from `seed`: swapping the seed later moves no segment.
 */

export type SeededRunMode = 'daily' | 'weekly';

/**
 * Floors in a seeded run, by mode: the Pit's shape, cut at the mode's length
 * (doc 87 §4.1, Q2). The Daily Descent is 50 floors, the Weekly Trial 99
 * (owner, 2026-12-17). Production had played no seeded run when the daily
 * was cut to 50, so it is 50 on every day, with no date switch.
 */
export const SEEDED_RUN_FLOORS_BY_MODE: Readonly<Record<SeededRunMode, number>> = Object.freeze({
    daily: 50,
    weekly: 99,
});

/**
 * The longest run of any mode. A wire bound that cannot know the run (a
 * checkpoint names no mode) is sized for this; api-time refuses a floor past
 * the attempt's own run.
 */
export const SEEDED_RUN_MAX_FLOORS = 99;

/**
 * Floors each registry dungeon skins before the next one takes over. The
 * Pit's own `PIT_SEGMENT_FLOORS` (pmd-online `pit-config.ts`) is the same 5.
 * 50 floors make 10 segments; 99 make 20, and the last one is 4 floors long.
 */
export const SEEDED_SEGMENT_FLOORS = 5;

/** The segments a run of `floors` floors is cut into: one per `SEEDED_SEGMENT_FLOORS`, the last one maybe short. */
export function seededSegmentCount(floors: number): number {
    return Math.ceil(floors / SEEDED_SEGMENT_FLOORS);
}

/**
 * What a floor's contents (item draws, shiny coats) roll from (doc 87 Q6):
 * - `rerolled`: a fresh contents salt for each attempt (`rerollFloorContents`
 *   in pmd-online), so every player meets the same floors and Pokémon but
 *   not the same items. The daily, by the owner's seed rule.
 * - `pinned`: no salt, so the contents replay with the layout. The weekly,
 *   so a preset team meets the same items too.
 */
export type SeededContents = 'rerolled' | 'pinned';

/** One stretch of a seeded run, skinned as one registry dungeon. */
export interface SeededSegment {
    /** First floor of the stretch, 1-based. */
    fromFloor: number;
    /** Last floor of the stretch, inclusive. */
    toFloor: number;
    /**
     * Registry dungeon whose tileset, spawn table and weather the stretch
     * wears. A plain id keeps this lib dex-free (see board-gen).
     */
    dungeonId: string;
}

/** A day's or a week's run, everything a client needs to start it. */
export interface SeededRun {
    mode: SeededRunMode;
    /** The game day key (`2026-12-12`) or the game week key (`2026-W50`). */
    key: string;
    /**
     * The run seed, an unsigned 32-bit integer, as a rescue code carries it.
     * pmd-online's `startRun` takes it signed (`seed | 0`, as `seedFor` does).
     */
    seed: number;
    /** The mode's length (`SEEDED_RUN_FLOORS_BY_MODE`): 50 for the daily, 99 for the weekly. */
    floors: number;
    /** `seededSegmentCount(floors)` stretches covering floors 1 to `floors`, in order. */
    segments: readonly SeededSegment[];
    /** The floor generator the run is played on (`seededGeneratorVersionFor`). */
    generatorVersion: number;
    contents: SeededContents;
}

// ── the generator pin (doc 87 §4.3) ────────────────────────────────────────

/** From `fromDay` on, seeded runs are played on floor generator `version`. */
export interface SeededGeneratorPin {
    /** First game day (`YYYY-MM-DD`) this version plays. */
    fromDay: string;
    /** pmd-online's `GENERATOR_VERSION` (`dungeon-generator/generator-version.ts`). */
    version: number;
}

/**
 * Which floor generator a day's run is played on, oldest row first.
 *
 * The same seed on another generator builds other floors, so a run names
 * its version, and a client on a different one says so instead of playing
 * other floors under the same name. pmd-online's `GENERATOR_VERSION` lives
 * in the app, which this lib cannot import, so the pin is a table here.
 *
 * The deploy rule (doc 87 §4.3): a generator bump plays from the NEXT game
 * day. A commit that bumps `GENERATOR_VERSION` appends a row here whose
 * `fromDay` is a day after the deploy, so the day the deploy lands keeps its
 * old version for every build still on it. Append only: editing a row
 * re-pins days players have already played. pmd-online's
 * `generator-pin.spec.ts` fails while the newest row's version is not its
 * `GENERATOR_VERSION`, so a bump that forgets this table goes red there.
 */
export const SEEDED_GENERATOR_PINS: readonly SeededGeneratorPin[] = [
    { fromDay: '2026-12-12', version: 15 },
    // Generator 16 (theme x band floor loot) landed in pmd-online on
    // 2026-12-12 without its row; it plays from the game day after this one
    // landed (2026-12-13). No seeded run had been played, so no day moved.
    { fromDay: '2026-12-14', version: 16 },
    // Generator 17 (pmd-online doc 87 §9.2.4): a public seed is no longer the
    // layout seed, the server's layout salt sits between them. It lands on
    // 2026-12-14 and plays from the game day after, as the deploy rule asks.
    { fromDay: '2026-12-15', version: 17 },
    // Generator 19 (pmd-online #6643, #6644): Monster Houses are built at
    // last (the floor profile's fixed_room_id 1 → 0, first written as
    // generator 18) and the lookalikes lie on their Explorers of Sky dungeons'
    // floors, with the Y-Ray Specs on dungeon Kecleon stalls from DL 70. 18
    // never played and has no row. This row plays from 2026-12-17, the day
    // its deploy lands, not the day after (owner, 2026-12-17): production had
    // played no seeded run, and the append-only rule protects played days,
    // of which none exist. It first read 2026-12-18.
    { fromDay: '2026-12-17', version: 19 },
    // Generator 20 (pmd-online, player report 2026-12-10: buried items only
    // in walls something can open; fewer Monster Houses from DL 9) has no
    // row, as 18 has none. It shipped in build 2026.12.19+579d11c while its
    // row still said 2026-12-23, so every live client refused the 19-pinned
    // days (#7345), and its row was dropped before that day was reached: no
    // seeded run was ever played on 20. A client plays only its own
    // GENERATOR_VERSION, so a 20 row would have the next deploy's
    // generator-21 build refuse those days in turn. A generator-20 client
    // that has not reloaded keeps its layout seeds (`oldestLiveGeneratorVersion`
    // answers anything from the previous day's version, 19, up) until the
    // day after 21's first.
    // Generator 21 (pmd-online, player report 2026-12-19: six traps in one
    // small room): a Monster House lays at most two traps (one at DL 12-14,
    // none below), DL 9-11 lays one trap a floor where it laid none, and
    // Ghost types cross chasms (owner 2026-12-20, #7048 (c)), so a Ghost may
    // spawn on a chasm tile of the sky and space dungeons; it carries all of
    // 20. It plays from 2026-12-22 (operator, 2026-12-20, #7345): the owner
    // deploys on the evening of 2026-12-21, New York time, so the next game
    // day is the 22nd (api-time releases a game day at 02:00 New York time and
    // records its generator then). It first read 2026-12-23. Never a day
    // already served on 19 (2026-12-21 or earlier).
    { fromDay: '2026-12-22', version: 21 },
    // Generator 22 (pmd-online doc 87 §9): Monster House and Kecleon Shop
    // chances by floor, and deeper loot on deep floors. It plays from
    // 2026-12-27, the game day after the owner's deploy on 2026-12-26 (New
    // York time; a game day is released at 02:00). If that deploy moves, this
    // day moves with it before anything ships: never a day already served on 21.
    { fromDay: '2026-12-27', version: 22 },
    // Generator 23 (pmd-online doc 109, owner 2026-12-29): one Galarian,
    // Hisuian or Paldean Pokémon joins the wild table of each of 26 dungeons,
    // and partners pick up items in the seeded runs. It plays from 2026-12-31,
    // the game day after a deploy on the evening of 2026-12-30, New York time.
    // The owner ships it on any day of the week, so the week of that day stays
    // on 22 (`seededWeekFor` reads its Monday). If the deploy moves, this day
    // moves with it before anything ships: never a day already served on 22.
    { fromDay: '2026-12-31', version: 23 },
];

/**
 * The generator version game day `dayKey` is played on: the newest pin whose
 * `fromDay` is not after it. A day before the first pin takes the first
 * pin's version (no seeded run existed then). Null when `dayKey` is not a
 * real `YYYY-MM-DD` date.
 */
export function seededGeneratorVersionFor(dayKey: string): number | null {
    if (!parseDayKey(dayKey)) return null;
    let version = SEEDED_GENERATOR_PINS[0].version;
    // `YYYY-MM-DD` keys order as strings.
    for (const pin of SEEDED_GENERATOR_PINS) {
        if (pin.fromDay <= dayKey) version = pin.version;
    }
    return version;
}

// ── segments ───────────────────────────────────────────────────────────────

/**
 * The run's segments from the stream `label` seeds.
 *
 * The Pit's shape with the order drawn: the registry, in its main-quest
 * order (`DEFAULT_BOARD_DUNGEONS`, the 104-dungeon mirror), is cut into
 * `seededSegmentCount(floors)` bands, one per segment of THIS run, and
 * segment k takes one dungeon from band k.
 * So the run still climbs from the early dungeons to the late ones as the
 * Pit does, no dungeon comes twice, and which dungeon of each band a day
 * gets is the day's draw. One draw per segment. A 50-floor daily cuts the
 * registry into 10 bands, so its floor 50 is in the last band, as a 99-floor
 * weekly's floor 99 is in the last of its 20.
 *
 * A registry mirror that grows or reorders moves every day's segments; the
 * golden vectors in `test/seeded-gen.spec.ts` fail on it, and such a change
 * plays from the next game day like a generator bump.
 */
function drawSegments(label: string, floors: number): SeededSegment[] {
    const rng = mulberry32(hashString(label));
    const universe = DEFAULT_BOARD_DUNGEONS;
    const count = seededSegmentCount(floors);
    const segments: SeededSegment[] = [];
    for (let k = 0; k < count; k++) {
        const bandStart = Math.floor((k * universe.length) / count);
        const bandEnd = Math.floor(((k + 1) * universe.length) / count);
        const dungeon = universe[bandStart + Math.floor(rng() * (bandEnd - bandStart))];
        const fromFloor = k * SEEDED_SEGMENT_FLOORS + 1;
        segments.push({
            fromFloor,
            toFloor: Math.min(floors, fromFloor + SEEDED_SEGMENT_FLOORS - 1),
            dungeonId: dungeon.id,
        });
    }
    return segments;
}

/**
 * The registry dungeon skinning floor `floor` of `run`, or null for a floor
 * outside 1 to `run.floors` or one that is not a whole number.
 */
export function seededSegmentAt(run: Pick<SeededRun, 'segments'>, floor: number): string | null {
    if (!Number.isInteger(floor)) return null;
    for (const segment of run.segments) {
        if (floor >= segment.fromFloor && floor <= segment.toFloor) return segment.dungeonId;
    }
    return null;
}

// ── the Daily Descent ──────────────────────────────────────────────────────

/**
 * Game day `dayKey`'s Daily Descent: 50 floors, any team of your own, one
 * attempt, contents rerolled for each attempt. Null when `dayKey` is not a real
 * `YYYY-MM-DD` date.
 */
export function seededRunFor(dayKey: string): SeededRun | null {
    const generatorVersion = seededGeneratorVersionFor(dayKey);
    if (generatorVersion === null) return null;
    const floors = SEEDED_RUN_FLOORS_BY_MODE.daily;
    return {
        mode: 'daily',
        key: dayKey,
        seed: hashString(`seeded-daily:${dayKey}`),
        floors,
        segments: drawSegments(`seeded-daily-segments:${dayKey}`, floors),
        generatorVersion,
        contents: 'rerolled',
    };
}

// ── the Weekly Trial ───────────────────────────────────────────────────────

/**
 * One Pokémon of a weekly preset team: authored data, never rolled, like a
 * dojo bout's `DojoOpponent` (pmd-online `dojo.config.ts`). Every field is
 * written out, moves included, so a learnset change never moves a week.
 */
export interface SeededPresetMember {
    /** The `@pkmn` species name (`SPECIES_CATALOG`). */
    species: string;
    /** National dex number (portraits, sprite id). */
    dexNo: number;
    level: number;
    /** One to four move names, as pmd-online spells them (`Mud-Slap`). */
    moves: readonly string[];
    /** Item id the member holds (category `held`), or null. */
    heldItem: string | null;
}

/** One item stack of a preset's starting bag. */
export interface SeededKitItem {
    itemId: string;
    qty: number;
}

/** A week's preset: the team everyone plays and the bag they start with. */
export interface SeededWeeklyPreset {
    /** Stable slug; a client keys the preset's name off it. */
    id: string;
    /** Leader first, then the partners: three, the size of a run's team. */
    team: readonly SeededPresetMember[];
    bag: readonly SeededKitItem[];
}

/** A week's Weekly Trial: the run plus the preset it is played with. */
export interface SeededWeek extends SeededRun {
    mode: 'weekly';
    preset: SeededWeeklyPreset;
    /**
     * The week's omen (`seededModifierForWeekKey`), the one run modifier
     * everyone playing the week plays under, or null for a week before
     * `SEEDED_WEEKLY_MODIFIERS.fromWeek`.
     */
    modifier: SeededModifierId | null;
}

/** The kit every preset starts from; each row adds two themed stacks. */
const BASE_KIT: readonly SeededKitItem[] = [
    { itemId: 'oran_berry', qty: 3 },
    { itemId: 'reviver_seed', qty: 1 },
    { itemId: 'big_apple', qty: 2 },
];

/**
 * The Weekly Trial's rotation (doc 87 Q5): one preset a week, cycling like
 * `RAID_SCHEDULE` and indexed the same way, so appending extends the
 * calendar and inserting in the MIDDLE shifts every later week: append only.
 *
 * Every member is level 10 with moves it learns by level 10 in Explorers of
 * Sky, and holds one of the basic stat items. The bag is the shared base kit
 * plus two stacks that suit the team. No row carries an Escape Orb: in a
 * one-way descent it would only end the attempt.
 */
export const SEEDED_WEEKLY_SCHEDULE: readonly SeededWeeklyPreset[] = [
    {
        id: 'kanto-starters',
        team: [
            { species: 'Bulbasaur', dexNo: 1, level: 10, moves: ['Tackle', 'Growl', 'Leech Seed', 'Vine Whip'], heldItem: 'defense_scarf' },
            { species: 'Charmander', dexNo: 4, level: 10, moves: ['Scratch', 'Growl', 'Ember', 'Smokescreen'], heldItem: 'special_band' },
            { species: 'Squirtle', dexNo: 7, level: 10, moves: ['Tackle', 'Tail Whip', 'Bubble', 'Withdraw'], heldItem: 'zinc_band' },
        ],
        bag: [...BASE_KIT, { itemId: 'heal_seed', qty: 2 }, { itemId: 'sleep_seed', qty: 2 }],
    },
    {
        id: 'johto-starters',
        team: [
            { species: 'Chikorita', dexNo: 152, level: 10, moves: ['Tackle', 'Growl', 'Razor Leaf', 'Poison Powder'], heldItem: 'defense_scarf' },
            { species: 'Cyndaquil', dexNo: 155, level: 10, moves: ['Tackle', 'Leer', 'Smokescreen', 'Ember'], heldItem: 'special_band' },
            { species: 'Totodile', dexNo: 158, level: 10, moves: ['Scratch', 'Leer', 'Water Gun', 'Rage'], heldItem: 'power_band' },
        ],
        bag: [...BASE_KIT, { itemId: 'blast_seed', qty: 2 }, { itemId: 'max_elixir', qty: 1 }],
    },
    {
        id: 'hoenn-starters',
        team: [
            { species: 'Treecko', dexNo: 252, level: 10, moves: ['Pound', 'Leer', 'Absorb'], heldItem: 'special_band' },
            { species: 'Torchic', dexNo: 255, level: 10, moves: ['Scratch', 'Growl', 'Focus Energy', 'Ember'], heldItem: 'power_band' },
            { species: 'Mudkip', dexNo: 258, level: 10, moves: ['Tackle', 'Growl', 'Mud-Slap', 'Water Gun'], heldItem: 'defense_scarf' },
        ],
        bag: [...BASE_KIT, { itemId: 'stun_seed', qty: 2 }, { itemId: 'heal_seed', qty: 2 }],
    },
    {
        id: 'sinnoh-starters',
        team: [
            { species: 'Turtwig', dexNo: 387, level: 10, moves: ['Tackle', 'Withdraw', 'Absorb'], heldItem: 'defense_scarf' },
            { species: 'Chimchar', dexNo: 390, level: 10, moves: ['Scratch', 'Leer', 'Ember', 'Taunt'], heldItem: 'power_band' },
            { species: 'Piplup', dexNo: 393, level: 10, moves: ['Pound', 'Growl', 'Bubble'], heldItem: 'zinc_band' },
        ],
        bag: [...BASE_KIT, { itemId: 'sleep_seed', qty: 2 }, { itemId: 'max_elixir', qty: 1 }],
    },
    {
        id: 'guild-apprentices',
        team: [
            { species: 'Pikachu', dexNo: 25, level: 10, moves: ['Thunder Shock', 'Growl', 'Tail Whip', 'Thunder Wave'], heldItem: 'special_band' },
            { species: 'Meowth', dexNo: 52, level: 10, moves: ['Scratch', 'Growl', 'Bite', 'Fake Out'], heldItem: 'power_band' },
            { species: 'Eevee', dexNo: 133, level: 10, moves: ['Tackle', 'Tail Whip', 'Helping Hand', 'Sand Attack'], heldItem: 'stamina_band' },
        ],
        bag: [...BASE_KIT, { itemId: 'blast_seed', qty: 2 }, { itemId: 'heal_seed', qty: 2 }],
    },
    {
        id: 'fighting-spirit',
        team: [
            { species: 'Riolu', dexNo: 447, level: 10, moves: ['Quick Attack', 'Endure', 'Foresight', 'Counter'], heldItem: 'power_band' },
            { species: 'Machop', dexNo: 66, level: 10, moves: ['Low Kick', 'Leer', 'Focus Energy', 'Karate Chop'], heldItem: 'power_band' },
            { species: 'Makuhita', dexNo: 296, level: 10, moves: ['Tackle', 'Sand Attack', 'Arm Thrust', 'Vital Throw'], heldItem: 'defense_scarf' },
        ],
        bag: [...BASE_KIT, { itemId: 'stun_seed', qty: 2 }, { itemId: 'max_elixir', qty: 1 }],
    },
    {
        id: 'after-dark',
        team: [
            { species: 'Gastly', dexNo: 92, level: 10, moves: ['Lick', 'Hypnosis', 'Spite', 'Mean Look'], heldItem: 'special_band' },
            { species: 'Sableye', dexNo: 302, level: 10, moves: ['Scratch', 'Leer', 'Foresight', 'Night Shade'], heldItem: 'zinc_band' },
            { species: 'Murkrow', dexNo: 198, level: 10, moves: ['Peck', 'Astonish', 'Pursuit'], heldItem: 'power_band' },
        ],
        bag: [...BASE_KIT, { itemId: 'sleep_seed', qty: 2 }, { itemId: 'heal_seed', qty: 2 }],
    },
    {
        id: 'rough-scales',
        team: [
            { species: 'Larvitar', dexNo: 246, level: 10, moves: ['Bite', 'Leer', 'Screech'], heldItem: 'defense_scarf' },
            { species: 'Bagon', dexNo: 371, level: 10, moves: ['Rage', 'Bite', 'Leer'], heldItem: 'power_band' },
            { species: 'Gible', dexNo: 443, level: 10, moves: ['Tackle', 'Sand Attack', 'Dragon Rage'], heldItem: 'zinc_band' },
        ],
        bag: [...BASE_KIT, { itemId: 'blast_seed', qty: 2 }, { itemId: 'stun_seed', qty: 2 }],
    },
];

/**
 * The preset for week `weekKey`, or null when the key is malformed or names
 * a week its year lacks. The index is the raid's (`year * 53 + week`), so a
 * year boundary advances the rotation as the raid's does.
 */
export function seededPresetForWeekKey(weekKey: string): SeededWeeklyPreset | null {
    const parsed = parseRaidWeekKey(weekKey);
    if (!parsed || raidWeekMonday(weekKey) === null) return null;
    return SEEDED_WEEKLY_SCHEDULE[(parsed.year * 53 + parsed.week) % SEEDED_WEEKLY_SCHEDULE.length];
}

// ── the week's omen (pmd-online doc 95 §1.3) ───────────────────────────────

/**
 * A run modifier, what players read as the week's "omen" (doc 95 §1.2): a
 * rule holding from the first floor to the last, with one upside and one
 * downside. Only the Weekly Trial carries one; the Daily Descent never does.
 * - `trawl`: every item on the floor comes to the leader on arrival, who
 *   keeps one of them (doc 95 §4).
 * - `hallucination`: every wild Pokémon wears another's guise until a hit
 *   lands, and each floor's layout is revealed on arrival (doc 95 §3).
 */
export type SeededModifierId = 'trawl' | 'hallucination';

/** The omens' rotation: from `fromWeek` on, one id a week, in order. */
export interface SeededModifierRotation {
    /** The first game week (`YYYY-Www`) with an omen. */
    fromWeek: string;
    /** The rotation, cycled one id a week from `fromWeek`. Never empty. */
    ids: readonly [SeededModifierId, ...SeededModifierId[]];
}

/**
 * Which omen each game week carries (doc 95 §1.3, owner 2026-12-21): Trawl
 * on the first modifier week, Hallucination the week after, then the two
 * alternate. Week `w` takes `ids[(weeks from fromWeek to w) % ids.length]`,
 * counted in real weeks, so a 53-week year skips nothing.
 *
 * The deploy rule, as the generator pin's (doc 87 §4.3): `fromWeek` is a
 * week AFTER the one the change ships in, so a week in progress never gains
 * an omen halfway through. It was written in 2026-W52 and set to 2027-W02,
 * leaving room for the client's omen work (doc 95 RM-2 to RM-4) to deploy
 * before an omen week opens. It may move LATER while its Monday is still in
 * the future; never earlier, and never once that Monday has been served.
 *
 * Append only, like `SEEDED_WEEKLY_SCHEDULE` and `RAID_SCHEDULE`. Appending
 * changes the modulus, so it re-deals every week from `fromWeek` on, past
 * ones included; it lands only in a change that plays from the next game
 * week, as a generator bump does. Reordering or removing an id re-deals
 * weeks players were already told about.
 */
export const SEEDED_WEEKLY_MODIFIERS: SeededModifierRotation = Object.freeze({
    fromWeek: '2027-W02',
    ids: Object.freeze(['trawl', 'hallucination'] as const),
});

/**
 * Days from 1970-01-01 to the real date `dayKey` (`YYYY-MM-DD`), by integer
 * arithmetic on the proleptic Gregorian calendar, since this file reads no
 * `Date` (Howard Hinnant's `days_from_civil`).
 */
function civilDayNumber(dayKey: string): number {
    const year = Number(dayKey.slice(0, 4));
    const month = Number(dayKey.slice(5, 7));
    const day = Number(dayKey.slice(8, 10));
    const y = month <= 2 ? year - 1 : year;
    const era = Math.floor(y / 400);
    const yearOfEra = y - era * 400;
    const dayOfYear = Math.floor((153 * (month + (month > 2 ? -3 : 9)) + 2) / 5) + day - 1;
    const dayOfEra = yearOfEra * 365 + Math.floor(yearOfEra / 4) - Math.floor(yearOfEra / 100) + dayOfYear;
    return era * 146097 + dayOfEra - 719468;
}

/**
 * The omen week `weekKey` carries, or null for a week before
 * `SEEDED_WEEKLY_MODIFIERS.fromWeek`, a malformed key, or a week its year
 * lacks (`2025-W53`). A function of the key alone, so the client and
 * api-time deal the same omen, as they do the preset.
 */
export function seededModifierForWeekKey(weekKey: string): SeededModifierId | null {
    const monday = raidWeekMonday(weekKey);
    const firstMonday = raidWeekMonday(SEEDED_WEEKLY_MODIFIERS.fromWeek);
    if (monday === null || firstMonday === null) return null;
    const weeks = (civilDayNumber(monday) - civilDayNumber(firstMonday)) / 7;
    if (weeks < 0) return null;
    const { ids } = SEEDED_WEEKLY_MODIFIERS;
    return ids[weeks % ids.length];
}

/**
 * Game week `weekKey`'s Weekly Trial: 99 floors, the week's preset team and
 * kit, its omen, unlimited attempts, contents pinned. Null when `weekKey` is malformed or
 * names a week its year lacks (`2025-W53`).
 *
 * The whole week plays on ONE generator, the one pinned for its Monday, so
 * a mid-week bump never gives two players of the same week other floors.
 */
export function seededWeekFor(weekKey: string): SeededWeek | null {
    const monday = raidWeekMonday(weekKey);
    const preset = seededPresetForWeekKey(weekKey);
    if (monday === null || preset === null) return null;
    const generatorVersion = seededGeneratorVersionFor(monday);
    if (generatorVersion === null) return null;
    const floors = SEEDED_RUN_FLOORS_BY_MODE.weekly;
    return {
        mode: 'weekly',
        key: weekKey,
        seed: hashString(`seeded-weekly:${weekKey}`),
        floors,
        segments: drawSegments(`seeded-weekly-segments:${weekKey}`, floors),
        generatorVersion,
        contents: 'pinned',
        preset,
        modifier: seededModifierForWeekKey(weekKey),
    };
}
