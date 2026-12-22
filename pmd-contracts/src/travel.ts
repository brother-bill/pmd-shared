import { z } from 'zod';
import { canonicalJson } from './canonical-json';
import { catalogueToCobblemon, cobblemonForm, cobblemonToCatalogue } from './cobblemon-forms';
import {
    MINECRAFT_TRAVEL_DEFAULT_BALL,
    MinecraftNativeSchema,
    MinecraftPokemonSummarySchema,
    type MinecraftDeliveryApply,
    type MinecraftFreshApply,
    type MinecraftNative,
    type MinecraftPokemonSummary,
} from './minecraft-travel';
import { RegisterMirrorSchema, type ArrivedAs, type RegisterMirror } from './register';
import { hashString, mulberry32 } from './rng';
import { findSpecies, isForwardEvolution, speciesById, toShowdownId } from './species-catalog';
import type { SpeciesCatalogEntry } from './species-catalog.generated';
import {
    BrobotPokemonSchema,
    TRANSFER_CONFIG,
    pmdXpForLevel,
    type BrobotPokemon,
    type BrobotReturnRequest,
} from './transfer';
import { brobotTravelLevel, minecraftTravelLevel, travelMoves, type BrobotStay } from './travel-rules';
import {
    EvSpreadSchema,
    IvSpreadSchema,
    STAT_KEYS,
    STAT_LIMITS,
    zeroStats,
    type StatSpread,
} from './travel-stats';

/**
 * The travel model: one Pokémon, three games (owner requirement 2).
 *
 * A travelling Pokémon has one `TravelRecord`. Its `core` is the
 * game-agnostic truth — what every game agrees the Pokémon is — and each game
 * it has visited has a `leg` holding that game's native record verbatim (the
 * brobot row, Cobblemon's JSON, PMD's mirror) as it stood when the Pokémon
 * last left, with the core as it stood at that moment (`coreAtDeparture`).
 *
 * Two operations, both pure:
 *
 *  - `depart(game, record, current)` folds what happened in the game it is
 *    leaving into the core, and stores `current` as that game's leg.
 *  - `arrive(game, record)` builds what the arriving game gets: that game's
 *    leg restored, then every core field that changed since the leg's
 *    `coreAtDeparture` applied on top. A field nobody changed while it was
 *    away comes back exactly as this game last had it.
 *
 * A field changed in the game it is leaving is a field whose value differs
 * from what that game was handed on arrival (recomputed from the unchanged
 * record — the core moves only at a departure). So a game that cannot hold
 * a value (PMD's four implemented moves, Minecraft's level cap) never
 * overwrites the core with its approximation: only a change the player made
 * there travels.
 *
 * Per field (owner requirement 5):
 *
 * | Field             | Rule                                                        |
 * |-------------------|-------------------------------------------------------------|
 * | level             | Core: the highest ever seen, uncapped; never regresses.     |
 * |                   | Each game gets `min(core, cap)`: PMD 100                    |
 * |                   | (`TRANSFER_CONFIG`), Minecraft `minecraftLevelCap`, though  |
 * |                   | never lower than the level it last left Minecraft at,       |
 * |                   | brobot uncapped (its return wire still caps at 100 until    |
 * |                   | brobot lifts it; brobot keeps the higher of its own).       |
 * | species/evolution | Changes only by a forward evolution or a forme change       |
 * |                   | (`isForwardEvolution`); anything else refuses the depart.   |
 * |                   | The dex number follows the catalogue. A game is compared    |
 * |                   | with what it was handed: Minecraft holding the nearest      |
 * |                   | Cobblemon form of a forme it lacks is no change.            |
 * | forme             | `core.species` is what PMD shows. A Cobblemon form the      |
 * |                   | catalogue lacks (base-only, a persisted Mega) travels as    |
 * |                   | its base species with `originalForm` naming it; Minecraft's |
 * |                   | leg keeps it exactly, and an unchanged species sends no     |
 * |                   | `showdownId`, so it comes back as it was. Each Minecraft    |
 * |                   | departure sets `originalForm` to the form it holds; a       |
 * |                   | species change in any game clears it. A forme Cobblemon     |
 * |                   | lacks goes there as its nearest form                        |
 * |                   | (`catalogueToCobblemon`) and comes back as the core's.      |
 * |                   | Never refused for a missing forme: only for a species       |
 * |                   | Cobblemon lacks entirely.                                   |
 * | moves             | Moves-changed rule: a game's moveset enters the core only   |
 * |                   | when the player changed it there; a game gets the core's    |
 * |                   | only when they changed elsewhere, else its own back. @pkmn  |
 * |                   | ids throughout; PMD's mirror keeps ids and the client swaps |
 * |                   | in fallbacks for moves it does not implement.               |
 * | nickname          | Moves-changed rule. Only Minecraft names a Pokémon today;   |
 * |                   | the core carries it for the others.                         |
 * | held item         | Per game, never converted: each leg keeps its own.          |
 * | shiny, gender     | Immutable: set by the origin, the core always wins.         |
 * | nature, ability,  | Moves-changed rule, in the games that model them (brobot:   |
 * | IVs, EVs,         | nature and ability; Minecraft: all). Null in the core until |
 * | friendship        | a game knows them; brobot's return wire does not carry them |
 * |                   | yet, so its row keeps its own.                              |
 *
 * What PMD may hand to the other games is narrower (`travel-rules.ts`): the
 * moves are `departFromPmd`'s to hold back, and the levels `arrive`'s, given
 * `minecraftLevelCap` and `brobotStay`.
 *
 * First visit to Minecraft (no leg): IVs seeded from the register id so a
 * re-send builds the same ones, EVs zero, a Poké Ball, nature and ability
 * from the core when known (the server picks otherwise).
 *
 * api-time keeps the record in the register row's provenance under
 * `TRAVEL_CONFIG.provenanceKey`; `upgradeTravelRecord` reads the v1 brobot
 * provenance every row brought over so far carries, without a migration.
 */

