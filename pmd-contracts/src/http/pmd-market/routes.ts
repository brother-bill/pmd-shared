/**
 * The Trade Post: market, vault, imports, parcels (api-time
 * `PmdMarketController`): the market board and its listings, the Post Vault
 * and its one-way withdrawal, Kecleon Imports, and parcels.
 *
 * No route here moves goods from the local save into the vault: every write
 * takes nothing, or a vault row id, a quantity and a price.
 */
import { defineRoute, doc, intParam } from '@singularity/http-contract';
import {
    CreateListingSchema,
    CreateParcelSchema,
    ImportStockSchema,
    ImportTradeSchema,
    LedgerPageSchema,
    MARKET_CONFIG,
    ListingSchema,
    MarketPageSchema,
    MarketQuerySchema,
    PAGE_LIMIT_DEFAULT,
    PAGE_LIMIT_MAX,
    ParcelSchema,
    ParcelsSchema,
    VaultSchema,
    WithdrawalSchema,
    WithdrawalsSchema,
    WithdrawSchema,
} from '../../core';
import { z } from 'zod';
import { idempotencyKeyHeader, PmdErrorResponse, pageQuery, session, signedIn, throttled } from '../pmd-common/schemas';
import { PmdMarketAck } from './schemas';

const TAGS = ['PmdMarket'] as const;

/** One sentence every write's description carries. */
const REFUSALS = 'A refusal is a plain one whose `message` is the market error code (`MARKET_ERROR_CODES`).';

/** `?cursor&limit&kind&itemId&species&sort`: pmd-contracts' `MarketQuerySchema` with parameter codecs. */
const marketQuery = (filters: 'applied' | 'ignored') => z.object({
    cursor: MarketQuerySchema.shape.cursor.meta({ description: doc`
        The previous page's \`nextCursor\`, to read the page after it; absent
        for the first page. Opaque: never build or parse one. A cursor issued
        for another \`sort\` is a 400.
    ` }),
    limit: intParam(z.int().min(1).max(PAGE_LIMIT_MAX)).default(PAGE_LIMIT_DEFAULT).meta({ description: `Rows read per page, at most ${PAGE_LIMIT_MAX}.` }),
    kind: MarketQuerySchema.shape.kind.meta({ description: filters === 'applied' ? 'Only item listings, or only Pokémon listings.' : 'Accepted and ignored: your stall is never filtered.' }),
    itemId: MarketQuerySchema.shape.itemId.meta({ description: filters === 'applied' ? 'Only listings of this item id.' : 'Accepted and ignored: your stall is never filtered.' }),
    species: MarketQuerySchema.shape.species.meta({ description: filters === 'applied' ? 'Only Pokémon listings of this species.' : 'Accepted and ignored: your stall is never filtered.' }),
    sort: MarketQuerySchema.shape.sort.meta({ description: doc`
        The order, and so what the cursor anchors on: \`newest\` (the
        default), \`price-asc\`, \`price-desc\`, or \`expiring\` (soonest
        first).
    ` }),
});

const idParams = (description: string) => z.object({ id: intParam().meta({ description }) });

/** The two buckets every market write is counted against. */
const writeThrottled = {
    429: { description: 'Over the `market-write` (per minute) or `market-write-daily` rate limit; retry later', body: PmdErrorResponse },
} as const;

const idempotencyMismatch = {
    422: { description: doc`
        \`idempotency-mismatch\`: this \`Idempotency-Key\` was already spent
        on a different request (or its stored answer has since been
        trimmed). Nothing written
    `, body: PmdErrorResponse },
} as const;

const marketPaused = {
    503: { description: doc`
        \`market-paused\`: the market is paused (the \`pmd.market.paused\`
        flag), or a server-wide breaker is open (too many market writes a
        minute, or too many open listings). Nothing written; retry later
    `, body: PmdErrorResponse },
} as const;

// ── market board ────────────────────────────────────────────────────────────

