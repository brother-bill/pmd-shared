import assert from 'node:assert/strict';
import { createPrivateKey, createPublicKey, sign } from 'node:crypto';
import { describe, it } from 'node:test';
import {
    PMD_SAVE_FILE_FORMAT,
    PMD_SAVE_FILE_FORMAT_VERSION,
    PmdSaveBlobSchema,
    SAVE_SCHEMA_VERSION,
    SaveStampSchema,
    saveBaseFigures,
    saveBlobHash,
    saveFileSigningBytes,
    saveStampSigningBytes,
    toBase64,
    toHex,
    verifySaveFile,
    verifySaveStamp,
} from '../src';
import type { SaveFileSigned, SaveSigningKeyring, SaveStamp, SignableSaveFile } from '../src';

/**
 * Parent #5690: the signed save file and the lineage stamp. api-time signs
 * with Node; the shared, browser-safe implementation verifies. The keys are
 * derived from fixed seeds (RFC 8032 §7.1's test vectors), so every run signs
 * the same bytes with the same key.
 */

/** RFC 8032 §7.1, TEST 1 and TEST 2: secret keys and the public keys they derive. */
const SEED_1 = '9d61b19deffd5a60ba844af492ec2cc44449c5697b326919703bac031cae7f60';
const PUBLIC_1 = 'd75a980182b10ab7d54bfed3c964073a0ee172f3daa62325af021a68f707511a';
const SEED_2 = '4ccd089b28ff96da9db6c346ec114e0f5b8a319f35aba624da8cf6ed4fb8a6fb';

/** PKCS#8 DER prefix of an Ed25519 private key; the 32-byte seed follows it. */
const PKCS8_ED25519 = '302e020100300506032b657004220420';

function signer(seedHex: string) {
    const privateKey = createPrivateKey({ key: Buffer.from(PKCS8_ED25519 + seedHex, 'hex'), format: 'der', type: 'pkcs8' });
    const rawPublicKey = createPublicKey(privateKey).export({ type: 'spki', format: 'der' }).subarray(-32);
    return {
        publicKey: toBase64(rawPublicKey),
        sign: (bytes: Uint8Array): string => toBase64(sign(null, bytes, privateKey)),
    };
}

const KEY_1 = signer(SEED_1);
const KEY_2 = signer(SEED_2);
const KEYRING: SaveSigningKeyring = {
    '2026-12': { publicKey: KEY_1.publicKey, retired: false },
    '2026-06': { publicKey: KEY_2.publicKey, retired: true },
};

const STAMP = '2026-12-01T10:00:00.000Z';

function blob(extra: Record<string, unknown> = {}): Record<string, unknown> {
    return {
        profile: { id: 'profile', teamName: 'Team Ember', money: 120, bankMoney: 400, rankPoints: 35, storyFlags: {}, updatedAt: STAMP },
        roster: [
            { id: 'hero', species: 'Riolu', dexNo: 447, level: 12, xp: 900, moves: ['Quick Attack'], partySlot: 0, isBossRecruit: false, shiny: true, recruitedAt: STAMP },
            { id: 'partner', species: 'Pikachu', dexNo: 25, level: 10, xp: 600, moves: ['Thunder Shock'], partySlot: 1, isBossRecruit: false, recruitedAt: STAMP },
            { id: 'third', species: 'Eevee', dexNo: 133, level: 5, xp: 40, moves: ['Tackle'], partySlot: -1, isBossRecruit: false, shiny: false, recruitedAt: STAMP },
        ],
        bag: [],
        storage: [],
        progress: { id: 'main', highestUnlockedIndex: 4, clearedIds: ['beach-cave', 'drenched-bluff'], updatedAt: STAMP },
        missions: [],
        savedAt: STAMP,
        schemaVersion: SAVE_SCHEMA_VERSION,
        slot: 2,
        ...extra,
    };
}

