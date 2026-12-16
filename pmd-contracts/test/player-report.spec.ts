import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import {
    PLAYER_REPORT_ERROR_CODES,
    PLAYER_REPORT_LIMITS,
    PLAYER_REPORT_REASONS,
    PlayerReportRequestSchema,
    WORLD_CARD_TOKEN_MAX_CHARS,
    pmdHome,
    pmdRoutes,
} from '../src';

/** Reporting a player from their card (#5820): the body api-time's `POST /pmd/players/report` takes. */

const TOKEN = 'header.claims.signature';

async function runTests(): Promise<void> {
    await describe('the report body', async () => {
        await it('takes a card token or a user id and a reason, with an optional note', () => {
            for (const reason of PLAYER_REPORT_REASONS) {
                const body = { token: TOKEN, reason };
                assert.deepEqual(PlayerReportRequestSchema.parse(body), body);
                const byId = { userId: 42, reason };
                assert.deepEqual(PlayerReportRequestSchema.parse(byId), byId);
            }
            const noted = { token: TOKEN, reason: 'other', note: 'kept following me around town' };
            assert.deepEqual(PlayerReportRequestSchema.parse(noted), noted);
            assert.deepEqual(PLAYER_REPORT_REASONS, ['chat', 'name', 'harassment', 'cheating', 'guild', 'story', 'other']);
        });

        await it('refuses an unknown reason, a missing or doubled target, a bad user id and an over-long note or token', () => {
            assert.equal(PlayerReportRequestSchema.safeParse({ token: TOKEN, reason: 'rude' }).success, false);
            assert.equal(PlayerReportRequestSchema.safeParse({ reason: 'chat' }).success, false);
            assert.equal(PlayerReportRequestSchema.safeParse({ token: TOKEN, userId: 42, reason: 'chat' }).success, false);
            for (const userId of [0, -1, 1.5, 2_147_483_648, '42']) {
                assert.equal(PlayerReportRequestSchema.safeParse({ userId, reason: 'chat' }).success, false, String(userId));
            }
            assert.equal(PlayerReportRequestSchema.safeParse({ userId: 2_147_483_647, reason: 'chat' }).success, true);
            assert.equal(PlayerReportRequestSchema.safeParse({ token: '', reason: 'chat' }).success, false);
            const longToken = 'x'.repeat(WORLD_CARD_TOKEN_MAX_CHARS + 1);
            assert.equal(PlayerReportRequestSchema.safeParse({ token: longToken, reason: 'chat' }).success, false);
            const atMax = 'n'.repeat(PLAYER_REPORT_LIMITS.noteMaxChars);
            assert.equal(PlayerReportRequestSchema.safeParse({ token: TOKEN, reason: 'chat', note: atMax }).success, true);
            const over = `${atMax}n`;
            assert.equal(PlayerReportRequestSchema.safeParse({ token: TOKEN, reason: 'chat', note: over }).success, false);
        });

        await it('names its refusals', () => {
            assert.deepEqual(Object.values(PLAYER_REPORT_ERROR_CODES), ['player-gone', 'self-report', 'already-reported', 'report-limit']);
        });
    });

    await describe('the route', async () => {
        await it('is a signed-in POST listed among the PMD routes, answering 204', () => {
            const route = pmdHome.pmdReportPlayer;
            assert.equal(route.method, 'post');
            assert.equal(route.path, '/pmd/players/report');
            assert.equal(route.body, PlayerReportRequestSchema);
            assert.ok(pmdRoutes.includes(route));
            assert.deepEqual(Object.keys(route.responses).sort(), ['204', '400', '401', '404', '409', '429']);
        });
    });
}

runTests().catch((error: unknown) => {
    console.error(error);
    process.exitCode = 1;
});
