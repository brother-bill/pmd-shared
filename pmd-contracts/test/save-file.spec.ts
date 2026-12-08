import assert from 'node:assert/strict';
import { createPrivateKey, createPublicKey, sign } from 'node:crypto';
import { describe, it } from 'node:test';
import {
    PMD_SAVE_FILE_FORMAT,
    PMD_SAVE_FILE_FORMAT_VERSION,
    PmdSaveBlobSchema,
    PmdSaveFileSchema,
    PmdSignedSaveFileSchema,
    SAVE_LIMITS,
    SAVE_SCHEMA_VERSION,
    readSaveImport,
    saveBaseFigures,
    saveBlobHash,
    saveFileSigningBytes,
    saveStampSigningBytes,
    serializedSaveBytes,
    toBase64,
    verifySaveFile,
    verifySaveStamp,
} from '../src';
import type { PmdSaveBlob, SaveImportRead, SaveSigningKeyring, SaveStamp, SignableSaveFile } from '../src';

/**
 * #5526: the `pmd-online-save` envelope pmd-online writes, read for an
 * admin import. The fixtures mirror pmd-online's own (its
 * `features/settings/lib/save-file.spec.ts`), so a file built here is a file
 * the game exports.
 */

const STAMP = '2026-12-01T10:00:00.000Z';

function blob(extra: Record<string, unknown> = {}): Record<string, unknown> {
    return {
        profile: { id: 'profile', teamName: 'Team Ember', money: 120, rankPoints: 0, storyFlags: {}, updatedAt: STAMP },
        roster: [],
        bag: [],
        storage: [],
        progress: { id: 'main', highestUnlockedIndex: 1, clearedIds: [], updatedAt: STAMP },
        missions: [],
        savedAt: STAMP,
        schemaVersion: SAVE_SCHEMA_VERSION,
        ...extra,
    };
}

/** A file exactly as pmd-online's `serializeSaveFile` writes it today, read back as JSON. */
function exported(save: Record<string, unknown> = blob()): Record<string, unknown> {
    const text = JSON.stringify({
        format: 'pmd-online-save',
        formatVersion: 1,
        schemaVersion: save['schemaVersion'],
        exportedAt: '2026-12-03T08:30:00.000Z',
        teamName: (save['profile'] as { teamName: string }).teamName,
        save,
    });
    return JSON.parse(text) as Record<string, unknown>;
}

/** The envelope `readSaveImport` reads from an unsigned `exported()` file. */
const ENVELOPE = { formatVersion: 1, exportedAt: '2026-12-03T08:30:00.000Z' };

/** `exported()`, edited by `edit`. */
function edited(edit: (file: Record<string, unknown>) => void, save = blob()): Record<string, unknown> {
    const file = exported(save);
    edit(file);
    return file;
}

function saveOf(file: Record<string, unknown>): Record<string, unknown> {
    return file['save'] as Record<string, unknown>;
}

function parsed(value: Record<string, unknown>): PmdSaveBlob {
    return PmdSaveBlobSchema.parse(value);
}

function issuesOf(value: unknown): string[] {
    const read = readSaveImport(value);
    if (read.ok) assert.fail('expected a refusal');
    return read.issues;
}

/** The blob `value` imports as, failing the test when it is refused. */
function blobOf(value: unknown): PmdSaveBlob {
    const read = readSaveImport(value);
    if (!read.ok) assert.fail(`expected a read, got ${read.issues.join('; ')}`);
    return read.blob;
}

/** A save that passes every field bound and still crosses the body ceiling: 256 missions of ~15 KB each. */
function overLimitSave(): Record<string, unknown> {
    const missions = Array.from({ length: SAVE_LIMITS.missionsMax }, (_, n) => ({
        id: `mission-${n}`,
        boardDate: '2026-12-01',
        missionJson: { notes: 'x'.repeat(SAVE_LIMITS.missionJsonBytes - 64) },
        status: 'accepted',
        progress: {},
        acceptedAt: STAMP,
    }));
    return blob({ missions });
}

