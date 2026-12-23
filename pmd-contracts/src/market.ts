import { z } from 'zod';
import { hashString, mulberry32 } from './rng';
import { TRADE_RULES, VAULT_ELIGIBLE_ITEM_IDS, tradeRuleFor } from './market-items.generated';
import type { TradeRule } from './market-items.generated';
import { pageOf } from './paging';
import { RegisteredPokemonSchema } from './register';

/**
 * Pelipper's Trade Post — the server-authoritative market (design doc 24).
 *
 * THE ONE SENTENCE A READER NEEDS: the local save is client-authoritative and
 * the server validates *shape*, not *value*, so nothing in the save is ever
 * allowed to touch the market. The market trades only rows the server minted
 * itself and has held since — the **Post Vault**. There is no deposit route
 * and there never will be one; the only client-supplied facts on a market
 * write are vault row ids, quantities of vault rows, and prices.
 *
 * Everything tunable lives in `MARKET_CONFIG` and is shared with the client so
 * the UI can show a fee before the server charges it, and refuse a listing
 * before the server has to. The two sides must agree on the arithmetic, so the
 * arithmetic itself (`listingFeeFor`, `parcelPokeFeeFor`, `saleTaxFor`,
 * `priceBoundsFor`) lives here too rather than being re-derived on either side.
 */

// ─── configuration ──────────────────────────────────────────────────────────

export const MARKET_CONFIG = {
    /** Charged up front on create, non-refundable: a sink (doc 24 §2.5). */
    listingFeeRate: 0.05,
    /** Taken from the seller's proceeds on a sale, destroyed. */
    saleTaxRate: 0.05,
    /** Taken from the plain Poké a parcel offers, destroyed (doc 100 §4.7). */
    parcelPokeFeeRate: 0.05,

    /** Kecleon Imports asks `refBuy × importMarkup`. */
    importMarkup: 1.5,
    /** Kecleon Imports pays `refSell × importBuyback`. */
    importBuyback: 0.5,

    /** Price floor: `refSell × minPriceFactor` (doc 24 §5 item 7). */
    minPriceFactor: 0.5,
    /** Price ceiling: `refBuy × maxPriceFactor`. */
    maxPriceFactor: 3,
    /** Absolute ceiling regardless of reference price (doc 24 §5.1). */
    maxPrice: 999_999,

    /** One stack per item listing; a Pokémon listing is always exactly 1. */
    maxListingQty: 99,

    /**
     * Concurrent active listings by rank tier — index is `tier - 1`
     * (Normal 3 · Bronze 4 · Silver 5 · Gold 6 · Diamond 7 · Super 8 ·
     * Ultra 8 · Hyper 9 · Master 9 · Guildmaster 10).
     */
    stallSlotsByTier: [3, 4, 5, 6, 7, 8, 8, 9, 9, 10] as readonly number[],

    /** New listings per UTC day key. Cancelling and relisting counts. */
    listingsPerDay: 20,
    /** Parcels lodged per UTC day key. */
    parcelsPerDay: 10,
    /** Parcels a player may have pending (lodged, unsettled) at once. */
    pendingParcelsPerPlayer: 5,

    /** Import purchases per UTC day key, by rank tier (index `tier - 1`). */
    dailyImportBuyByTier: [10, 12, 14, 16, 18, 20, 22, 24, 26, 30] as readonly number[],
    /**
     * Units of one item an account may buy from the Import stall per game day,
     * whatever its rank (pmd-online doc 100 §4.7). Past it: `unit-cap`.
     */
    importUnitsPerItemPerDay: 3,

    listingExpiryDays: 7,
    parcelExpiryDays: 3,

    /**
     * A create-listing request identical to an *active* listing of yours
     * inside this window replays the original instead of creating a second
     * one — the belt to the idempotency key's braces, for the client that
     * lost its key with the response (doc 24 §5.1).
     */
    duplicateListingWindowMs: 60_000,

    /** Vault size caps; withdrawal (§2.4) is the remedy, never deletion. */
    vaultItemRows: 500,
    vaultPokemonRows: 1_000,

    /** Import stall: how many item rows the day's stock holds. */
    importStallMin: 6,
    importStallMax: 10,
    /** Per-item stock for the day. */
    importStallQtyMin: 3,
    importStallQtyMax: 12,

    /**
     * Post credits (doc 24 §2.3): the vault reward minted alongside the local
     * gameplay reward the client already grants itself.
     * `REWARD_TABLE[difficulty].money × postCreditRate` of vault Poké, plus one
     * rolled item at difficulty ≥ `postCreditItemDifficulty`.
     */
    postCreditRate: 0.25,
    postCreditItemDifficulty: 4,
    /** Vault Poké for completing a rescue (the 30 RP-class act, doc 24 §2.3). */
    rescuePostCreditPoke: 750,
    /** Vault Poké on a winning daily coin flip. */
    coinFlipPostCreditPoke: 300,
    /** Vault Poké in the weekly raid claim's vault share. */
    raidPostCreditPoke: 2_000,

    /** A withdrawal claimed but never acked is re-claimable after this. */
    withdrawalReclaimMs: 10 * 60 * 1_000,
    /** How long a stored idempotent outcome is replayable (doc 24 §5.1). */
    idempotencyTtlMs: 24 * 60 * 60 * 1_000,

    /** Transfers to one counterparty above this in a day flag the audit. */
    washTradeFlagCount: 6,
    /** Window the wash-trade counter looks back over. */
    washTradeWindowMs: 24 * 60 * 60 * 1_000,

    /** Server-wide breakers (doc 24 §5.1) — a `503`, never a silent drop. */
    breakerOpenListings: 50_000,
    breakerWritesPerMinute: 2_000,
    /** Admin kill switch, a `feature_flag` row. */
    pausedFlagKey: 'pmd.market.paused',

    /** Named throttlers, mirrored in app.module.ts. */
    readPerMinute: 120,
    writePerMinute: 20,
    writePerDay: 200,
    ipPerMinute: 300,

    /** Body-size ceiling on every market write. */
    maxBodyBytes: 8 * 1024,
} as const;

