import assert from 'node:assert/strict';
import { generateKeyPairSync, sign } from 'node:crypto';
import { describe, it } from 'node:test';
import { AttestationHolderSchema, PMD_REGISTRY_PUBLIC_KEY, attestationBytes, toBase64, utf8, verifyAttestation } from '../src';
import type { AttestationPayload, AttestationResponse } from '../src';

const NOW = new Date('2026-09-10T12:00:00.000Z');

function makePayload(overrides: Partial<AttestationPayload> = {}): AttestationPayload {
    return {
        user: 42,
        teamName: 'Team 雪',
        rankTier: 4,
        issuedAt: NOW.toISOString(),
        expiresAt: new Date(NOW.getTime() + 86_400_000).toISOString(),
        pokemon: [{
            id: 'test-pokemon', species: 'Riolu', dexNo: 447, shiny: false,
            mirrorHash: null, level: 30, moves: ['Force Palm', 'Quick Attack'],
        }],
        ...overrides,
    };
}

/** Ephemeral test keys only: Node signs, the shared browser implementation verifies. */
function signer() {
    const { publicKey, privateKey } = generateKeyPairSync('ed25519');
    const rawPublicKey = publicKey.export({ type: 'spki', format: 'der' }).subarray(-32);
    return {
        publicKey: toBase64(rawPublicKey),
        bytes(bytes: Uint8Array): AttestationResponse {
            return { payload: toBase64(bytes), sig: toBase64(sign(null, bytes, privateKey)) };
        },
        payload(payload: AttestationPayload): AttestationResponse {
            return this.bytes(attestationBytes(payload));
        },
    };
}