void describe('the pmd-online-save envelope', () => {
    void it('is the one pmd-online writes: its format tag, its version and the key holding the save', () => {
        assert.equal(PMD_SAVE_FILE_FORMAT, 'pmd-online-save');
        assert.equal(PMD_SAVE_FILE_FORMAT_VERSION, 1);
        const file = PmdSaveFileSchema.parse(exported());
        assert.deepEqual(file.save, parsed(blob()));
        assert.equal(file.teamName, 'Team Ember');
    });
});

void describe('readSaveImport', () => {
    void it('reads a file as pmd-online exports it today', () => {
        assert.deepEqual(readSaveImport(exported()), { ok: true, blob: parsed(blob()), source: 'file', envelope: ENVELOPE });
    });

    void it('reads a raw save blob', () => {
        assert.deepEqual(readSaveImport(blob()), { ok: true, blob: parsed(blob()), source: 'blob' });
    });

    void it('reads an older save as it is', () => {
        assert.equal(blobOf(exported(blob({ schemaVersion: 1 }))).schemaVersion, 1);
    });

    void it('keeps which slot a save is, raw or in a file', () => {
        assert.deepEqual(readSaveImport(blob({ slot: 2 })), { ok: true, blob: parsed(blob({ slot: 2 })), source: 'blob' });
        assert.deepEqual(readSaveImport(exported(blob({ slot: 2 }))), { ok: true, blob: parsed(blob({ slot: 2 })), source: 'file', envelope: ENVELOPE });
        assert.equal(parsed(blob({ slot: 2 })).slot, 2);
        const noSuchSlot = issuesOf(blob({ slot: 3 }));
        assert.equal(noSuchSlot.length, 1);
        assert.match(noSuchSlot[0] ?? '', /^slot: /);
    });

    void it('drops the parked slots, which api-time alone writes', () => {
        const read = blobOf(blob({ slot: 2, slots: { '1': blob() } }));
        assert.equal('slots' in read, false);
        assert.equal(read.slot, 2);
    });

    void it('refuses a malformed envelope, naming each key', () => {
        assert.deepEqual(issuesOf(edited(file => delete file['formatVersion'])), [
            'formatVersion: Invalid input: expected number, received undefined',
        ]);
        assert.deepEqual(issuesOf(edited(file => (file['formatVersion'] = 'one'))), [
            'formatVersion: Invalid input: expected number, received string',
        ]);
        assert.deepEqual(issuesOf(edited(file => delete file['save'])), [
            'save: Invalid input: expected object, received undefined',
        ]);
        assert.deepEqual(issuesOf(edited(file => (file['save'] = [blob()]))), [
            'save: Invalid input: expected object, received array',
        ]);
        const missing = issuesOf(edited(file => {
            delete file['exportedAt'];
            delete file['teamName'];
        }));
        assert.deepEqual(missing.map(issue => issue.split(':')[0]), ['exportedAt', 'teamName']);
    });

    void it('refuses an envelope newer than it knows as newer, not as broken', () => {
        assert.deepEqual(issuesOf(edited(file => (file['formatVersion'] = 2))), [
            'formatVersion: 2 is a newer save file than this reader knows (up to 1)',
        ]);
        const newerSave = edited(file => {
            saveOf(file)['schemaVersion'] = SAVE_SCHEMA_VERSION + 1;
            saveOf(file)['profile'] = { renamed: true };
        });
        assert.deepEqual(issuesOf(newerSave), [
            `save.schemaVersion: ${SAVE_SCHEMA_VERSION + 1} is a newer save than this reader knows (1, 2)`,
        ]);
        assert.match(issuesOf(blob({ schemaVersion: SAVE_SCHEMA_VERSION + 1 }))[0] ?? '', /^schemaVersion: .* newer save/);
    });

    void it('refuses a wrong or missing format tag', () => {
        assert.deepEqual(issuesOf(edited(file => (file['format'] = 'another-game'))), [
            'format: expected "pmd-online-save", got "another-game"',
        ]);
        assert.deepEqual(issuesOf(edited(file => (file['format'] = 7))), [
            'format: expected "pmd-online-save", got 7',
        ]);
        assert.deepEqual(issuesOf(edited(file => delete file['format'])), [
            'format: missing; a save file says "pmd-online-save"',
        ]);
    });

    void it('refuses what is not a JSON object at all', () => {
        assert.deepEqual(issuesOf(null), [
            '(top level): expected a pmd-online-save file or a save blob (a JSON object), got null',
        ]);
        assert.match(issuesOf([blob()])[0] ?? '', /got an array$/);
        assert.match(issuesOf('{}')[0] ?? '', /got a string$/);
    });

    void it('refuses an invalid save, each issue at the path to fix', () => {
        const inFile = issuesOf(edited(file => {
            saveOf(file)['roster'] = 'nope';
            delete saveOf(file)['profile'];
        }));
        assert.deepEqual(inFile, [
            'save.profile: Invalid input: expected object, received undefined',
            'save.roster: Invalid input: expected array, received string',
        ]);
        const raw = issuesOf(blob({ bag: [{ itemId: 'oran_berry', qty: 1 }, { itemId: 5, qty: 1 }] }));
        assert.deepEqual(raw, ['bag[1].itemId: Invalid input: expected string, received number']);
        assert.deepEqual(issuesOf({}).slice(0, 1), ['profile: Invalid input: expected object, received undefined']);
    });

    void it('refuses a save over the body ceiling, raw or in a file', () => {
        const save = overLimitSave();
        assert.ok(PmdSaveBlobSchema.safeParse(save).success, 'the fixture passes every field bound');
        const bytes = serializedSaveBytes(save);
        assert.ok(bytes > SAVE_LIMITS.maxBodyBytes);
        const limit = `over the ${SAVE_LIMITS.maxBodyBytes}-byte limit a save may be (SAVE_LIMITS.maxBodyBytes)`;
        assert.deepEqual(issuesOf(save), [`(save): ${bytes} bytes serialized, ${limit}`]);
        assert.deepEqual(issuesOf(exported(save)), [`save: ${bytes} bytes serialized, ${limit}`]);
    });

    void it('names the ceiling beside the schema issues when a save is both too large and invalid', () => {
        const issues = issuesOf(exported(overLimitSave()));
        assert.equal(issues.length, 1);
        const both = issuesOf(edited(file => (saveOf(file)['roster'] = 'nope'), overLimitSave()));
        assert.equal(both.length, 2);
        assert.match(both[0] ?? '', /^save\.roster: /);
        assert.match(both[1] ?? '', /^save: \d+ bytes serialized, over the/);
    });
});

