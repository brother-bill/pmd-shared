import { z } from 'zod';
import { BugReportConnectionSchema } from './bug-report-connection';
import { RUN_LOADOUT_LIMITS } from './run-loadout';

/**
 * `POST /pmd/reports/bug` (#6342): the game's "Report a bug" form. A player,
 * signed in or a guest, sends a few lines of text and a fixed set of
 * diagnostics; api-time files them as a fleet ticket for the operator and
 * answers the ticket's id.
 *
 * The diagnostics are closed words, numbers and bounded strings only, in a
 * strict object: a key this file does not name is a 400, so the client cannot
 * add a field (a save, a token, a user id) by accident. There is no user id
 * field at all: api-time takes the account, if any, from the session.
 *
 * Free text (the report's `text`, each recent error's `message`, and the
 * connection section's round reasons and event details) goes through
 * `scrubReportText`: the client runs it to show the player what will be sent,
 * and api-time runs it again on what arrives, so both see the same redaction.
 */

/**
 * What the player is sending, as the form offers it.
 *
 * - `bug`: something is broken.
 * - `idea`: something could be better.
 * - `question`: the player does not know how something works.
 */
export const BUG_REPORT_KINDS = ['bug', 'idea', 'question'] as const;
export const BugReportKindSchema = z.enum(BUG_REPORT_KINDS);
export type BugReportKind = z.infer<typeof BugReportKindSchema>;

/** Bounds on a report, and on reporting, enforced by api-time. */
export const BUG_REPORT_LIMITS = {
    /** The text's length, in UTF-16 code units; `scrubReportText` truncates to it. */
    textMaxChars: 2000,
    /** Recent errors the diagnostics carry, newest last. */
    recentErrorsMax: 5,
    /** One recent error's `message`, in UTF-16 code units. */
    errorMessageMaxChars: 300,
    /** Reports one account may file in any rolling hour (429 `report-limit` past it). */
    perAccountPerHour: 5,
    /** Reports one account may file in any rolling 24 hours (429 `report-limit` past it). */
    perAccountPerDay: 20,
    /** Reports guests from one IP address may file in any rolling 24 hours (429 `report-limit` past it). */
    perGuestIpPerDay: 3,
    /** Reports all guests together may file in any rolling 24 hours (429 `report-limit` past it). */
    guestsPerDay: 100,
} as const;

/** An instant, as `Date.prototype.toISOString` writes it (UTC, `Z`). */
const InstantSchema = z.iso.datetime().max(32);

/** A count shown in the game: an integer from 0 to 999. */
const SmallCountSchema = z.int().min(0).max(999);

const BugReportBuildSchema = z.strictObject({
    /** The client's release, as the game shows it. */
    version: z.string().max(64),
    /** The commit it was built from; null for a build that does not know. */
    revision: z.string().max(64).nullable(),
});

const BugReportScreenSchema = z.strictObject({
    /** The scene the player was in (`town`, `dungeon`, `menu`…). */
    scene: z.string().max(64),
    /** Where in it: the client's own short location key. */
    location: z.string().max(32),
});

const BugReportRunSchema = z.strictObject({
    dungeonId: z.string().max(64),
    /**
     * The floor the run is on. The Pit has no last floor, so the bound is a
     * suspended run's (`RUN_LOADOUT_LIMITS.maxFloor`), as is the connection
     * section's. Raising it is a deploy order: api-time refuses the whole
     * report over a floor past the bound it was built with, so api-time
     * deploys before a client that sends a deeper one.
     */
    floor: z.int().min(0).max(RUN_LOADOUT_LIMITS.maxFloor),
    /** The client's id for this dungeon run, to match the report to its log lines. */
    runId: z.string().max(64),
    itemsCarried: SmallCountSchema,
    /** Whether the run is a party (P2P) run. */
    inParty: z.boolean(),
});

