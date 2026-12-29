import assert from 'node:assert/strict';
import { createHmac } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, it } from 'node:test';
import { z } from 'zod';
import {
    LAYOUT_SEED_DOMAINS,
    LAYOUT_SEED_ERRORS,
    LAYOUT_SEED_ERROR_STATUS,
    LAYOUT_SEED_MAX,
    LAYOUT_SEED_MAX_GENERATOR,
    LAYOUT_SEED_VECTORS,
    LayoutSaltUnconfiguredResponseSchema,
    LayoutSeedGeneratorRetiredResponseSchema,
    LayoutSeedQuerySchema,
    LayoutSeedResponseSchema,
    SEEDED_GENERATOR_PINS,
    layoutSaltMessage,
    layoutSeedFromDigest,
    layoutSeedMessage,
    oldestLiveGeneratorVersion,
    pmdSchemas,
    seededGeneratorVersionFor,
} from '../src';
import type { LayoutSeedDomain } from '../src';

/** api-time's half, as `LayoutSeedService` will do it: what this file must agree with. */
const saltFor = (master: string, version: number): Buffer =>
    createHmac('sha256', Buffer.from(master, 'utf8')).update(layoutSaltMessage(version), 'utf8').digest();

const layoutSeedUnder = (salt: Buffer, message: string): number =>
    layoutSeedFromDigest(createHmac('sha256', salt).update(message, 'utf8').digest());

void describe('layout seed messages', () => {
    void it('name the version under v1', () => {
        assert.equal(layoutSaltMessage(1), 'pmd-layout-salt:v1:1');
        assert.equal(layoutSaltMessage(16), 'pmd-layout-salt:v1:16');
        assert.equal(layoutSaltMessage(LAYOUT_SEED_MAX_GENERATOR), 'pmd-layout-salt:v1:255');
    });

    void it('refuse a version the expedition code cannot carry', () => {
        for (const bad of [0, -1, 256, 16.5, Number.NaN, Number.POSITIVE_INFINITY]) {
            assert.throws(() => layoutSaltMessage(bad), RangeError, String(bad));
        }
    });

    void it('carry the domain and its input in plain form', () => {
        assert.equal(layoutSeedMessage('expedition', 0), 'pmd-layout:v1:expedition:0');
        assert.equal(layoutSeedMessage('expedition', 123456789), 'pmd-layout:v1:expedition:123456789');
        assert.equal(layoutSeedMessage('expedition', LAYOUT_SEED_MAX), 'pmd-layout:v1:expedition:4294967295');
        assert.equal(layoutSeedMessage('daily', '2026-12-14'), 'pmd-layout:v1:daily:2026-12-14');
        assert.equal(layoutSeedMessage('weekly', '2026-W53'), 'pmd-layout:v1:weekly:2026-W53');
    });

    void it('refuse an input the domain does not take', () => {
        for (const bad of [-1, 2 ** 32, 1.5, Number.NaN]) {
            assert.throws(() => layoutSeedMessage('expedition', bad), RangeError, String(bad));
        }
        // Wrong kind for the domain, through the untyped overload.
        assert.throws(() => layoutSeedMessage('expedition' as 'daily', '123'), RangeError);
        assert.throws(() => layoutSeedMessage('daily' as 'expedition', 20261214), RangeError);
        for (const bad of ['2026-02-30', '2026-12-14T00:00', '26-12-14', '']) {
            assert.throws(() => layoutSeedMessage('daily', bad), RangeError, bad);
        }
        // 2025 has 52 ISO weeks.
        for (const bad of ['2025-W53', '2026-W00', '2026-W5', '2026-51']) {
            assert.throws(() => layoutSeedMessage('weekly', bad), RangeError, bad);
        }
        assert.throws(() => layoutSeedMessage('pit' as 'daily', '2026-12-14'), RangeError);
    });

    void it('ends in the round once a day or week started again, and is the plain message before that', () => {
        assert.equal(layoutSeedMessage('weekly', '2026-W53', 0), layoutSeedMessage('weekly', '2026-W53'));
        assert.equal(layoutSeedMessage('weekly', '2026-W53', 1), 'pmd-layout:v1:weekly:2026-W53:r1');
        assert.equal(layoutSeedMessage('daily', '2026-12-29', 12), 'pmd-layout:v1:daily:2026-12-29:r12');
        for (const bad of [-1, 1.5, Number.NaN]) assert.throws(() => layoutSeedMessage('daily', '2026-12-29', bad), RangeError, String(bad));
        assert.throws(() => layoutSeedMessage('expedition' as LayoutSeedDomain, 5, 1), RangeError);
    });
});

