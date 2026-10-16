import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { describe, it } from 'node:test';
import { canonicalHash, canonicalJson, mirrorOf, PmdRosterEntrySchema } from '../src';
import type { PmdSaveBlob } from '../src';

type RosterEntry = PmdSaveBlob['roster'][number];

/**
 * Golden vectors for the register mirror (doc 62 §3).
 *
 * api-time signs `canonicalHash(mirrorOf(entry))` into an attestation and the
 * client recomputes it from its own roster entry, so these bytes are a wire
 * format: api-time's and the client's specs reuse the same vectors. Changing
 * one of the expected strings below breaks every attestation already issued.
 */
const FULL: RosterEntry = {
    id: '11111111-1111-4111-8111-111111111111',
    species: 'Riolu',
    dexNo: 447,
    level: 30,
    xp: 4200,
    moves: ['Force Palm', 'Quick Attack'],
    pp: [10, 30],
    heldItem: 'power_band',
    heldItemSticky: true,
    partySlot: 0,
    isBossRecruit: false,
    iq: 12,
    gender: 'M',
    statBoosts: { atk: 2, speed: 1 },
    recruitedAt: '2026-09-01T00:00:00.000Z',
    registered: true,
    registeredAt: '2026-09-02T00:00:00.000Z',
    origin: 'quiz',
};
const FULL_JSON =
    '{"heldItem":"power_band","iq":12,"level":30,"moves":["Force Palm","Quick Attack"],' +
    '"statBoosts":{"atk":2,"def":0,"maxHp":0,"spAtk":0,"spDef":0,"speed":1},"xp":4200}';
const FULL_SHA256 = '8dac2579bc324484942524da65fae983f78fc14bc0208990808de395b65ba68c';

/** Every optional field absent: the defaults are part of the vector too. */
const SPARSE: RosterEntry = {
    id: 'local-1',
    species: 'Riolu',
    dexNo: 447,
    level: 5,
    xp: 0,
    moves: ['Tackle'],
    partySlot: -1,
    isBossRecruit: false,
    recruitedAt: '2026-09-01T00:00:00.000Z',
};
const SPARSE_JSON =
    '{"heldItem":null,"iq":0,"level":5,"moves":["Tackle"],' +
    '"statBoosts":{"atk":0,"def":0,"maxHp":0,"spAtk":0,"spDef":0,"speed":0},"xp":0}';
const SPARSE_SHA256 = '9b252c2201b4f88122421355b476b3b0b7d2e643653d70fd20fc6da3c655c046';

async function runTests(): Promise<void> {
    await describe('register mirror golden vectors', async () => {
        await it('serialises a full save-blob entry to the pinned bytes and SHA-256', async () => {
            assert.equal(PmdRosterEntrySchema.safeParse(FULL).success, true);
            assert.equal(canonicalJson(mirrorOf(FULL)), FULL_JSON);
            assert.equal(await canonicalHash(mirrorOf(FULL)), FULL_SHA256);
            // The pinned hash is plain SHA-256 of the pinned JSON, not
            // something only canonicalHash can reproduce.
            assert.equal(createHash('sha256').update(FULL_JSON, 'utf8').digest('hex'), FULL_SHA256);
        });

        await it('normalises every absent optional to the pinned defaults', async () => {
            assert.equal(PmdRosterEntrySchema.safeParse(SPARSE).success, true);
            assert.equal(canonicalJson(mirrorOf(SPARSE)), SPARSE_JSON);
            assert.equal(await canonicalHash(mirrorOf(SPARSE)), SPARSE_SHA256);
            assert.equal(createHash('sha256').update(SPARSE_JSON, 'utf8').digest('hex'), SPARSE_SHA256);
        });

        await it('hashes two spellings of one state identically', async () => {
            const explicit: RosterEntry = {
                ...SPARSE,
                iq: 0,
                heldItem: null,
                statBoosts: { atk: 0, def: 0, spAtk: 0, spDef: 0, speed: 0, maxHp: 0 },
            };
            const undefinedHeldItem: RosterEntry = { ...SPARSE, heldItem: undefined };
            assert.equal(await canonicalHash(mirrorOf(explicit)), SPARSE_SHA256);
            assert.equal(await canonicalHash(mirrorOf(undefinedHeldItem)), SPARSE_SHA256);
        });

        await it('carries only the mirrored fields, and copies rather than aliases moves', () => {
            const mirror = mirrorOf(FULL);
            assert.deepEqual(Object.keys(mirror).sort(), ['heldItem', 'iq', 'level', 'moves', 'statBoosts', 'xp']);
            assert.notEqual(mirror.moves, FULL.moves);
        });

        await it('changes the hash when any mirrored field changes', async () => {
            for (const changed of [
                { ...FULL, level: 31 },
                { ...FULL, xp: 4201 },
                { ...FULL, moves: ['Quick Attack', 'Force Palm'] },
                { ...FULL, iq: 13 },
                { ...FULL, heldItem: null },
                { ...FULL, statBoosts: { atk: 2, speed: 2 } },
            ]) {
                assert.notEqual(await canonicalHash(mirrorOf(changed)), FULL_SHA256);
            }
        });
    });
}

runTests().catch((error: unknown) => {
    console.error(error);
    process.exitCode = 1;
});
