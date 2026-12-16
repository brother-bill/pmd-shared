import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import {
    AttestationRequestSchema,
    InstallRequestSchema,
    PopulationResponseSchema,
    PresenceHeartbeatRequestSchema,
} from '../src';

/**
 * The population wire (api-time's population module): both write routes take
 * a UUIDv4 and nothing else in that field, and the read's nullable parts are
 * the two that can be unknown. Moved here from api-time (audit LIB-35), so the
 * client parses `GET /pmd/population` with the schema the server answers by.
 */
const V4 = '0b8a4f53-7c1e-4d2a-9f3b-6a5e2c1d0e9f';

async function runTests(): Promise<void> {
    await describe('population write schemas', async () => {
        const cases: [string, unknown, boolean][] = [
            ['a lowercase UUIDv4', V4, true],
            ['an uppercase UUIDv4', V4.toUpperCase(), true],
            ['a UUIDv1', '6f1c2a4e-1b2c-11ef-8000-000000000000', false],
            ['a UUIDv7', '01932c07-209c-7c3b-8a4e-6c1d0e9f2a3b', false],
            ['the nil UUID', '00000000-0000-0000-0000-000000000000', false],
            ['a UUID without dashes', V4.replace(/-/g, ''), false],
            ['a UUID with padding', ` ${V4} `, false],
            ['a number', 42, false],
            ['nothing', undefined, false],
        ];
        for (const [name, id, valid] of cases) {
            await it(`${name}: ${valid ? 'taken' : 'refused'}`, () => {
                assert.equal(PresenceHeartbeatRequestSchema.safeParse({ sid: id }).success, valid);
                assert.equal(InstallRequestSchema.safeParse({ installId: id }).success, valid);
            });
        }

        await it('strips a field it does not know, as every pmd request does', () => {
            assert.deepEqual(PresenceHeartbeatRequestSchema.parse({ sid: V4, userId: 7 }), {
                sid: V4,
            });
            assert.deepEqual(InstallRequestSchema.parse({ installId: V4, save: {} }), {
                installId: V4,
            });
        });
    });

    await describe('PopulationResponseSchema', async () => {
        const body = {
            online: 3,
            inTown: null,
            totalPlayers: 10,
            totalTrainers: 14,
            at: '2026-11-02T12:00:00.000Z',
        };

        await it('takes null for online and inTown, and never for the totals', () => {
            assert.equal(PopulationResponseSchema.safeParse(body).success, true);
            assert.equal(
                PopulationResponseSchema.safeParse({ ...body, online: null }).success,
                true,
            );
            assert.equal(
                PopulationResponseSchema.safeParse({ ...body, totalPlayers: null }).success,
                false,
            );
            assert.equal(
                PopulationResponseSchema.safeParse({ ...body, totalTrainers: -1 }).success,
                false,
            );
        });

        await it('refuses a fractional count, and a timestamp that is not ISO-8601 UTC', () => {
            assert.equal(
                PopulationResponseSchema.safeParse({ ...body, online: 1.5 }).success,
                false,
            );
            assert.equal(
                PopulationResponseSchema.safeParse({ ...body, at: 'yesterday' }).success,
                false,
            );
            assert.equal(
                PopulationResponseSchema.safeParse({ ...body, at: undefined }).success,
                false,
            );
        });
    });

    await describe('PopulationResponseSchema playedToday', async () => {
        const body = {
            online: 3,
            inTown: 1,
            totalPlayers: 10,
            totalTrainers: 14,
            at: '2026-12-16T12:00:00.000Z',
        };

        await it('parses a body without it, as an older server sends', () => {
            const parsed = PopulationResponseSchema.parse(body);
            assert.equal('playedToday' in parsed, false);
        });

        await it('takes null and 0', () => {
            assert.equal(PopulationResponseSchema.parse({ ...body, playedToday: null }).playedToday, null);
            assert.equal(PopulationResponseSchema.parse({ ...body, playedToday: 0 }).playedToday, 0);
            assert.equal(PopulationResponseSchema.parse({ ...body, playedToday: 9 }).playedToday, 9);
        });

        await it('refuses a negative, a fractional count and a string', () => {
            for (const playedToday of [-1, 1.5, '4']) {
                assert.equal(
                    PopulationResponseSchema.safeParse({ ...body, playedToday }).success,
                    false,
                    String(playedToday),
                );
            }
        });
    });

    await describe('AttestationRequestSchema', async () => {
        await it('checks only that holderKey is a string: the key itself is the server’s keyed 400', () => {
            assert.deepEqual(AttestationRequestSchema.parse({ holderKey: 'not-a-key' }), {
                holderKey: 'not-a-key',
            });
            assert.deepEqual(AttestationRequestSchema.parse({ holderKey: 'k', extra: 1 }), {
                holderKey: 'k',
            });
            assert.equal(AttestationRequestSchema.safeParse({}).success, false);
            assert.equal(AttestationRequestSchema.safeParse({ holderKey: 42 }).success, false);
        });
    });
}

runTests().catch((error: unknown) => {
    console.error(error);
    process.exitCode = 1;
});
