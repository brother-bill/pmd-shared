import { z } from 'zod';
import { hashString, mulberry32, pick } from './rng';

/**
 * Server-checked daily cycle: the hub's visiting Pokémon and the daily
 * coin-flip prize (owner brief: "flipping a coin once a day for a potential
 * prize … a special pokemon in the hub every day, determined by the server
 * side check").
 *
 * Exactly like board-gen and raid-gen, the SAME pure functions run on the
 * Angular client (offline fallback) and in api-time (the authority): given a
 * day key, both sides must produce byte-identical content. Never introduce
 * Date.now()/locale calls in here; the date always arrives as an argument.
 *
 * Every generator here takes a day KEY, a calendar-date label, never an
 * instant. Which key is "today" is game-day.ts's question: one game day for
 * everything, starting 02:00 America/New_York (owner 2026-10-04), so every
 * daily surface in the game rolls over at the same instant for every player,
 * regardless of the device's clock or timezone. (Until then it was 00:00 UTC,
 * which `utcDayKey` below still computes for the servers and clients that
 * have not moved yet.)
 *
 * What is NOT here: the coin flip's win/lose outcome. Everything in this lib
 * is public and reproducible, so a deterministic flip would be a flip the
 * client can predict — and a client that knows (or reports) its own result is
 * a client that always wins. The server rolls at claim time and persists the
 * outcome; only the day's *potential* prize is deterministic, so the hub can
 * advertise it offline.
 */

/**
 * UTC day key for an instant, e.g. `2026-09-08`. Days flip at 00:00 UTC.
 *
 * @deprecated The game day starts at 02:00 New York time (owner 2026-10-04):
 * use `gameDayKey` from game-day.ts. Kept only while api-time and pmd-online
 * still import it.
 */
export function utcDayKey(date: Date): string {
    return date.toISOString().slice(0, 10);
}

/**
 * Parse a `YYYY-MM-DD` key to the UTC midnight it names, or null when it is
 * malformed or not a real calendar date (the round-trip catches 2026-02-31).
 */
export function parseDayKey(dayKey: string): Date | null {
    if (!/^\d{4}-\d{2}-\d{2}$/.test(dayKey)) return null;
    const date = new Date(`${dayKey}T00:00:00.000Z`);
    if (Number.isNaN(date.getTime()) || date.toISOString().slice(0, 10) !== dayKey) return null;
    return date;
}

// ── hub visitor ─────────────────────────────────────────────────────────────

/** The special Pokémon hanging around the hub for one game day. */
export interface HubVisitor {
    species: string;
    dexNo: number;
    /** Rare cosmetic flourish, deterministic per day like everything else. */
    shiny: boolean;
}

export const HubVisitorSchema = z.object({
    species: z.string(),
    dexNo: z.number().int().min(1).max(1025),
    shiny: z.boolean(),
});

/**
 * Species the daily visitor is drawn from. A plain name + dex number keeps
 * this lib dex-free (see board-gen). Append only — the draw is seeded by the
 * day, so reordering or inserting mid-list changes every future day's visitor.
 */
export const HUB_VISITOR_POOL: readonly { species: string; dexNo: number }[] = [
    { species: 'Pikachu', dexNo: 25 },
    { species: 'Eevee', dexNo: 133 },
    { species: 'Charizard', dexNo: 6 },
    { species: 'Blastoise', dexNo: 9 },
    { species: 'Venusaur', dexNo: 3 },
    { species: 'Snorlax', dexNo: 143 },
    { species: 'Lapras', dexNo: 131 },
    { species: 'Dragonite', dexNo: 149 },
    { species: 'Alakazam', dexNo: 65 },
    { species: 'Gengar', dexNo: 94 },
    { species: 'Scizor', dexNo: 212 },
    { species: 'Heracross', dexNo: 214 },
    { species: 'Espeon', dexNo: 196 },
    { species: 'Umbreon', dexNo: 197 },
    { species: 'Tyranitar', dexNo: 248 },
    { species: 'Blaziken', dexNo: 257 },
    { species: 'Gardevoir', dexNo: 282 },
    { species: 'Aggron', dexNo: 306 },
    { species: 'Absol', dexNo: 359 },
    { species: 'Milotic', dexNo: 350 },
    { species: 'Salamence', dexNo: 373 },
    { species: 'Metagross', dexNo: 376 },
    { species: 'Lucario', dexNo: 448 },
    { species: 'Garchomp', dexNo: 445 },
];