/** RFC 8032 §7.1 TEST 1's secret key, as a PKCS#8 DER key: a fixed test seed. */
const TEST_KEY = createPrivateKey({
    key: Buffer.from('302e020100300506032b657004220420' + '9d61b19deffd5a60ba844af492ec2cc44449c5697b326919703bac031cae7f60', 'hex'),
    format: 'der',
    type: 'pkcs8',
});
const KEYRING: SaveSigningKeyring = {
    test: { publicKey: toBase64(createPublicKey(TEST_KEY).export({ type: 'spki', format: 'der' }).subarray(-32)), retired: false },
};
const signWithTestKey = (bytes: Uint8Array): string => toBase64(sign(null, bytes, TEST_KEY));

/**
 * A file as `POST /pmd/save/export` answers it, read back as JSON: the save
 * carrying an `export` stamp of itself, and the envelope signed.
 */
async function signedExport(): Promise<Record<string, unknown>> {
    const save = blob({ slot: 2 });
    const blobHash = await saveBlobHash(save);
    const unsignedStamp: Omit<SaveStamp, 'signature'> = {
        v: 1,
        origin: 'export',
        accountId: 42,
        slot: 2,
        revision: 7,
        savedAt: STAMP,
        blobHash,
        stampedAt: '2026-12-08T09:00:00.000Z',
        figures: saveBaseFigures(save),
        keyId: 'test',
    };
    const verifiedBase: SaveStamp = { ...unsignedStamp, signature: signWithTestKey(saveStampSigningBytes(unsignedStamp)) };
    const signed = { accountId: 42, slot: 2 as const, savedAt: STAMP, revision: 7, blobHash, signedAt: '2026-12-08T09:00:00.000Z' };
    const file = {
        ...exported({ ...save, verifiedBase }),
        signed,
        keyId: 'test',
        signature: signWithTestKey(saveFileSigningBytes({ format: PMD_SAVE_FILE_FORMAT, formatVersion: 1, signed })),
    };
    return JSON.parse(JSON.stringify(file)) as Record<string, unknown>;
}

