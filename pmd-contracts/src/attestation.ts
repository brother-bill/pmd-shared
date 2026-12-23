import { z } from 'zod';
import { canonicalJson, fromBase64, utf8 } from './canonical-json';

/**
 * Roster attestation (design doc 28 §6).
 *
 * The register decides which Pokémon are verified, but the *other player* in
 * a battle is the one who needs to know. They cannot ask our server — the two
 * clients talk peer-to-peer, and MP-1 says nothing a peer asserts may become
 * a permanent unlock anyway. So the server hands its own player a signed,
 * short-lived statement of what they hold, and the peer verifies the
 * signature against a key published here, in the contracts both halves
 * already load.
 *
 * That is the entire trust model, and it is deliberately narrow: an
 * attestation proves "this server minted these, in this state, recently". It
 * proves nothing about the match, and it expires in a day so a leaked one
 * ages out on its own.
 */

/**
 * Ed25519 public key that signs attestations — base64 of the raw 32 bytes.
 *
 * The production register's key, published 2026-12-19: the owner derived it
 * from the private half held as `PMD_REGISTRY_PRIVATE_KEY` in the production
 * vault. It was empty until then, so every Spar seal check failed with
 * `no-key`; `verifyAttestation` still refuses rather than guesses when a
 * caller hands it an empty key.
 *
 * Rotation is the same flow, run by an operator, never by whoever is writing
 * a feature (a private half generated on a developer's laptop is not the
 * register's key):
 *
 * ```sh
 * # private half → the PMD_REGISTRY_PRIVATE_KEY env var (PKCS#8 PEM)
 * openssl genpkey -algorithm ed25519 -out pmd-registry.pem
 *
 * # public half → the constant below (base64 of the raw 32 bytes)
 * openssl pkey -in pmd-registry.pem -pubout -outform DER | tail -c 32 | base64
 * ```
 *
 * api-time refuses to boot in production without the private half, and
 * refuses to boot with a CONFIGURED private half that does not match this
 * value: a server signing with a key nobody can verify is a battle surface
 * that fails for every player at once, and it should fail at deploy instead.
 * Outside production, a server with no private half signs with an ephemeral
 * key and only warns, so its attestations never verify against this one; a
 * client that verifies a local server's attestations takes that server's
 * public half from its own configuration (pmd-online: the registry service's
 * public-key token), never from here.
 */
export const PMD_REGISTRY_PUBLIC_KEY = '9u8sXFx0I4rAeAF8Ene6q+s+sZvtiSoRO3idvzy8dmw=';

/** How long an attestation is good for (owner's brief: +24h). */
export const ATTESTATION_TTL_MS = 24 * 60 * 60 * 1000;

/** One Pokémon, as it appears inside a signed payload. */
export const AttestedPokemonSchema = z.object({
    id: z.string(),
    species: z.string(),
    dexNo: z.number().int().min(0).max(1025),
    shiny: z.boolean(),
    /**
     * Hash of the mirrored mutable state at the last sync, or null when the
     * row has never been synced. Null is honest rather than convenient: it
     * says "the server has never seen this one played", which a peer may
     * reasonably decline to battle.
     */
    mirrorHash: z.string().nullable(),
    level: z.number().int().min(1).max(100),
    moves: z.array(z.string()).max(4),
});
export type AttestedPokemon = z.infer<typeof AttestedPokemonSchema>;

/**
 * A device public key the server signed into an attestation (doc 62 §3).
 *
 * What it means, exactly: whoever held this account's login at `issuedAt`
 * registered this device key. That is account control plus the server's
 * snapshot of the roster beside it — not proof that anyone fought, won or
 * played anything, and not revocable inside the attestation's 24 h.
 *
 * Unrelated to `RegisteredPokemonSchema.holder`, which says where a register
 * row currently sits (roster, vault, …). Same word, different question.
 *
 * `key` is base64 of the raw 32 bytes, the same encoding as
 * `PMD_REGISTRY_PUBLIC_KEY`; 32 bytes is always 43 characters and one `=`.
 */
export const AttestationHolderSchema = z.object({
    alg: z.literal('Ed25519'),
    key: z.string().regex(/^[A-Za-z0-9+/]{43}=$/),
});
export type AttestationHolder = z.infer<typeof AttestationHolderSchema>;