/** Every error code the Post can answer with; each maps to one story key. */
export const MARKET_ERROR_CODES = [
    'listing-gone',
    'own-listing',
    'insufficient-wallet',
    'not-in-vault',
    'cap-reached',
    /** The day's units of this one item are bought (`importUnitsPerItemPerDay`). */
    'unit-cap',
    'price-out-of-bounds',
    'not-eligible',
    'stall-full',
    'frozen',
    'offline',
    'bad-cursor',
    'idempotency-mismatch',
    'idempotency-required',
    'market-paused',
    'parcel-gone',
    'out-of-stock',
    'vault-full',
    'withdrawal-gone',
    'rate-limited',
] as const;

export type MarketErrorCode = (typeof MARKET_ERROR_CODES)[number];

// ─── arithmetic, shared so the two sides cannot drift ───────────────────────

/** Listing fee, charged up front from the vault wallet and destroyed. */
export function listingFeeFor(priceEach: number, qty: number): number {
    return Math.floor(priceEach * qty * MARKET_CONFIG.listingFeeRate);
}

/**
 * The fee on the plain Poké in a parcel's offer, rounded down. It comes out of
 * the Poké sent: 1,000 offered costs the sender 1,000 and brings the recipient
 * 950. Goods and Pokémon travel free, and a parcel that comes back brings its
 * fee back with it.
 */
export function parcelPokeFeeFor(poke: number): number {
    return Math.floor(poke * MARKET_CONFIG.parcelPokeFeeRate);
}

/** Sale tax, taken out of the seller's proceeds and destroyed. */
export function saleTaxFor(total: number): number {
    return Math.floor(total * MARKET_CONFIG.saleTaxRate);
}

/** What Kecleon Imports asks for one unit today. */
export function importAskFor(rule: TradeRule): number {
    return Math.max(1, Math.round(rule.refBuy * MARKET_CONFIG.importMarkup));
}

/** What Kecleon Imports pays for one unit today. */
export function importBidFor(rule: TradeRule): number {
    return Math.max(1, Math.floor(rule.refSell * MARKET_CONFIG.importBuyback));
}

/**
 * The price band a listing must sit inside (doc 24 §5 item 7). The floor makes
 * moving goods to an alt cost about what selling to the stall costs; the
 * ceiling stops the market being a wire transfer for vault Poké.
 */
export function priceBoundsFor(itemId: string): { min: number; max: number } | null {
    const rule = tradeRuleFor(itemId);
    if (!rule || !rule.vaultEligible) return null;
    return {
        min: Math.max(1, Math.floor(rule.refSell * MARKET_CONFIG.minPriceFactor)),
        max: Math.min(
            MARKET_CONFIG.maxPrice,
            Math.max(1, Math.ceil(rule.refBuy * MARKET_CONFIG.maxPriceFactor)),
        ),
    };
}