// ── games and limits ────────────────────────────────────────────────────────

export const TRAVEL_GAMES = ['pmd', 'brobot', 'minecraft'] as const;
export const TravelGameSchema = z.enum(TRAVEL_GAMES);
export type TravelGame = z.infer<typeof TravelGameSchema>;

export const TRAVEL_CONFIG = {
    /** Cobblemon's default `maxPokemonLevel`, used when `arrive` is given no server cap. */
    minecraftDefaultLevelCap: 100,
    /** The key a v2 record lives under in a register row's provenance jsonb. */
    provenanceKey: 'travel',
    /** Domain prefix of the IV seed, so no other `hashString` draw shares it. */
    ivSeedPrefix: 'minecraft-travel-ivs:',
} as const;

// ── the record ──────────────────────────────────────────────────────────────

const ShowdownIdSchema = z
    .string()
    .min(1)
    .max(40)
    .regex(/^[a-z0-9]+$/);

/**
 * The exact form a Pokémon has in a game whose form the catalogue lacks, so
 * `core.species` (what PMD shows) is its base species. Only Minecraft has
 * such forms today.
 */
export const TravelOriginalFormSchema = z.object({
    game: z.literal('minecraft'),
    /** That game's id for it: the Cobblemon forms table key (`pikachualolabias`). */
    id: ShowdownIdSchema,
    /** Its name in `@pkmn` style (`Pikachu-Alola-Bias`, `Venusaur-Mega`). */
    name: z.string().min(1).max(64),
});
export type TravelOriginalForm = z.infer<typeof TravelOriginalFormSchema>;

/** The game-agnostic truth about one Pokémon. */
export const TravelCoreSchema = z.object({
    /**
     * The `@pkmn` name (`Raichu-Alola`): PMD's and brobot's species spelling,
     * and what PMD shows (the base species while `originalForm` is set).
     */
    species: z.string().min(1).max(40),
    dexNo: z.number().int().min(0).max(1025),
    shiny: z.boolean(),
    gender: z.enum(['M', 'F', 'N']),
    /** The highest level any game has seen, uncapped. */
    level: z.number().int().min(1),
    /** `@pkmn` move ids. */
    moves: z.array(ShowdownIdSchema).max(4),
    nickname: z.string().min(1).max(64).nullable(),
    /** Showdown ids; null until a game that models them has seen the Pokémon. */
    nature: ShowdownIdSchema.nullable(),
    ability: ShowdownIdSchema.nullable(),
    ivs: IvSpreadSchema.nullable(),
    evs: EvSpreadSchema.nullable(),
    friendship: z.number().int().min(0).max(255).nullable(),
    /**
     * The exact form behind `species` when a game holds one the catalogue
     * lacks; null otherwise. Optional so a record stored before it parses:
     * absent means null.
     */
    originalForm: TravelOriginalFormSchema.nullable().optional(),
});
export type TravelCore = z.infer<typeof TravelCoreSchema>;

