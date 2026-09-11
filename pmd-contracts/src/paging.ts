import { z } from 'zod';

/**
 * Keyset pagination, shared verbatim by the client and api-time.
 *
 * The owner asked for paged Pokémon pages (2026-09-09), and a register that
 * tops out at a thousand rows per player is the first list that genuinely
 * needs it — but it is not the last. The market, the parcel office and the
 * field-report log in this epic all page the same way, so the shape lives
 * here once and every list route in the epic reuses it.
 *
 * Keyset rather than offset, and this is the whole reason the helper exists:
 * `OFFSET n` is evaluated against the table as it looks *now*, so a row
 * inserted while the player is reading page 1 pushes one row off the end of
 * it and page 2 opens by repeating it. Rows are minted and released while a
 * list is being read, so that is the normal case here, not a race. Anchoring
 * on the last row you actually saw cannot skip or repeat.
 */

/** Ceiling on a page, so one caller cannot ask for the whole register. */
export const PAGE_LIMIT_MAX = 100;
export const PAGE_LIMIT_DEFAULT = 50;

/**
 * `?cursor&limit` on any paged route.
 *
 * The cursor is opaque on purpose — it is a base64 encoding of the sort key,
 * and callers that parse it will break the first time the sort changes. It is
 * only ever echoed back from a previous page's `nextCursor`.
 */
export const PageQuerySchema = z.object({
    cursor: z.string().max(256).optional(),
    limit: z.coerce.number().int().min(1).max(PAGE_LIMIT_MAX).default(PAGE_LIMIT_DEFAULT),
});
export type PageQuery = z.infer<typeof PageQuerySchema>;

/**
 * A page of `item`.
 *
 * `hasMore` is carried alongside `nextCursor` rather than left implicit in
 * `nextCursor !== null`, because the two answer different questions for a UI:
 * whether to render a "next" affordance, and what to send when it is pressed.
 * They agree here, and keeping both means a later change to one (a cursor
 * that survives an empty page, say) does not silently change the other.
 */
export function pageOf<T extends z.ZodType>(item: T) {
    return z.object({
        items: z.array(item),
        nextCursor: z.string().nullable(),
        hasMore: z.boolean(),
    });
}

/** A page of `T`, for callers that want the type without the schema. */
export interface Page<T> {
    items: T[];
    nextCursor: string | null;
    hasMore: boolean;
}
