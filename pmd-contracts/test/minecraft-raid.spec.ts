import assert from 'node:assert/strict';
import { createHash, createHmac } from 'node:crypto';
import { describe, it } from 'node:test';
import {
    MINECRAFT_RAID_ERRORS,
    MINECRAFT_RAID_HEADERS,
    MINECRAFT_RAID_LIMITS,
    MINECRAFT_RAID_MAX_CLOCK_SKEW_SECONDS,
    MINECRAFT_RAID_NONCE_RETENTION_SECONDS,
    MINECRAFT_RAID_PATHS,
    MINECRAFT_RAID_SIGNATURE_VERSION,
    MINECRAFT_RAID_SIGNED_METHOD,
    MINECRAFT_RAID_SIGNING_PATTERNS,
    MINECRAFT_TRAVEL_MAX_CLOCK_SKEW_SECONDS,
    MINECRAFT_TRAVEL_NONCE_RETENTION_SECONDS,
    MINECRAFT_TRAVEL_SIGNING_PATTERNS,
    MinecraftRaidClearRequestSchema,
    MinecraftRaidClearResponseSchema,
    MinecraftRaidResponseSchema,
    minecraftRaidSigningString,
    minecraftRaidVectors as vectors,
    raidForWeekKey,
    type MinecraftRaidClearRequest,
    type MinecraftRaidSigningFields,
    type MinecraftRaidVector,
} from '../src';

/**
 * The `minecraft-raid-v1` vectors are this library's
 * (`src/minecraft-raid-vectors.ts`), reproduced here from source with
 * node:crypto. The Minecraft mod's own test signs the same vectors and must
 * produce the same digests; change one only together with the mod.
 *
 * Every key there is test-only and unusable in production.
 */
const byName = (name: string): MinecraftRaidVector => {
    const vector = vectors.find(candidate => candidate.name === name);
    if (vector === undefined) throw new Error(`the raid vectors have no ${name}`);
    return vector;
};
const onePlayer = byName('clear-one-player');
const twoPlayers = byName('clear-two-players');

const header = (vector: MinecraftRaidVector, name: string): string => {
    const value = (vector.inputs.headers as Partial<Record<string, string>>)[name];
    assert.ok(value !== undefined, `${vector.name}: no ${name}`);
    return value;
};

const digest = (bytes: string) => createHash('sha256').update(bytes).digest('hex');
const mac = (value: string, key: string) => createHmac('sha256', key).update(value).digest('hex');

/** A vector's signing fields, read from its headers, with the digest of its body. */
const fieldsOf = (vector: MinecraftRaidVector): MinecraftRaidSigningFields => ({
    path: vector.inputs.path as MinecraftRaidSigningFields['path'],
    serverId: header(vector, MINECRAFT_RAID_HEADERS.serverId),
    keyId: header(vector, MINECRAFT_RAID_HEADERS.keyId),
    timestamp: header(vector, MINECRAFT_RAID_HEADERS.timestamp),
    nonce: header(vector, MINECRAFT_RAID_HEADERS.nonce),
    bodySha256: digest(vector.inputs.body),
});

const FIELDS = fieldsOf(onePlayer);
const KEY = onePlayer.key.utf8;

const accepts = (schema: { safeParse(v: unknown): { success: boolean } }, value: unknown) =>
    assert.equal(schema.safeParse(value).success, true, JSON.stringify(value));
const refuses = (schema: { safeParse(v: unknown): { success: boolean } }, value: unknown) =>
    assert.equal(schema.safeParse(value).success, false, JSON.stringify(value));

const uuid = (n: number) => `${String(n).padStart(8, '0')}-0000-4000-8000-000000000000`;