/** PMD's native record: the register row's immutable half and its mirror (level, xp, moves, iq, held item, stat boosts). */
export const PmdTravelStateSchema = z.object({
    species: z.string().min(1).max(40),
    dexNo: z.number().int().min(0).max(1025),
    shiny: z.boolean(),
    gender: z.enum(['M', 'F']).nullable(),
    mirror: RegisterMirrorSchema,
});
export type PmdTravelState = z.infer<typeof PmdTravelStateSchema>;

/** Minecraft's native record: the mod's summary and Cobblemon's own JSON. */
export const MinecraftTravelStateSchema = z.object({
    pokemon: MinecraftPokemonSummarySchema,
    native: MinecraftNativeSchema,
});
export type MinecraftTravelState = z.infer<typeof MinecraftTravelStateSchema>;

function legSchema<T extends z.ZodType>(native: T) {
    return z.object({ native, coreAtDeparture: TravelCoreSchema });
}

export const TravelRecordSchema = z.object({
    version: z.literal(2),
    /** The game it was first seen in, and its id there (brobot uuid, Cobblemon uuid, register id). */
    origin: z.object({ game: TravelGameSchema, key: z.string().min(1).max(64) }),
    core: TravelCoreSchema,
    legs: z.object({
        pmd: legSchema(PmdTravelStateSchema).optional(),
        brobot: legSchema(BrobotPokemonSchema).optional(),
        minecraft: legSchema(MinecraftTravelStateSchema).optional(),
    }),
});
export type TravelRecord = z.infer<typeof TravelRecordSchema>;

/** Each game's native record: what `depart` is given and a leg stores. */
export interface TravelNatives {
    pmd: PmdTravelState;
    brobot: BrobotPokemon;
    minecraft: MinecraftTravelState;
}

/** What brobot is told on a return: the uncapped level, and species and moves when they changed. */
export interface BrobotArrival {
    level: number;
    species?: NonNullable<BrobotReturnRequest['species']>;
    moves?: string[];
}

/** A delivery's `base` and `apply` (`minecraft-travel.ts`). */
export type MinecraftArrival =
    | { base: null; apply: MinecraftFreshApply }
    | { base: MinecraftNative; apply: MinecraftDeliveryApply };

/** What each game is handed by `arrive`. */
export interface TravelArrivals {
    pmd: PmdTravelState;
    brobot: BrobotArrival;
    minecraft: MinecraftArrival;
}

// ── refusals ────────────────────────────────────────────────────────────────

/**
 * Why the model refused a move. Keys, not prose.
 *
 *  - `not-forward-evolution`: the leaving game holds a species that is
 *    neither the core's nor a forward evolution of it.
 *  - `unknown-species`: a species the catalogue does not know, where the
 *    model needs it (Minecraft speaks showdown ids only).
 *  - `no-brobot-row`: brobot only takes back a Pokémon that came from it.
 */
export const TRAVEL_REFUSALS = [
    'not-forward-evolution',
    'unknown-species',
    'no-brobot-row',
] as const;
export type TravelRefusalCode = (typeof TRAVEL_REFUSALS)[number];

export interface TravelRefusal {
    code: TravelRefusalCode;
    game: TravelGame;
    detail: string;
}

export type TravelResult<T> = { ok: true; value: T } | { ok: false; refusal: TravelRefusal };

const ok = <T>(value: T): TravelResult<T> => ({ ok: true, value });
const refuse = <T>(code: TravelRefusalCode, game: TravelGame, detail: string): TravelResult<T> => ({
    ok: false,
    refusal: { code, game, detail },
});

// ── adapters: native ⇄ core ─────────────────────────────────────────────────

/** Core fields other than species/level/shiny/gender, which have rules of their own. */
type CarriedField = 'moves' | 'nickname' | 'nature' | 'ability' | 'ivs' | 'evs' | 'friendship';
type Carried = Partial<Pick<TravelCore, CarriedField>>;

/** The carried fields each game models; the others pass through it untouched. */
const MODELLED: Readonly<Record<TravelGame, readonly CarriedField[]>> = {
    pmd: ['moves'],
    brobot: ['moves', 'nature', 'ability'],
    minecraft: ['moves', 'nickname', 'nature', 'ability', 'ivs', 'evs', 'friendship'],
};

/** A native record in the core's vocabulary. */
interface GameView {
    species: string;
    dexNo: number;
    level: number;
    shiny: boolean;
    gender: 'M' | 'F' | 'N';
    /** Minecraft's exact form where `species` is its base species; null elsewhere. */
    originalForm: TravelOriginalForm | null;
    carried: Carried;
}

