/**
 * The in-game bug report (api-time, #6342): a player, signed in or a guest,
 * files a report that api-time turns into a fleet ticket.
 */
import { defineRoute, doc } from '@singularity/http-contract';
import { BUG_REPORT_CONNECTION_LIMITS, BUG_REPORT_LIMITS, BugReportRequestSchema, BugReportResponseSchema } from '../../core';
import { PmdErrorResponse, optionalSession } from '../pmd-common/schemas';

export const pmdFileBugReport = defineRoute({
    operationId: 'pmdFileBugReport',
    method: 'post',
    path: '/pmd/reports/bug',
    tags: ['PmdReports'],
    security: optionalSession,
    summary: 'Report a bug, an idea or a question, filed as a ticket for the operator',
    description: doc`
        The game's "Report a bug" form (#6342). A guest may report; with a
        session the report is filed under the signed-in account, which
        api-time takes from the session, never from the body. \`kind\` is
        one of \`BUG_REPORT_KINDS\`; \`text\` is optional, at most
        ${String(BUG_REPORT_LIMITS.textMaxChars)} characters (blank is none);
        \`diagnostics\` is \`BugReportDiagnosticsSchema\`, a strict object of
        closed words, numbers and bounded strings, with at most
        ${String(BUG_REPORT_LIMITS.recentErrorsMax)} recent errors of at most
        ${String(BUG_REPORT_LIMITS.errorMessageMaxChars)} characters each. An unknown key
        anywhere in the body is a 400.

        \`diagnostics.connection\` (#6942) is optional, so a client from
        before it still reports: \`BugReportConnectionSchema\`, the player's
        multiplayer links, anonymised. The party's report tag, size and
        place; each link's round trip, ICE route and relay protocol; the
        connectivity line, intent delivery, the turn clock, link health and
        Zosma's state; at most ${String(BUG_REPORT_CONNECTION_LIMITS.attemptsMax)} join
        attempts; the event log's counts; the floor's round state (null off a
        floor); and the newest ${String(BUG_REPORT_CONNECTION_LIMITS.recentEventsMax)} event-log
        entries. Closed words, numbers, times and bounded strings, every
        list capped, every level strict, and a peer named only by its
        event-log alias (\`P1\`, \`me\`, \`relay\`), never an id, a name or an
        address.

        \`diagnostics.chat\` is optional too: whether the player has the chat
        yet (\`unlocked\`), and whether their settings show or hide the chat
        and the dungeon log (\`ui\`).

        Only the ticket is stored: its text, which is the player's \`text\`
        through \`scrubReportText\` (URL query strings and fragments, email
        addresses, tokens, cookie pairs and long hex or base64 runs taken
        out), and its attachments, the diagnostics, each error message
        scrubbed the same way. A guest's IP address only counts their reports
        and is not stored with the ticket.

        Limits, each a 429 \`report-limit\` past it: an account files at
        most ${String(BUG_REPORT_LIMITS.perAccountPerHour)} reports in any rolling hour and
        ${String(BUG_REPORT_LIMITS.perAccountPerDay)} in any rolling 24 hours; guests file at most
        ${String(BUG_REPORT_LIMITS.perGuestIpPerDay)} per IP address and
        ${String(BUG_REPORT_LIMITS.guestsPerDay)} all together in any rolling 24 hours.
        Throttled on top, \`bug-report\`. A server that files no tickets
        refuses every report 503 \`reports-closed\`.
    `,
    body: BugReportRequestSchema,
    responses: {
        201: { description: 'Filed; the ticket\'s id', body: BugReportResponseSchema },
        400: { description: 'Not a valid body: an unknown key, an over-long text or list, a word or alias it does not know', body: PmdErrorResponse },
        429: { description: '`report-limit` (an account\'s, a guest IP\'s or all guests\' cap), or over the `bug-report` rate limit; retry later', body: PmdErrorResponse },
        503: { description: '`reports-closed`: this server files no tickets', body: PmdErrorResponse },
    },
});

export const pmdReportsRoutes = [pmdFileBugReport] as const;