async function signedOf(save: Record<string, unknown>, overrides: Partial<SaveFileSigned> = {}): Promise<SaveFileSigned> {
    return {
        accountId: 42,
        slot: 2,
        savedAt: STAMP,
        revision: 7,
        blobHash: await saveBlobHash(save),
        signedAt: '2026-12-08T09:00:00.000Z',
        ...overrides,
    };
}

/** A file as api-time's export would build it, signed by `key` under `keyId`. */
async function signedFile(save = blob(), keyId = '2026-12', key = KEY_1): Promise<SignableSaveFile & { signed: SaveFileSigned }> {
    const signed = await signedOf(save);
    const unsigned = { format: PMD_SAVE_FILE_FORMAT, formatVersion: PMD_SAVE_FILE_FORMAT_VERSION, save, signed };
    return { ...unsigned, keyId, signature: key.sign(saveFileSigningBytes(unsigned)) };
}

async function stampOf(save: Record<string, unknown>, overrides: Partial<Omit<SaveStamp, 'signature'>> = {}, key = KEY_1): Promise<SaveStamp> {
    const unsigned: Omit<SaveStamp, 'signature'> = {
        v: 1,
        origin: 'export',
        accountId: 42,
        slot: 2,
        revision: 7,
        savedAt: STAMP,
        blobHash: await saveBlobHash(save),
        stampedAt: '2026-12-08T09:00:00.000Z',
        figures: saveBaseFigures(save),
        keyId: '2026-12',
        ...overrides,
    };
    return { ...unsigned, signature: key.sign(saveStampSigningBytes(unsigned)) };
}

/** `value` with its top-level keys, and its profile's, in reverse order. */
function reordered(value: Record<string, unknown>): Record<string, unknown> {
    const reverse = (record: Record<string, unknown>) => Object.fromEntries(Object.entries(record).reverse());
    return reverse({ ...value, profile: reverse(value['profile'] as Record<string, unknown>) });
}

void describe('the test keys', () => {
    void it('derive from the fixed RFC 8032 seed', () => {
        assert.equal(toHex(Buffer.from(KEY_1.publicKey, 'base64')), PUBLIC_1);
    });
});

void describe('saveBlobHash', () => {
    void it('does not change with key order', async () => {
        const save = blob();
        const shuffled = reordered(save);
        assert.notEqual(JSON.stringify(shuffled), JSON.stringify(save));
        assert.equal(await saveBlobHash(shuffled), await saveBlobHash(save));
        assert.match(await saveBlobHash(save), /^[0-9a-f]{64}$/);
    });

    void it('leaves out the parked slots and the stamp, and nothing else', async () => {
        const save = blob();
        const hash = await saveBlobHash(save);
        assert.equal(await saveBlobHash({ ...save, slots: { 1: blob({ slot: 1 }) } }), hash);
        assert.equal(await saveBlobHash({ ...save, verifiedBase: await stampOf(save) }), hash);
        assert.notEqual(await saveBlobHash({ ...save, savedAt: '2026-12-01T10:00:01.000Z' }), hash);
    });

    void it('hashes an undefined value as the absent key it is in a file, instead of throwing', async () => {
        const save = blob();
        assert.equal(await saveBlobHash({ ...save, home: undefined }), await saveBlobHash(save));
    });

    void it('is the same before and after the save schema parses the save', async () => {
        const save = blob();
        assert.equal(await saveBlobHash(PmdSaveBlobSchema.parse(save)), await saveBlobHash(save));
    });
});

void describe('saveBaseFigures', () => {
    void it('counts what the stamp signs', () => {
        assert.deepEqual(saveBaseFigures(blob()), {
            storyBeats: 0,
            clearedDungeons: 2,
            rosterSize: 3,
            money: 120,
            bankMoney: 400,
            rankPoints: 35,
            totalXp: 1540,
            shinyCount: 1,
            highestUnlockedIndex: 4,
        });
    });

    void it('reads anything malformed as nothing, without throwing', () => {
        const zero = { storyBeats: 0, clearedDungeons: 0, rosterSize: 0, money: 0, bankMoney: 0, rankPoints: 0, totalXp: 0, shinyCount: 0, highestUnlockedIndex: 0 };
        assert.deepEqual(saveBaseFigures(null), zero);
        assert.deepEqual(saveBaseFigures({ roster: 'many', profile: [], progress: { highestUnlockedIndex: 'x' } }), zero);
        assert.equal(saveBaseFigures({ roster: [null, { xp: 'lots' }, { xp: 5 }] }).totalXp, 5);
    });
});