const ids = (list: readonly string[]): string[] =>
    list
        .map(toShowdownId)
        .filter(id => id.length > 0 && id.length <= 40)
        .slice(0, 4);
const idOrNull = (value: string | null | undefined): string | null => {
    const id = value ? toShowdownId(value) : '';
    return id && id.length <= 40 ? id : null;
};

/** brobot ⇄ core. Species by the row's id, then its name; a row the catalogue lacks keeps its own. */
function brobotView(row: BrobotPokemon): GameView {
    const entry = findSpecies(row.nameId) ?? findSpecies(row.name);
    return {
        species: entry?.name ?? row.name,
        dexNo: entry?.dexNo ?? row.dexNum,
        level: row.level,
        shiny: row.shiny,
        gender: row.gender,
        originalForm: null,
        carried: {
            moves: ids(row.moves),
            nature: idOrNull(row.nature),
            ability: idOrNull(row.ability),
        },
    };
}

/** PMD (mirror + row) ⇄ core. */
function pmdView(state: PmdTravelState): GameView {
    const entry = findSpecies(state.species);
    return {
        species: entry?.name ?? state.species,
        dexNo: entry?.dexNo ?? state.dexNo,
        level: state.mirror.level,
        shiny: state.shiny,
        gender: state.gender ?? 'N',
        originalForm: null,
        carried: { moves: ids(state.mirror.moves) },
    };
}

/**
 * The catalogue entry a Cobblemon form travels as (`cobblemonToCatalogue`),
 * and the form itself where the entry is only its base species. Undefined for
 * an id the forms table lacks or refuses.
 */
function fromCobblemon(
    pokemon: MinecraftPokemonSummary,
):
    | { entry: SpeciesCatalogEntry; exact: boolean; originalForm: TravelOriginalForm | null }
    | undefined {
    const form = cobblemonToCatalogue(pokemon.showdownId, {
        gender: pokemon.gender,
        aspects: pokemon.aspects,
    });
    const entry = form?.catalogueId ? speciesById(form.catalogueId) : undefined;
    if (!form || !entry) return undefined;
    if (form.bucket !== 'base-only' && form.bucket !== 'battle-only') {
        return { entry, exact: form.bucket === 'exact', originalForm: null };
    }
    const row = cobblemonForm(pokemon.showdownId)!;
    // Named after the Cobblemon species, whose form name already carries any region.
    const species =
        speciesById(row.species.slice(row.species.indexOf(':') + 1))?.name ?? entry.name;
    return {
        entry,
        exact: false,
        originalForm: {
            game: 'minecraft',
            id: row.cobblemonId,
            name: `${species}-${row.form}`.slice(0, 64),
        },
    };
}

/**
 * Cobblemon ⇄ core, through the Cobblemon forms table: the entry each form
 * travels as. An exact or mapped form is that entry; a base-only or
 * battle-only one is its base species, with the form as `originalForm`.
 */
function minecraftView(state: MinecraftTravelState): TravelResult<GameView> {
    const pokemon = state.pokemon;
    const form = fromCobblemon(pokemon);
    if (!form) return refuse('unknown-species', 'minecraft', pokemon.showdownId);
    return ok({
        species: form.entry.name,
        dexNo: form.entry.dexNo,
        level: pokemon.level,
        shiny: pokemon.shiny,
        gender: pokemon.gender,
        originalForm: form.originalForm,
        carried: {
            moves: [...pokemon.moves],
            nickname: pokemon.nickname,
            nature: pokemon.nature,
            ability: pokemon.ability,
            ivs: { ...pokemon.ivs },
            evs: { ...pokemon.evs },
            friendship: pokemon.friendship,
        },
    });
}

function viewOf<G extends TravelGame>(game: G, native: TravelNatives[G]): TravelResult<GameView> {
    switch (game) {
        case 'pmd':
            return ok(pmdView(native as PmdTravelState));
        case 'brobot':
            return ok(brobotView(native as BrobotPokemon));
        default:
            return minecraftView(native as MinecraftTravelState);
    }
}

// ── the rules ───────────────────────────────────────────────────────────────

/** One value compared as data: key order and `-0` do not make two values differ. */
function same(a: unknown, b: unknown): boolean {
    return canonicalJson(a ?? null) === canonicalJson(b ?? null);
}

