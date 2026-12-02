import { z } from 'zod';

/**
 * The API's server notice and release, carried as response headers on
 * `POST /pmd/presence/heartbeat` (`pmdSendPresenceHeartbeat`), which every
 * open tab already sends. Purely additive: the heartbeat still answers 204
 * with no body, a client that does not read the headers loses nothing, and
 * a server that does not send them is a server with nothing to announce.
 */

/**
 * Present only while a notice is stored: `formatServerNoticeHeader` of it.
 * A client reads it with `parseServerNoticeHeader`.
 */
export const SERVER_NOTICE_HEADER = 'X-PMD-Notice';

/**
 * The API's build, the same on every replica: a value that differs from the
 * one a tab saw first means a new API is serving it.
 */
export const SERVER_RELEASE_HEADER = 'X-PMD-Release';

/** A notice header's length bound, so it stays well inside any proxy's header limits. */
export const SERVER_NOTICE_HEADER_MAX = 256;

/**
 * An opaque build id the API derives from both of its commit SHAs
 * (singularity's and api-time's). Compare it for equality only.
 */
export const ServerReleaseSchema = z.string().regex(/^[A-Za-z0-9._-]{1,64}$/);
export type ServerRelease = z.infer<typeof ServerReleaseSchema>;

/**
 * What is coming: a `restart` (same build, back in seconds), an `update`
 * (a new build) or `maintenance` (down for a while).
 */
export const ServerNoticeKindSchema = z.enum(['restart', 'update', 'maintenance']);
export type ServerNoticeKind = z.infer<typeof ServerNoticeKindSchema>;

export const ServerNoticeSchema = z.object({
    /** Stable per notice, so a client shows one notice once however many heartbeats carry it. */
    id: z.string().regex(/^[a-z0-9-]{1,40}$/),
    kind: ServerNoticeKindSchema,
    /**
     * When it begins. The length bound (nanosecond precision fits) keeps
     * every valid notice inside `SERVER_NOTICE_HEADER_MAX`.
     */
    startsAt: z.iso.datetime().max(32),
    /** How long it is expected to last, in seconds: at most two hours. */
    seconds: z.int().min(1).max(7200),
    /** The build it leads to: for an `update`, the `X-PMD-Release` a client will see after it. */
    release: ServerReleaseSchema,
});
export type ServerNotice = z.infer<typeof ServerNoticeSchema>;

/** Printable ASCII only: what an HTTP header value may safely carry. */
const PRINTABLE_ASCII = /^[\x20-\x7e]*$/;

/**
 * A notice as its header value: compact JSON in a fixed key order, ASCII
 * only, at most `SERVER_NOTICE_HEADER_MAX` characters. Throws on a notice
 * `ServerNoticeSchema` refuses, so the server never sends one a client
 * would drop.
 */
export function formatServerNoticeHeader(notice: ServerNotice): string {
    const { id, kind, startsAt, seconds, release } = ServerNoticeSchema.parse(notice);
    const value = JSON.stringify({ id, kind, startsAt, seconds, release });
    if (value.length > SERVER_NOTICE_HEADER_MAX || !PRINTABLE_ASCII.test(value)) {
        throw new RangeError(`server notice header would be ${value.length} characters or not ASCII`);
    }
    return value;
}

/**
 * The notice a header value carries, or null for an absent, oversized,
 * non-ASCII, non-JSON or invalid one (an unknown `kind` included). Never
 * throws: a notice is advisory, and a bad one is no notice.
 */
export function parseServerNoticeHeader(value: string | null | undefined): ServerNotice | null {
    if (typeof value !== 'string' || value.length === 0 || value.length > SERVER_NOTICE_HEADER_MAX) return null;
    if (!PRINTABLE_ASCII.test(value)) return null;
    let json: unknown;
    try {
        json = JSON.parse(value);
    } catch {
        return null;
    }
    const parsed = ServerNoticeSchema.safeParse(json);
    return parsed.success ? parsed.data : null;
}