/** The statement that gets signed. */
export const AttestationPayloadSchema = z.object({
    user: z.number().int(),
    teamName: z.string(),
    rankTier: z.number().int().min(1),
    issuedAt: z.string(),
    expiresAt: z.string(),
    pokemon: z.array(AttestedPokemonSchema),
    /**
     * Optional, and additive: `GET /pmd/registry/attestation` never sets it,
     * and a payload without it verifies exactly as before. Only the holder-key
     * POST signs one in. See `AttestationHolderSchema` for what it does and
     * does not prove.
     */
    holder: AttestationHolderSchema.optional(),
});
export type AttestationPayload = z.infer<typeof AttestationPayloadSchema>;

/**
 * GET /pmd/registry/attestation.
 *
 * The payload travels base64-encoded rather than as JSON, and this is not
 * decoration: the signature covers exact bytes, and a payload that gets
 * re-serialised on the way through — by a proxy, by a JSON reviver, by the
 * client's own parse-and-stringify — no longer verifies. Base64 makes the
 * signed bytes the thing that actually crosses the wire.
 */
export const AttestationResponseSchema = z.object({
    payload: z.string(),
    sig: z.string(),
});
export type AttestationResponse = z.infer<typeof AttestationResponseSchema>;

/**
 * `POST /pmd/registry/attestation` (doc 62 §3): the device's Ed25519 public
 * key, base64 of the raw 32 bytes, to sign into the attestation as its
 * `holder`. Only the type is checked here. Whether the string is such a key is
 * the server's keyed 400 (api-time `holder-key.ts`), so every bad key reaches
 * the client as one code rather than as a zod issue list for some and a code
 * for others. Unknown fields are stripped, as on every pmd request.
 *
 * The one bound is a ceiling on the body, as every request string has (the
 * contract's `request-body-bounds` rule): a key is 44 characters, so no
 * client holding one comes near it, and only a string no key could be is
 * refused here rather than by the keyed check.
 */
export const AttestationRequestSchema = z.object({ holderKey: z.string().max(1024) });

/** Canonical bytes for a payload — what gets signed, and what gets verified. */
export function attestationBytes(payload: AttestationPayload): Uint8Array<ArrayBuffer> {
    return utf8(canonicalJson(payload));
}

/** Why an attestation was rejected. `ok` payloads carry the parsed statement. */
export type AttestationCheck =
    | { ok: true; payload: AttestationPayload }
    | { ok: false; reason: 'no-key' | 'malformed' | 'bad-signature' | 'expired' };

/**
 * Verify an attestation handed over by a peer.
 *
 * Order matters. The signature is checked before the expiry, so a tampered
 * `expiresAt` cannot turn a forgery into a merely-stale rejection and get
 * itself retried; and the payload is re-parsed from the *signed bytes* rather
 * than trusted as handed over, so nothing outside the signature can influence
 * what the caller ends up holding.
 *
 * `now` is a parameter so a caller can test the boundary without moving the
 * clock — and so it is obvious that expiry is judged against the verifier's
 * clock, which is the only one it can trust.
 */
export async function verifyAttestation(
    response: AttestationResponse,
    publicKeyBase64: string = PMD_REGISTRY_PUBLIC_KEY,
    now: Date = new Date(),
): Promise<AttestationCheck> {
    if (!publicKeyBase64) return { ok: false, reason: 'no-key' };

    let signed: Uint8Array<ArrayBuffer>;
    let signature: Uint8Array<ArrayBuffer>;
    let payload: AttestationPayload;
    try {
        signed = fromBase64(response.payload);
        signature = fromBase64(response.sig);
        payload = AttestationPayloadSchema.parse(
            JSON.parse(new TextDecoder().decode(signed)) as unknown,
        );
    } catch {
        return { ok: false, reason: 'malformed' };
    }

    let verified: boolean;
    try {
        const key = await globalThis.crypto.subtle.importKey(
            'raw',
            fromBase64(publicKeyBase64),
            { name: 'Ed25519' },
            false,
            ['verify'],
        );
        verified = await globalThis.crypto.subtle.verify(
            { name: 'Ed25519' },
            key,
            signature,
            signed,
        );
    } catch {
        // A malformed key or signature length throws rather than returning
        // false; either way the caller learns nothing verified.
        return { ok: false, reason: 'bad-signature' };
    }
    if (!verified) return { ok: false, reason: 'bad-signature' };

    const expiresAt = Date.parse(payload.expiresAt);
    if (!Number.isFinite(expiresAt) || expiresAt <= now.getTime()) {
        return { ok: false, reason: 'expired' };
    }

    return { ok: true, payload };
}