/** An import read from a file, put back together as the file `verifySaveFile` checks. */
function asFile(read: SaveImportRead): SignableSaveFile {
    if (!read.ok || read.envelope === undefined) return assert.fail('expected a file read');
    return { format: PMD_SAVE_FILE_FORMAT, ...read.envelope, save: read.blob };
}

void describe('signed save files (parent #5690)', () => {
    void it('an old file still reads, as unsigned', async () => {
        const file = exported();
        const read = readSaveImport(file);
        if (!read.ok) assert.fail(read.issues.join('; '));
        assert.deepEqual(read.envelope, ENVELOPE);
        assert.equal(read.blob.verifiedBase, undefined);
        assert.equal(await verifySaveFile(PmdSaveFileSchema.parse(file), KEYRING), 'unsigned');
        assert.equal(PmdSignedSaveFileSchema.safeParse(file).success, false);
    });

    void it('a signed file round-trips through readSaveImport, signature and stamp intact', async () => {
        const file = await signedExport();
        assert.equal(PmdSignedSaveFileSchema.safeParse(file).success, true);
        assert.equal(await verifySaveFile(PmdSignedSaveFileSchema.parse(file), KEYRING), 'signed');

        const read = readSaveImport(file);
        if (!read.ok) assert.fail(read.issues.join('; '));
        assert.equal(read.source, 'file');
        assert.deepEqual(read.envelope, {
            ...ENVELOPE,
            signed: file['signed'],
            keyId: 'test',
            signature: file['signature'],
        });
        assert.deepEqual(read.blob.verifiedBase, saveOf(file)['verifiedBase']);
        assert.equal(await verifySaveFile(asFile(read), KEYRING), 'signed');
        assert.equal(await verifySaveStamp(read.blob.verifiedBase, KEYRING, { accountId: 42, slot: 2 }), 'signed');
    });

    void it('an edited signed file still reads, and no longer verifies', async () => {
        const file = await signedExport();
        (saveOf(file)['profile'] as Record<string, unknown>)['money'] = 999_999;
        const read = readSaveImport(file);
        if (!read.ok) assert.fail(read.issues.join('; '));
        assert.equal(await verifySaveFile(asFile(read), KEYRING), 'signature-mismatch');
        // The stamp names the save as it was exported, so it still verifies: what moved is the figures.
        assert.equal(await verifySaveStamp(read.blob.verifiedBase, KEYRING), 'signed');
    });

    void it('a reader from before the signature drops it and keeps the save: the format version stays 1', async () => {
        assert.equal(PMD_SAVE_FILE_FORMAT_VERSION, 1);
        const file = await signedExport();
        const before = PmdSaveFileSchema.omit({ signed: true, keyId: true, signature: true }).parse(file);
        assert.deepEqual(Object.keys(before).sort(), ['exportedAt', 'format', 'formatVersion', 'save', 'schemaVersion', 'teamName']);
        assert.equal(before.save.slot, 2);
    });
});

