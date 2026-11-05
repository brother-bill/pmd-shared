import type {
    BrobotPokemon,
    MinecraftDeliveryApply,
    MinecraftFreshApply,
    MinecraftNative,
    MinecraftPokemonSummary,
    MinecraftTravelState,
    PmdTravelState,
} from '../src';

/** Shared by the travel specs: one Pokémon in each game's native shape. */

export const BROBOT_ID = '0f1e2d3c-4b5a-4968-8778-695a4b3c2d1e';
export const REGISTER_ID = '6b0a8f4e-2c1d-4e3f-9a8b-7c6d5e4f3a2b';
export const COBBLEMON_UUID = 'c0bb1e00-1234-4abc-8def-0123456789ab';

export function brobotRow(overrides: Partial<BrobotPokemon> = {}): BrobotPokemon {
    return {
        id: BROBOT_ID,
        nameId: 'pikachu',
        dexNum: 25,
        name: 'Pikachu',
        level: 150,
        shiny: false,
        gender: 'F',
        nature: 'Timid',
        ability: 'Static',
        item: 'lightball',
        moves: ['thunderbolt', 'quickattack', 'irontail', 'voltswitch'],
        types: ['Electric'],
        wins: 12,
        losses: 3,
        draws: 1,
        activeGame: 'brobot',
        pmdRegisterId: null,
        levelAtDeparture: null,
        createdDate: '2023-01-02T03:04:05.000Z',
        ...overrides,
    };
}

export function pmdState(overrides: Partial<PmdTravelState> = {}): PmdTravelState {
    return {
        species: 'Pikachu',
        dexNo: 25,
        shiny: false,
        gender: 'F',
        mirror: {
            level: 30,
            xp: 27_000,
            moves: ['thundershock', 'quickattack'],
            iq: 12,
            heldItem: 'oran_berry',
            statBoosts: { atk: 1, def: 0, spAtk: 2, spDef: 0, speed: 0, maxHp: 3 },
        },
        ...overrides,
    };
}

/** Cobblemon's own JSON: opaque to the model, kept verbatim. */
export const COBBLEMON_JSON: MinecraftNative = {
    UUID: COBBLEMON_UUID,
    Species: 'cobblemon:pikachu',
    Level: 150,
    HeldItem: { id: 'cobblemon:light_ball', count: 1 },
    Marks: ['cobblemon:mark_lunchtime'],
};

/** What the mod would read from a Pokémon it built from `apply` (and optionally `base`). */
export function minecraftFrom(
    apply: MinecraftFreshApply | MinecraftDeliveryApply,
    base: MinecraftPokemonSummary | null,
    showdownDex: Record<string, number>,
): MinecraftPokemonSummary {
    const fresh = apply as Partial<MinecraftFreshApply>;
    const showdownId = apply.showdownId ?? base!.showdownId;
    return {
        uuid: base?.uuid ?? COBBLEMON_UUID,
        showdownId,
        dexNo: showdownDex[showdownId],
        aspects: base?.aspects ?? [],
        level: apply.level,
        shiny: fresh.shiny ?? base!.shiny,
        gender: fresh.gender ?? base!.gender,
        nature: apply.nature ?? base?.nature ?? 'hardy',
        ability: apply.ability ?? base?.ability ?? 'static',
        moves: apply.moves ?? base!.moves,
        ivs: apply.ivs ?? base!.ivs,
        evs: apply.evs ?? base!.evs,
        friendship: apply.friendship ?? base?.friendship ?? 70,
        heldItem: base?.heldItem ?? null,
        ball: fresh.ball ?? base!.ball,
        nickname: apply.nickname === undefined ? base?.nickname ?? null : apply.nickname,
    };
}

export function minecraftState(
    pokemon: MinecraftPokemonSummary,
    native: MinecraftNative = COBBLEMON_JSON,
): MinecraftTravelState {
    return { pokemon, native };
}

export function summary(overrides: Partial<MinecraftPokemonSummary> = {}): MinecraftPokemonSummary {
    return {
        uuid: COBBLEMON_UUID,
        showdownId: 'pikachunormal',
        dexNo: 25,
        aspects: [],
        level: 40,
        shiny: false,
        gender: 'M',
        nature: 'adamant',
        ability: 'static',
        moves: ['thundershock', 'growl'],
        ivs: { hp: 31, atk: 30, def: 29, spa: 28, spd: 27, spe: 26 },
        evs: { hp: 0, atk: 0, def: 0, spa: 0, spd: 0, spe: 0 },
        friendship: 70,
        heldItem: null,
        ball: 'cobblemon:great_ball',
        nickname: null,
        ...overrides,
    };
}
