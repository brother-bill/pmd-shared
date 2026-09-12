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
 * EMPTY UNTIL AN OPERATOR FILLS IT IN, on purpose. A key committed here by
 * whoever wrote the feature is a key whose private half was generated on a
 * developer's laptop, and one that *looks* real is worse than one that
 * obviously is not. `verifyAttestation` refuses rather than guesses while
 * this is blank.
 *
 * The generation flow, run once per deployment:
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
 * refuses to boot at all if the private half does not match a non-empty value
 * here — a server signing with a key nobody can verify is a battle surface
 * that fails for every player at once, and it should fail at deploy instead.
 */
// Annotated `string`, not left to infer the empty literal: an operator edits
// this value, so every reader has to treat it as "some key, possibly none"
// rather than as the constant `''` a compiler would otherwise fold away.
export const PMD_REGISTRY_PUBLIC_KEY: string = '';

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

/** The statement that gets signed. */
export const AttestationPayloadSchema = z.object({
    user: z.number().int(),
    teamName: z.string(),
    rankTier: z.number().int().min(1),
    issuedAt: z.string(),
    expiresAt: z.string(),
    pokemon: z.array(AttestedPokemonSchema),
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

/** Canonical bytes for a payload — what gets signed, and what gets verified. */
export function attestationBytes(payload: AttestationPayload): Uint8Array {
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

    let signed: Uint8Array;
    let signature: Uint8Array;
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
