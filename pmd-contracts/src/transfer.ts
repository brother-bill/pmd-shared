import { z } from 'zod';
import { RegisteredPokemonSchema } from './register';

/**
 * Travelling Pokémon: brobot ⇄ pmd-online (brobot migration plan §3–§4).
 *
 * A brobot Pokémon is identified forever by its brobot row uuid. Bringing it
 * into PMD mints (once) a register row with `origin: 'brobot'` and
 * `originKey: <brobot uuid>`; sending it back flips that row to
 * `holder: 'brobot'` and hands brobot the level PMD last saw. brobot's
 * `activeGame` is the single source of truth for which game may use it.
 *
 * Two halves live here:
 *
 *  - the **player-facing** shapes api-time serves under
 *    `/api/pmd/transfer/brobot` (ticket A1), consumed by pmd-online (P1);
 *  - the **service-to-service** shapes brobot serves under
 *    `/api/internal/transfer` (ticket B3), which api-time calls with
 *    `Authorization: Bearer <BROBOT_SERVICE_TOKEN>`. brobot never talks to a
 *    player's session and a player never reaches these.
 *
 * Both halves are in one file on purpose: the second is the contract the
 * first is built on, and a field renamed on one side only is the drift this
 * lib exists to make a type error.
 */

// ── the rules as numbers ────────────────────────────────────────────────────

export const TRANSFER_CONFIG = {
    /**
     * PMD's level ceiling. brobot levels are unbounded (its leaderboard sorts
     * on them); PMD's are not. A 150 visits PMD as 100 and, because send-back
     * takes the max of the two, returns to brobot as 150.
     */
    pmdLevelCap: 100,
} as const;

/** The level a brobot Pokémon has in PMD: `min(level, 100)`, never below 1. */
export function pmdLevelFor(brobotLevel: number): number {
    return Math.min(TRANSFER_CONFIG.pmdLevelCap, Math.max(1, Math.floor(brobotLevel)));
}

/**
 * Total XP at the floor of `level` on PMD's growth curve (medium-fast,
 * `level³`). This IS pmd-online's `xpForLevel`:
 * `src/app/shared/lib/xp-engine/xp-engine.ts` re-exports it under that name.
 * A brought Pokémon starts at the floor of its level so the first XP it earns
 * in PMD counts toward the next one.
 */
export function pmdXpForLevel(level: number): number {
    return Math.max(0, level ** 3);
}

// ── brobot's internal API (ticket B3) — what api-time codes against ────────

/** Which game may currently use a brobot Pokémon. */
export const BrobotActiveGameSchema = z.enum(['brobot', 'pmd']);

/**
 * One brobot Pokémon row as brobot's internal API returns it.
 *
 * Field names are brobot's (B3), mirroring the old Prisma `Pokemon` model plus
 * the three transfer columns. The whole row is copied into the register's
 * `provenance` on bring, so send-back can restore anything PMD does not model
 * (nature, ability, item, battle record, the verbatim moveset).
 */
export const BrobotPokemonSchema = z.object({
    id: z.uuid(),
    /** `@pkmn` species id, e.g. `charizard`. */
    nameId: z.string(),
    dexNum: z.number().int().min(0),
    /** `@pkmn` species name, e.g. `Charizard` — PMD's species spelling. */
    name: z.string(),
    /** Unbounded in brobot. PMD shows `pmdLevelFor(level)`. */
    level: z.number().int().min(1),
    shiny: z.boolean(),
    gender: z.enum(['M', 'F', 'N']),
    nature: z.string(),
    ability: z.string(),
    /** The old schema stored "no item" as `''`; null is accepted too. */
    item: z.string().nullable(),
    /** `@pkmn` move ids, kept verbatim. */
    moves: z.array(z.string()),
    types: z.array(z.string()),
    wins: z.number().int().nonnegative(),
    losses: z.number().int().nonnegative(),
    draws: z.number().int().nonnegative(),
    activeGame: BrobotActiveGameSchema,
    /** The register row id it travelled as; kept after return for the next trip. */
    pmdRegisterId: z.uuid().nullable(),
    /** brobot's level when it last departed; null while it has never left. */
    levelAtDeparture: z.number().int().nullable(),
    createdDate: z.string(),
});
export type BrobotPokemon = z.infer<typeof BrobotPokemonSchema>;

/**
 * `GET /api/internal/transfer/users/:twitchId/pokemon` — every Pokémon owned
 * by that Twitch user id (brobot's `userOauthId`), in either game. An unknown
 * Twitch id is an empty list, not a 404.
 */
export const BrobotPokemonListResponseSchema = z.object({
    pokemon: z.array(BrobotPokemonSchema),
});

