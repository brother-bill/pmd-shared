/**
 * Sudowoodo Wares (api-time, #4598): `GET /pmd/wares`, the day's stock, and
 * `POST /pmd/wares/check`, whether a purchase matches it.
 *
 * Both are public and write nothing: the stock is the same for every player
 * (`waresStockForDayKey`, pmd-contracts), and the check only compares a
 * request with it. The purchase itself is the client's, against its local
 * save; the check is what holds it to a list the server offered.
 */
import { defineRoute, doc } from '@singularity/http-contract';
import {
    WaresPurchaseCheckRequestSchema,
    WaresPurchaseCheckResponseSchema,
    WaresStockResponseSchema,
} from '../../core';
import { PmdErrorResponse, throttled } from '../pmd-common/schemas';

const TAGS = ['PmdWares'] as const;

export const pmdGetWaresStock = defineRoute({
    operationId: 'pmdGetWaresStock',
    method: 'get',
    path: '/pmd/wares',
    tags: TAGS,
    security: [],
    summary: 'The live game day\'s Wares stock, on the server\'s clock',
    description: doc`
        Sudowoodo Wares' stock for the live game day: furniture rolled from
        the Wares catalogue, the day's Wardrobe pieces and recipe scrolls,
        and, inside a seasonal window, every ware of that season
        (\`seasonal: true\`). The same for every player; what a player
        already owns is for the client to hide. Prices are list prices,
        before any Haggler discount.

        \`nextRotationAt\` is the next game-day rollover (02:00
        America/New_York), when the stock changes; \`serverTime\` lets the
        client measure its own skew. Public: guests play. Under the
        \`clock-read\` throttle, keyed by account for a signed-in caller and
        by IP for a guest.
    `,
    responses: {
        200: { description: 'The day\'s stock', body: WaresStockResponseSchema },
        ...throttled('clock-read'),
    },
});

export const pmdCheckWaresPurchase = defineRoute({
    operationId: 'pmdCheckWaresPurchase',
    method: 'post',
    path: '/pmd/wares/check',
    tags: TAGS,
    security: [],
    summary: 'Check a Wares purchase against the live game day\'s stock',
    description: doc`
        Whether a purchase matches what is for sale on the live game day:
        the counter's stock (\`GET /pmd/wares\`, \`waresPurchaseVerdict\`), or
        a piece, wall or floor of the walk-in shop's furnished rooms, which
        the client works out from the same table as the server. Checked in
        this order: the day, the item, the list price (before any Haggler
        discount), the quantity. Writes and
        counts nothing, so it takes no \`Idempotency-Key\` and a replay is
        harmless. A refusal is a plain one whose \`message\` is the code
        (\`WARES_ERROR_CODES\`). Public: guests play. Under the
        \`clock-read\` throttle.
    `,
    body: WaresPurchaseCheckRequestSchema,
    responses: {
        200: { description: 'The purchase is in the day\'s stock at that price and quantity', body: WaresPurchaseCheckResponseSchema },
        400: { description: doc`
            \`not-in-stock\`: the item is not for sale that day, at the
            counter or in a room of the shop;
            \`over-stock\`: \`qty\` is above the row's quantity; or the body is
            not a valid check
        `, body: PmdErrorResponse },
        409: { description: doc`
            \`stale-day\`: \`dayKey\` is not the live game day, so the stock
            has rotated; \`price-mismatch\`: \`buyPrice\` is not the row's list
            price. Refetch \`GET /pmd/wares\`
        `, body: PmdErrorResponse },
        ...throttled('clock-read'),
    },
});

export const pmdWaresRoutes = [pmdGetWaresStock, pmdCheckWaresPurchase] as const;