/** Same catalogue entry, or — for a species the catalogue lacks — the same spelling. */
function sameSpecies(a: string, b: string): boolean {
    const x = findSpecies(a);
    const y = findSpecies(b);
    return x && y ? x.id === y.id : a === b;
}

/** Null means "not known" for every carried field but the nickname, where it means "none". */
const unknown = (field: CarriedField, value: unknown): boolean =>
    value === undefined || (value === null && field !== 'nickname');

function set<F extends CarriedField>(core: TravelCore, field: F, value: TravelCore[F]): void {
    core[field] = value;
}

/**
 * The carried fields `game` was handed on its last arrival, in the core's
 * vocabulary: its leg's value where the core has not changed since it left,
 * the core's otherwise. A core with no moves hands brobot and Minecraft none,
 * and each keeps its own. Recomputed from the record, which only a departure
 * changes, so this is what it was really given.
 */
function handed(game: TravelGame, record: TravelRecord): Carried {
    const leg = record.legs[game] as
        | { native: TravelNatives[TravelGame]; coreAtDeparture: TravelCore }
        | undefined;
    const legView = leg ? viewOf(game, leg.native) : undefined;
    const out: Carried = {};
    for (const field of MODELLED[game]) {
        const none = field === 'moves' && game !== 'pmd' && record.core.moves.length === 0;
        const kept =
            leg && legView?.ok && (none || same(record.core[field], leg.coreAtDeparture[field]));
        out[field] = (kept ? legView.value.carried[field] : record.core[field]) as never;
    }
    return out;
}

/**
 * The Cobblemon form a core species goes to Minecraft as
 * (`catalogueToCobblemon`: the exact one, else the species' nearest), and the
 * species that form reads back as. A legacy battle-only core goes as its base
 * species. Undefined when Cobblemon lacks the species (`absent`) or the
 * catalogue does not know it.
 */
function minecraftTarget(species: string): { cobblemonId: string; species: string } | undefined {
    let entry = findSpecies(species);
    if (entry?.battleOnly) entry = speciesById(entry.baseSpecies);
    const target = entry ? catalogueToCobblemon(entry.id) : undefined;
    if (!target?.cobblemonId) return undefined;
    const back = cobblemonToCatalogue(target.cobblemonId);
    const backEntry = back?.catalogueId ? speciesById(back.catalogueId) : undefined;
    return { cobblemonId: target.cobblemonId, species: backEntry?.name ?? species };
}

/**
 * The species `game` was handed on its last arrival, in the core's
 * vocabulary: its leg's own where the core's has not changed since it left
 * (an unchanged species is never sent), else the core's as that game holds it
 * (Minecraft's nearest form of a forme it lacks). Recomputed from the record,
 * as `handed` is.
 */
function handedSpecies(game: TravelGame, record: TravelRecord): string {
    const leg = record.legs[game] as
        | { native: TravelNatives[TravelGame]; coreAtDeparture: TravelCore }
        | undefined;
    if (leg && sameSpecies(record.core.species, leg.coreAtDeparture.species)) {
        const legView = viewOf(game, leg.native);
        if (legView.ok) return legView.value.species;
    }
    if (game !== 'minecraft') return record.core.species;
    return minecraftTarget(record.core.species)?.species ?? record.core.species;
}

/**
 * A new record for a Pokémon leaving `game` for the first time: the core is
 * what that game says it is, and that game's leg is `current`. `key` is its
 * id there (the brobot uuid, the Cobblemon uuid, the register id).
 */
export function newTravelRecord<G extends TravelGame>(
    game: G,
    key: string,
    current: TravelNatives[G],
): TravelResult<TravelRecord> {
    const view = viewOf(game, current);
    if (!view.ok) return refuse(view.refusal.code, game, view.refusal.detail);
    const { carried, ...identity } = view.value;
    const core: TravelCore = {
        ...identity,
        moves: carried.moves ?? [],
        nickname: carried.nickname ?? null,
        nature: carried.nature ?? null,
        ability: carried.ability ?? null,
        ivs: carried.ivs ?? null,
        evs: carried.evs ?? null,
        friendship: carried.friendship ?? null,
    };
    return ok({
        version: 2,
        origin: { game, key },
        core,
        legs: { [game]: { native: current, coreAtDeparture: core } },
    });
}