void describe('layoutSeedFromDigest', () => {
    void it('reads the first four bytes big-endian, unsigned', () => {
        assert.equal(layoutSeedFromDigest(Uint8Array.of(0, 0, 0, 0)), 0);
        assert.equal(layoutSeedFromDigest(Uint8Array.of(0, 0, 0, 1)), 1);
        assert.equal(layoutSeedFromDigest(Uint8Array.of(0x12, 0x34, 0x56, 0x78)), 0x12345678);
        // The top bit set stays positive: an unsigned seed, not `| 0`.
        assert.equal(layoutSeedFromDigest(Uint8Array.of(0x80, 0, 0, 0)), 2 ** 31);
        assert.equal(layoutSeedFromDigest(Uint8Array.of(0xff, 0xff, 0xff, 0xff)), LAYOUT_SEED_MAX);
    });

    void it('ignores every byte after the fourth, and takes a node Buffer', () => {
        const digest = Buffer.from('deadbeef' + 'ff'.repeat(28), 'hex');
        assert.equal(layoutSeedFromDigest(digest), 0xdeadbeef);
        assert.equal(layoutSeedFromDigest(digest), digest.readUInt32BE(0));
    });

    void it('refuses fewer than four bytes', () => {
        assert.throws(() => layoutSeedFromDigest(Uint8Array.of(1, 2, 3)), RangeError);
        assert.throws(() => layoutSeedFromDigest(new Uint8Array(0)), RangeError);
    });
});

void describe('LAYOUT_SEED_VECTORS', () => {
    const { masterSecret, salts, seeds } = LAYOUT_SEED_VECTORS;

    void it('cover three versions, and five inputs in each domain for each', () => {
        const versions = salts.map(salt => salt.generator);
        assert.equal(new Set(versions).size, 3);
        for (const generator of versions) {
            for (const domain of LAYOUT_SEED_DOMAINS) {
                const inputs = seeds.filter(seed => seed.generator === generator && seed.domain === domain).map(seed => seed.input);
                assert.equal(new Set(inputs).size, 5, `${generator} ${domain}`);
            }
        }
        assert.equal(seeds.length, 3 * LAYOUT_SEED_DOMAINS.length * 5);
    });

    void it('give each version its own salt, reproduced from the master secret', () => {
        for (const { generator, salt } of salts) {
            assert.equal(saltFor(masterSecret, generator).toString('hex'), salt, `salt ${generator}`);
        }
        assert.equal(new Set(salts.map(salt => salt.salt)).size, salts.length);
    });

    void it('reproduce every layout seed under its version\'s salt', () => {
        for (const vector of seeds) {
            const salt = salts.find(entry => entry.generator === vector.generator);
            assert.ok(salt, `no salt for ${vector.generator}`);
            const message = layoutSeedMessage(vector.domain, vector.input);
            const label = `${vector.generator} ${message}`;
            assert.equal(layoutSeedUnder(Buffer.from(salt.salt, 'hex'), message), vector.layoutSeed, label);
            assert.ok(Number.isInteger(vector.layoutSeed) && vector.layoutSeed >= 0 && vector.layoutSeed <= LAYOUT_SEED_MAX, label);
        }
    });

    void it('move with the version and the domain: one public seed, other floors', () => {
        // The public seed 1 under 15 and 16, and the string "1" in no other domain:
        // the salt and the domain tag both change the answer.
        const of = (generator: number) => seeds.find(seed => seed.generator === generator && seed.domain === 'expedition' && seed.input === 1);
        assert.notEqual(of(15)?.layoutSeed, of(16)?.layoutSeed);
        assert.equal(new Set(seeds.map(seed => seed.layoutSeed)).size, seeds.length);
    });
});