void describe('verifySaveFile', () => {
    void it('signed: a current key signed exactly this file', async () => {
        assert.equal(await verifySaveFile(await signedFile(), KEYRING), 'signed');
    });

    void it('signed: with its keys in another order, and after a JSON round-trip', async () => {
        const file = await signedFile();
        const shuffled = { ...file, save: reordered(file.save as Record<string, unknown>) };
        assert.equal(await verifySaveFile(shuffled, KEYRING), 'signed');
        assert.equal(await verifySaveFile(JSON.parse(JSON.stringify(file)) as SignableSaveFile, KEYRING), 'signed');
    });

    void it('signature-mismatch: one field of the save edited', async () => {
        const file = await signedFile();
        const save = file.save as Record<string, unknown>;
        const profile = save['profile'] as Record<string, unknown>;
        assert.equal(await verifySaveFile({ ...file, save: { ...save, profile: { ...profile, money: 99_999 } } }, KEYRING), 'signature-mismatch');
    });

    void it('signature-mismatch: one signed field edited, the save untouched', async () => {
        const file = await signedFile();
        assert.equal(await verifySaveFile({ ...file, signed: { ...file.signed, revision: 8 } }, KEYRING), 'signature-mismatch');
        assert.equal(await verifySaveFile({ ...file, signed: { ...file.signed, accountId: 43 } }, KEYRING), 'signature-mismatch');
        assert.equal(await verifySaveFile({ ...file, formatVersion: 2 }, KEYRING), 'signature-mismatch');
    });

    void it('signature-mismatch: the signature itself edited, or not a signature at all', async () => {
        const file = await signedFile();
        const bytes = Buffer.from(file.signature ?? '', 'base64');
        bytes[0] = bytes[0] ^ 1;
        assert.equal(await verifySaveFile({ ...file, signature: bytes.toString('base64') }, KEYRING), 'signature-mismatch');
        assert.equal(await verifySaveFile({ ...file, signature: 'not base64!' }, KEYRING), 'signature-mismatch');
        assert.equal(await verifySaveFile({ ...file, signature: 'AAAA' }, KEYRING), 'signature-mismatch');
    });

    void it('signature-mismatch: a hash that does not name this save, even when signed', async () => {
        const save = blob();
        const signed = await signedOf(save, { blobHash: await saveBlobHash(blob({ savedAt: '2026-11-30T00:00:00.000Z' })) });
        const unsigned = { format: PMD_SAVE_FILE_FORMAT, formatVersion: 1, save, signed };
        const file = { ...unsigned, keyId: '2026-12', signature: KEY_1.sign(saveFileSigningBytes(unsigned)) };
        assert.equal(await verifySaveFile(file, KEYRING), 'signature-mismatch');
    });

    void it('signature-mismatch: a save that is not the signed slot', async () => {
        const file = await signedFile();
        assert.equal(await verifySaveFile({ ...file, save: { ...(file.save as Record<string, unknown>), slot: 1 } }, KEYRING), 'signature-mismatch');
    });

    void it('signed-retired-key: genuine, signed by a key that no longer signs', async () => {
        assert.equal(await verifySaveFile(await signedFile(blob(), '2026-06', KEY_2), KEYRING), 'signed-retired-key');
    });

    void it('signature-mismatch: a key id the keyring does not hold, or holds another key under', async () => {
        assert.equal(await verifySaveFile(await signedFile(blob(), '2027-01'), KEYRING), 'signature-mismatch');
        assert.equal(await verifySaveFile(await signedFile(blob(), 'toString'), KEYRING), 'signature-mismatch');
        assert.equal(await verifySaveFile(await signedFile(blob(), '2026-06', KEY_1), KEYRING), 'signature-mismatch');
        assert.equal(await verifySaveFile(await signedFile(), {}), 'signature-mismatch');
    });

    void it('unsigned: no signature fields at all; a partial set is a mismatch', async () => {
        const { signed, keyId: _keyId, signature: _signature, ...plain } = await signedFile();
        assert.equal(await verifySaveFile(plain, KEYRING), 'unsigned');
        assert.equal(await verifySaveFile({ ...plain, signed }, KEYRING), 'signature-mismatch');
        assert.equal(await verifySaveFile({ ...plain, keyId: '2026-12' }, KEYRING), 'signature-mismatch');
    });
});