/**
 * The Pokémon leaves `game` as `current`. Folds it into the core:
 *
 *  - species changes only along `isForwardEvolution`, else the depart is
 *    refused and nothing changes. It is compared with what the game was
 *    handed (`handedSpecies`), so Minecraft holding the nearest form of a
 *    forme it lacks changes nothing. A change clears `originalForm`, and a
 *    Minecraft departure then sets it to the form Minecraft holds;
 *  - level becomes `max(core, current)`;
 *  - shiny and gender stay the core's;
 *  - each carried field the game models enters the core if the player
 *    changed it there (it differs from what the game was handed), or if the
 *    core did not know it yet.
 *
 * Then `current` becomes the game's leg, with the new core as its
 * `coreAtDeparture`.
 */
export function depart<G extends TravelGame>(
    game: G,
    record: TravelRecord,
    current: TravelNatives[G],
): TravelResult<TravelRecord> {
    const view = viewOf(game, current);
    if (!view.ok) return refuse(view.refusal.code, game, view.refusal.detail);
    const now = view.value;
    const core: TravelCore = { ...record.core, level: Math.max(record.core.level, now.level) };

    const was = handedSpecies(game, record);
    if (!sameSpecies(now.species, was) && !sameSpecies(now.species, record.core.species)) {
        if (
            !isForwardEvolution(record.core.species, now.species) &&
            !isForwardEvolution(was, now.species)
        ) {
            return refuse('not-forward-evolution', game, `${record.core.species} → ${now.species}`);
        }
        core.species = now.species;
        core.dexNo = now.dexNo;
        core.originalForm = null;
    }
    if (game === 'minecraft') core.originalForm = now.originalForm;

    const given = handed(game, record);
    for (const field of MODELLED[game]) {
        const value = now.carried[field];
        if (unknown(field, value)) continue;
        if (record.core[field] === null || !same(value, given[field])) {
            set(core, field, value as TravelCore[typeof field]);
        }
    }

    return ok({
        ...record,
        core,
        legs: { ...record.legs, [game]: { native: current, coreAtDeparture: core } },
    });
}

/**
 * The Pokémon leaves PMD for another game: `depart('pmd', …)`, or a new
 * record when it has none yet, with the core keeping only the moves that
 * travel (`travelMoves`; a move another game's leg holds came from there, so
 * it does). PMD's leg keeps `current` whole: a move held back is still there
 * when the Pokémon comes home, unless it was given other moves while away.
 */
export function departFromPmd(
    record: TravelRecord | null,
    registerId: string,
    current: PmdTravelState,
): TravelResult<TravelRecord> {
    const left = record ? depart('pmd', record, current) : newTravelRecord('pmd', registerId, current);
    if (!left.ok) return left;
    const { legs } = left.value;
    const brought = [
        ...(legs.brobot?.native.moves ?? []),
        ...(legs.minecraft?.native.pokemon.moves ?? []),
    ];
    const core: TravelCore = {
        ...left.value.core,
        moves: travelMoves(left.value.core.species, left.value.core.moves, brought),
    };
    return ok({ ...left.value, core, legs: { ...legs, pmd: { native: current, coreAtDeparture: core } } });
}

export interface ArriveOptions {
    /** The register row it travels as: seeds a first visit's Minecraft IVs. */
    registerId: string;
    /**
     * The highest level PMD sends it to Minecraft at
     * (`TRAVEL_RULES.minecraftLevelMax`). One that has been there
     * before is never sent lower than it left (`minecraftTravelLevel`).
     */
    minecraftLevelCap?: number;
    /** Its stay in PMD, which bounds the level it takes to brobot (`brobotTravelLevel`). */
    brobotStay?: BrobotStay;
}

/** Whether `field` changed in the core since `leg` left (always, with no leg). */
function changedSince(
    record: TravelRecord,
    leg: { coreAtDeparture: TravelCore } | undefined,
    field: CarriedField,
): boolean {
    return !leg || !same(record.core[field], leg.coreAtDeparture[field]);
}

function arrivePmd(record: TravelRecord): PmdTravelState {
    const { core } = record;
    const leg = record.legs.pmd;
    const base = leg?.native.mirror;
    const level = Math.min(core.level, TRANSFER_CONFIG.pmdLevelCap);
    // The leg's own spelling and dex number unless the species changed while away.
    const kept = leg && sameSpecies(core.species, leg.coreAtDeparture.species) ? leg.native : null;
    const mirror: RegisterMirror = {
        level,
        // The floor of the level, or more: XP already earned past it is kept.
        xp: Math.max(base?.xp ?? 0, pmdXpForLevel(level)),
        moves:
            base && !changedSince(record, leg, 'moves') ? [...base.moves] : core.moves.slice(0, 4),
        iq: base?.iq ?? 0,
        heldItem: base?.heldItem ?? null,
        statBoosts: base
            ? { ...base.statBoosts }
            : { atk: 0, def: 0, spAtk: 0, spDef: 0, speed: 0, maxHp: 0 },
    };
    return {
        species: kept ? kept.species : core.species,
        dexNo: kept ? kept.dexNo : core.dexNo,
        shiny: core.shiny,
        gender: core.gender === 'N' ? null : core.gender,
        mirror,
    };
}

