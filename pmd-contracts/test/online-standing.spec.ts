import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import {
    INFRACTION_LEVELS,
    InfractionLevelSchema,
    ONLINE_CONSENT_VERSION,
    ONLINE_STANDING_ERRORS,
    OnlineConsentRequestSchema,
    OnlineStandingSchema,
    PLAYER_NOTICE_LIMITS,
    PlayerNoticeSchema,
    SaveResponseSchema,
    WorldTicketRequestSchema,
    hasCurrentOnlineConsent,
    noticeMustAcknowledge,
    orderPlayerNotices,
    saveBlobHash,
    type OnlineStanding,
    type PlayerNotice,
} from '../src';

/**
 * The online standing (anti-cheat's player-facing wire): the consent
 * version, the notices and their order, the ban, and the two request bodies
 * that name a save, the world ticket's and the clamped-save answer.
 */
const NOTICE: PlayerNotice = {
    id: '3f2b8c1e-9a4d-4e6b-8c2f-1d7a5e9b0c34',
    level: 'rollback',
    createdAt: '2026-12-09T10:00:00.000Z',
    summary: 'Your gold was rolled back to what the game can give.',
    changes: [{ label: 'Gold', before: '9,999,999', after: '12,400' }],
    mustAcknowledge: true,
    acknowledgedAt: null,
};

const STANDING: OnlineStanding = {
    consent: { version: ONLINE_CONSENT_VERSION, acceptedAt: '2026-12-01T09:00:00.000Z' },
    currentConsentVersion: ONLINE_CONSENT_VERSION,
    notices: [NOTICE],
    ban: null,
    appealUrl: 'https://pmd-online.com/appeal',
};

const notice = (id: string, createdAt: string, acknowledgedAt: string | null): PlayerNotice => ({ ...NOTICE, id, createdAt, acknowledgedAt });

