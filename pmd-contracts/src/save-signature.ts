import { z } from 'zod';
import { canonicalHash, canonicalJson, fromBase64, utf8 } from './canonical-json';
import { SaveProgressSummarySchema, saveProgressSummary } from './save-progress';
import { SaveSlotIdSchema, saveSlotOf } from './save-slots';

/**
 * Signed save files (parent #5690, owner 2026-12-06): a server signature on
 * an exported save, not encryption. Anyone can still read and edit the file;
 * what the signature tells a reader is whether the save is exactly what the
 * server held when it signed it.
 *
 * Two signed statements, both Ed25519 over canonical JSON (`canonical-json.ts`,
 * the `attestation.ts` precedent), both browser-safe (WebCrypto, never
 * `node:crypto`):
 *
 * - **The file signature** (`SaveFileSignedSchema`, beside the save in the
 *   `pmd-online-save` envelope): "this account's slot N, at this revision,
 *   was exactly this save". `verifySaveFile` checks it.
 * - **The lineage stamp** (`SaveStampSchema`, inside the save as its
 *   `verifiedBase`): "this save descends from one the server held, and that
 *   one had these figures". The client copies it forward on every save, so a
 *   save edited since still says which verified state it was built on, and
 *   how far its figures have moved from it. `verifySaveStamp` checks it.
 *
 * Signing itself stays in api-time, which holds the private keys; this file
 * only builds the bytes both halves sign and verify.
 *
 * This file must not import `save-schema.ts` at run time: that file's
 * `PmdSaveBlobSchema` holds `SaveStampSchema`, so an import back would be a
 * cycle that leaves one of the two undefined at load. The few primitives the
 * stamp shares with it (`SaveAccountIdSchema`, `SaveRevisionSchema`, the
 * stamp-string bound) are restated below, each with the rule it mirrors.
 */

/** `SaveAccountIdSchema`'s rule (save-schema.ts), restated: see the file's docblock. */
const AccountIdSchema = z.number().int().positive();
/** `SaveRevisionSchema`'s rule (save-schema.ts), restated: see the file's docblock. */
const RevisionSchema = z.number().int().nonnegative();
/** A timestamp, bounded as the save's own (`SAVE_LIMITS.stampMax`, 64). */
const StampSchema = z.string().max(64);

/** Bounds on the signature fields, which ride inside every save the client pushes. */
export const SAVE_SIGNATURE_LIMITS = {
    /** A key id names a key in the keyring; operators pick short ones (`2026-12`). */
    keyIdMax: 64,
    /** An Ed25519 signature is 64 bytes, 88 characters of base64; room to spare, not to grow. */
    signatureMax: 128,
} as const;

const KeyIdSchema = z.string().min(1).max(SAVE_SIGNATURE_LIMITS.keyIdMax);
const SignatureSchema = z.string().max(SAVE_SIGNATURE_LIMITS.signatureMax);

/**
 * The hash a signature names a save by: SHA-256 hex of the canonical JSON of
 * the save without `slots` (the parked slots, written by the server alone and
 * never part of one slot's save) and `verifiedBase` (the stamp, which names
 * this very hash and so cannot be inside it).
 *
 * The save goes through a JSON round-trip first, so a key holding `undefined`
 * (which `canonicalJson` refuses) hashes as the absent key it becomes in any
 * file or request body.
 */
export async function saveBlobHash(blob: unknown): Promise<string> {
    const plain = JSON.parse(JSON.stringify(blob ?? null)) as unknown;
    if (isRecord(plain)) {
        const { slots: _parked, verifiedBase: _stamp, ...save } = plain;
        return canonicalHash(save);
    }
    return canonicalHash(plain);
}

/**
 * What a save held at the moment it was stamped, in counts and totals only.
 * The stamp signs these so a reader can compare a save's figures now with the
 * verified state it grew from, without the server keeping a copy of that state.
 *
 * `saveProgressSummary`'s figures (save-progress.ts) plus four more.
 */
export const SaveBaseFiguresSchema = SaveProgressSummarySchema.extend({
    /** `profile.rankPoints`. */
    rankPoints: z.number().int().nonnegative(),
    /** Every roster entry's `xp`, summed. */
    totalXp: z.number().int().nonnegative(),
    /** Roster entries with `shiny: true`. */
    shinyCount: z.number().int().nonnegative(),
    /** `progress.highestUnlockedIndex` (0 when the save has none). */
    highestUnlockedIndex: z.number().int().nonnegative(),
});
export type SaveBaseFigures = z.infer<typeof SaveBaseFiguresSchema>;