void describe('minecraft-raid-v1 signing', () => {
    void it('every vector reproduces: body bytes, digest, signing string and HMAC', () => {
        assert.ok(vectors.length >= 2);
        for (const vector of vectors) {
            assert.equal(vector.kind, 'request', vector.name);
            assert.equal(vector.inputs.method, MINECRAFT_RAID_SIGNED_METHOD, vector.name);
            assert.equal(vector.inputs.path, MINECRAFT_RAID_PATHS.clears, vector.name);
            assert.equal(
                header(vector, MINECRAFT_RAID_HEADERS.signatureVersion),
                MINECRAFT_RAID_SIGNATURE_VERSION,
            );
            assert.deepEqual(
                Object.keys(vector.inputs.headers),
                [
                    MINECRAFT_RAID_HEADERS.signatureVersion,
                    MINECRAFT_RAID_HEADERS.serverId,
                    MINECRAFT_RAID_HEADERS.keyId,
                    MINECRAFT_RAID_HEADERS.timestamp,
                    MINECRAFT_RAID_HEADERS.nonce,
                ],
                `${vector.name}: the signed headers, in signing-string order`,
            );
            assert.equal(Buffer.byteLength(vector.inputs.body), vector.expected.bodyBytes, vector.name);
            const fields = fieldsOf(vector);
            assert.equal(fields.bodySha256, vector.expected.bodySha256, vector.name);
            const signing = minecraftRaidSigningString(fields);
            assert.equal(
                signing,
                [
                    'minecraft-raid-v1',
                    'POST',
                    '/internal/minecraft/raid/clears',
                    fields.serverId,
                    fields.keyId,
                    fields.timestamp,
                    fields.nonce,
                    vector.expected.bodySha256,
                ].join('\n'),
                vector.name,
            );
            assert.equal(signing, vector.expected.signingString, vector.name);
            assert.equal(mac(signing, vector.key.utf8), vector.expected.signature, vector.name);
        }
    });

    void it('every vector body is a valid clear of its week\'s boss, inside the body limit', () => {
        for (const vector of vectors) {
            const clear = MinecraftRaidClearRequestSchema.parse(JSON.parse(vector.inputs.body));
            assert.equal(clear.dexNo, raidForWeekKey(clear.weekKey)?.dexNo, vector.name);
            assert.ok(vector.expected.bodyBytes < MINECRAFT_RAID_LIMITS.maxBodyBytes, vector.name);
        }
        const one = JSON.parse(onePlayer.inputs.body) as MinecraftRaidClearRequest;
        const two = JSON.parse(twoPlayers.inputs.body) as MinecraftRaidClearRequest;
        assert.equal(one.players.length, 1);
        assert.equal(two.players.length, 2);
        assert.ok(two.players.some(player => player.name === null), 'a player with no name');
    });

    void it('pins the protocol constants, travel\'s numbers and patterns under raid\'s own names', () => {
        assert.equal(MINECRAFT_RAID_SIGNATURE_VERSION, 'minecraft-raid-v1');
        assert.equal(MINECRAFT_RAID_SIGNED_METHOD, 'POST');
        assert.equal(MINECRAFT_RAID_MAX_CLOCK_SKEW_SECONDS, 60);
        assert.equal(MINECRAFT_RAID_NONCE_RETENTION_SECONDS, 125);
        assert.equal(MINECRAFT_RAID_MAX_CLOCK_SKEW_SECONDS, MINECRAFT_TRAVEL_MAX_CLOCK_SKEW_SECONDS);
        assert.equal(MINECRAFT_RAID_NONCE_RETENTION_SECONDS, MINECRAFT_TRAVEL_NONCE_RETENTION_SECONDS);
        assert.ok(MINECRAFT_RAID_NONCE_RETENTION_SECONDS > 2 * MINECRAFT_RAID_MAX_CLOCK_SKEW_SECONDS);
        assert.equal(MINECRAFT_RAID_LIMITS.clearPlayersMax, 50);
        assert.equal(MINECRAFT_RAID_LIMITS.maxBodyBytes, 16 * 1024);
        assert.deepEqual(MINECRAFT_RAID_HEADERS, {
            signatureVersion: 'X-Minecraft-Raid-Signature-Version',
            serverId: 'X-Minecraft-Raid-Server-Id',
            keyId: 'X-Minecraft-Raid-Key-Id',
            timestamp: 'X-Minecraft-Raid-Timestamp',
            nonce: 'X-Minecraft-Raid-Nonce',
            contentSha256: 'X-Minecraft-Raid-Content-SHA256',
            signature: 'X-Minecraft-Raid-Signature',
        });
        assert.deepEqual(MINECRAFT_RAID_PATHS, { clears: '/internal/minecraft/raid/clears' });
        assert.deepEqual(MINECRAFT_RAID_ERRORS, {
            weekClosed: 'raid_week_closed',
            bossMismatch: 'raid_boss_mismatch',
        });
        for (const name of Object.keys(MINECRAFT_TRAVEL_SIGNING_PATTERNS) as (keyof typeof MINECRAFT_TRAVEL_SIGNING_PATTERNS)[]) {
            assert.equal(MINECRAFT_RAID_SIGNING_PATTERNS[name].source, MINECRAFT_TRAVEL_SIGNING_PATTERNS[name].source, name);
        }
        // A travel vector's signing string can never stand in for a raid one.
        assert.ok(!onePlayer.expected.signingString.startsWith('minecraft-travel-v1'));
    });

    void it('any change to the body, a field or the key invalidates the signature', () => {
        const signature = onePlayer.expected.signature;
        for (const bytes of [onePlayer.inputs.body + '\n', onePlayer.inputs.body.replace('Notch', 'Notcj')]) {
            const fields = { ...FIELDS, bodySha256: digest(bytes) };
            assert.notEqual(mac(minecraftRaidSigningString(fields), KEY), signature);
        }
        for (const change of [
            { serverId: 'creative' },
            { keyId: 'raid-2027' },
            { timestamp: '1796587201' },
            { nonce: uuid(1) },
        ]) {
            const fields = { ...FIELDS, ...change };
            assert.notEqual(mac(minecraftRaidSigningString(fields), KEY), signature);
        }
        assert.notEqual(mac(minecraftRaidSigningString(FIELDS), 'other'), signature);
    });

    void it('refuses a path that is not a raid path', () => {
        for (const path of [
            '/api/internal/minecraft/raid/clears',
            '/internal/minecraft/raid/clears/',
            '/internal/minecraft/raid',
            '/internal/minecraft/travel/deposits',
            '',
        ]) {
            assert.throws(
                () => minecraftRaidSigningString({ ...FIELDS, path } as MinecraftRaidSigningFields),
                /invalid path/,
                path,
            );
        }
    });

    void it('refuses a field that could inject a line, or is outside its format', () => {
        for (const field of ['serverId', 'keyId', 'timestamp', 'nonce', 'bodySha256'] as const) {
            for (const bad of [
                '',
                FIELDS[field] + '\n',
                FIELDS[field] + '\r',
                `\n${FIELDS[field]}`,
                'x'.repeat(65),
            ]) {
                assert.throws(
                    () => minecraftRaidSigningString({ ...FIELDS, [field]: bad }),
                    new RegExp(`invalid ${field}`),
                    `${field}: ${JSON.stringify(bad)}`,
                );
            }
        }
        for (const timestamp of ['179658720', '01796587200', '+1796587200']) {
            assert.throws(() => minecraftRaidSigningString({ ...FIELDS, timestamp }), /invalid timestamp/);
        }
        // An uppercase nonce or digest is not canonical.
        assert.throws(() => minecraftRaidSigningString({ ...FIELDS, nonce: FIELDS.nonce.toUpperCase() }), /invalid nonce/);
        assert.throws(
            () => minecraftRaidSigningString({ ...FIELDS, bodySha256: FIELDS.bodySha256.toUpperCase() }),
            /invalid bodySha256/,
        );
        assert.throws(() => minecraftRaidSigningString({ ...FIELDS, serverId: 'Survival' }), /invalid serverId/);
    });
});