async function runTests(): Promise<void> {
    await describe('the consent version', async () => {
        await it('is 1, a version the consent body takes; 0 and fractions are not versions', () => {
            assert.equal(ONLINE_CONSENT_VERSION, 1);
            assert.deepEqual(OnlineConsentRequestSchema.parse({ version: ONLINE_CONSENT_VERSION, extra: true }), { version: 1 });
            for (const version of [0, -1, 1.5, '1', null]) {
                assert.equal(OnlineConsentRequestSchema.safeParse({ version }).success, false, String(version));
            }
            assert.equal(OnlineConsentRequestSchema.safeParse({}).success, false);
        });

        await it('is current only when the accepted version reaches the server\'s', () => {
            assert.equal(hasCurrentOnlineConsent(STANDING), true);
            assert.equal(hasCurrentOnlineConsent({ ...STANDING, consent: null }), false);
            assert.equal(hasCurrentOnlineConsent({ ...STANDING, currentConsentVersion: 2 }), false);
        });
    });

    await describe('the infraction levels', async () => {
        await it('are the five, mildest first', () => {
            assert.deepEqual(INFRACTION_LEVELS, ['note', 'warning', 'rollback', 'reset', 'ban']);
            assert.deepEqual(InfractionLevelSchema.options, [...INFRACTION_LEVELS]);
            assert.equal(InfractionLevelSchema.safeParse('kick').success, false);
        });

        await it('wait for an acknowledgement from warning up, never for a note', () => {
            assert.deepEqual(
                INFRACTION_LEVELS.map(level => [level, noticeMustAcknowledge(level)]),
                [['note', false], ['warning', true], ['rollback', true], ['reset', true], ['ban', true]],
            );
        });
    });

    await describe('a player notice', async () => {
        await it('parses, unknown keys stripped', () => {
            assert.deepEqual(PlayerNoticeSchema.parse({ ...NOTICE, adminId: 7, internalNote: 'x' }), NOTICE);
            assert.deepEqual(PlayerNoticeSchema.parse({ ...NOTICE, changes: [], acknowledgedAt: '2026-12-09T11:00:00.000Z' }).changes, []);
        });

        await it('bounds the summary at 500 and the changes\' text, and takes a uuid id', () => {
            assert.equal(PLAYER_NOTICE_LIMITS.summaryMax, 500);
            assert.equal(PlayerNoticeSchema.safeParse({ ...NOTICE, summary: 'a'.repeat(500) }).success, true);
            assert.equal(PlayerNoticeSchema.safeParse({ ...NOTICE, summary: 'a'.repeat(501) }).success, false);
            const change = NOTICE.changes[0]!;
            assert.equal(PlayerNoticeSchema.safeParse({ ...NOTICE, changes: [{ ...change, label: '' }] }).success, false);
            assert.equal(PlayerNoticeSchema.safeParse({ ...NOTICE, changes: [{ ...change, after: 'x'.repeat(PLAYER_NOTICE_LIMITS.changeValueMax + 1) }] }).success, false);
            assert.equal(PlayerNoticeSchema.safeParse({ ...NOTICE, changes: [{ label: 'Gold', before: 1, after: 2 }] }).success, false);
            assert.equal(PlayerNoticeSchema.safeParse({ ...NOTICE, id: '42' }).success, false);
            assert.equal(PlayerNoticeSchema.safeParse({ ...NOTICE, createdAt: 'yesterday' }).success, false);
        });

        await it('is ordered unacknowledged first, newest first within each group, ties by id', () => {
            const ordered = orderPlayerNotices([
                notice('00000000-0000-4000-8000-000000000001', '2026-12-01T00:00:00.000Z', '2026-12-02T00:00:00.000Z'),
                notice('00000000-0000-4000-8000-000000000002', '2026-12-03T00:00:00.000Z', null),
                notice('00000000-0000-4000-8000-000000000003', '2026-12-05T00:00:00.000Z', '2026-12-06T00:00:00.000Z'),
                notice('00000000-0000-4000-8000-000000000005', '2026-12-04T00:00:00.000Z', null),
                notice('00000000-0000-4000-8000-000000000004', '2026-12-04T00:00:00.000Z', null),
            ]);
            assert.deepEqual(ordered.map(n => n.id.slice(-1)), ['4', '5', '2', '3', '1']);
        });

        await it('ordering leaves its input as it was', () => {
            const input = [notice('00000000-0000-4000-8000-000000000001', '2026-12-01T00:00:00.000Z', null), NOTICE];
            const before = [...input];
            orderPlayerNotices(input);
            assert.deepEqual(input, before);
        });
    });

    await describe('the standing', async () => {
        await it('parses a player in good standing, and a banned one with no consent', () => {
            assert.deepEqual(OnlineStandingSchema.parse(STANDING), STANDING);
            const banned = { ...STANDING, consent: null, notices: [], ban: { until: null, since: '2026-12-09T12:00:00.000Z' }, appealUrl: null };
            assert.deepEqual(OnlineStandingSchema.parse(banned), banned);
            const timed = { ...banned, ban: { until: '2026-12-16T12:00:00.000Z', since: '2026-12-09T12:00:00.000Z' } };
            assert.deepEqual(OnlineStandingSchema.parse(timed).ban, timed.ban);
        });

        await it('names a restriction only when one is in force, its start and notice each null when unknown', () => {
            const restriction = { since: '2026-12-29T12:00:00.000Z', noticeId: NOTICE.id };
            for (const value of [restriction, { since: null, noticeId: null }]) {
                assert.deepEqual(OnlineStandingSchema.parse({ ...STANDING, restriction: value }).restriction, value);
            }
            assert.equal('restriction' in OnlineStandingSchema.parse(STANDING), false);
            for (const value of [null, {}, { since: restriction.since }, { ...restriction, since: 'yesterday' }, { ...restriction, noticeId: '42' }]) {
                assert.equal(OnlineStandingSchema.safeParse({ ...STANDING, restriction: value }).success, false, JSON.stringify(value));
            }
        });

        await it('takes an https appeal link only', () => {
            for (const appealUrl of ['http://pmd-online.com/appeal', 'javascript:alert(1)', 'not a url']) {
                assert.equal(OnlineStandingSchema.safeParse({ ...STANDING, appealUrl }).success, false, appealUrl);
            }
        });

        await it('needs every field: a missing ban or consent is not "none"', () => {
            for (const key of ['consent', 'currentConsentVersion', 'notices', 'ban', 'appealUrl'] as const) {
                const { [key]: _dropped, ...rest } = STANDING;
                assert.equal(OnlineStandingSchema.safeParse(rest).success, false, key);
            }
        });
    });

    await describe('the refusal codes', async () => {
        await it('are the three keys the world ticket, TURN and consent routes answer', () => {
            assert.deepEqual(ONLINE_STANDING_ERRORS, {
                consentRequired: 'online_consent_required',
                banned: 'online_banned',
                saveOutOfSync: 'save_out_of_sync',
            });
        });
    });

    await describe('the world ticket body', async () => {
        await it('names a slot, a revision and the save\'s hash as saveBlobHash writes it', async () => {
            const blobHash = await saveBlobHash({ profile: { gold: 10 } });
            assert.deepEqual(WorldTicketRequestSchema.parse({ slot: 2, revision: 0, blobHash, extra: 1 }), { slot: 2, revision: 0, blobHash });
            assert.equal(WorldTicketRequestSchema.safeParse({ slot: 3, revision: 0, blobHash }).success, false);
            assert.equal(WorldTicketRequestSchema.safeParse({ slot: 1, revision: -1, blobHash }).success, false);
            assert.equal(WorldTicketRequestSchema.safeParse({ slot: 1, revision: 0, blobHash: blobHash.toUpperCase() }).success, false);
            assert.equal(WorldTicketRequestSchema.safeParse({ slot: 1, revision: 0, blobHash: blobHash.slice(1) }).success, false);
            assert.equal(WorldTicketRequestSchema.safeParse({ slot: 1, revision: 0 }).success, false);
        });
    });

    await describe('the clamped-save answer', async () => {
        const answer = { savedAt: null, schemaVersion: null, blob: null };

        await it('is optional, and when present names at least one clamp', () => {
            assert.equal(SaveResponseSchema.parse(answer).adjusted, undefined);
            const adjusted = { clamps: [{ path: 'profile.gold', before: 9999999, after: 12400 }, { path: 'roster.3.shiny', before: true, after: false }] };
            assert.deepEqual(SaveResponseSchema.parse({ ...answer, adjusted }).adjusted, adjusted);
            assert.equal(SaveResponseSchema.safeParse({ ...answer, adjusted: { clamps: [] } }).success, false);
            assert.equal(SaveResponseSchema.safeParse({ ...answer, adjusted: { clamps: [{ path: '', before: 1, after: 0 }] } }).success, false);
            assert.equal(SaveResponseSchema.safeParse({ ...answer, adjusted: { clamps: [{ path: 'profile', before: {}, after: 0 }] } }).success, false);
        });
    });

    await describe('the count of Pokémon registered to another account', async () => {
        const answer = { savedAt: null, schemaVersion: null, blob: null };

        await it('survives the parse, and is absent rather than 0 when nothing was dropped', () => {
            assert.equal(SaveResponseSchema.parse({ ...answer, registeredToAnotherAccount: 2 }).registeredToAnotherAccount, 2);
            assert.equal('registeredToAnotherAccount' in SaveResponseSchema.parse(answer), false);
            for (const registeredToAnotherAccount of [0, -1, 1.5, '2', null]) {
                assert.equal(SaveResponseSchema.safeParse({ ...answer, registeredToAnotherAccount }).success, false);
            }
        });
    });
}

void runTests();