export const pmdBrowseMarket = defineRoute({
    operationId: 'pmdBrowseMarket',
    method: 'get',
    path: '/pmd/market',
    tags: TAGS,
    security: [],
    summary: 'The public market board (guests included)',
    description: doc`
        A keyset page of active, unexpired listings. Guests get the same rows
        a signed-in player does: sign-in gates buying, not reading. The client
        polls this every 15 s while the Trade Post is open; there is no
        stream.

        No seller occupies more than three rows of one page: the rest are
        hidden from this page (not moved to the next), so a page can hold
        fewer than \`limit\` rows while \`hasMore\` is true. A read also
        expires a small batch of overdue listings on the way past, returning
        their goods to the sellers' vaults.
    `,
    query: marketQuery('applied'),
    responses: {
        200: { description: 'A page of active listings', body: MarketPageSchema },
        400: { description: 'The query is not valid, or the cursor is not one this list issued for that `sort`', body: PmdErrorResponse },
        ...throttled('market-read'),
    },
});

export const pmdListMyListings = defineRoute({
    operationId: 'pmdListMyListings',
    method: 'get',
    path: '/pmd/market/mine',
    tags: TAGS,
    security: session,
    summary: 'My stall — every status, so a sale is explainable',
    description: doc`
        A keyset page of the signed-in player's own listings in every status
        (\`active\`, \`sold\`, \`cancelled\`, \`expired\`), so a sold or expired
        row is still explainable. Only \`cursor\`, \`limit\` and \`sort\` apply:
        the filters are accepted and ignored, and no per-seller cap applies.
        Like the board, a read first expires a small batch of overdue
        listings.
    `,
    query: marketQuery('ignored'),
    responses: {
        200: { description: 'A page of your listings', body: MarketPageSchema },
        400: { description: 'The query is not valid, or the cursor is not one this list issued for that `sort`', body: PmdErrorResponse },
        ...signedIn,
        ...throttled('market-read'),
    },
});

export const pmdCreateListing = defineRoute({
    operationId: 'pmdCreateListing',
    method: 'post',
    path: '/pmd/market/listings',
    tags: TAGS,
    security: session,
    summary: 'List a VAULT row (never a bag item) on the board',
    description: doc`
        Lists goods the signed-in player holds in the Post Vault: \`qty\` of
        the vault stack \`itemId\` (absent qty is 1), or the vault Pokémon
        \`pokemonId\` (always exactly one). The goods leave the vault and are
        escrowed on the listing, which expires after
        \`MARKET_CONFIG.listingExpiryDays\` (7) days. The listing fee
        (\`listingFeeFor\`: 5% of \`priceEach × qty\`, floored) is taken from
        the vault wallet up front, destroyed, and not refunded on cancel.

        ${REFUSALS} A frozen account cannot list (409 \`frozen\`). A request
        identical to one of your active listings created in the last
        \`MARKET_CONFIG.duplicateListingWindowMs\` (60 s) answers with that
        listing and creates nothing, whatever its key. Otherwise, refused 400
        \`not-eligible\` for an item the Post does not trade, 400
        \`price-out-of-bounds\` outside \`priceBoundsFor(itemId)\` (an item) or
        \`POKEMON_PRICE_BOUNDS\` (a Pokémon), 409 \`stall-full\` when your
        active listings fill your rank tier's stall (\`stallSlotsForTier\`),
        409 \`cap-reached\` past \`MARKET_CONFIG.listingsPerDay\` (20) new
        listings a day (cancelling and relisting counts), 400
        \`insufficient-wallet\` when the wallet cannot pay the fee, and 400
        \`not-in-vault\` when the vault does not hold the goods (never
        clamped to what it holds).

        Requires \`Idempotency-Key\`: a retry with the same key and request
        answers with the first outcome and writes nothing, ahead of every
        refusal above.
    `,
    headers: idempotencyKeyHeader(),
    body: CreateListingSchema,
    responses: {
        201: { description: 'The listing, or the identical recent listing it duplicates', body: ListingSchema },
        400: { description: doc`
            Not a valid listing (the body, or a missing or malformed
            \`Idempotency-Key\`: \`idempotency-required\`), or
            \`not-eligible\`, \`price-out-of-bounds\`, \`insufficient-wallet\`,
            \`not-in-vault\`. Nothing written
        `, body: PmdErrorResponse },
        ...signedIn,
        409: { description: '`frozen`, `stall-full` or `cap-reached` (the daily listing cap). Nothing written', body: PmdErrorResponse },
        ...idempotencyMismatch,
        ...writeThrottled,
        ...marketPaused,
    },
});