/**
 * A Pokémon has no item id and so no reference price. It is bounded by the
 * absolute ceiling alone — the market's own prices are the only signal there
 * is, and inventing a species price table would be inventing data.
 */
export const POKEMON_PRICE_BOUNDS: { min: number; max: number } = {
    min: 1,
    max: MARKET_CONFIG.maxPrice,
};

/** Concurrent active listings allowed at a rank tier (1-based, clamped). */
export function stallSlotsForTier(tier: number): number {
    const slots = MARKET_CONFIG.stallSlotsByTier;
    const index = Math.min(Math.max(Math.floor(tier), 1), slots.length) - 1;
    return slots[index];
}

/** Import purchases allowed per day at a rank tier (1-based, clamped). */
export function dailyImportBuysForTier(tier: number): number {
    const caps = MARKET_CONFIG.dailyImportBuyByTier;
    const index = Math.min(Math.max(Math.floor(tier), 1), caps.length) - 1;
    return caps[index];
}

/**
 * The day's Import stall, rolled from the day key alone so every player sees
 * one stall and the server can rebuild it after a restart without storing a
 * seed. Same discipline as the daily board: no Date.now() in here.
 */
export function importStockForDayKey(
    dayKey: string,
): { itemId: string; price: number; qty: number }[] {
    const rng = mulberry32(hashString(`${dayKey}:import`));
    const span = MARKET_CONFIG.importStallMax - MARKET_CONFIG.importStallMin + 1;
    const count = MARKET_CONFIG.importStallMin + Math.floor(rng() * span);

    // Draw without replacement: a stall listing the same berry twice would
    // halve the day's variety and give that item two independent qtyLeft pools.
    const pool = [...VAULT_ELIGIBLE_ITEM_IDS];
    const rows: { itemId: string; price: number; qty: number }[] = [];
    for (let i = 0; i < count && pool.length > 0; i++) {
        const itemId = pool.splice(Math.floor(rng() * pool.length), 1)[0];
        const rule = TRADE_RULES[itemId];
        const qtySpan = MARKET_CONFIG.importStallQtyMax - MARKET_CONFIG.importStallQtyMin + 1;
        rows.push({
            itemId,
            price: importAskFor(rule),
            qty: MARKET_CONFIG.importStallQtyMin + Math.floor(rng() * qtySpan),
        });
    }
    rows.sort((a, b) => (a.itemId < b.itemId ? -1 : a.itemId > b.itemId ? 1 : 0));
    return rows;
}

/**
 * The one vault item a difficulty ≥ 4 board completion may mint. Kept
 * deliberately small and boring: it is a *credit*, not a prize, and the point
 * of the table is that a client that lies about completing a mission gains
 * only what an honest day already grants.
 */
export const POST_CREDIT_ITEMS: readonly string[] = Object.freeze([
    'apple_red',
    'oran_berry',
    'pecha_berry',
    'chesto_berry',
    'sleep_seed',
    'blast_seed',
    'max_elixir',
]);

// ─── provenance ─────────────────────────────────────────────────────────────

export const MINT_SOURCES = [
    'coin-flip',
    'board',
    'rescue',
    'raid',
    'import',
    'event',
] as const;
export type MintSource = (typeof MINT_SOURCES)[number];

export const MintSchema = z.object({
    source: z.enum(MINT_SOURCES),
    /** The event the row came from: a board mission id, a rescue job id, … */
    sourceId: z.string().max(120),
    dayKey: z.string().max(10),
    /** The account the server minted it FOR — never changes, unlike the owner. */
    mintedFor: z.number().int(),
    at: z.string(),
});

export const ProvenanceLinkSchema = z.object({
    kind: z.enum(['buy', 'parcel', 'import']),
    from: z.number().int(),
    to: z.number().int(),
    at: z.string(),
    /** The listing / parcel row that moved it. */
    ref: z.union([z.string(), z.number()]),
});

/** On every vault row and every ledger row (doc 24 §3.1). */
export const ProvenanceSchema = z.object({
    mint: MintSchema,
    chain: z.array(ProvenanceLinkSchema),
});