/** Roughly one shiny visitor a month — a reason to check the hub daily. */
const SHINY_VISITOR_CHANCE = 1 / 32;

/**
 * The day's hub visitor (null when the key is malformed). The seed is
 * namespaced (`hub:`) so the draw doesn't correlate with the mission board,
 * which seeds from the bare date string.
 */
export function hubVisitorForDayKey(dayKey: string): HubVisitor | null {
    if (!parseDayKey(dayKey)) return null;
    const rng = mulberry32(hashString(`hub:${dayKey}`));
    const visitor = pick(rng, HUB_VISITOR_POOL);
    return { ...visitor, shiny: rng() < SHINY_VISITOR_CHANCE };
}

// ── daily coin flip ─────────────────────────────────────────────────────────

/** One-shot per-day claims. Append here as new daily one-shots appear. */
export const DAILY_CLAIM_KINDS = ['coin-flip'] as const;
export const DailyClaimKindSchema = z.enum(DAILY_CLAIM_KINDS);
export type DailyClaimKind = z.infer<typeof DailyClaimKindSchema>;

/** Heads you win, tails you don't. Applied server-side at claim time. */
export const COIN_FLIP_WIN_CHANCE = 0.5;

export interface CoinFlipPrize {
    /** Item ids from the shared registry (same set board-gen rewards use). */
    itemId: string;
    money: number;
}

export const CoinFlipPrizeSchema = z.object({
    itemId: z.string(),
    money: z.number().int().nonnegative(),
});

/**
 * The prize pot a winning flip pays out. Append only, like the visitor pool.
 */
export const COIN_FLIP_PRIZES: readonly CoinFlipPrize[] = [
    { itemId: 'oran_berry', money: 300 },
    { itemId: 'apple_red', money: 200 },
    { itemId: 'blast_seed', money: 500 },
    { itemId: 'sleep_seed', money: 400 },
    { itemId: 'escape_orb', money: 750 },
];

/**
 * The prize today's winners take home (null when the key is malformed).
 * Deterministic per day so the hub can advertise "today's prize" offline;
 * whether YOU win it is the server's roll, never this function's.
 */
export function coinPrizeForDayKey(dayKey: string): CoinFlipPrize | null {
    if (!parseDayKey(dayKey)) return null;
    const rng = mulberry32(hashString(`coin:${dayKey}`));
    return pick(rng, COIN_FLIP_PRIZES);
}

// ── wire shapes ─────────────────────────────────────────────────────────────

/** GET /pmd/daily — the live day, resolved against the SERVER clock. */
export const DailyResponseSchema = z.object({
    /**
     * The server's day, e.g. `2026-09-08`: the game day (`gameDayKey`) when
     * `dayRule` is 1, the UTC day from an older server that omits it.
     */
    dayKey: z.string(),
    /** Server time that produced it, so a client can measure its own skew. */
    serverTime: z.string(),
    visitor: HubVisitorSchema,
    /** What today's coin-flip winners receive. */
    coinPrize: CoinFlipPrizeSchema,
    /**
     * `1` when `dayKey` is a game day (02:00 New York boundary); absent from
     * an older UTC server. Optional so both parse. The value is
     * `GAME_DAY_RULE.version`.
     */
    dayRule: z.literal(1).optional(),
});

export type DailyResponse = z.infer<typeof DailyResponseSchema>;

/** POST /pmd/daily/claim — no day in the request: the server's day is THE day. */
export const ClaimDailyRequestSchema = z.object({
    kind: DailyClaimKindSchema,
});

export type ClaimDailyRequest = z.infer<typeof ClaimDailyRequestSchema>;

export const ClaimDailyResponseSchema = z.object({
    /**
     * The day the claim landed on, per the server's clock: the same day rule
     * as the server's `DailyResponse.dayKey`.
     */
    dayKey: z.string(),
    kind: DailyClaimKindSchema,
    won: z.boolean(),
    /** The day's prize when won, null on a losing flip. */
    prize: CoinFlipPrizeSchema.nullable(),
    /** True on a replay: the stored outcome was returned, nothing re-rolled. */
    alreadyClaimed: z.boolean(),
});

export type ClaimDailyResponse = z.infer<typeof ClaimDailyResponseSchema>;
