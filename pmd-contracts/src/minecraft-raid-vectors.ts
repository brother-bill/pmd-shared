/**
 * The `minecraft-raid-v1` test vectors: the source of truth.
 *
 * Every value here is a literal, computed once and frozen: nothing in this
 * file hashes or signs. `test/minecraft-raid.spec.ts` reproduces each one
 * with `minecraftRaidSigningString` (`./minecraft-raid.ts`).
 *
 * The Minecraft mod's own test signs the same vectors and must produce the
 * same digests: change one only together with the mod.
 *
 * Every key here is test-only and unusable in production.
 */

/**
 * A signed raid request: what the signer chooses, and what it must produce.
 * The shape of libs/contracts' `HmacRequestVector` (`kind: 'request'`), as
 * `MinecraftTravelVector` is.
 */
export interface MinecraftRaidVector {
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

/** The Minecraft raid channel (`minecraftRaidSigningString`). */
export const minecraftRaidVectors: readonly MinecraftRaidVector[] = [
    {
        kind: 'request',
        name: 'clear-one-player',
        description: 'A valid one-player clear (POST /internal/minecraft/raid/clears) of 2026-W49\'s raid, Kyogre. The Minecraft mod\'s own test signs this vector.',
        key: {
            utf8: 'test-only-raid-secret',
        },
        inputs: {
            method: 'POST',
            path: '/internal/minecraft/raid/clears',
            headers: {
                'X-Minecraft-Raid-Signature-Version': 'minecraft-raid-v1',
                'X-Minecraft-Raid-Server-Id': 'survival',
                'X-Minecraft-Raid-Key-Id': 'raid-2026',
                'X-Minecraft-Raid-Timestamp': '1796587200',
                'X-Minecraft-Raid-Nonce': '7c9e6679-7425-40de-944b-e07fc1f90ae7',
            },
            body: '{"clearId":"5b6f1c2a-8d3e-4a9b-b7c4-2e1f0a9d8c7b","weekKey":"2026-W49","dexNo":382,"players":[{"playerUuid":"069a79f4-44e9-4726-a5be-fca90e38aaf5","name":"Notch"}]}',
        },
        expected: {
            bodyBytes: 164,
            bodySha256: '07f013b782a4b063237b6068eec08e6dbf818fe938480b5d9657961ab7f423de',
            signingString: 'minecraft-raid-v1\nPOST\n/internal/minecraft/raid/clears\nsurvival\nraid-2026\n1796587200\n7c9e6679-7425-40de-944b-e07fc1f90ae7\n07f013b782a4b063237b6068eec08e6dbf818fe938480b5d9657961ab7f423de',
            signature: '93d967d5c378ae167146d23198fcdf13b0ae7d24dfbc61906cc7e823a5c3f366',
        },
    },
    {
        kind: 'request',
        name: 'clear-two-players',
        description: 'A valid two-player clear (POST /internal/minecraft/raid/clears) of 2026-W50\'s raid, Giratina, one player whose name the server did not see. The Minecraft mod\'s own test signs this vector.',
        key: {
            utf8: 'test-only-raid-secret',
        },
        inputs: {
            method: 'POST',
            path: '/internal/minecraft/raid/clears',
            headers: {
                'X-Minecraft-Raid-Signature-Version': 'minecraft-raid-v1',
                'X-Minecraft-Raid-Server-Id': 'survival',
                'X-Minecraft-Raid-Key-Id': 'raid-2026',
                'X-Minecraft-Raid-Timestamp': '1797192000',
                'X-Minecraft-Raid-Nonce': 'a3bb189e-8bf9-4888-9912-ace4e6543002',
            },
            body: '{"clearId":"e8c4f2a1-3b5d-4c6e-9f70-81a2b3c4d5e6","weekKey":"2026-W50","dexNo":487,"players":[{"playerUuid":"069a79f4-44e9-4726-a5be-fca90e38aaf5","name":"Notch"},{"playerUuid":"853c80ef-3c37-49fd-aa49-938b674adae6","name":null}]}',
        },
        expected: {
            bodyBytes: 230,
            bodySha256: '46773819b467eeb10d2791e8fcec3ffdcff2dd88c37a9b24a90d51a03756849c',
            signingString: 'minecraft-raid-v1\nPOST\n/internal/minecraft/raid/clears\nsurvival\nraid-2026\n1797192000\na3bb189e-8bf9-4888-9912-ace4e6543002\n46773819b467eeb10d2791e8fcec3ffdcff2dd88c37a9b24a90d51a03756849c',
            signature: '665e73c144b731a9c7d35e71842b6b0f40498b6297ff39266c19b9f56cddc2f1',
        },
    },
];