const BugReportSyncSchema = z.strictObject({
    signedIn: z.boolean(),
    /** The last cloud save upload that succeeded; null for none. */
    lastUploadAt: InstantSchema.nullable(),
    /** Whether the local save holds changes the cloud save does not. */
    pendingLocalChanges: z.boolean(),
});

const BugReportErrorSchema = z.strictObject({
    at: InstantSchema,
    /** Where it was caught: the client's own short key (`save-sync`, `world`…). */
    where: z.string().max(64),
    /** The error's message, scrubbed (`scrubReportText`) before it is sent. */
    message: z.string().max(BUG_REPORT_LIMITS.errorMessageMaxChars),
});

const BugReportDeviceSchema = z.strictObject({
    /** The browser's family and major version (`Firefox 133`). */
    browser: z.string().max(48),
    /** The operating system's family (`Windows`, `Android 15`). */
    os: z.string().max(48),
    formFactor: z.enum(['desktop', 'phone', 'tablet']),
    touch: z.boolean(),
    /** The viewport, in CSS pixels. */
    viewport: z.strictObject({
        w: z.int().min(0).max(65_535),
        h: z.int().min(0).max(65_535),
    }),
    /** `devicePixelRatio`. */
    dpr: z.number().positive().max(16),
    /** The game's language (`en`, `pt-BR`). */
    language: z.string().max(16),
});

/** What the player could see of the chat; a player alone has it too, so it is not in the connection section. */
const BugReportChatSchema = z.strictObject({
    /** Whether the game has given the player the chat yet. */
    unlocked: z.boolean(),
    /** The player's setting for the chat and the dungeon log, one switch for both. */
    ui: z.enum(['show', 'hide']),
});

/**
 * What the client knows about the moment the player opened the form. Every
 * level is strict: an unknown key anywhere is a 400. No field names the
 * player; api-time takes the account from the session.
 */
export const BugReportDiagnosticsSchema = z.strictObject({
    build: BugReportBuildSchema,
    screen: BugReportScreenSchema,
    /** The dungeon run in progress; null outside one. */
    run: BugReportRunSchema.nullable(),
    sync: BugReportSyncSchema,
    /** The most recent errors the client caught, at most `recentErrorsMax`. */
    errors: z.array(BugReportErrorSchema).max(BUG_REPORT_LIMITS.recentErrorsMax),
    device: BugReportDeviceSchema,
    /**
     * The player's multiplayer links (`BugReportConnectionSchema`, #6942).
     * Optional, so a client from before it still sends a valid report; null
     * when the client has nothing to say about them.
     */
    connection: BugReportConnectionSchema.nullable().optional(),
    /**
     * The chat facts. Optional, so a client from before them still sends a
     * valid report. Sending them is a deploy order: an api-time built before
     * this key refuses the whole report over it, so api-time deploys first.
     */
    chat: BugReportChatSchema.optional(),
});
export type BugReportDiagnostics = z.infer<typeof BugReportDiagnosticsSchema>;

/**
 * The body: the kind, the player's text (optional; a text of only whitespace
 * is none, as api-time trims it) and the diagnostics.
 */
export const BugReportRequestSchema = z.strictObject({
    kind: BugReportKindSchema,
    text: z.string().max(BUG_REPORT_LIMITS.textMaxChars).optional(),
    diagnostics: BugReportDiagnosticsSchema,
});
export type BugReportRequest = z.infer<typeof BugReportRequestSchema>;

/** The answer: the fleet ticket the report was filed as. */
export const BugReportResponseSchema = z.object({
    ticketId: z.int().min(1),
});
export type BugReportResponse = z.infer<typeof BugReportResponseSchema>;

/** The refusals a report gets, each the error's `message`. */
export const BUG_REPORT_ERROR_CODES = {
    /** 429: the account, the guest's IP address or all guests together are past `BUG_REPORT_LIMITS`. */
    reportLimit: 'report-limit',
    /** 503: this server files no tickets (no fleet to file them with). */
    reportsClosed: 'reports-closed',
} as const;

// ── scrubReportText ─────────────────────────────────────────────────────────