export type Provenance = z.infer<typeof ProvenanceSchema>;
export type ProvenanceLink = z.infer<typeof ProvenanceLinkSchema>;

// ─── vault ──────────────────────────────────────────────────────────────────

export const VaultItemSchema = z.object({
    id: z.number().int(),
    itemId: z.string(),
    qty: z.number().int().nonnegative(),
    provenance: ProvenanceSchema,
    updatedAt: z.string(),
});

/**
 * A vault Pokémon is a Guild Register row with `holder: 'vault'` — the same
 * row, the same table, the same wire shape (doc 28 §4, and doc 24 §3.1's note
 * that `PmdVaultPokemon` folds into it).
 *
 * So the market re-exports `RegisteredPokemonSchema` rather than declaring a
 * near-copy of it. A near-copy is how "registered" and "tradeable" drift
 * apart: the gameplay half of a registered Pokémon (level, moves, held item)
 * lives in `mirror` and is mirrored off the save at sync, and a market schema
 * that flattened those back to the top level would be asserting the server
 * owns values it does not.
 */
export const VaultPokemonSchema = RegisteredPokemonSchema;

export const VaultSchema = z.object({
    items: z.array(VaultItemSchema),
    pokemon: z.array(VaultPokemonSchema),
    wallet: z.number().int().nonnegative(),
    /** Sanctioned accounts browse, hold and withdraw; they do not trade. */
    frozen: z.boolean(),
    /** Server clock, so the client can date "expires in N days" honestly. */
    serverTime: z.string(),
});

export type VaultResponse = z.infer<typeof VaultSchema>;

// ─── listings ───────────────────────────────────────────────────────────────

export const LISTING_STATUSES = ['active', 'sold', 'cancelled', 'expired'] as const;

export const ListingSchema = z.object({
    id: z.number().int(),
    sellerId: z.number().int(),
    sellerTeamName: z.string().nullable(),
    kind: z.enum(['item', 'pokemon']),
    itemId: z.string().nullable(),
    qty: z.number().int().positive(),
    pokemon: VaultPokemonSchema.nullable(),
    priceEach: z.number().int().positive(),
    total: z.number().int().nonnegative(),
    status: z.enum(LISTING_STATUSES),
    expiresAt: z.string(),
    createdAt: z.string(),
    soldAt: z.string().nullable(),
});

export type Listing = z.infer<typeof ListingSchema>;

export const MarketPageSchema = pageOf(ListingSchema);

export const MarketQuerySchema = z.object({
    cursor: z.string().max(512).optional(),
    limit: z.coerce.number().int().min(1).max(100).default(50),
    kind: z.enum(['item', 'pokemon']).optional(),
    itemId: z.string().max(64).optional(),
    species: z.string().max(40).optional(),
    sort: z.enum(['newest', 'price-asc', 'price-desc', 'expiring']).default('newest'),
});

export type MarketQuery = z.infer<typeof MarketQuerySchema>;

/**
 * The ONLY client-supplied facts on a create: which vault row, how many of it,
 * and at what price. There is deliberately no species, no level, no item name
 * and no "value" — a payload that could describe goods would be a deposit
 * route wearing a listing's clothes (doc 24 §2.2).
 */
export const CreateListingSchema = z
    .object({
        kind: z.enum(['item', 'pokemon']),
        /** kind = item: an id the server already holds a vault row for. */
        itemId: z.string().max(64).optional(),
        qty: z.number().int().min(1).max(MARKET_CONFIG.maxListingQty).optional(),
        /** kind = pokemon: a register row uuid the caller holds in the vault. */
        pokemonId: z.uuid().optional(),
        priceEach: z.number().int().min(1).max(MARKET_CONFIG.maxPrice),
    })
    .refine(
        input =>
            input.kind === 'item'
                ? typeof input.itemId === 'string' && input.pokemonId === undefined
                : typeof input.pokemonId === 'string' && input.itemId === undefined,
        { error: 'item listings name an itemId; pokemon listings name a pokemonId' },
    )
    // A Pokémon is one Pokémon. Saying so in the schema means the service
    // never has to decide what `qty: 4` on a unique row would mean.
    .refine(input => input.kind !== 'pokemon' || (input.qty ?? 1) === 1, {
        error: 'a pokemon listing is exactly one pokemon',
    });

export type CreateListingRequest = z.infer<typeof CreateListingSchema>;

// ─── parcels ────────────────────────────────────────────────────────────────