export const pmdBuyListing = defineRoute({
    operationId: 'pmdBuyListing',
    method: 'post',
    path: '/pmd/market/listings/{id}/buy',
    tags: TAGS,
    security: session,
    summary: 'Buy a listing — goods land in your Vault, not your bag',
    description: doc`
        Buys the whole listing: \`total\` (\`priceEach × qty\`) leaves the
        buyer's vault wallet, the goods land in the buyer's vault, and the
        seller is credited the total less the sale tax (\`saleTaxFor\`: 5%,
        floored, destroyed). Two buyers serialise on the listing: one wins,
        the other is refused 409 \`listing-gone\`.

        ${REFUSALS} Refused 404 \`listing-gone\` when no listing has that id;
        400 \`own-listing\` for your own listing; 409 \`frozen\` for a frozen
        account; 409 \`listing-gone\` when it is no longer active or has
        expired; 400 \`insufficient-wallet\` when the wallet cannot pay the
        total; 409 \`vault-full\` when an item would open a stack past
        \`MARKET_CONFIG.vaultItemRows\` (500), and 409 \`cap-reached\` when a
        Pokémon would pass \`MARKET_CONFIG.vaultPokemonRows\` (1,000): withdraw
        to make room.

        Requires \`Idempotency-Key\`: a retry with the same key answers with
        the first outcome and writes nothing, even when the retry lost the
        race to its own original.
    `,
    params: idParams('The listing to buy.'),
    headers: idempotencyKeyHeader(),
    responses: {
        201: { description: 'The listing, now `sold`', body: ListingSchema },
        400: { description: doc`
            \`id\` is not an integer, the \`Idempotency-Key\` is missing or
            malformed (\`idempotency-required\`), \`own-listing\` or
            \`insufficient-wallet\`. Nothing written
        `, body: PmdErrorResponse },
        ...signedIn,
        404: { description: '`listing-gone`: no listing has this id', body: PmdErrorResponse },
        409: { description: doc`
            \`listing-gone\` (sold, cancelled or expired), \`frozen\`,
            \`vault-full\` or \`cap-reached\` (the Pokémon vault cap). Nothing
            written
        `, body: PmdErrorResponse },
        ...idempotencyMismatch,
        ...writeThrottled,
        ...marketPaused,
    },
});

export const pmdCancelListing = defineRoute({
    operationId: 'pmdCancelListing',
    method: 'post',
    path: '/pmd/market/listings/{id}/cancel',
    tags: TAGS,
    security: session,
    summary: 'Cancel your listing; goods return, the fee stays spent',
    description: doc`
        Seller only. The escrowed goods return to the seller's vault; the
        listing fee is not refunded. A frozen account may cancel.

        ${REFUSALS} Refused 404 \`listing-gone\` when you have no listing with
        that id, and 409 \`listing-gone\` when it is no longer active (sold,
        cancelled or expired).

        Requires \`Idempotency-Key\`: a retry with the same key answers with
        the first outcome and writes nothing.
    `,
    params: idParams('The listing to cancel: one of your own.'),
    headers: idempotencyKeyHeader(),
    responses: {
        201: { description: 'The listing, now `cancelled`', body: ListingSchema },
        400: { description: '`id` is not an integer, or the `Idempotency-Key` is missing or malformed (`idempotency-required`)', body: PmdErrorResponse },
        ...signedIn,
        404: { description: '`listing-gone`: you have no listing with this id', body: PmdErrorResponse },
        409: { description: '`listing-gone`: it is no longer active. Nothing written', body: PmdErrorResponse },
        ...idempotencyMismatch,
        ...writeThrottled,
        ...marketPaused,
    },
});

export const pmdGetMyLedger = defineRoute({
    operationId: 'pmdGetMyLedger',
    method: 'get',
    path: '/pmd/market/ledger/mine',
    tags: TAGS,
    security: session,
    summary: 'My own provenance history, keyset-paged',
    description: doc`
        A keyset page of the signed-in player's vault ledger, newest first:
        every mint, listing, fee, buy, sale, cancel, expiry, parcel, import
        and withdrawal movement, each with its Poké change, the wallet
        balance after it, and the goods' provenance. Append-only: a reversal
        is a new row.
    `,
    query: z.object(pageQuery()),
    responses: {
        200: { description: 'A page of your ledger rows', body: LedgerPageSchema },
        400: { description: 'The query is not valid, or the cursor is not one this list issued', body: PmdErrorResponse },
        ...signedIn,
        ...throttled('market-read'),
    },
});

// ── vault ───────────────────────────────────────────────────────────────────