/**
 * The figures of a save, read as defensively as `saveProgressSummary`: a
 * field of the wrong type counts as nothing, so a malformed save never throws
 * the export or the stamp it rides on.
 */
export function saveBaseFigures(blob: unknown): SaveBaseFigures {
    const save = recordOf(blob);
    const roster = Array.isArray(save['roster']) ? (save['roster'] as unknown[]).map(recordOf) : [];
    return {
        ...saveProgressSummary(blob),
        rankPoints: wholeOf(recordOf(save['profile'])['rankPoints']),
        totalXp: roster.reduce((sum, entry) => sum + wholeOf(entry['xp']), 0),
        shinyCount: roster.filter(entry => entry['shiny'] === true).length,
        highestUnlockedIndex: wholeOf(recordOf(save['progress'])['highestUnlockedIndex']),
    };
}

/**
 * The lineage stamp: the server's signed statement about one state of one
 * slot, carried inside the save as `verifiedBase`.
 *
 * - `origin`: `cloud-save` when the server stamped a save it stored or served
 *   (`SaveResponse.verifiedBase`), `export` when it stamped the save it signed
 *   into a file (`POST /pmd/save/export`).
 * - `accountId`, `slot`, `revision`, `savedAt`: which save, at which revision.
 * - `blobHash`: `saveBlobHash` of that save.
 * - `stampedAt`: when the server stamped it.
 * - `figures`: `saveBaseFigures` of that save.
 * - `keyId`, `signature`: the keyring entry that signed it, and the Ed25519
 *   signature (base64) over `saveStampSigningBytes`.
 */
export const SaveStampSchema = z.object({
    v: z.literal(1),
    origin: z.enum(['cloud-save', 'export']),
    accountId: AccountIdSchema,
    slot: SaveSlotIdSchema,
    revision: RevisionSchema,
    savedAt: StampSchema,
    blobHash: z.string().max(64),
    stampedAt: StampSchema,
    figures: SaveBaseFiguresSchema,
    keyId: KeyIdSchema,
    signature: SignatureSchema,
});
export type SaveStamp = z.infer<typeof SaveStampSchema>;

/** The bytes a stamp's signature covers: its canonical JSON without `signature`. */
export function saveStampSigningBytes(stamp: Omit<SaveStamp, 'signature'> & { signature?: string }): Uint8Array<ArrayBuffer> {
    const { signature: _signature, ...signed } = stamp;
    return utf8(canonicalJson(signed));
}

/**
 * What an exported save file's signature covers, beside the envelope's
 * `format` and `formatVersion` (`saveFileSigningBytes`). `blobHash` is
 * `saveBlobHash` of the file's `save`.
 */
export const SaveFileSignedSchema = z.object({
    accountId: AccountIdSchema,
    slot: SaveSlotIdSchema,
    savedAt: StampSchema,
    revision: RevisionSchema,
    blobHash: z.string().max(64),
    signedAt: StampSchema,
});
export type SaveFileSigned = z.infer<typeof SaveFileSignedSchema>;

/** The envelope fields a file signature covers or names, and the save it names. */
export interface SignableSaveFile {
    readonly format: string;
    readonly formatVersion: number;
    readonly save?: unknown;
    readonly signed?: SaveFileSigned;
    readonly keyId?: string;
    readonly signature?: string;
}

/** The bytes a file's signature covers: canonical JSON of `{ format, formatVersion, ...signed }`. */
export function saveFileSigningBytes(file: { readonly format: string; readonly formatVersion: number; readonly signed: SaveFileSigned }): Uint8Array<ArrayBuffer> {
    return utf8(canonicalJson({ format: file.format, formatVersion: file.formatVersion, ...file.signed }));
}

/**
 * The public keys a save signature may be checked against, by key id:
 * `publicKey` is base64 of the raw 32-byte Ed25519 key (the
 * `PMD_REGISTRY_PUBLIC_KEY` encoding). A `retired` key no longer signs, but
 * what it signed still verifies, as `signed-retired-key`.
 */
export type SaveSigningKeyring = Readonly<Record<string, { readonly publicKey: string; readonly retired: boolean }>>;