/**
 * Both sides of a parcel are drawn from vaults, so both are id-and-quantity
 * only. `poke` is vault Poké — the wallet the server minted, never the save's.
 */
export const ParcelSideSchema = z.object({
    items: z
        .array(
            z.object({
                itemId: z.string().max(64),
                qty: z.number().int().min(1).max(MARKET_CONFIG.maxListingQty),
            }),
        )
        .max(8)
        .default([]),
    pokemonIds: z.array(z.uuid()).max(4).default([]),
    poke: z.number().int().min(0).max(MARKET_CONFIG.maxPrice).default(0),
});

export type ParcelSide = z.infer<typeof ParcelSideSchema>;

export const PARCEL_STATUSES = [
    'pending',
    'accepted',
    'declined',
    'cancelled',
    'expired',
] as const;

export const ParcelSchema = z.object({
    id: z.number().int(),
    fromId: z.number().int(),
    toId: z.number().int(),
    offer: ParcelSideSchema,
    ask: ParcelSideSchema,
    status: z.enum(PARCEL_STATUSES),
    expiresAt: z.string(),
    createdAt: z.string(),
    settledAt: z.string().nullable(),
});

export type Parcel = z.infer<typeof ParcelSchema>;

export const ParcelsSchema = z.object({
    inbox: z.array(ParcelSchema),
    outbox: z.array(ParcelSchema),
});

export const CreateParcelSchema = z.object({
    /** The recipient's player id. No free text anywhere (doc 24 §5 item 18). */
    toUserId: z.number().int().positive(),
    offer: ParcelSideSchema,
    ask: ParcelSideSchema,
});

export type CreateParcelRequest = z.infer<typeof CreateParcelSchema>;

// ─── Kecleon Imports ────────────────────────────────────────────────────────

export const ImportStockRowSchema = z.object({
    itemId: z.string(),
    price: z.number().int().positive(),
    qtyLeft: z.number().int().nonnegative(),
    /** What the stall pays for one, so the two prices sit side by side. */
    buyback: z.number().int().nonnegative(),
});

export const ImportStockSchema = z.object({
    dayKey: z.string(),
    serverTime: z.string(),
    rows: z.array(ImportStockRowSchema),
});

export type ImportStockResponse = z.infer<typeof ImportStockSchema>;

export const ImportTradeSchema = z.object({
    itemId: z.string().max(64),
    qty: z.number().int().min(1).max(MARKET_CONFIG.maxListingQty),
});

// ─── withdrawal ─────────────────────────────────────────────────────────────

export const WithdrawSchema = z
    .object({
        kind: z.enum(['item', 'pokemon', 'poke']),
        itemId: z.string().max(64).optional(),
        qty: z.number().int().min(1).max(MARKET_CONFIG.maxListingQty).optional(),
        pokemonId: z.uuid().optional(),
        poke: z.number().int().min(1).max(MARKET_CONFIG.maxPrice).optional(),
    })
    .refine(input => {
        if (input.kind === 'item') return typeof input.itemId === 'string' && !!input.qty;
        if (input.kind === 'pokemon') return typeof input.pokemonId === 'string';
        return typeof input.poke === 'number';
    }, { error: 'withdraw names exactly the fields its kind needs' });

export const WithdrawalPayloadSchema = z.discriminatedUnion('kind', [
    z.object({ kind: z.literal('item'), itemId: z.string(), qty: z.number().int().positive() }),
    z.object({ kind: z.literal('pokemon'), pokemon: VaultPokemonSchema }),
    z.object({ kind: z.literal('poke'), poke: z.number().int().positive() }),
]);

export const WithdrawalSchema = z.object({
    id: z.number().int(),
    kind: z.enum(['item', 'pokemon', 'poke']),
    payload: WithdrawalPayloadSchema,
    status: z.enum(['claimed', 'acked']),
    claimedAt: z.string(),
    ackedAt: z.string().nullable(),
});

export type Withdrawal = z.infer<typeof WithdrawalSchema>;

export const WithdrawalsSchema = z.object({ rows: z.array(WithdrawalSchema) });

// ─── ledger ─────────────────────────────────────────────────────────────────

export const LEDGER_KINDS = [
    'mint',
    'list',
    'fee',
    'buy',
    'sell',
    'cancel',
    'expire',
    'parcel-lodge',
    'parcel-settle',
    'import-buy',
    'import-sell',
    'withdraw-claim',
    'withdraw-ack',
    /** An admin takes vault Poké back. Always a new row: the ones it answers are never edited. */
    'correction',
] as const;