function arriveBrobot(record: TravelRecord, options: ArriveOptions): TravelResult<BrobotArrival> {
    const { core } = record;
    const leg = record.legs.brobot;
    if (!leg) return refuse('no-brobot-row', 'brobot', record.origin.key);
    const stay = options.brobotStay;
    const arrival: BrobotArrival = {
        level: stay ? Math.max(leg.native.level, brobotTravelLevel(core.level, stay)) : core.level,
    };
    if (!sameSpecies(core.species, leg.coreAtDeparture.species)) {
        const entry = findSpecies(core.species);
        if (!entry) return refuse('unknown-species', 'brobot', core.species);
        arrival.species = { nameId: entry.id, name: entry.name, dexNum: entry.dexNo };
    }
    if (changedSince(record, leg, 'moves') && core.moves.length > 0) {
        arrival.moves = [...core.moves];
    }
    return ok(arrival);
}

/** A first visit's IVs: drawn from the register id, so every re-send builds the same ones. */
export function seededMinecraftIvs(registerId: string): StatSpread {
    const draw = mulberry32(hashString(TRAVEL_CONFIG.ivSeedPrefix + registerId));
    const ivs = zeroStats();
    for (const key of STAT_KEYS) ivs[key] = Math.floor(draw() * (STAT_LIMITS.ivMax + 1));
    return ivs;
}

function arriveMinecraft(
    record: TravelRecord,
    options: ArriveOptions,
): TravelResult<MinecraftArrival> {
    const { core } = record;
    const leg = record.legs.minecraft;
    const cap = options.minecraftLevelCap ?? TRAVEL_CONFIG.minecraftDefaultLevelCap;
    const level = minecraftTravelLevel(core.level, leg?.native.pokemon.level ?? null, cap);
    // An unchanged species sends no showdownId: `base` restores the exact form.
    const changed = !leg || !sameSpecies(core.species, leg.coreAtDeparture.species);
    const target = changed ? minecraftTarget(core.species) : undefined;
    if (changed && !target) return refuse('unknown-species', 'minecraft', core.species);

    if (!leg) {
        const apply: MinecraftFreshApply = {
            showdownId: target!.cobblemonId,
            level,
            shiny: core.shiny,
            gender: core.gender,
            moves: [...core.moves],
            ivs: core.ivs ? { ...core.ivs } : seededMinecraftIvs(options.registerId),
            evs: core.evs ? { ...core.evs } : zeroStats(),
            ball: MINECRAFT_TRAVEL_DEFAULT_BALL,
        };
        if (core.nickname !== null) apply.nickname = core.nickname;
        if (core.nature !== null) apply.nature = core.nature;
        if (core.ability !== null) apply.ability = core.ability;
        if (core.friendship !== null) apply.friendship = core.friendship;
        return ok({ base: null, apply });
    }

    const apply: MinecraftDeliveryApply = { level };
    if (target) apply.showdownId = target.cobblemonId;
    for (const field of MODELLED.minecraft) {
        const value = core[field];
        if (unknown(field, value) || !changedSince(record, leg, field)) continue;
        // No move of PMD's travels: it keeps its own, as `arriveBrobot` leaves it.
        if (field === 'moves' && core.moves.length === 0) continue;
        (apply as Record<CarriedField, unknown>)[field] =
            value !== null && typeof value === 'object' && !Array.isArray(value)
                ? { ...value }
                : Array.isArray(value)
                ? [...value]
                : value;
    }
    return ok({ base: leg.native.native, apply });
}

/**
 * The exact form a Pokémon PMD shows as its base species arrived as: what
 * `arrivedAs` carries on the register row, the traveller and the roster
 * entry. Null when it is shown as itself.
 */
export function travelArrivedAs(core: TravelCore): ArrivedAs | null {
    return core.originalForm ? { id: core.originalForm.id, name: core.originalForm.name } : null;
}

