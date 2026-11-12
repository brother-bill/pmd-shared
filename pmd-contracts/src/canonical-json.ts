/**
 * Canonical JSON, shared verbatim by the client and api-time.
 *
 * Two things in this epic are signed or hashed: the register's mirror (so an
 * attestation can name a specific state of a specific Pokémon) and the
 * attestation payload itself. Both are verified on the other side of the
 * wire, which means the two halves must serialise the same object to the same
 * *bytes* — and `JSON.stringify` does not promise that. It preserves
 * insertion order, so `{a,b}` and `{b,a}` are the same object and different
 * strings, and a hash over one would not verify against the other.
 *
 * So: keys sorted, no whitespace, no room for a second spelling. This file is
 * the single implementation; neither half may re-inline it, because a hash
 * function that exists twice is a hash function that will eventually disagree
 * with itself.
 */

/** Anything that survives a canonical round-trip. */
export type CanonicalValue =
    | string
    | number
    | boolean
    | null
    | CanonicalValue[]
    | { [key: string]: CanonicalValue };

/**
 * Deterministic JSON: object keys in code-unit order, arrays in their own
 * order (an array's order is data, not incidental), no insignificant space.
 *
 * Throws on values JSON cannot round-trip identically on both sides —
 * `undefined`, `NaN`, `Infinity`, functions, symbols. Silently dropping them,
 * the way `JSON.stringify` does, is how a payload comes to hash differently
 * from the payload someone thought they signed.
 *
 * api-time's `stableStringify` (`src/utils/request-hash.ts`) is not a copy
 * of this to fold in: it hashes an idempotent request body that never leaves
 * the process, and must treat `{ qty: undefined }` and `{}` as one request.
 */
export function canonicalJson(value: unknown): string {
    return serialize(value, []);
}

function serialize(value: unknown, path: string[]): string {
    if (value === null) return 'null';

    switch (typeof value) {
        case 'string':
            return JSON.stringify(value);
        case 'boolean':
            return value ? 'true' : 'false';
        case 'number':
            if (!Number.isFinite(value)) {
                throw new TypeError(`canonicalJson: non-finite number at ${pathOf(path)}`);
            }
            // `-0` and `0` are the same JSON number but stringify differently.
            return JSON.stringify(value === 0 ? 0 : value);
        case 'object':
            break;
        default:
            throw new TypeError(`canonicalJson: unsupported ${typeof value} at ${pathOf(path)}`);
    }

    if (Array.isArray(value)) {
        return `[${value.map((entry, i) => serialize(entry, [...path, String(i)])).join(',')}]`;
    }

    const record = value as Record<string, unknown>;
    const keys = Object.keys(record).sort();
    const parts = keys.map(key => {
        const entry = record[key];
        if (entry === undefined) {
            // `JSON.stringify` omits these. Omitting one side's key and not
            // the other's is precisely the drift this file exists to stop, so
            // say so instead of guessing which side meant it.
            throw new TypeError(`canonicalJson: undefined at ${pathOf([...path, key])}`);
        }
        return `${JSON.stringify(key)}:${serialize(entry, [...path, key])}`;
    });
    return `{${parts.join(',')}}`;
}

function pathOf(path: string[]): string {
    return path.length ? path.join('.') : '<root>';
}

// ── digests ─────────────────────────────────────────────────────────────────

const HEX = '0123456789abcdef';

/** Lowercase hex of a byte array (`Buffer.toString('hex')` without Buffer). */
export function toHex(bytes: Uint8Array): string {
    let out = '';
    for (const byte of bytes) out += HEX[byte >> 4] + HEX[byte & 15];
    return out;
}

/** Base64 of a byte array, in both a browser and Node. */
export function toBase64(bytes: Uint8Array): string {
    let binary = '';
    for (const byte of bytes) binary += String.fromCharCode(byte);
    return btoa(binary);
}

/** Bytes back from base64, in both a browser and Node. */
export function fromBase64(base64: string): Uint8Array<ArrayBuffer> {
    const binary = atob(base64);
    const out = new Uint8Array(binary.length);
    for (let i = 0; i < binary.length; i++) out[i] = binary.charCodeAt(i);
    return out;
}

/** UTF-8 bytes of a string. */
export function utf8(text: string): Uint8Array<ArrayBuffer> {
    return new TextEncoder().encode(text);
}

/**
 * SHA-256 of a value's canonical JSON, as lowercase hex.
 *
 * WebCrypto rather than node:crypto so this is one function both halves call
 * — `globalThis.crypto.subtle` is standard in browsers and in Node ≥ 20.
 */
export async function canonicalHash(value: unknown): Promise<string> {
    const digest = await globalThis.crypto.subtle.digest('SHA-256', utf8(canonicalJson(value)));
    return toHex(new Uint8Array(digest));
}