export const pmdGetVault = defineRoute({
    operationId: 'pmdGetVault',
    method: 'get',
    path: '/pmd/vault',
    tags: TAGS,
    security: session,
    summary: 'My server-held goods, Pokémon and vault Poké',
    description: doc`
        The signed-in player's Post Vault: item stacks holding anything (by
        item id), Pokémon held in the vault (newest first, at most
        \`MARKET_CONFIG.vaultPokemonRows\`), the vault Poké wallet (created
        empty on the first read), whether the account is frozen (a frozen
        account browses, holds and withdraws, and does not trade), and the
        server clock.
    `,
    responses: {
        200: { description: 'Your vault', body: VaultSchema },
        ...signedIn,
        ...throttled('market-read'),
    },
});

export const pmdWithdrawFromVault = defineRoute({
    operationId: 'pmdWithdrawFromVault',
    method: 'post',
    path: '/pmd/vault/withdraw',
    tags: TAGS,
    security: session,
    summary: 'Withdraw to the local save — one way, two phases',
    description: doc`
        Phase one of the only vault-to-save route (there is none the other
        way): \`qty\` of the stack \`itemId\`, the vault Pokémon \`pokemonId\`,
        or \`poke\` of vault Poké leave the vault and are held on a
        \`claimed\` withdrawal whose \`payload\` the client applies to its
        save, then acknowledges (\`POST /pmd/vault/withdrawals/{id}/ack\`). A
        withdrawn Pokémon leaves the register for good (\`transferred\`) and
        can never be traded again. Open to a frozen account, and not stopped
        by the market's pause.

        ${REFUSALS} Refused 400 \`not-in-vault\` when the vault does not hold
        the goods, and 400 \`insufficient-wallet\` when the wallet holds less
        than \`poke\`.

        Requires \`Idempotency-Key\`: a retry with the same key and request
        answers with the first withdrawal and moves nothing twice.
    `,
    headers: idempotencyKeyHeader(),
    body: WithdrawSchema,
    responses: {
        201: { description: 'The `claimed` withdrawal, with the payload to apply', body: WithdrawalSchema },
        400: { description: doc`
            Not a valid withdrawal (the body, or a missing or malformed
            \`Idempotency-Key\`: \`idempotency-required\`), \`not-in-vault\` or
            \`insufficient-wallet\`. Nothing written
        `, body: PmdErrorResponse },
        ...signedIn,
        ...idempotencyMismatch,
        ...writeThrottled,
    },
});

export const pmdAckWithdrawal = defineRoute({
    operationId: 'pmdAckWithdrawal',
    method: 'post',
    path: '/pmd/vault/withdrawals/{id}/ack',
    tags: TAGS,
    security: session,
    summary: 'Confirm a withdrawal was applied locally (idempotent)',
    description: doc`
        Phase two: marks a withdrawal \`acked\`. A client acks the moment the
        payload is in its save, and on entering the Post reconciles the rows
        \`GET /pmd/vault/withdrawals\` returns (apply, then ack), keeping its
        own guard against applying a payload twice. Acking an acked
        withdrawal is a no-op, not an error, so retrying a timed-out ack is
        always safe. Open to a frozen account, and not stopped by the
        market's pause.

        ${REFUSALS} Refused 404 \`withdrawal-gone\` when you have no
        withdrawal with that id.

        Requires \`Idempotency-Key\`.
    `,
    params: idParams('The withdrawal to acknowledge: one of your own.'),
    headers: idempotencyKeyHeader(),
    responses: {
        201: { description: 'Acknowledged', body: PmdMarketAck },
        400: { description: '`id` is not an integer, or the `Idempotency-Key` is missing or malformed (`idempotency-required`)', body: PmdErrorResponse },
        ...signedIn,
        404: { description: '`withdrawal-gone`: you have no withdrawal with this id', body: PmdErrorResponse },
        ...idempotencyMismatch,
        ...writeThrottled,
    },
});

export const pmdListUnackedWithdrawals = defineRoute({
    operationId: 'pmdListUnackedWithdrawals',
    method: 'get',
    path: '/pmd/vault/withdrawals',
    tags: TAGS,
    security: session,
    summary: 'Claimed-but-unacked withdrawals, for crash recovery',
    description: doc`
        The signed-in player's withdrawals still \`claimed\` and claimed at
        least \`MARKET_CONFIG.withdrawalReclaimMs\` (10 minutes) ago, oldest
        first, at most 100: the phase twos that never landed, for the client
        to apply and ack. Younger rows are left out because a tab is probably
        still applying them. A claimed withdrawal is never returned to the
        vault: it stays on this list until acked.
    `,
    responses: {
        200: { description: 'The withdrawals to recover', body: WithdrawalsSchema },
        ...signedIn,
        ...throttled('market-read'),
    },
});