/**
 * A signature check's answer:
 *
 * - `signed`: a current key signed exactly this.
 * - `signed-retired-key`: a retired key did. Genuine, but old.
 * - `signature-mismatch`: something claims a signature and it does not hold:
 *   the bytes changed, the key id is not in the keyring, the hash does not
 *   name this save, or the signature fields are incomplete or malformed.
 * - `unsigned`: nothing claims a signature (every file from before #5690).
 */
export type SaveSignatureCheck = 'signed' | 'signed-retired-key' | 'signature-mismatch' | 'unsigned';

/**
 * Check an exported save file's signature against `keyring`.
 *
 * Pass the file as read (its parsed JSON, or `readSaveImport`'s blob and
 * `envelope` put back together); the hash is taken of its `save` here, and
 * must be the one the signature names. The save's own `slot` and `savedAt`
 * must be the signed ones too.
 */
export async function verifySaveFile(file: SignableSaveFile, keyring: SaveSigningKeyring): Promise<SaveSignatureCheck> {
    const { signed, keyId, signature } = file;
    if (signed === undefined && keyId === undefined && signature === undefined) return 'unsigned';

    const parsed = SaveFileSignedSchema.safeParse(signed);
    if (!parsed.success || typeof keyId !== 'string' || typeof signature !== 'string') return 'signature-mismatch';
    const statement = parsed.data;

    const save = recordOf(file.save);
    if (saveSlotOf(save) !== statement.slot || save['savedAt'] !== statement.savedAt) return 'signature-mismatch';
    let blobHash: string;
    try {
        blobHash = await saveBlobHash(file.save);
    } catch {
        return 'signature-mismatch';
    }
    if (blobHash !== statement.blobHash) return 'signature-mismatch';

    const bytes = saveFileSigningBytes({ format: file.format, formatVersion: file.formatVersion, signed: statement });
    return checkSignature(bytes, keyId, signature, keyring);
}

/** What a stamp must be about, when the reader knows: the account and slot it reads. */
export interface SaveStampExpectation {
    readonly accountId?: number;
    readonly slot?: number;
}

/**
 * Check a lineage stamp (`verifiedBase`) against `keyring`.
 *
 * The stamp names a save the server held, not the save carrying it (which
 * has usually moved on since), so no hash is compared here. `expected` holds
 * it to the account and slot the reader is looking at: a genuine stamp of
 * slot 2 copied into slot 1's save is a `signature-mismatch` for slot 1.
 */
export async function verifySaveStamp(
    stamp: unknown,
    keyring: SaveSigningKeyring,
    expected: SaveStampExpectation = {},
): Promise<SaveSignatureCheck> {
    if (stamp === undefined || stamp === null) return 'unsigned';
    const parsed = SaveStampSchema.safeParse(stamp);
    if (!parsed.success) return 'signature-mismatch';
    const statement = parsed.data;
    if (expected.accountId !== undefined && statement.accountId !== expected.accountId) return 'signature-mismatch';
    if (expected.slot !== undefined && statement.slot !== expected.slot) return 'signature-mismatch';
    return checkSignature(saveStampSigningBytes(statement), statement.keyId, statement.signature, keyring);
}

async function checkSignature(
    bytes: Uint8Array<ArrayBuffer>,
    keyId: string,
    signature: string,
    keyring: SaveSigningKeyring,
): Promise<SaveSignatureCheck> {
    // An own key only: `toString` or `__proto__` is no key id.
    const key = Object.prototype.hasOwnProperty.call(keyring, keyId) ? keyring[keyId] : undefined;
    if (key === undefined) return 'signature-mismatch';
    let verified: boolean;
    try {
        const publicKey = await globalThis.crypto.subtle.importKey(
            'raw',
            fromBase64(key.publicKey),
            { name: 'Ed25519' },
            false,
            ['verify'],
        );
        verified = await globalThis.crypto.subtle.verify({ name: 'Ed25519' }, publicKey, fromBase64(signature), bytes);
    } catch {
        // A malformed key, or a signature that is not base64 or not 64 bytes,
        // throws rather than answering false: nothing verified either way.
        return 'signature-mismatch';
    }
    if (!verified) return 'signature-mismatch';
    return key.retired ? 'signed-retired-key' : 'signed';
}

function isRecord(value: unknown): value is Record<string, unknown> {
    return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function recordOf(value: unknown): Record<string, unknown> {
    return isRecord(value) ? value : {};
}

function wholeOf(value: unknown): number {
    return typeof value === 'number' && Number.isInteger(value) && value > 0 ? value : 0;
}