void describe('verifySaveStamp', () => {
    void it('signed, and parses as the stamp a save carries', async () => {
        const stamp = await stampOf(blob());
        assert.equal(await verifySaveStamp(stamp, KEYRING), 'signed');
        assert.equal(await verifySaveStamp(stamp, KEYRING, { accountId: 42, slot: 2 }), 'signed');
        assert.deepEqual(SaveStampSchema.parse(stamp), stamp);
        assert.deepEqual(PmdSaveBlobSchema.parse(blob({ verifiedBase: stamp })).verifiedBase, stamp);
    });

    void it('a stamp for slot 2 is not slot 1\'s', async () => {
        const stamp = await stampOf(blob());
        assert.equal(await verifySaveStamp(stamp, KEYRING, { slot: 1 }), 'signature-mismatch');
        assert.equal(await verifySaveStamp({ ...stamp, slot: 1 }, KEYRING), 'signature-mismatch');
        assert.equal(await verifySaveStamp(stamp, KEYRING, { accountId: 43 }), 'signature-mismatch');
    });

    void it('signature-mismatch: a figure, the origin or the signature edited', async () => {
        const stamp = await stampOf(blob());
        assert.equal(await verifySaveStamp({ ...stamp, figures: { ...stamp.figures, shinyCount: 30 } }, KEYRING), 'signature-mismatch');
        assert.equal(await verifySaveStamp({ ...stamp, origin: 'cloud-save' }, KEYRING), 'signature-mismatch');
        assert.equal(await verifySaveStamp({ ...stamp, signature: (await stampOf(blob({ savedAt: 'x' }))).signature }, KEYRING), 'signature-mismatch');
    });

    void it('signed-retired-key, and a mismatch for a key id nobody holds', async () => {
        assert.equal(await verifySaveStamp(await stampOf(blob(), { keyId: '2026-06' }, KEY_2), KEYRING), 'signed-retired-key');
        assert.equal(await verifySaveStamp(await stampOf(blob(), { keyId: '2027-01' }), KEYRING), 'signature-mismatch');
    });

    void it('unsigned when there is no stamp; a mismatch when it is not a stamp', async () => {
        assert.equal(await verifySaveStamp(undefined, KEYRING), 'unsigned');
        assert.equal(await verifySaveStamp(null, KEYRING), 'unsigned');
        assert.equal(await verifySaveStamp({ v: 2 }, KEYRING), 'signature-mismatch');
        assert.equal(await verifySaveStamp('stamp', KEYRING), 'signature-mismatch');
    });

    void it('signs its canonical JSON without the signature, whatever the key order', async () => {
        const stamp = await stampOf(blob());
        const { signature, ...unsigned } = stamp;
        const shuffled = Object.fromEntries(Object.entries(unsigned).reverse()) as Omit<SaveStamp, 'signature'>;
        assert.deepEqual(saveStampSigningBytes(stamp), saveStampSigningBytes(shuffled));
        assert.ok(!new TextDecoder().decode(saveStampSigningBytes(stamp)).includes(signature));
    });
});
