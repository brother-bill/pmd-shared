import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import {
    BUG_REPORT_ERROR_CODES,
    BUG_REPORT_KINDS,
    BUG_REPORT_LIMITS,
    BugReportDiagnosticsSchema,
    BugReportRequestSchema,
    BugReportResponseSchema,
    pmdRoutes,
    pmdSchemas,
    scrubReportText,
} from '../src';
import type { BugReportDiagnostics } from '../src';

/** The in-game bug report (#6342): the body api-time's `POST /pmd/reports/bug` takes, and the shared redaction. */

const DIAGNOSTICS: BugReportDiagnostics = {
    build: { version: '1.42.0', revision: '54ac3ea' },
    screen: { scene: 'dungeon', location: 'floor' },
    run: { dungeonId: 'tiny-woods', floor: 3, runId: 'run-1', itemsCarried: 12, inParty: false },
    sync: { signedIn: true, lastUploadAt: '2026-12-11T09:30:00.000Z', pendingLocalChanges: false },
    errors: [{ at: '2026-12-11T09:31:00.000Z', where: 'save-sync', message: 'upload failed' }],
    device: {
        browser: 'Firefox 133',
        os: 'Windows',
        formFactor: 'desktop',
        touch: false,
        viewport: { w: 1920, h: 1080 },
        dpr: 1.25,
        language: 'en',
    },
};

const ok = (body: unknown): boolean => BugReportRequestSchema.safeParse(body).success;