// ── Kecleon Imports ─────────────────────────────────────────────────────────

export const pmdGetImportStock = defineRoute({
    operationId: 'pmdGetImportStock',
    method: 'get',
    path: '/pmd/import',
    tags: TAGS,
    security: [],
    summary: 'Today\'s Import stall — the market\'s reference prices',
    description: doc`
        Kecleon Imports' stock for the current game day: each row's asking
        price (\`importAskFor\`), the quantity left today, and what the stall
        pays for one (\`importBidFor\`). The stock is a function of the day
        key alone, so every player sees one stall, guests included; it is
        rolled on the day's first read.
    `,
    responses: {
        200: { description: 'Today\'s stall', body: ImportStockSchema },
        ...throttled('market-read'),
    },
});

export const pmdBuyFromImportStall = defineRoute({
    operationId: 'pmdBuyFromImportStall',
    method: 'post',
    path: '/pmd/import/buy',
    tags: TAGS,
    security: session,
    summary: 'Buy from the stall with vault Poké',
    description: doc`
        Buys \`qty\` of an item on today's stall at its asking price: the
        cost leaves the vault wallet (and the economy), and the goods are
        minted into the vault. Answers with the whole vault afterwards.

        ${REFUSALS} Refused 409 \`frozen\` for a frozen account; 400
        \`not-eligible\` for an item the Post does not trade; 409
        \`cap-reached\` past the day's import purchases for your rank tier
        (\`dailyImportBuysForTier\`); 409 \`unit-cap\` when \`qty\` would take
        the account past \`MARKET_CONFIG.importUnitsPerItemPerDay\`
        (${MARKET_CONFIG.importUnitsPerItemPerDay}) units of this item today; 400 \`out-of-stock\` when the item is not
        on today's stall, and 409 \`out-of-stock\` when fewer than \`qty\` are
        left; 400 \`insufficient-wallet\` when the wallet cannot pay; 409
        \`vault-full\` when the item would open a stack past
        \`MARKET_CONFIG.vaultItemRows\`.

        Requires \`Idempotency-Key\`: a retry with the same key and request
        buys nothing twice (and answers with the vault as it is now).
    `,
    headers: idempotencyKeyHeader(),
    body: ImportTradeSchema,
    responses: {
        201: { description: 'Your vault after the purchase', body: VaultSchema },
        400: { description: doc`
            Not a valid trade (the body, or a missing or malformed
            \`Idempotency-Key\`: \`idempotency-required\`), \`not-eligible\`,
            \`out-of-stock\` (not on today's stall) or \`insufficient-wallet\`.
            Nothing written
        `, body: PmdErrorResponse },
        ...signedIn,
        409: { description: '`frozen`, `cap-reached` (the daily import cap), `unit-cap` (the day\'s units of this item), `out-of-stock` (too few left) or `vault-full`. Nothing written', body: PmdErrorResponse },
        ...idempotencyMismatch,
        ...writeThrottled,
        ...marketPaused,
    },
});

export const pmdSellToImportStall = defineRoute({
    operationId: 'pmdSellToImportStall',
    method: 'post',
    path: '/pmd/import/sell',
    tags: TAGS,
    security: session,
    summary: 'Sell a VAULT row to the stall at the buyback price',
    description: doc`
        Sells \`qty\` of a vault stack to the stall at its buyback price
        (\`importBidFor\`, per unit), credited to the vault wallet. The item
        need not be on today's stall. Answers with the whole vault
        afterwards.

        ${REFUSALS} Refused 409 \`frozen\` for a frozen account; 400
        \`not-eligible\` for an item the Post does not trade; 400
        \`not-in-vault\` when the vault holds fewer than \`qty\`.

        Requires \`Idempotency-Key\`: a retry with the same key and request
        sells nothing twice (and answers with the vault as it is now).
    `,
    headers: idempotencyKeyHeader(),
    body: ImportTradeSchema,
    responses: {
        201: { description: 'Your vault after the sale', body: VaultSchema },
        400: { description: doc`
            Not a valid trade (the body, or a missing or malformed
            \`Idempotency-Key\`: \`idempotency-required\`), \`not-eligible\` or
            \`not-in-vault\`. Nothing written
        `, body: PmdErrorResponse },
        ...signedIn,
        409: { description: '`frozen`. Nothing written', body: PmdErrorResponse },
        ...idempotencyMismatch,
        ...writeThrottled,
        ...marketPaused,
    },
});