void describe('oldestLiveGeneratorVersion', () => {
    void it('is the version pinned for the game day before', () => {
        // Generator 16 plays from 2026-12-14 (SEEDED_GENERATOR_PINS).
        const v16 = SEEDED_GENERATOR_PINS.find(pin => pin.version === 16);
        assert.ok(v16, 'the v16 pin');
        assert.equal(oldestLiveGeneratorVersion(v16.fromDay), 15, 'the day 16 starts, a 15 client still has a day');
        assert.equal(oldestLiveGeneratorVersion('2026-12-15'), 16);
        assert.equal(oldestLiveGeneratorVersion('2026-12-13'), 15);
    });

    void it('keeps generator 17 answered on 2026-12-17, the day 19 starts playing', () => {
        assert.equal(seededGeneratorVersionFor('2026-12-17'), 19);
        assert.equal(oldestLiveGeneratorVersion('2026-12-17'), 17);
        assert.equal(oldestLiveGeneratorVersion('2026-12-18'), 19);
    });

    void it('keeps a generator-20 client that has not reloaded answered through the day 21 starts (#7345)', () => {
        // 20 shipped (build 2026.12.19+579d11c) but has no row. The route
        // refuses only a version BELOW oldestLiveGeneratorVersion, which is
        // the previous day's pin (19) up to and including 21's first day,
        // so an open tab on 20 keeps its layout seeds until the day after.
        const v21 = SEEDED_GENERATOR_PINS.find(pin => pin.version === 21);
        assert.ok(v21, 'the v21 pin');
        const answers = (day: string, generator: number): boolean => {
            const oldest = oldestLiveGeneratorVersion(day);
            assert.ok(oldest !== null, day);
            return generator >= oldest;
        };
        for (const day of ['2026-12-19', '2026-12-20', '2026-12-21', '2026-12-22', '2026-12-23']) {
            if (day > v21.fromDay) continue;
            assert.equal(oldestLiveGeneratorVersion(day), 19, day);
            assert.ok(answers(day, 20), `generator 20 on ${day}`);
            assert.ok(answers(day, 19), `generator 19 on ${day}`);
            assert.ok(answers(day, 21), `generator 21 on ${day}`);
        }
        const dayAfter = '2026-12-23';
        assert.equal(oldestLiveGeneratorVersion(dayAfter), 21);
        assert.ok(!answers(dayAfter, 20), `generator 20 retired on ${dayAfter}`);
        assert.ok(answers(dayAfter, 21));
    });

    void it('keeps generator 21 answered on 2026-12-27, the day 22 starts playing', () => {
        assert.equal(seededGeneratorVersionFor('2026-12-27'), 22);
        assert.equal(oldestLiveGeneratorVersion('2026-12-27'), 21);
        assert.equal(oldestLiveGeneratorVersion('2026-12-28'), 22);
    });

    void it('steps back across a month, a year and a leap day', () => {
        for (const [day, before] of [
            ['2027-01-01', '2026-12-31'],
            ['2027-03-01', '2027-02-28'],
            ['2028-03-01', '2028-02-29'],
        ] as const) {
            assert.equal(oldestLiveGeneratorVersion(day), seededGeneratorVersionFor(before), day);
        }
    });

    void it('is null for a key that is not a real day', () => {
        for (const bad of ['2026-02-30', '2026-W51', '', 'today']) {
            assert.equal(oldestLiveGeneratorVersion(bad), null, bad);
        }
    });
});