/**
 * `POST /api/internal/transfer/pokemon/:id/depart` — brobot → PMD.
 *
 * brobot verifies `twitchId` owns the row (403 otherwise; 404 for an unknown
 * id), then sets `activeGame = 'pmd'`, `pmdRegisterId`, and
 * `levelAtDeparture = level`. Idempotent: a row already in PMD under the SAME
 * `pmdRegisterId` answers 200 with the row unchanged; under a different one it
 * is a 409, as is a row brobot's own exclusivity rules will not release (mid
 * battle, say). A repeat of the same `nonce` is always a replay.
 */
export const BrobotDepartRequestSchema = z.object({
    twitchId: z.string().min(1),
    pmdRegisterId: z.uuid(),
    nonce: z.uuid(),
});
export type BrobotDepartRequest = z.infer<typeof BrobotDepartRequestSchema>;

/**
 * `POST /api/internal/transfer/pokemon/:id/return` — PMD → brobot.
 *
 * Same ownership checks. Sets `activeGame = 'brobot'` and
 * `level = max(level, body.level)` — levels carry and never regress. Keeps
 * `pmdRegisterId`. Idempotent: a row already in brobot answers 200 (the max is
 * harmless to re-apply), and a repeat `nonce` is a replay.
 *
 * `species` and `moves` are what the travel model (`travel.ts`, `arrive`)
 * changed while the Pokémon was away — an evolution, a new moveset, in PMD or
 * in Minecraft. Each is sent only when it changed, and brobot applies each
 * only when present: an absent field leaves its own row's value as it was.
 * An older brobot strips both (its body schema is not strict), so sending
 * them before brobot applies them loses the change, not the Pokémon.
 */
export const BrobotReturnRequestSchema = z.object({
    twitchId: z.string().min(1),
    pmdRegisterId: z.uuid(),
    /**
     * PMD's level for it — the client's last synced mirror. Capped at PMD's
     * 100 on this wire because brobot's body schema caps it there; the travel
     * core keeps the uncapped level, and brobot keeps the higher of its own
     * and this, so nothing regresses.
     */
    level: z.number().int().min(1).max(TRANSFER_CONFIG.pmdLevelCap),
    /**
     * The species it evolved into while away, as brobot spells it: `nameId`
     * the `@pkmn` (showdown) id, `name` the `@pkmn` name, `dexNum` the national
     * dex number. Always a forward evolution of the row's species (the travel
     * model refuses anything else); brobot replaces all three together.
     */
    species: z
        .object({
            nameId: z.string().regex(/^[a-z0-9]+$/).max(40),
            name: z.string().min(1).max(40),
            dexNum: z.number().int().min(1).max(1025),
        })
        .optional(),
    /**
     * The moveset it came back with, `@pkmn` move ids, replacing brobot's
     * verbatim. Absent when the moves did not change while it was away — the
     * row then keeps its own, including any PMD does not implement.
     */
    moves: z.array(z.string().regex(/^[a-z0-9]+$/).max(40)).min(1).max(4).optional(),
    nonce: z.uuid(),
});
export type BrobotReturnRequest = z.infer<typeof BrobotReturnRequestSchema>;

/** Both writes answer with the row as it now stands. */
export const BrobotPokemonResponseSchema = z.object({
    pokemon: BrobotPokemonSchema,
});

// ── the player-facing API (ticket A1) ──────────────────────────────────────

export const TransferDirectionSchema = z.enum(['bring', 'send-back']);
export type TransferDirection = z.infer<typeof TransferDirectionSchema>;

/**
 * Where a travelling Pokémon is right now, from PMD's point of view.
 * `in-minecraft`: a brobot Pokémon that went on from PMD to Minecraft (or is
 * on its way there); it must come back to PMD before it can go home.
 */
export const TravellingStateSchema = z.enum(['here', 'in-brobot', 'in-minecraft']);
export type TravellingState = z.infer<typeof TravellingStateSchema>;

/**
 * Why a Pokémon may not move right now. Keys, not prose — the client turns
 * them into i18n strings.
 *
 *  - `held-by-market`: in PMD, but listed or in a parcel; withdraw it first.
 *  - `register-closed`: its register row was released or transferred.
 *  - `away-elsewhere`: brobot says it is in PMD under a register row this
 *    account does not hold (brought over by another account before a relink).
 *  - `in-minecraft`: its register row is held by Minecraft (there, on its way,
 *    or arrived and not yet brought into the party); bring it into PMD first.
 *  - `daily-limit`: a first bring past the account's
 *    `REGISTER_CONFIG.sealedArrivalsPerDay` for the game day; it stays in
 *    brobot and may be brought on a later day. Only ever the `reason` of a
 *    refused bring, never a listed Pokémon's `blockedReason`: a client from
 *    before it cannot parse a list that holds it.
 */