/**
 * The catalogue name a deposited Cobblemon Pokémon is shown as in PMD when
 * that is not its exact form (a deposit's `displayedAs`): `Pikachu` for
 * `pikachualolabias`, `Xerneas` for `xerneasactive`. Null when it is exact,
 * or when the forms table refuses or lacks it.
 */
export function minecraftDisplayedAs(pokemon: MinecraftPokemonSummary): string | null {
    const form = fromCobblemon(pokemon);
    return form && !form.exact ? form.entry.name : null;
}

/**
 * What `game` gets when the Pokémon arrives there: its leg restored, then
 * every core field that changed since that leg's `coreAtDeparture` applied.
 * Level is `min(core.level, cap)`, and never lower than Minecraft's leg left
 * at when it goes back there. Does not change the record: the core moves
 * only at a departure.
 */
export function arrive<G extends TravelGame>(
    game: G,
    record: TravelRecord,
    options: ArriveOptions,
): TravelResult<TravelArrivals[G]> {
    switch (game) {
        case 'pmd':
            return ok(arrivePmd(record)) as TravelResult<TravelArrivals[G]>;
        case 'brobot':
            return arriveBrobot(record, options) as TravelResult<TravelArrivals[G]>;
        default:
            return arriveMinecraft(record, options) as TravelResult<TravelArrivals[G]>;
    }
}

/**
 * The brobot return body for an arrival. The level is clamped to the wire's
 * cap (brobot's body schema caps it at PMD's 100); brobot keeps the higher of
 * that and its own, so nothing regresses.
 */
export function brobotReturnRequest(
    arrival: BrobotArrival,
    ids: { twitchId: string; pmdRegisterId: string; nonce: string },
): BrobotReturnRequest {
    return {
        ...ids,
        level: Math.min(arrival.level, TRANSFER_CONFIG.pmdLevelCap),
        ...(arrival.species ? { species: { ...arrival.species } } : {}),
        ...(arrival.moves ? { moves: [...arrival.moves] } : {}),
    };
}

// ── v1 → v2 ─────────────────────────────────────────────────────────────────

/** The provenance every brobot bring wrote before v2 (api-time brobot-transfer.service.ts). */
const V1BrobotProvenanceSchema = z.object({
    route: z.string(),
    twitchId: z.string(),
    brobot: BrobotPokemonSchema,
    mintedAt: z.string(),
});

/**
 * The travel record in a register row's provenance, reading every version:
 *
 *  - v2 under `TRAVEL_CONFIG.provenanceKey` (or as the whole value) is
 *    returned as it is;
 *  - v1, today's brobot provenance (`{ route, twitchId, brobot, mintedAt }`),
 *    becomes a v2 record whose origin and only leg is that brobot row;
 *  - anything else (a starter, a raid prize) is null: not a traveller.
 *
 * `awayPmd` is the row's own PMD state, passed only while the row is held by
 * brobot: v1 sent a Pokémon home without recording what PMD had, so this
 * becomes its PMD leg (level folded into the core), and PMD's moves, iq and
 * held item come back as they were. While the row is in PMD, omit it — the
 * next `depart('pmd', …)` reads it then.
 *
 * Reading never writes: api-time stores the v2 record at its next write, and
 * a v1 field stays where it was. A v2 key that does not parse throws rather
 * than silently re-deriving the record from v1.
 */
export function upgradeTravelRecord(
    provenance: unknown,
    awayPmd?: PmdTravelState,
): TravelRecord | null {
    if (!provenance || typeof provenance !== 'object' || Array.isArray(provenance)) return null;
    const value = provenance as Record<string, unknown>;
    if (Object.prototype.hasOwnProperty.call(value, TRAVEL_CONFIG.provenanceKey)) {
        return TravelRecordSchema.parse(value[TRAVEL_CONFIG.provenanceKey]);
    }
    const whole = TravelRecordSchema.safeParse(provenance);
    if (whole.success) return whole.data;

    const v1 = V1BrobotProvenanceSchema.safeParse(provenance);
    if (!v1.success) return null;
    const made = newTravelRecord('brobot', v1.data.brobot.id, v1.data.brobot);
    if (!made.ok) return null;
    const record = made.value;
    if (!awayPmd) return record;
    const core: TravelCore = {
        ...record.core,
        level: Math.max(record.core.level, awayPmd.mirror.level),
    };
    return {
        ...record,
        core,
        legs: {
            brobot: { native: v1.data.brobot, coreAtDeparture: core },
            pmd: { native: awayPmd, coreAtDeparture: core },
        },
    };
}
