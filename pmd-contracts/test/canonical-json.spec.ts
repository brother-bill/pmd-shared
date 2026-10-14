import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { canonicalHash, canonicalJson, fromBase64, toBase64, utf8 } from '../src';

async function runTests(): Promise<void> {
    await describe('base64 bytes', async () => {
        await it('preserves standard padding, every byte and byte-view boundaries', () => {
            const vectors = [
                ['', ''], ['f', 'Zg=='], ['fo', 'Zm8='], ['foo', 'Zm9v'],
                ['foob', 'Zm9vYg=='], ['fooba', 'Zm9vYmE='], ['foobar', 'Zm9vYmFy'],
            ];
            for (const [plain, encoded] of vectors) {
                assert.equal(toBase64(utf8(plain)), encoded);
                assert.deepEqual(fromBase64(encoded), utf8(plain));
            }
            const allBytes = Uint8Array.from({ length: 256 }, (_, i) => i);
            const backing = Uint8Array.of(99, 0, 128, 255, 88);
            for (const bytes of [allBytes, backing.subarray(1, 4), utf8('Pokémon 雪 🎮')]) {
                const encoded = Buffer.from(bytes).toString('base64');
                assert.equal(toBase64(bytes), encoded);
                assert.deepEqual(fromBase64(encoded), new Uint8Array(Buffer.from(encoded, 'base64')));
                assert.equal(fromBase64(encoded).buffer.byteLength, bytes.length);
            }
        });

        await it('encodes large arrays without spread argument limits', () => {
            const bytes = Uint8Array.from({ length: 1_000_000 }, (_, i) => i % 256);
            const encoded = Buffer.from(bytes).toString('base64');
            assert.equal(toBase64(bytes), encoded);
            assert.deepEqual(fromBase64(encoded), bytes);
        });

        await it('accepts atob standard unpadded forms and ASCII whitespace', () => {
            for (const encoded of ['Zg', 'Zm8', 'Zm9v', ' \tZ\nf\r=\f= ', ' Zm8\n', ' \t\r\n\f']) {
                assert.deepEqual(fromBase64(encoded), new Uint8Array(Buffer.from(encoded, 'base64')));
            }
        });

        await it('rejects illegal alphabet, impossible length and malformed padding', () => {
            for (const encoded of ['!', 'Zg$=', 'A', 'AAAAA', '=Zg=', 'Z=g=', 'Zg=', 'Zg===', 'Zm9v=', '-w==', '_w==', 'Zg==\u00a0']) {
                assert.throws(() => fromBase64(encoded), { name: 'InvalidCharacterError' }, encoded);
            }
        });

        await it('encodes non-ASCII strings as UTF-8', () => {
            assert.deepEqual(utf8('é雪🎮'), Uint8Array.of(0xc3, 0xa9, 0xe9, 0x9b, 0xaa, 0xf0, 0x9f, 0x8e, 0xae));
        });
    });

    await describe('canonical serialization and SHA-256', async () => {
        await it('sorts nested keys and matches an independently computed SHA-256 golden', async () => {
            const a = { b: 2, a: 1, c: { z: true, y: [3, 1, 2] } };
            const b = { c: { y: [3, 1, 2], z: true }, a: 1, b: 2 };
            const expected = '{"a":1,"b":2,"c":{"y":[3,1,2],"z":true}}';
            // Established with printf of the exact string above piped to sha256sum.
            const golden = '7d17df213a871b9e5ed5c9baf6d119417959b92d4123872ac4c708538916563b';
            assert.equal(canonicalJson(a), expected);
            assert.equal(canonicalJson(b), expected);
            assert.equal(await canonicalHash(a), golden);
            assert.equal(await canonicalHash(b), golden);
            assert.notEqual(await canonicalHash({ ...a, b: 3 }), golden);
            assert.notEqual(await canonicalHash({ ...a, c: { z: true, y: [1, 2, 3] } }), golden);
        });

        await it('preserves Unicode and JSON containers while normalizing negative zero', async () => {
            assert.equal(canonicalJson({ é: '雪🎮', e: -0, a: null, b: {}, c: [] }), '{"a":null,"b":{},"c":[],"e":0,"é":"雪🎮"}');
            assert.equal(await canonicalHash(-0), await canonicalHash(0));
        });

        await it('refuses values JSON cannot faithfully round-trip', async () => {
            for (const value of [undefined, NaN, Infinity, -Infinity, () => 1, Symbol('s')]) {
                assert.throws(() => canonicalJson(value), TypeError);
                assert.throws(() => canonicalJson({ nested: [value] }), TypeError);
                await assert.rejects(canonicalHash(value), TypeError);
            }
            assert.throws(() => canonicalJson({ a: undefined }), /undefined at a/);
        });
    });
}

runTests().catch((error: unknown) => {
    console.error(error);
    process.exitCode = 1;
});
