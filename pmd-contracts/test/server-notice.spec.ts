import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import {
    SERVER_NOTICE_HEADER,
    SERVER_NOTICE_HEADER_MAX,
    SERVER_RELEASE_HEADER,
    ServerNoticeKindSchema,
    ServerNoticeSchema,
    ServerReleaseSchema,
    formatServerNoticeHeader,
    parseServerNoticeHeader,
    pmdPopulation,
    type ServerNotice,
} from '../src';

/**
 * The server notice and release headers on the presence heartbeat's 204:
 * what the server formats a client parses back unchanged, and anything a
 * client cannot trust (too long, not ASCII, not JSON, not a notice) is no
 * notice at all rather than an exception.
 */
const NOTICE: ServerNotice = {
    id: 'deploy-2026-12-02',
    kind: 'update',
    startsAt: '2026-12-02T18:00:00.000Z',
    seconds: 90,
    release: 'a1b2c3d4e5f6.0f9e8d7c6b5a',
};

/** The longest notice the schema takes: every field at its bound. */
const LONGEST: ServerNotice = {
    id: 'a'.repeat(40),
    kind: 'maintenance',
    startsAt: '2026-12-02T18:00:00.123456789Z',
    seconds: 7200,
    release: 'r'.repeat(64),
};

async function runTests(): Promise<void> {
    await describe('the header names', async () => {
        await it('are X-PMD-Notice and X-PMD-Release', () => {
            assert.equal(SERVER_NOTICE_HEADER, 'X-PMD-Notice');
            assert.equal(SERVER_RELEASE_HEADER, 'X-PMD-Release');
        });

        await it('are optional response headers on the heartbeat 204, which keeps no body', () => {
            const ok = pmdPopulation.pmdSendPresenceHeartbeat.responses[204];
            assert.equal('body' in ok, false);
            const headers = ok.headers;
            assert.ok(headers);
            assert.deepEqual(headers.parse({}), {});
            assert.deepEqual(Object.keys(headers.shape).sort(), [SERVER_NOTICE_HEADER, SERVER_RELEASE_HEADER].sort());
            assert.equal(headers.safeParse({ [SERVER_RELEASE_HEADER]: 'not a release!' }).success, false);
        });
    });

    await describe('formatServerNoticeHeader / parseServerNoticeHeader', async () => {
        await it('round-trips a notice', () => {
            const value = formatServerNoticeHeader(NOTICE);
            assert.deepEqual(parseServerNoticeHeader(value), NOTICE);
        });

        await it('writes compact JSON in a fixed key order, extra keys dropped', () => {
            const shuffled = { release: NOTICE.release, seconds: 90, extra: 'x', startsAt: NOTICE.startsAt, kind: 'update', id: NOTICE.id };
            assert.equal(
                formatServerNoticeHeader(shuffled as ServerNotice),
                '{"id":"deploy-2026-12-02","kind":"update","startsAt":"2026-12-02T18:00:00.000Z","seconds":90,"release":"a1b2c3d4e5f6.0f9e8d7c6b5a"}',
            );
        });

        await it('keeps the longest valid notice inside the bound, in printable ASCII', () => {
            const value = formatServerNoticeHeader(LONGEST);
            assert.ok(value.length <= SERVER_NOTICE_HEADER_MAX, `${value.length} characters`);
            assert.match(value, /^[\x20-\x7e]+$/);
            assert.deepEqual(parseServerNoticeHeader(value), LONGEST);
        });

        await it('refuses to format a notice the schema refuses', () => {
            assert.throws(() => formatServerNoticeHeader({ ...NOTICE, seconds: 0 }));
            assert.throws(() => formatServerNoticeHeader({ ...NOTICE, id: 'Ünïcode' }));
        });

        await it('reads an absent header as no notice', () => {
            assert.equal(parseServerNoticeHeader(null), null);
            assert.equal(parseServerNoticeHeader(undefined), null);
            assert.equal(parseServerNoticeHeader(''), null);
        });

        await it('reads an oversized header as no notice, even valid JSON of a valid notice', () => {
            const padded = formatServerNoticeHeader(NOTICE).replace('{', `{${' '.repeat(SERVER_NOTICE_HEADER_MAX)}`);
            assert.ok(ServerNoticeSchema.safeParse(JSON.parse(padded)).success);
            assert.equal(parseServerNoticeHeader(padded), null);
        });

        await it('reads a non-ASCII header as no notice', () => {
            assert.equal(parseServerNoticeHeader(formatServerNoticeHeader(NOTICE).replace('deploy', 'déploy')), null);
            assert.equal(parseServerNoticeHeader(`${formatServerNoticeHeader(NOTICE)}\n`), null);
        });

        await it('reads bad JSON as no notice', () => {
            for (const value of ['{', 'not json', '{"id":"x",}', formatServerNoticeHeader(NOTICE).slice(0, -1)]) {
                assert.equal(parseServerNoticeHeader(value), null, value);
            }
        });

        await it('reads JSON that is not a notice as no notice', () => {
            for (const value of ['null', '42', '"update"', '[]', '{}']) {
                assert.equal(parseServerNoticeHeader(value), null, value);
            }
        });

        await it('reads an unknown kind as no notice', () => {
            assert.equal(parseServerNoticeHeader(JSON.stringify({ ...NOTICE, kind: 'outage' })), null);
        });

        await it('reads each out-of-range field as no notice', () => {
            const bad: Partial<Record<keyof ServerNotice, unknown>>[] = [
                { id: '' },
                { id: 'a'.repeat(41) },
                { id: 'Upper' },
                { startsAt: 'tomorrow' },
                { startsAt: '2026-12-02T18:00:00+01:00' },
                { seconds: 0 },
                { seconds: 7201 },
                { seconds: 1.5 },
                { release: '' },
                { release: 'r'.repeat(65) },
                { release: 'has space' },
            ];
            for (const change of bad) {
                assert.equal(parseServerNoticeHeader(JSON.stringify({ ...NOTICE, ...change })), null, JSON.stringify(change));
            }
            const { release: _release, ...withoutRelease } = NOTICE;
            assert.equal(parseServerNoticeHeader(JSON.stringify(withoutRelease)), null);
        });
    });

    await describe('the schemas', async () => {
        await it('know exactly three kinds', () => {
            assert.deepEqual(ServerNoticeKindSchema.options, ['restart', 'update', 'maintenance']);
        });

        await it('take a release of 1 to 64 of [A-Za-z0-9._-]', () => {
            for (const ok of ['a', 'v1.2.3', 'abc_DEF-0.9', 'x'.repeat(64)]) assert.ok(ServerReleaseSchema.safeParse(ok).success, ok);
            for (const bad of ['', 'x'.repeat(65), 'a/b', 'a b', 'é']) assert.equal(ServerReleaseSchema.safeParse(bad).success, false, bad);
        });
    });
}

runTests().catch((error: unknown) => {
    console.error(error);
    process.exitCode = 1;
});