async function runTests(): Promise<void> {
    await describe('the published registry key', async () => {
        await it('is base64 of exactly 32 raw bytes, the shape an Ed25519 raw import takes', async () => {
            // Empty was the old "not published yet", which fails every seal
            // check with no-key; a key of any other length fails them all as
            // bad-signature. Either one breaks every Spar at once.
            assert.match(PMD_REGISTRY_PUBLIC_KEY, /^[A-Za-z0-9+/]{43}=$/);
            assert.equal(AttestationHolderSchema.shape.key.safeParse(PMD_REGISTRY_PUBLIC_KEY).success, true);
            const raw = Buffer.from(PMD_REGISTRY_PUBLIC_KEY, 'base64');
            assert.equal(raw.length, 32);
            // Round-trips, so no stray character was dropped by the decoder.
            assert.equal(raw.toString('base64'), PMD_REGISTRY_PUBLIC_KEY);
            const key = await globalThis.crypto.subtle.importKey('raw', raw, { name: 'Ed25519' }, false, ['verify']);
            assert.equal(key.type, 'public');
        });

        await it('is what verifyAttestation checks against when no key is passed', async () => {
            // An ephemeral signer is never the register's key, so the default
            // must refuse its attestation as bad-signature, not no-key.
            const key = signer();
            assert.notEqual(key.publicKey, PMD_REGISTRY_PUBLIC_KEY);
            assert.deepEqual(await verifyAttestation(key.payload(makePayload())), { ok: false, reason: 'bad-signature' });
        });
    });

    await describe('attestation verification', async () => {
        await it('returns the genuinely signed payload, including its Pokémon', async () => {
            const key = signer();
            const payload = makePayload();
            assert.deepEqual(await verifyAttestation(key.payload(payload), key.publicKey, NOW), { ok: true, payload });
        });

        await it('verifies exact wire bytes without reserializing parsed JSON', async () => {
            const key = signer();
            const payload = makePayload();
            const bytes = utf8(JSON.stringify(payload, null, 2));
            assert.notDeepEqual(bytes, attestationBytes(payload));
            assert.deepEqual(await verifyAttestation(key.bytes(bytes), key.publicKey, NOW), { ok: true, payload });
        });

        await it('refuses payload tampering, signature tampering and another key', async () => {
            const key = signer();
            const response = key.payload(makePayload());
            const changedPayload = toBase64(attestationBytes(makePayload({ teamName: 'Forged' })));
            const changedSignature = new Uint8Array(Buffer.from(response.sig, 'base64'));
            changedSignature[0] ^= 1;
            for (const [candidate, publicKey] of [
                [{ ...response, payload: changedPayload }, key.publicKey],
                [{ ...response, sig: toBase64(changedSignature) }, key.publicKey],
                [response, signer().publicKey],
            ] as const) {
                assert.deepEqual(await verifyAttestation(candidate, publicKey, NOW), { ok: false, reason: 'bad-signature' });
            }
        });

        await it('catches malformed base64, JSON and schemas before verification', async () => {
            const key = signer();
            const response = key.payload(makePayload());
            for (const candidate of [
                { ...response, payload: '!' },
                { ...response, sig: 'A' },
                key.bytes(utf8('{')),
                key.bytes(utf8('{}')),
                key.bytes(utf8(JSON.stringify({ ...makePayload(), pokemon: [{ level: 101 }] }))),
            ]) {
                assert.deepEqual(await verifyAttestation(candidate, key.publicKey, NOW), { ok: false, reason: 'malformed' });
            }
        });

        await it('fails closed on malformed keys and invalid key/signature lengths', async () => {
            const key = signer();
            const response = key.payload(makePayload());
            for (const publicKey of ['!', toBase64(new Uint8Array(31)), toBase64(new Uint8Array(33))]) {
                assert.deepEqual(await verifyAttestation(response, publicKey, NOW), { ok: false, reason: 'bad-signature' });
            }
            for (const length of [0, 63, 65]) {
                assert.deepEqual(await verifyAttestation({ ...response, sig: toBase64(new Uint8Array(length)) }, key.publicKey, NOW), { ok: false, reason: 'bad-signature' });
            }
        });

        await it('rejects a missing key before even decoding malformed input', async () => {
            assert.deepEqual(await verifyAttestation({ payload: '!', sig: '!' }, '', NOW), { ok: false, reason: 'no-key' });
        });

        await it('expires at the fixed clock boundary and rejects an invalid expiry', async () => {
            const key = signer();
            const valid = makePayload({ expiresAt: new Date(NOW.getTime() + 1).toISOString() });
            assert.deepEqual(await verifyAttestation(key.payload(valid), key.publicKey, NOW), { ok: true, payload: valid });
            for (const expiresAt of [NOW.toISOString(), new Date(NOW.getTime() - 1).toISOString(), 'not-a-date']) {
                assert.deepEqual(await verifyAttestation(key.payload(makePayload({ expiresAt })), key.publicKey, NOW), { ok: false, reason: 'expired' });
            }
        });

        await it('returns a signed holder key, and still verifies a payload without one', async () => {
            const key = signer();
            // An ephemeral device key, encoded the way the client sends it.
            const device = signer().publicKey;
            const withHolder = makePayload({ holder: { alg: 'Ed25519', key: device } });
            const check = await verifyAttestation(key.payload(withHolder), key.publicKey, NOW);
            assert.deepEqual(check, { ok: true, payload: withHolder });
            assert.deepEqual(check.payload.holder, { alg: 'Ed25519', key: device });

            const legacy = makePayload();
            assert.equal('holder' in legacy, false);
            const legacyCheck = await verifyAttestation(key.payload(legacy), key.publicKey, NOW);
            assert.deepEqual(legacyCheck, { ok: true, payload: legacy });
            assert.equal(legacyCheck.payload.holder, undefined);
        });

        await it('refuses a holder key the signature covers but tampering changed', async () => {
            const key = signer();
            const response = key.payload(makePayload({ holder: { alg: 'Ed25519', key: signer().publicKey } }));
            const swapped = toBase64(attestationBytes(makePayload({ holder: { alg: 'Ed25519', key: signer().publicKey } })));
            assert.deepEqual(await verifyAttestation({ ...response, payload: swapped }, key.publicKey, NOW), { ok: false, reason: 'bad-signature' });
        });

        await it('treats a signed but malformed holder as malformed', async () => {
            const key = signer();
            const device = signer().publicKey;
            for (const holder of [
                { alg: 'ed25519', key: device },
                { alg: 'Ed25519' },
                { alg: 'Ed25519', key: toBase64(new Uint8Array(31)) },
                { alg: 'Ed25519', key: toBase64(new Uint8Array(33)) },
                { alg: 'Ed25519', key: device.slice(0, -1) },
                { alg: 'Ed25519', key: `${device.slice(0, -2)}!=` },
            ]) {
                const bytes = utf8(JSON.stringify({ ...makePayload(), holder }));
                assert.deepEqual(await verifyAttestation(key.bytes(bytes), key.publicKey, NOW), { ok: false, reason: 'malformed' });
            }
        });

        await it('reports a forged expired payload as bad-signature before expiry', async () => {
            const key = signer();
            const response = key.payload(makePayload());
            const forged = { ...response, payload: toBase64(attestationBytes(makePayload({ expiresAt: NOW.toISOString() }))) };
            assert.deepEqual(await verifyAttestation(forged, key.publicKey, NOW), { ok: false, reason: 'bad-signature' });
        });
    });
}

runTests().catch((error: unknown) => {
    console.error(error);
    process.exitCode = 1;
});