// ── parcels ─────────────────────────────────────────────────────────────────

export const pmdListParcels = defineRoute({
    operationId: 'pmdListParcels',
    method: 'get',
    path: '/pmd/parcels',
    tags: TAGS,
    security: session,
    summary: 'Parcels lodged to me and by me',
    description: doc`
        The parcels lodged to the signed-in player (\`inbox\`) and by them
        (\`outbox\`), each newest first and at most 100, in every status. A
        read first expires a small batch of overdue parcels, returning their
        offers to the senders' vaults.
    `,
    responses: {
        200: { description: 'Your inbox and outbox', body: ParcelsSchema },
        ...signedIn,
        ...throttled('market-read'),
    },
});

export const pmdLodgeParcel = defineRoute({
    operationId: 'pmdLodgeParcel',
    method: 'post',
    path: '/pmd/parcels',
    tags: TAGS,
    security: session,
    summary: 'Lodge a parcel — the offer escrows from your Vault',
    description: doc`
        Offers vault goods to another player for an ask, both sides vault
        item stacks, vault Pokémon and vault Poké, with no free text. The
        offer leaves the sender's vault now and is escrowed on the parcel;
        the ask moves only if the recipient accepts. The parcel expires after
        \`MARKET_CONFIG.parcelExpiryDays\` (3) days, returning the offer.

        The Poké in the offer pays a fee (\`parcelPokeFeeFor\`:
        \`MARKET_CONFIG.parcelPokeFeeRate\`, rounded down), taken out of what
        the recipient gets and destroyed; goods travel free. A parcel that
        comes back returns the fee too.

        ${REFUSALS} Refused 409 \`frozen\` for a frozen account; 400
        \`own-listing\` for a parcel to yourself; 404 \`parcel-gone\` when no
        account has \`toUserId\`; 400 \`not-eligible\` when either side names
        an item the Post does not trade, or both sides are empty; 409
        \`cap-reached\` past \`MARKET_CONFIG.parcelsPerDay\` (10) parcels a day
        or \`MARKET_CONFIG.pendingParcelsPerPlayer\` (5) pending at once; 400
        \`not-in-vault\` when your vault does not hold the offer, and 400
        \`insufficient-wallet\` when your wallet holds less than its Poké.

        Requires \`Idempotency-Key\`: a retry with the same key and request
        answers with the first parcel and lodges nothing twice.
    `,
    headers: idempotencyKeyHeader(),
    body: CreateParcelSchema,
    responses: {
        201: { description: 'The `pending` parcel', body: ParcelSchema },
        400: { description: doc`
            Not a valid parcel (the body, or a missing or malformed
            \`Idempotency-Key\`: \`idempotency-required\`), \`own-listing\`,
            \`not-eligible\`, \`not-in-vault\` or \`insufficient-wallet\`.
            Nothing written
        `, body: PmdErrorResponse },
        ...signedIn,
        404: { description: '`parcel-gone`: no account has `toUserId`', body: PmdErrorResponse },
        409: { description: '`frozen`, or `cap-reached` (the daily or pending parcel cap). Nothing written', body: PmdErrorResponse },
        ...idempotencyMismatch,
        ...writeThrottled,
        ...marketPaused,
    },
});