export const TransferBlockedReasonSchema = z.enum([
    'held-by-market',
    'register-closed',
    'away-elsewhere',
    'in-minecraft',
    'daily-limit',
]);
export type TransferBlockedReason = z.infer<typeof TransferBlockedReasonSchema>;

export const TravellingPokemonSchema = z.object({
    brobotId: z.uuid(),
    species: z.string(),
    dexNo: z.number().int().min(0),
    shiny: z.boolean(),
    gender: z.enum(['M', 'F']).nullable(),
    /** brobot's own level, uncapped. */
    brobotLevel: z.number().int().min(1),
    /**
     * The level it has — or will have — in PMD: the mirrored level while
     * here, `min(brobotLevel, 100)` while in brobot.
     */
    pmdLevel: z.number().int().min(1).max(TRANSFER_CONFIG.pmdLevelCap),
    /** True when brobot's level is above PMD's cap — the UI explains the cap. */
    levelCapped: z.boolean(),
    moves: z.array(z.string()),
    state: TravellingStateSchema,
    /** The register row it travels as; null until it has first been brought. */
    registerId: z.string().nullable(),
    canMove: z.boolean(),
    blockedReason: TransferBlockedReasonSchema.nullable(),
});
export type TravellingPokemon = z.infer<typeof TravellingPokemonSchema>;

/**
 * `GET /api/pmd/transfer/brobot`. `linked: false` (with an empty list) is the
 * normal answer for a player who has not linked Twitch — the storage pane
 * shows the link prompt rather than an error.
 */
export const TravellingListResponseSchema = z.object({
    linked: z.boolean(),
    pokemon: z.array(TravellingPokemonSchema),
});
export type TravellingListResponse = z.infer<typeof TravellingListResponseSchema>;

/**
 * `POST /api/pmd/transfer/brobot/:brobotId/bring` and `/send-back`.
 *
 * Both require an `Idempotency-Key` header (a client-minted uuid, the same
 * header the Trade Post uses); it becomes the ledger's `nonce`, and a retry
 * with the same key replays rather than moving the Pokémon twice.
 *
 * `pokemon` is the register row as it now stands: after a bring, the client
 * adds a roster entry with `id = pokemon.id`, `origin: 'brobot'`,
 * `registered: true`, and the mirror's level/xp/moves; after a send-back it
 * removes the entry with that id. `replayed` is true when nothing moved
 * because the request had already been applied.
 */
export const TransferResponseSchema = z.object({
    direction: TransferDirectionSchema,
    pokemon: RegisteredPokemonSchema,
    travelling: TravellingPokemonSchema,
    replayed: z.boolean(),
});
export type TransferResponse = z.infer<typeof TransferResponseSchema>;

/**
 * Keyed error codes on the transfer and Twitch-link routes, carried as
 * `{ code, message }` bodies — and, on the Twitch callback (a browser
 * navigation, not an API call), as `?twitchLink=<code>` on the redirect back
 * to the app. A successful link redirects with `?twitchLink=linked`, and a
 * player who declined on Twitch's consent screen with `?twitchLink=denied`.
 */
export const TRANSFER_ERRORS = {
    /** 409 — the account has no Twitch link; link it first. */
    twitchNotLinked: 'twitch_not_linked',
    /** 409 — that Twitch account is linked to a different account. */
    twitchAlreadyLinked: 'twitch_already_linked',
    /** 409 — this account already has a different Twitch account linked. */
    twitchLinkExists: 'twitch_link_exists',
    /** 409 — unlink refused while any Pokémon is away in PMD. */
    twitchPokemonAway: 'twitch_pokemon_away',
    /** 503 — the server has no Twitch client configured. */
    twitchNotConfigured: 'twitch_not_configured',
    /** 502 — Twitch's token or users endpoint failed during the link. */
    twitchUnavailable: 'twitch_unavailable',
    /** 502 — brobot could not be reached or failed; nothing moved. */
    brobotUnavailable: 'brobot_unavailable',
    /** 503 — the server has no brobot URL or service token configured. */
    brobotNotConfigured: 'brobot_not_configured',
    /** 404 — no such brobot Pokémon for this Twitch account. */
    pokemonNotFound: 'brobot_pokemon_not_found',
    /** 409 — brobot refused the move (its own exclusivity rules). */
    brobotRefused: 'brobot_refused',
    /** 409 — the Pokémon cannot move now; `reason` is a TransferBlockedReason. */
    blocked: 'transfer_blocked',
    /** 409 — another transfer of the same Pokémon is in flight. */
    inProgress: 'transfer_in_progress',
    /** 409 — the account has made the day's sends to brobot (`TRAVEL_RULES.sendsPerDay`). */
    dailySendLimit: 'transfer_daily_send_limit',
} as const;