void describe('GET /pmd/seeds/layout schemas', () => {
    void it('decode the query from plain decimal strings', () => {
        assert.deepEqual(LayoutSeedQuerySchema.parse({ generator: '16', seed: '4294967295' }), {
            generator: 16,
            seed: LAYOUT_SEED_MAX,
        });
        assert.deepEqual(LayoutSeedQuerySchema.parse({ generator: '1', seed: '0' }), { generator: 1, seed: 0 });
        assert.deepEqual(z.encode(LayoutSeedQuerySchema, { generator: 255, seed: 7 }), { generator: '255', seed: '7' });
    });

    void it('refuse a malformed or out-of-range query, which the route answers 400', () => {
        const bad: Record<string, unknown>[] = [
            { generator: '0', seed: '1' },
            { generator: '256', seed: '1' },
            { generator: '16', seed: '-1' },
            { generator: '16', seed: '4294967296' },
            { generator: '16', seed: '1e3' },
            { generator: '16', seed: '0x10' },
            { generator: '16', seed: ' 1' },
            { generator: '16', seed: '1.5' },
            { generator: '16', seed: '' },
            { generator: '+16', seed: '1' },
            { generator: '16' },
            { seed: '1' },
            { generator: 16, seed: 1 },
        ];
        for (const query of bad) assert.equal(LayoutSeedQuerySchema.safeParse(query).success, false, JSON.stringify(query));
    });

    void it('hold the 200 body to unsigned seeds and a carried version', () => {
        const body = { generator: 16, seed: 123456789, layoutSeed: 2 ** 31 };
        assert.deepEqual(LayoutSeedResponseSchema.parse(body), body);
        for (const wrong of [
            { ...body, layoutSeed: -1 },
            { ...body, layoutSeed: 2 ** 32 },
            { ...body, seed: 1.5 },
            { ...body, generator: 0 },
            { generator: 16, seed: 1 },
        ]) {
            assert.equal(LayoutSeedResponseSchema.safeParse(wrong).success, false, JSON.stringify(wrong));
        }
    });

    void it('key the refusals: generator_retired with the oldest live version, layout_salt_unconfigured', () => {
        assert.equal(LAYOUT_SEED_ERRORS.generatorRetired, 'generator_retired');
        assert.equal(LAYOUT_SEED_ERRORS.saltUnconfigured, 'layout_salt_unconfigured');
        assert.deepEqual(LAYOUT_SEED_ERROR_STATUS, { generator_retired: 410, layout_salt_unconfigured: 503 });

        const retired = { code: 'generator_retired', message: 'Reload for the update.', oldestLive: 16 };
        assert.deepEqual(LayoutSeedGeneratorRetiredResponseSchema.parse(retired), retired);
        assert.equal(LayoutSeedGeneratorRetiredResponseSchema.safeParse({ ...retired, oldestLive: undefined }).success, false);
        assert.equal(LayoutSeedGeneratorRetiredResponseSchema.safeParse({ ...retired, code: 'layout_salt_unconfigured' }).success, false);

        const unconfigured = { code: 'layout_salt_unconfigured', message: 'No layout salt.' };
        assert.deepEqual(LayoutSaltUnconfiguredResponseSchema.parse(unconfigured), unconfigured);
        assert.equal(LayoutSaltUnconfiguredResponseSchema.safeParse({ ...unconfigured, code: 'generator_retired' }).success, false);
    });

    void it('are PMD components, as every schema core exports is', () => {
        const components = pmdSchemas as unknown as Record<string, unknown>;
        assert.equal(components['PmdLayoutSeedQuery'], LayoutSeedQuerySchema);
        assert.equal(components['PmdLayoutSeedResponse'], LayoutSeedResponseSchema);
        assert.equal(components['PmdLayoutSeedGeneratorRetiredResponse'], LayoutSeedGeneratorRetiredResponseSchema);
        assert.equal(components['PmdLayoutSaltUnconfiguredResponse'], LayoutSaltUnconfiguredResponseSchema);
    });
});

void describe('layout-seed.ts', () => {
    void it('does no crypto of its own: api-time holds the key and the HMAC', () => {
        // The spec compiles to .test-dist/test, the sources sit in ../../src.
        for (const file of ['layout-seed.ts', 'layout-seed-vectors.ts']) {
            const source = readFileSync(join(__dirname, '..', '..', 'src', file), 'utf8');
            assert.doesNotMatch(source, /from '(node:)?crypto'|require\(|crypto\.subtle|globalThis\.crypto/, file);
        }
    });
});