export type LedgerKind = (typeof LEDGER_KINDS)[number];

export const LedgerRowSchema = z.object({
    id: z.number().int(),
    kind: z.enum(LEDGER_KINDS),
    listingId: z.number().int().nullable(),
    parcelId: z.number().int().nullable(),
    itemId: z.string().nullable(),
    pokemonId: z.string().nullable(),
    qty: z.number().int().nullable(),
    poke: z.number().int(),
    balanceAfter: z.number().int(),
    provenance: ProvenanceSchema,
    createdAt: z.string(),
});

export const LedgerPageSchema = pageOf(LedgerRowSchema);

// ─── admin ──────────────────────────────────────────────────────────────────

export const StandingSchema = z.object({
    userId: z.number().int(),
    frozen: z.boolean(),
    reason: z.string().nullable(),
    frozenAt: z.string().nullable(),
    flags: z.array(z.string()),
    impossibleReports: z.number().int().nonnegative(),
});

export const SetStandingSchema = z.object({
    frozen: z.boolean(),
    /** Operator-authored, admin-only; never rendered to another player. */
    reason: z.string().max(200).optional(),
});

export const AuditSchema = z.object({
    generatedAt: z.string(),
    openListings: z.number().int().nonnegative(),
    paused: z.boolean(),
    /** Per-user anomalies. Flags are recorded; nothing is auto-frozen. */
    users: z.array(
        z.object({
            userId: z.number().int(),
            teamName: z.string().nullable(),
            frozen: z.boolean(),
            flags: z.array(z.string()),
            mintedToday: z.number().int().nonnegative(),
            boardSizeToday: z.number().int().nonnegative(),
            walletBalance: z.number().int(),
            ledgerSum: z.number().int(),
            /** Must be zero: a wallet that disagrees with its own ledger. */
            walletDelta: z.number().int(),
            topCounterparty: z
                .object({ userId: z.number().int(), transfers: z.number().int() })
                .nullable(),
            cyclicChains: z.number().int().nonnegative(),
        }),
    ),
});

export type AuditResponse = z.infer<typeof AuditSchema>;

// ─── conservation, the invariant the specs assert ───────────────────────────

/**
 * The Poké side of doc 24 §3.3's conservation invariant, written once so the
 * spec and any future audit ask the same question:
 *
 *   Σ wallets + Σ fees destroyed + Σ Import takings + Σ pending-parcel poke
 *   + Σ withdrawn poke + Σ taken back by a correction  ===  Σ mints
 *
 * There is no "deposits" term because there are no deposits. If this is ever
 * unequal, either a code path created Poké outside a mint or one destroyed it
 * without a fee row — both are bugs the ledger can name.
 */
export interface PokeConservation {
    wallets: number;
    feesDestroyed: number;
    importTakings: number;
    escrowedInParcels: number;
    withdrawn: number;
    /** Taken back by `correction` rows; absent is none. */
    corrected?: number;
    minted: number;
}

export function pokeConservationHolds(totals: PokeConservation): boolean {
    return (
        totals.wallets +
            totals.feesDestroyed +
            totals.importTakings +
            totals.escrowedInParcels +
            totals.withdrawn +
            (totals.corrected ?? 0) ===
        totals.minted
    );
}

/**
 * The goods side, per item id:
 *   Σ vault qty + Σ listed qty + Σ parcelled qty + Σ withdrawn qty
 *   + Σ sold back to the Import stall  ===  Σ minted qty
 */
export interface GoodsConservation {
    inVault: number;
    listed: number;
    parcelled: number;
    withdrawn: number;
    soldToStall: number;
    minted: number;
}

export function goodsConservationHolds(totals: GoodsConservation): boolean {
    return (
        totals.inVault + totals.listed + totals.parcelled + totals.withdrawn + totals.soldToStall ===
        totals.minted
    );
}

/** Types the client needs by name; the schemas above are the source. */
export type MarketPage = z.infer<typeof MarketPageSchema>;
export type VaultItem = z.infer<typeof VaultItemSchema>;
export type ImportStockRow = z.infer<typeof ImportStockRowSchema>;
export type VaultPokemon = z.infer<typeof VaultPokemonSchema>;
