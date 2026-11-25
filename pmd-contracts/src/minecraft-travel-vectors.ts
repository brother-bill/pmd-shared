/**
 * The `minecraft-travel-v1` test vectors: the source of truth.
 *
 * Every value here is a literal, computed once and frozen: nothing in this
 * file hashes or signs. `test/minecraft-travel.spec.ts` reproduces each one
 * with `minecraftTravelSigningString` (`./minecraft-travel.ts`).
 *
 * They are published with the protocol's specification in the API's OpenAPI
 * document, as the `minecraftTravelSignature` security scheme's
 * `x-test-vectors`: libs/contracts' document imports this array (the way its
 * dependency on this library already runs), and its specs hold the published
 * document to it. The Minecraft mod's own test signs the same vectors, read
 * from that document, and must produce the same digests: change one only
 * together with the mod.
 *
 * Every key here is test-only and unusable in production.
 */

/**
 * A signed travel request: what the signer chooses, and what it must
 * produce. The shape of libs/contracts' `HmacRequestVector` (`kind: 'request'`),
 * which the published document's `x-test-vectors` format describes.
 */
export interface MinecraftTravelVector {
    kind: 'request';
    name: string;
    description: string;
    /** The HMAC-SHA256 key: the secret's UTF-8 bytes. */
    key: { utf8: string };
    inputs: {
        method: 'POST';
        /** The signed path: the literal, never with `/api` or a query string. */
        path: string;
        /** The signed headers the signer sets, exactly as sent, in signing-string order after the version. */
        headers: Record<string, string>;
        /** The exact raw body, sent byte for byte as its UTF-8 encoding. */
        body: string;
    };
    expected: {
        bodyBytes: number;
        /** Lowercase hex SHA-256 of the body bytes: the content header. */
        bodySha256: string;
        /** The lines joined by LF, no trailing newline. */
        signingString: string;
        /** Lowercase hex HMAC-SHA256 of the signing string: the signature header. */
        signature: string;
    };
}

/** The Minecraft travel channel (the `minecraftTravelSignature` security scheme; `minecraftTravelSigningString`). */
export const minecraftTravelVectors: readonly MinecraftTravelVector[] = [
    {
        kind: 'request',
        name: 'deposit',
        description: 'A valid deposit (POST /internal/minecraft/travel/deposits) of an Alolan Raichu caught in Minecraft. The Minecraft mod\'s own test signs this vector.',
        key: {
            utf8: 'test-only-travel-secret',
        },
        inputs: {
            method: 'POST',
            path: '/internal/minecraft/travel/deposits',
            headers: {
                'X-Minecraft-Travel-Signature-Version': 'minecraft-travel-v1',
                'X-Minecraft-Travel-Server-Id': 'survival',
                'X-Minecraft-Travel-Key-Id': 'travel-2026',
                'X-Minecraft-Travel-Timestamp': '1792065600',
                'X-Minecraft-Travel-Nonce': '4d1b8f6a-9c2e-4f3a-8b7d-6e5f4a3b2c1d',
            },
            body: '{"transferId":"3f2504e0-4f89-41d3-9a0c-0305e82c3301","playerUuid":"069a79f4-44e9-4726-a5be-fca90e38aaf5","registerId":null,"pokemon":{"uuid":"c0bb1e00-1234-4abc-8def-0123456789ab","showdownId":"raichualola","dexNo":26,"aspects":["alolan"],"level":42,"shiny":false,"gender":"F","nature":"timid","ability":"surgesurfer","moves":["thunderbolt","psychic"],"ivs":{"hp":31,"atk":0,"def":31,"spa":31,"spd":31,"spe":31},"evs":{"hp":0,"atk":0,"def":0,"spa":252,"spd":4,"spe":252},"friendship":120,"heldItem":null,"ball":"cobblemon:poke_ball","nickname":"Sparky"},"native":{"Species":"cobblemon:raichu"}}',
        },
        expected: {
            bodyBytes: 594,
            bodySha256: '324f3bc9e371c25d0121651e3968a8a8fc284e804498aa6b044c8b765306d3bd',
            signingString: 'minecraft-travel-v1\nPOST\n/internal/minecraft/travel/deposits\nsurvival\ntravel-2026\n1792065600\n4d1b8f6a-9c2e-4f3a-8b7d-6e5f4a3b2c1d\n324f3bc9e371c25d0121651e3968a8a8fc284e804498aa6b044c8b765306d3bd',
            signature: '9849e2eec0413d4bffec50ae0265ebaf647d11dec68c155baf0b54206cacfddf',
        },
    },
];