void describe('minecraft raid wire', () => {
    const player = (n: number, name: string | null = `Player_${n}`) => ({ playerUuid: uuid(n), name });
    const clear = (overrides: Record<string, unknown> = {}) => ({
        clearId: uuid(900),
        weekKey: '2026-W49',
        dexNo: 382,
        players: [player(1)],
        ...overrides,
    });
    const raid = { boss: 'Kyogre', dexNo: 382, sourceDungeonId: 'stormy-sea' };

    void it('a clear names 1..50 distinct players by canonical uuid', () => {
        accepts(MinecraftRaidClearRequestSchema, clear());
        accepts(MinecraftRaidClearRequestSchema, clear({ players: Array.from({ length: 50 }, (_, i) => player(i)) }));
        refuses(MinecraftRaidClearRequestSchema, clear({ players: [] }));
        refuses(MinecraftRaidClearRequestSchema, clear({ players: Array.from({ length: 51 }, (_, i) => player(i)) }));
        refuses(MinecraftRaidClearRequestSchema, clear({ players: [player(1), player(1, 'Other')] }));
        refuses(MinecraftRaidClearRequestSchema, clear({ players: [{ playerUuid: uuid(1).replace('4000', '4ABC'), name: null }] }));
        refuses(MinecraftRaidClearRequestSchema, clear({ players: [{ playerUuid: 'not-a-uuid', name: null }] }));
        refuses(MinecraftRaidClearRequestSchema, clear({ clearId: uuid(900).toUpperCase().replace(/0/g, 'A') }));
        refuses(MinecraftRaidClearRequestSchema, clear({ clearId: 'clear-1' }));
    });

    void it('a player name is a Java Edition name or null', () => {
        for (const name of ['Notch', 'abc', 'x_Y_9', 'a'.repeat(16), null]) {
            accepts(MinecraftRaidClearRequestSchema, clear({ players: [player(1, name)] }));
        }
        for (const name of ['ab', 'a'.repeat(17), 'with space', 'dash-ed', 'émile', '', 'Notch\n']) {
            refuses(MinecraftRaidClearRequestSchema, clear({ players: [player(1, name)] }));
        }
        refuses(MinecraftRaidClearRequestSchema, clear({ players: [{ playerUuid: uuid(1) }] }));
    });

    void it('a clear names a real ISO week and a dex number', () => {
        for (const weekKey of ['2026-W01', '2026-W53', '2020-W53']) accepts(MinecraftRaidClearRequestSchema, clear({ weekKey }));
        for (const weekKey of ['2026-W00', '2026-W54', '2025-W53', '2026-W9', '2026W49', '2026-w49', ' 2026-W49']) {
            refuses(MinecraftRaidClearRequestSchema, clear({ weekKey }));
        }
        for (const dexNo of [0, 1026, 1.5, '382']) refuses(MinecraftRaidClearRequestSchema, clear({ dexNo }));
    });

    void it('the claim result: one result per player, a prize or not', () => {
        const result = {
            weekKey: '2026-W49',
            raid,
            players: [
                { playerUuid: uuid(1), linked: true, prize: 'grant' },
                { playerUuid: uuid(2), linked: false, prize: 'already-claimed' },
            ],
        };
        accepts(MinecraftRaidClearResponseSchema, result);
        refuses(MinecraftRaidClearResponseSchema, { ...result, players: [{ playerUuid: uuid(1), linked: true, prize: 'shiny' }] });
        refuses(MinecraftRaidClearResponseSchema, { ...result, players: [{ playerUuid: uuid(1), prize: 'grant' }] });
        refuses(MinecraftRaidClearResponseSchema, { ...result, raid: { ...raid, dexNo: 0 } });
    });

    void it('the public hub: this week, next week, a count, and no player', () => {
        const view = (weekKey: string, eventName: string | null = null) => ({ weekKey, raid, eventName });
        const hub = {
            serverTime: '2026-12-01T12:00:00.000Z',
            dayRule: 1,
            current: view('2026-W49', 'Winter Festival'),
            next: view('2026-W50'),
            clears: { count: 0 },
        };
        accepts(MinecraftRaidResponseSchema, hub);
        accepts(MinecraftRaidResponseSchema, { ...hub, current: view('2026-W49', 'x'.repeat(60)) });
        refuses(MinecraftRaidResponseSchema, { ...hub, current: view('2026-W49', 'x'.repeat(61)) });
        refuses(MinecraftRaidResponseSchema, { ...hub, current: view('2026-W49', '') });
        refuses(MinecraftRaidResponseSchema, { ...hub, dayRule: 2 });
        refuses(MinecraftRaidResponseSchema, { ...hub, clears: { count: -1 } });
        refuses(MinecraftRaidResponseSchema, { ...hub, clears: { count: 1.5 } });
        refuses(MinecraftRaidResponseSchema, { ...hub, serverTime: 'yesterday' });
        // It names nobody: what is not in the schema is stripped from a parse.
        const parsed = MinecraftRaidResponseSchema.parse({
            ...hub,
            clears: { count: 3, players: [uuid(1)] },
            current: { ...view('2026-W49'), clearedBy: ['Notch'] },
        });
        assert.deepEqual(parsed.clears, { count: 3 });
        assert.deepEqual(Object.keys(parsed.current).sort(), ['eventName', 'raid', 'weekKey']);
    });
});