/** What a redaction leaves in place of what it took out. */
const REDACTED = {
    email: '[email]',
    token: '[token]',
    cookie: '[cookie]',
    run: '[redacted]',
} as const;

/** A URL's scheme and authority: `https://` and the host, a `user:pass@` dropped. */
const URL_USERINFO = /\b([a-z][a-z0-9+.-]*:\/\/)[^\s/?#@]+@/gi;
/** A URL with a scheme: its query string and fragment, to the next whitespace. */
const URL_QUERY_OR_FRAGMENT = /\b([a-z][a-z0-9+.-]*:\/\/[^\s?#]*)[?#]\S*/gi;
/** A query string without a scheme (`/save?token=…`): a `?` then a `name=`, to the next whitespace. */
const BARE_QUERY = /(\S)\?[^\s?=]*=\S*/g;
const EMAIL = /[\w.%+-]+@[a-z0-9-]+(?:\.[a-z0-9-]+)*\.[a-z]{2,}/gi;
/** A JWT: three base64url segments, the header starting `{"` (`eyJ`). The signature may be empty (`alg: none`). */
const JWT = /\beyJ[\w-]*\.[\w-]+\.[\w-]*/g;
const BEARER = /\bBearer\s+[\w.~+/=-]+/gi;
/** A run of cookie pairs: `name=value;`, then any more pairs, the last one's `;` optional. */
const COOKIE_PAIRS = /[\w.-]+=[^\s;]*;(?:\s*[\w.-]+=[^\s;]*;?)*/g;
const HEX_RUN = /\b[0-9a-f]{24,}\b/gi;
/** A base64 or base64url run; redacted only when it holds an upper and a lower case letter and a digit, as random bytes do. */
const BASE64_RUN = /[A-Za-z0-9+/_-]{24,}={0,2}/g;

const looksRandom = (run: string): boolean => /[A-Z]/.test(run) && /[a-z]/.test(run) && /[0-9]/.test(run);

/**
 * `s` with what could identify a player or let someone act as them taken
 * out, then cut to `maxChars` (by default the report text's,
 * `BUG_REPORT_LIMITS.textMaxChars`). The one redaction both the client's
 * preview and api-time apply, so the player sees what is filed. Pure: no
 * DOM, no locale, the same answer everywhere.
 *
 * In this order:
 * - a URL's `user:pass@`, and its query string and fragment, are dropped
 *   (`https://x.dev/save?token=1#a` is `https://x.dev/save`), as is a query
 *   string with no scheme in front of it (`/save?token=1` is `/save`);
 * - an email address is `[email]`;
 * - a JWT-shaped string is `[token]`, and `Bearer <anything>` is
 *   `Bearer [token]`;
 * - a run of cookie pairs (`sid=abc; theme=dark`), which starts with a
 *   `name=value;`, is `[cookie]`;
 * - a run of 24 or more hex digits, or of 24 or more base64 characters
 *   holding both cases of letter and a digit, is `[redacted]`.
 *
 * The cut never splits a surrogate pair.
 */
export function scrubReportText(s: string, maxChars: number = BUG_REPORT_LIMITS.textMaxChars): string {
    const scrubbed = s
        .replace(URL_USERINFO, '$1')
        .replace(URL_QUERY_OR_FRAGMENT, '$1')
        .replace(BARE_QUERY, '$1')
        .replace(EMAIL, REDACTED.email)
        .replace(JWT, REDACTED.token)
        .replace(BEARER, `Bearer ${REDACTED.token}`)
        .replace(COOKIE_PAIRS, REDACTED.cookie)
        .replace(HEX_RUN, REDACTED.run)
        .replace(BASE64_RUN, run => (looksRandom(run) ? REDACTED.run : run));
    if (scrubbed.length <= maxChars) return scrubbed;
    const cut = scrubbed.slice(0, Math.max(0, maxChars));
    const last = cut.charCodeAt(cut.length - 1);
    return last >= 0xd800 && last <= 0xdbff ? cut.slice(0, -1) : cut;
}
