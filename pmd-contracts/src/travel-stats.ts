import { z } from 'zod';

/**
 * A stat spread in `@pkmn`'s keys. Shared by the travel core (`travel.ts`)
 * and the Minecraft wire (`minecraft-travel.ts`) so both spell IVs and EVs the
 * same way; the mod maps Cobblemon's stat names onto these.
 */
export const STAT_KEYS = ['hp', 'atk', 'def', 'spa', 'spd', 'spe'] as const;
export type StatKey = (typeof STAT_KEYS)[number];
export type StatSpread = Record<StatKey, number>;

export const STAT_LIMITS = {
    ivMax: 31,
    evMax: 252,
    evTotalMax: 510,
} as const;

const spread = (max: number) =>
    z.strictObject({
        hp: z.number().int().min(0).max(max),
        atk: z.number().int().min(0).max(max),
        def: z.number().int().min(0).max(max),
        spa: z.number().int().min(0).max(max),
        spd: z.number().int().min(0).max(max),
        spe: z.number().int().min(0).max(max),
    });

export const IvSpreadSchema = spread(STAT_LIMITS.ivMax);

export const EvSpreadSchema = spread(STAT_LIMITS.evMax).refine(
    evs => STAT_KEYS.reduce((total, key) => total + evs[key], 0) <= STAT_LIMITS.evTotalMax,
    { message: `EVs total at most ${STAT_LIMITS.evTotalMax}` },
);

/** Zero in every stat: a first visit's EVs. */
export function zeroStats(): StatSpread {
    return { hp: 0, atk: 0, def: 0, spa: 0, spd: 0, spe: 0 };
}