async function runTests(): Promise<void> {
    await describe('the bug report body', async () => {
        await it('takes each kind, with or without text, outside a run or in one', () => {
            for (const kind of BUG_REPORT_KINDS) {
                const body = { kind, text: 'the menu froze', diagnostics: DIAGNOSTICS };
                assert.deepEqual(BugReportRequestSchema.parse(body), body);
                assert.equal(ok({ kind, diagnostics: DIAGNOSTICS }), true);
            }
            assert.equal(ok({ kind: 'bug', diagnostics: { ...DIAGNOSTICS, run: null, errors: [] } }), true);
            assert.equal(ok({ kind: 'bug', diagnostics: { ...DIAGNOSTICS, build: { version: 'dev', revision: null } } }), true);
            assert.deepEqual(BUG_REPORT_KINDS, ['bug', 'idea', 'question']);
            assert.equal(ok({ kind: 'complaint', diagnostics: DIAGNOSTICS }), false);
        });

        await it('refuses an extra key at every level, and a user id anywhere', () => {
            assert.equal(ok({ kind: 'bug', diagnostics: DIAGNOSTICS, extra: 1 }), false);
            assert.equal(ok({ kind: 'bug', diagnostics: DIAGNOSTICS, userId: 7 }), false);
            assert.equal(BugReportDiagnosticsSchema.safeParse({ ...DIAGNOSTICS, userId: 7 }).success, false);
            assert.equal(BugReportDiagnosticsSchema.safeParse({ ...DIAGNOSTICS, save: {} }).success, false);
            assert.equal(BugReportDiagnosticsSchema.safeParse({ ...DIAGNOSTICS, sync: { ...DIAGNOSTICS.sync, userId: 7 } }).success, false);
            assert.equal(BugReportDiagnosticsSchema.safeParse({ ...DIAGNOSTICS, device: { ...DIAGNOSTICS.device, userAgent: 'x' } }).success, false);
            const viewport = { ...DIAGNOSTICS.device.viewport, x: 0 };
            assert.equal(BugReportDiagnosticsSchema.safeParse({ ...DIAGNOSTICS, device: { ...DIAGNOSTICS.device, viewport } }).success, false);
            const error = { ...DIAGNOSTICS.errors[0], stack: 'at x' };
            assert.equal(BugReportDiagnosticsSchema.safeParse({ ...DIAGNOSTICS, errors: [error] }).success, false);
        });

        await it('bounds the text, the errors and each error\'s message', () => {
            const atMax = 't'.repeat(BUG_REPORT_LIMITS.textMaxChars);
            assert.equal(ok({ kind: 'bug', text: atMax, diagnostics: DIAGNOSTICS }), true);
            assert.equal(ok({ kind: 'bug', text: `${atMax}t`, diagnostics: DIAGNOSTICS }), false);
            const error = { at: '2026-12-11T09:31:00.000Z', where: 'world', message: 'm' };
            const errors = (count: number) => ({ ...DIAGNOSTICS, errors: Array.from({ length: count }, () => error) });
            assert.equal(BUG_REPORT_LIMITS.recentErrorsMax, 5);
            assert.equal(BugReportDiagnosticsSchema.safeParse(errors(5)).success, true);
            assert.equal(BugReportDiagnosticsSchema.safeParse(errors(6)).success, false);
            const message = 'm'.repeat(BUG_REPORT_LIMITS.errorMessageMaxChars);
            assert.equal(BugReportDiagnosticsSchema.safeParse({ ...DIAGNOSTICS, errors: [{ ...error, message }] }).success, true);
            assert.equal(BugReportDiagnosticsSchema.safeParse({ ...DIAGNOSTICS, errors: [{ ...error, message: `${message}m` }] }).success, false);
        });

        await it('refuses a form factor, a count or an instant it does not know', () => {
            const device = (patch: object) => ({ ...DIAGNOSTICS, device: { ...DIAGNOSTICS.device, ...patch } });
            assert.equal(BugReportDiagnosticsSchema.safeParse(device({ formFactor: 'watch' })).success, false);
            assert.equal(BugReportDiagnosticsSchema.safeParse(device({ viewport: { w: 1.5, h: 1 } })).success, false);
            const run = (patch: object) => ({ ...DIAGNOSTICS, run: { ...DIAGNOSTICS.run, ...patch } });
            assert.equal(BugReportDiagnosticsSchema.safeParse(run({ floor: 100_000 })).success, true);
            assert.equal(BugReportDiagnosticsSchema.safeParse(run({ floor: 100_001 })).success, false);
            assert.equal(BugReportDiagnosticsSchema.safeParse(run({ itemsCarried: 1000 })).success, false);
            assert.equal(BugReportDiagnosticsSchema.safeParse(run({ itemsCarried: -1 })).success, false);
            const sync = { ...DIAGNOSTICS.sync, lastUploadAt: 'yesterday' };
            assert.equal(BugReportDiagnosticsSchema.safeParse({ ...DIAGNOSTICS, sync }).success, false);
        });

        await it('takes the chat facts when there are any, and a report without them', () => {
            const chat = (value: unknown): boolean => BugReportDiagnosticsSchema.safeParse({ ...DIAGNOSTICS, chat: value }).success;
            for (const unlocked of [true, false]) {
                for (const ui of ['show', 'hide'] as const) {
                    const diagnostics: BugReportDiagnostics = { ...DIAGNOSTICS, chat: { unlocked, ui } };
                    assert.deepEqual(BugReportDiagnosticsSchema.parse(diagnostics), diagnostics);
                }
            }
            assert.equal('chat' in BugReportDiagnosticsSchema.parse(DIAGNOSTICS), false);
            // Beside the connection section, not in it: a player alone has none.
            assert.equal(BugReportDiagnosticsSchema.safeParse({ ...DIAGNOSTICS, connection: null, chat: { unlocked: false, ui: 'show' } }).success, true);

            assert.equal(chat(null), false);
            assert.equal(chat({}), false);
            assert.equal(chat({ unlocked: true }), false);
            assert.equal(chat({ ui: 'show' }), false);
            assert.equal(chat({ unlocked: 'yes', ui: 'show' }), false);
            assert.equal(chat({ unlocked: true, ui: 'fade' }), false);
            assert.equal(chat({ unlocked: true, ui: 'show', lastMessage: 'hi' }), false);
        });

        await it('answers the ticket id, and names its refusals', () => {
            assert.deepEqual(BugReportResponseSchema.parse({ ticketId: 6342 }), { ticketId: 6342 });
            assert.equal(BugReportResponseSchema.safeParse({ ticketId: 0 }).success, false);
            assert.deepEqual(BUG_REPORT_ERROR_CODES, { reportLimit: 'report-limit', reportsClosed: 'reports-closed' });
        });

        await it('are components of the PMD document', () => {
            assert.equal(pmdSchemas.PmdBugReportRequest, BugReportRequestSchema);
            assert.equal(pmdSchemas.PmdBugReportDiagnostics, BugReportDiagnosticsSchema);
            assert.equal(pmdSchemas.PmdBugReportResponse, BugReportResponseSchema);
            assert.ok(pmdRoutes.some(route => route.operationId === 'pmdFileBugReport'));
        });
    });

    await describe('scrubReportText', async () => {
        await it('drops a URL\'s query string and fragment, and its credentials', () => {
            assert.equal(
                scrubReportText('stuck at https://pmd-online.com/play?token=abc123&x=1#state after load'),
                'stuck at https://pmd-online.com/play after load',
            );
            assert.equal(scrubReportText('GET /pmd/save?token=abc failed'), 'GET /pmd/save failed');
            assert.equal(scrubReportText('see https://me:secret@example.com/x'), 'see https://example.com/x');
        });

        await it('takes out an email address', () => {
            assert.equal(scrubReportText('mail me at trainer.one+pmd@example.co.uk please'), 'mail me at [email] please');
        });

        await it('takes out a JWT and a bearer token', () => {
            const jwt = 'eyJhbGciOiJIUzI1NiJ9.eyJzdWIiOiI0MiJ9.dBjftJeZ4CVP-mB92K27uhbUJU1p1r_wW1gFWFOEjXk';
            assert.equal(scrubReportText(`my token ${jwt} expired`), 'my token [token] expired');
            assert.equal(scrubReportText('Authorization: Bearer abc.def-ghi'), 'Authorization: Bearer [token]');
        });

        await it('takes out a run of cookie pairs', () => {
            assert.equal(scrubReportText('cookie was accessToken=xyz; theme=dark and then it broke'), 'cookie was [cookie] and then it broke');
            assert.equal(scrubReportText('sid=1;'), '[cookie]');
        });

        await it('takes out long hex and random-looking base64 runs, not long words or ids', () => {
            assert.equal(scrubReportText('key 0123456789abcdef0123456789abcdef end'), 'key [redacted] end');
            assert.equal(scrubReportText('blob q8Zr4XkP2mL9vT7nB3cW5yH1 end'), 'blob [redacted] end');
            const plain = 'the mystery-dungeon-of-the-tiny-woods floor is antidisestablishmentarianism';
            assert.equal(scrubReportText(plain), plain);
        });

        await it('leaves plain text as it was', () => {
            const plain = 'When I open the bag on floor 3, the game freezes? Then I lose 2 Oran Berries. Is that expected!';
            assert.equal(scrubReportText(plain), plain);
            assert.equal(scrubReportText(''), '');
        });

        await it('cuts to the limit after redacting, never splitting a surrogate pair', () => {
            assert.equal(scrubReportText('x'.repeat(BUG_REPORT_LIMITS.textMaxChars + 10)).length, BUG_REPORT_LIMITS.textMaxChars);
            assert.equal(scrubReportText('abcdef', 3), 'abc');
            assert.equal(scrubReportText('ab😀', 3), 'ab');
            assert.equal(scrubReportText('a@b.co hello', 8), '[email] ');
        });
    });
}

runTests().catch((error: unknown) => {
    console.error(error);
    process.exitCode = 1;
});