export const pmdAcceptParcel = defineRoute({
    operationId: 'pmdAcceptParcel',
    method: 'post',
    path: '/pmd/parcels/{id}/accept',
    tags: TAGS,
    security: session,
    summary: 'Accept — both sides swap vaults atomically',
    description: doc`
        Recipient only. The ask leaves the recipient's vault and both sides
        land, the offer in the recipient's vault and the ask in the sender's,
        in one transaction: it settles whole or not at all.

        ${REFUSALS} Refused 409 \`frozen\` for a frozen account; 404
        \`parcel-gone\` when no parcel with that id was lodged to you; 409
        \`parcel-gone\` when it is no longer pending or has expired; 400
        \`not-in-vault\` when your vault does not hold the ask, and 400
        \`insufficient-wallet\` when your wallet holds less than its Poké;
        409 \`vault-full\` or \`cap-reached\` when either side's goods would
        pass the receiving vault's item-stack or Pokémon cap.

        Requires \`Idempotency-Key\`: a retry with the same key answers with
        the first outcome and settles nothing twice.
    `,
    params: idParams('The parcel to accept: one lodged to you.'),
    headers: idempotencyKeyHeader(),
    responses: {
        201: { description: 'The parcel, now `accepted`', body: ParcelSchema },
        400: { description: doc`
            \`id\` is not an integer, the \`Idempotency-Key\` is missing or
            malformed (\`idempotency-required\`), \`not-in-vault\` or
            \`insufficient-wallet\`. Nothing written
        `, body: PmdErrorResponse },
        ...signedIn,
        404: { description: '`parcel-gone`: no parcel with this id was lodged to you', body: PmdErrorResponse },
        409: { description: '`parcel-gone` (no longer pending, or expired), `frozen`, `vault-full` or `cap-reached` (a vault cap). Nothing written', body: PmdErrorResponse },
        ...idempotencyMismatch,
        ...writeThrottled,
        ...marketPaused,
    },
});

export const pmdDeclineParcel = defineRoute({
    operationId: 'pmdDeclineParcel',
    method: 'post',
    path: '/pmd/parcels/{id}/decline',
    tags: TAGS,
    security: session,
    summary: 'Decline — the offer returns to the sender',
    description: doc`
        Recipient only. The escrowed offer returns to the sender's vault; the
        ask never moved. A frozen account may decline.

        ${REFUSALS} Refused 404 \`parcel-gone\` when no parcel with that id
        was lodged to you, and 409 \`parcel-gone\` when it is no longer
        pending.

        Requires \`Idempotency-Key\`: a retry with the same key answers with
        the first outcome.
    `,
    params: idParams('The parcel to decline: one lodged to you.'),
    headers: idempotencyKeyHeader(),
    responses: {
        201: { description: 'The parcel, now `declined`', body: ParcelSchema },
        400: { description: '`id` is not an integer, or the `Idempotency-Key` is missing or malformed (`idempotency-required`)', body: PmdErrorResponse },
        ...signedIn,
        404: { description: '`parcel-gone`: no parcel with this id was lodged to you', body: PmdErrorResponse },
        409: { description: '`parcel-gone`: it is no longer pending. Nothing written', body: PmdErrorResponse },
        ...idempotencyMismatch,
        ...writeThrottled,
        ...marketPaused,
    },
});

export const pmdCancelParcel = defineRoute({
    operationId: 'pmdCancelParcel',
    method: 'post',
    path: '/pmd/parcels/{id}/cancel',
    tags: TAGS,
    security: session,
    summary: 'Withdraw a parcel you lodged',
    description: doc`
        Sender only. The escrowed offer returns to your vault. A frozen
        account may cancel.

        ${REFUSALS} Refused 404 \`parcel-gone\` when you lodged no parcel with
        that id, and 409 \`parcel-gone\` when it is no longer pending.

        Requires \`Idempotency-Key\`: a retry with the same key answers with
        the first outcome.
    `,
    params: idParams('The parcel to withdraw: one you lodged.'),
    headers: idempotencyKeyHeader(),
    responses: {
        201: { description: 'The parcel, now `cancelled`', body: ParcelSchema },
        400: { description: '`id` is not an integer, or the `Idempotency-Key` is missing or malformed (`idempotency-required`)', body: PmdErrorResponse },
        ...signedIn,
        404: { description: '`parcel-gone`: you lodged no parcel with this id', body: PmdErrorResponse },
        409: { description: '`parcel-gone`: it is no longer pending. Nothing written', body: PmdErrorResponse },
        ...idempotencyMismatch,
        ...writeThrottled,
        ...marketPaused,
    },
});

export const pmdMarketRoutes = [
    pmdBrowseMarket,
    pmdListMyListings,
    pmdCreateListing,
    pmdBuyListing,
    pmdCancelListing,
    pmdGetMyLedger,
    pmdGetVault,
    pmdWithdrawFromVault,
    pmdAckWithdrawal,
    pmdListUnackedWithdrawals,
    pmdGetImportStock,
    pmdBuyFromImportStall,
    pmdSellToImportStall,
    pmdListParcels,
    pmdLodgeParcel,
    pmdAcceptParcel,
    pmdDeclineParcel,
    pmdCancelParcel,
] as const;
