import assert from 'node:assert/strict';
import { createHash, createHmac } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, it } from 'node:test';
import { parse } from 'yaml';
import {
    MINECRAFT_TRAVEL_HEADERS,
    MINECRAFT_TRAVEL_LIMITS,
    MINECRAFT_TRAVEL_MAX_CLOCK_SKEW_SECONDS,
    MINECRAFT_TRAVEL_NONCE_RETENTION_SECONDS,
    MINECRAFT_TRAVEL_PATHS,
    MINECRAFT_TRAVEL_SIGNATURE_VERSION,
    MINECRAFT_TRAVEL_SIGNED_METHOD,
    MinecraftClaimDeliveriesRequestSchema,
    MinecraftClaimDeliveriesResponseSchema,
    MinecraftConfirmDeliveryRequestSchema,
    MinecraftDeliverySchema,
    MinecraftDepositRequestSchema,
    MinecraftDepositResponseSchema,
    MinecraftPokemonSummarySchema,
    MinecraftReleaseRequestSchema,
    MinecraftTravelListResponseSchema,
    MinecraftTravelResponseSchema,
    PmdRosterEntrySchema,
    RegisterHolderSchema,
    RegisterOriginSchema,
    SaveResponseSchema,
    TransferBlockedReasonSchema,
    TravellingStateSchema,
    minecraftTravelSigningString,
    type MinecraftTravelSigningFields,
} from '../src';
import { summary } from './travel.fixtures';

/**
 * The `minecraft-travel-v1` vectors are published with the protocol's
 * specification in the API's OpenAPI document, as the
 * `minecraftTravelSignature` security scheme's `x-test-vectors`
 * (`libs/contracts/openapi/bundled.yaml`, generated from
 * `libs/contracts/src/http/signing-vectors.ts`), and read back from there, so
 * the prose, the vectors and this code cannot drift apart. The Minecraft
 * mod's own test signs the same vectors and must produce the same digests;
 * change one only together with the mod.
 *
 * Every key there is test-only and unusable in production.
 */
interface PublishedTravelVector {
    kind: string;
    name: string;
    description: string;
    key: { utf8: string };
    inputs: { method: string; path: string; headers: Record<string, string>; body: string };
    expected: { bodyBytes: number; bodySha256: string; signingString: string; signature: string };
}
interface PublishedScheme {
    type: string;
    in: string;
    name: string;
    description: string;
    'x-test-vectors': PublishedTravelVector[];
}

const PUBLISHED_DOCUMENT = resolve(__dirname, '../../../../contracts/openapi/bundled.yaml');
const scheme = (
    parse(readFileSync(PUBLISHED_DOCUMENT, 'utf8')) as {
        components: { securitySchemes: Partial<Record<string, PublishedScheme>> };
    }
).components.securitySchemes['minecraftTravelSignature'];
if (scheme === undefined) {
    throw new Error(`${PUBLISHED_DOCUMENT} publishes no minecraftTravelSignature security scheme`);
}
const vectors = scheme['x-test-vectors'];
const deposit = vectors.find(vector => vector.name === 'deposit');
if (deposit === undefined) throw new Error('the published travel vectors have no deposit');

const header = (vector: PublishedTravelVector, name: string): string => {
    const value = (vector.inputs.headers as Partial<Record<string, string>>)[name];
    assert.ok(value !== undefined, `${vector.name}: no ${name}`);
    return value;
};

/** A published vector's signing fields, read from its headers, with the digest of its body. */
const fieldsOf = (vector: PublishedTravelVector): MinecraftTravelSigningFields => ({
    path: vector.inputs.path as MinecraftTravelSigningFields['path'],
    serverId: header(vector, MINECRAFT_TRAVEL_HEADERS.serverId),
    keyId: header(vector, MINECRAFT_TRAVEL_HEADERS.keyId),
    timestamp: header(vector, MINECRAFT_TRAVEL_HEADERS.timestamp),
    nonce: header(vector, MINECRAFT_TRAVEL_HEADERS.nonce),
    bodySha256: createHash('sha256').update(vector.inputs.body).digest('hex'),
});

const VECTOR = {
    secret: deposit.key.utf8,
    body: deposit.inputs.body,
    bodySha256: deposit.expected.bodySha256,
    signature: deposit.expected.signature,
    fields: fieldsOf(deposit),
};

const digest = (bytes: string) => createHash('sha256').update(bytes).digest('hex');
const mac = (value: string, key = VECTOR.secret) =>
    createHmac('sha256', key).update(value).digest('hex');
const accepts = (schema: { safeParse(v: unknown): { success: boolean } }, value: unknown) =>
    assert.equal(schema.safeParse(value).success, true, JSON.stringify(value));
const refuses = (schema: { safeParse(v: unknown): { success: boolean } }, value: unknown) =>
    assert.equal(schema.safeParse(value).success, false, JSON.stringify(value));

const uuid = (n: number) => `${String(n).padStart(8, '0')}-0000-4000-8000-000000000000`;

void describe('minecraft-travel-v1 signing', () => {
    void it('the published vector: exact body bytes, signing string and HMAC', () => {
        assert.equal(digest(VECTOR.body), VECTOR.bodySha256);
        const signing = minecraftTravelSigningString(VECTOR.fields);
        assert.equal(
            signing,
            [
                'minecraft-travel-v1',
                'POST',
                '/internal/minecraft/travel/deposits',
                'survival',
                'travel-2026',
                '1792065600',
                '4d1b8f6a-9c2e-4f3a-8b7d-6e5f4a3b2c1d',
                VECTOR.bodySha256,
            ].join('\n'),
        );
        assert.equal(signing, deposit.expected.signingString);
        assert.equal(mac(signing), VECTOR.signature);
        // The vector's body is a valid deposit, well inside the body limit.
        accepts(MinecraftDepositRequestSchema, JSON.parse(VECTOR.body));
        assert.ok(Buffer.byteLength(VECTOR.body) < MINECRAFT_TRAVEL_LIMITS.maxBodyBytes);
    });

    void it('every published vector reproduces with minecraftTravelSigningString', () => {
        assert.ok(vectors.length > 0);
        for (const vector of vectors) {
            assert.equal(vector.kind, 'request', vector.name);
            assert.equal(vector.inputs.method, MINECRAFT_TRAVEL_SIGNED_METHOD, vector.name);
            assert.equal(
                header(vector, MINECRAFT_TRAVEL_HEADERS.signatureVersion),
                MINECRAFT_TRAVEL_SIGNATURE_VERSION,
            );
            assert.deepEqual(
                Object.keys(vector.inputs.headers),
                [
                    MINECRAFT_TRAVEL_HEADERS.signatureVersion,
                    MINECRAFT_TRAVEL_HEADERS.serverId,
                    MINECRAFT_TRAVEL_HEADERS.keyId,
                    MINECRAFT_TRAVEL_HEADERS.timestamp,
                    MINECRAFT_TRAVEL_HEADERS.nonce,
                ],
                `${vector.name}: the signed headers, in signing-string order`,
            );
            assert.equal(Buffer.byteLength(vector.inputs.body), vector.expected.bodyBytes, vector.name);
            const fields = fieldsOf(vector);
            assert.equal(fields.bodySha256, vector.expected.bodySha256, vector.name);
            const signing = minecraftTravelSigningString(fields);
            assert.equal(signing, vector.expected.signingString, vector.name);
            assert.equal(mac(signing, vector.key.utf8), vector.expected.signature, vector.name);
        }
    });

    void it('the published scheme specifies what this file implements', () => {
        assert.equal(scheme.type, 'apiKey');
        assert.equal(scheme.in, 'header');
        assert.equal(scheme.name, MINECRAFT_TRAVEL_HEADERS.signature);
        const { description } = scheme;
        for (const name of Object.values(MINECRAFT_TRAVEL_HEADERS)) {
            assert.ok(description.includes(`\`${name}\``), name);
        }
        for (const path of Object.values(MINECRAFT_TRAVEL_PATHS)) {
            assert.ok(description.includes(`\`${path}\``), path);
        }
        const block = /```\n([\s\S]*?)\n```/.exec(description)?.[1]?.split('\n');
        assert.deepEqual(block?.slice(0, 2), [MINECRAFT_TRAVEL_SIGNATURE_VERSION, MINECRAFT_TRAVEL_SIGNED_METHOD]);
        assert.equal(block.length, 8, 'eight lines');
        const prose = description.replace(/\s+/g, ' ');
        assert.ok(prose.includes(`${MINECRAFT_TRAVEL_MAX_CLOCK_SKEW_SECONDS} seconds`));
        assert.ok(prose.includes(`${MINECRAFT_TRAVEL_NONCE_RETENTION_SECONDS} seconds`));
        assert.ok(prose.includes(`${MINECRAFT_TRAVEL_LIMITS.maxBodyBytes} bytes`));
        assert.match(description, /`x-test-vectors`/);
    });

    void it('pins the protocol constants', () => {
        assert.equal(MINECRAFT_TRAVEL_SIGNATURE_VERSION, 'minecraft-travel-v1');
        assert.equal(MINECRAFT_TRAVEL_LIMITS.maxBodyBytes, 64 * 1024);
        assert.equal(MINECRAFT_TRAVEL_MAX_CLOCK_SKEW_SECONDS, 60);
        assert.ok(
            MINECRAFT_TRAVEL_NONCE_RETENTION_SECONDS > 2 * MINECRAFT_TRAVEL_MAX_CLOCK_SKEW_SECONDS,
        );
        assert.deepEqual(MINECRAFT_TRAVEL_HEADERS, {
            signatureVersion: 'X-Minecraft-Travel-Signature-Version',
            serverId: 'X-Minecraft-Travel-Server-Id',
            keyId: 'X-Minecraft-Travel-Key-Id',
            timestamp: 'X-Minecraft-Travel-Timestamp',
            nonce: 'X-Minecraft-Travel-Nonce',
            contentSha256: 'X-Minecraft-Travel-Content-SHA256',
            signature: 'X-Minecraft-Travel-Signature',
        });
        assert.deepEqual(Object.values(MINECRAFT_TRAVEL_PATHS), [
            '/internal/minecraft/travel/deposits',
            '/internal/minecraft/travel/deliveries/claim',
            '/internal/minecraft/travel/deliveries/confirm',
            '/internal/minecraft/travel/releases',
        ]);
    });

    void it('any change to the body, a field, the path or the key invalidates the signature', () => {
        for (const bytes of [VECTOR.body + '\n', VECTOR.body.replace('Sparky', 'Spark')]) {
            const fields = { ...VECTOR.fields, bodySha256: digest(bytes) };
            assert.notEqual(mac(minecraftTravelSigningString(fields)), VECTOR.signature);
        }
        for (const change of [
            { path: MINECRAFT_TRAVEL_PATHS.releases },
            { serverId: 'creative' },
            { keyId: 'travel-2027' },
            { timestamp: '1792065601' },
            { nonce: uuid(1) },
        ]) {
            const fields = { ...VECTOR.fields, ...change } as MinecraftTravelSigningFields;
            assert.notEqual(mac(minecraftTravelSigningString(fields)), VECTOR.signature);
        }
        assert.notEqual(
            mac(minecraftTravelSigningString(VECTOR.fields), 'other'),
            VECTOR.signature,
        );
    });

    void it('refuses unknown paths and fields that could inject a line', () => {
        for (const path of [
            '/api/internal/minecraft/travel/deposits',
            '/internal/minecraft/travel',
            '',
        ]) {
            assert.throws(() =>
                minecraftTravelSigningString({
                    ...VECTOR.fields,
                    path,
                } as MinecraftTravelSigningFields),
            );
        }
        for (const field of ['serverId', 'keyId', 'timestamp', 'nonce', 'bodySha256'] as const) {
            for (const bad of [
                '',
                VECTOR.fields[field] + '\n',
                VECTOR.fields[field] + '\r',
                'x'.repeat(65),
            ]) {
                assert.throws(
                    () => minecraftTravelSigningString({ ...VECTOR.fields, [field]: bad }),
                    field,
                );
            }
        }
        for (const timestamp of ['179206560', '01792065600', '+1792065600']) {
            assert.throws(() => minecraftTravelSigningString({ ...VECTOR.fields, timestamp }));
        }
        assert.throws(() =>
            minecraftTravelSigningString({
                ...VECTOR.fields,
                nonce: VECTOR.fields.nonce.toUpperCase(),
            }),
        );
    });
});

void describe('minecraft travel wire', () => {
    void it('the summary speaks showdown ids and real stat bounds', () => {
        accepts(MinecraftPokemonSummarySchema, summary());
        refuses(MinecraftPokemonSummarySchema, summary({ nature: 'cobblemon:adamant' }));
        refuses(MinecraftPokemonSummarySchema, summary({ showdownId: 'Raichu-Alola' }));
        refuses(MinecraftPokemonSummarySchema, summary({ moves: ['a', 'b', 'c', 'd', 'e'] }));
        refuses(MinecraftPokemonSummarySchema, summary({ ivs: { ...summary().ivs, hp: 32 } }));
        refuses(
            MinecraftPokemonSummarySchema,
            summary({ evs: { hp: 252, atk: 252, def: 8, spa: 0, spd: 0, spe: 0 } }),
        );
        refuses(MinecraftPokemonSummarySchema, summary({ ball: 'poke_ball' }));
        refuses(MinecraftPokemonSummarySchema, summary({ uuid: summary().uuid.toUpperCase() }));
        refuses(
            MinecraftPokemonSummarySchema,
            summary({ aspects: Array(33).fill('a') as string[] }),
        );
    });

    void it('claims are bounded, and a delivery without a base must say everything', () => {
        accepts(MinecraftClaimDeliveriesRequestSchema, { onlinePlayers: [uuid(1)], limit: 20 });
        refuses(MinecraftClaimDeliveriesRequestSchema, { onlinePlayers: [uuid(1)], limit: 21 });
        refuses(MinecraftClaimDeliveriesRequestSchema, { onlinePlayers: [uuid(1)], limit: 0 });
        refuses(MinecraftClaimDeliveriesRequestSchema, {
            onlinePlayers: Array.from({ length: 201 }, (_, i) => uuid(i)),
            limit: 1,
        });

        const ids = { transferId: uuid(1), playerUuid: uuid(2), registerId: uuid(3) };
        const fresh = {
            showdownId: 'pikachunormal',
            level: 5,
            shiny: false,
            gender: 'M',
            moves: [],
            ivs: summary().ivs,
            evs: summary().evs,
            ball: 'cobblemon:poke_ball',
        };
        accepts(MinecraftDeliverySchema, { ...ids, base: null, apply: fresh });
        refuses(MinecraftDeliverySchema, { ...ids, base: null, apply: { level: 5 } });
        accepts(MinecraftDeliverySchema, { ...ids, base: { Species: 'x' }, apply: { level: 5 } });
        accepts(MinecraftDeliverySchema, {
            ...ids,
            base: {},
            apply: { level: 5, nickname: null, showdownId: 'raichunormal' },
        });
        refuses(MinecraftDeliverySchema, { ...ids, base: {}, apply: { level: 5, shiny: true } });
        // A fresh delivery's `base` is null, nothing else: published as a nullable
        // native, validated as null.
        refuses(MinecraftDeliverySchema, { ...ids, base: { Species: 'x' }, apply: fresh });
        accepts(MinecraftClaimDeliveriesResponseSchema, {
            deliveries: [{ ...ids, base: null, apply: fresh }],
            leaseExpiresAt: 1792065720,
        });
    });

    void it('deposits, confirmations and releases', () => {
        const deposit = JSON.parse(VECTOR.body) as Record<string, unknown>;
        accepts(MinecraftDepositRequestSchema, { ...deposit, registerId: uuid(3) });
        refuses(MinecraftDepositRequestSchema, { ...deposit, registerId: 'not-a-uuid' });
        accepts(MinecraftDepositResponseSchema, {
            outcome: 'accepted',
            transferId: uuid(1),
            registerId: uuid(3),
            replayed: false,
        });
        // `displayedAs` is optional: an older server omits it, null means exact.
        for (const displayedAs of ['Pikachu', null]) {
            accepts(MinecraftDepositResponseSchema, {
                outcome: 'accepted',
                transferId: uuid(1),
                registerId: uuid(3),
                replayed: false,
                displayedAs,
            });
        }
        refuses(MinecraftDepositResponseSchema, {
            outcome: 'accepted',
            transferId: uuid(1),
            registerId: uuid(3),
            replayed: false,
            displayedAs: '',
        });
        accepts(MinecraftDepositResponseSchema, {
            outcome: 'refused',
            transferId: uuid(1),
            reason: 'not-forward-evolution',
            replayed: true,
        });
        refuses(MinecraftDepositResponseSchema, {
            outcome: 'refused',
            transferId: uuid(1),
            reason: 'because',
            replayed: false,
        });

        accepts(MinecraftConfirmDeliveryRequestSchema, {
            transferId: uuid(1),
            outcome: 'delivered',
            reason: null,
            cobblemonUuid: uuid(4),
        });
        accepts(MinecraftConfirmDeliveryRequestSchema, {
            transferId: uuid(1),
            outcome: 'refused',
            reason: 'storage-full',
            cobblemonUuid: null,
        });
        refuses(MinecraftConfirmDeliveryRequestSchema, {
            transferId: uuid(1),
            outcome: 'delivered',
            reason: null,
            cobblemonUuid: null,
        });
        refuses(MinecraftConfirmDeliveryRequestSchema, {
            transferId: uuid(1),
            outcome: 'refused',
            reason: null,
            cobblemonUuid: null,
        });
        // The field each outcome leaves null is published nullable but must be
        // null: a delivery has no reason, a refusal no Cobblemon uuid.
        refuses(MinecraftConfirmDeliveryRequestSchema, {
            transferId: uuid(1),
            outcome: 'delivered',
            reason: 'storage-full',
            cobblemonUuid: uuid(4),
        });
        refuses(MinecraftConfirmDeliveryRequestSchema, {
            transferId: uuid(1),
            outcome: 'refused',
            reason: 'storage-full',
            cobblemonUuid: uuid(4),
        });
        accepts(MinecraftReleaseRequestSchema, { registerId: uuid(3), cobblemonUuid: uuid(4) });
    });

    void it('the player-facing list and responses', () => {
        const traveller = {
            registerId: uuid(3),
            transferId: uuid(1),
            state: 'on-the-way',
            species: 'Raichu-Alola',
            dexNo: 26,
            shiny: false,
            gender: 'F',
            level: 160,
            pmdLevel: 100,
            levelCapped: true,
            nickname: 'Sparky',
        };
        accepts(MinecraftTravelListResponseSchema, {
            available: true,
            linked: true,
            minecraftName: 'Steve',
            travellers: [
                traveller,
                { ...traveller, state: 'arrived' },
                { ...traveller, state: 'in-minecraft', transferId: null },
            ],
        });
        refuses(MinecraftTravelListResponseSchema, {
            available: true,
            linked: true,
            minecraftName: null,
            travellers: [{ ...traveller, state: 'here' }],
        });
        // `arrivedAs`: the exact Cobblemon form behind a base species, optional and nullable.
        const arrivedAs = { id: 'pikachualolabias', name: 'Pikachu-Alola-Bias' };
        accepts(MinecraftTravelListResponseSchema, {
            available: true,
            linked: true,
            minecraftName: 'Steve',
            travellers: [
                { ...traveller, species: 'Pikachu', dexNo: 25, arrivedAs },
                { ...traveller, arrivedAs: null },
            ],
        });
        refuses(MinecraftTravelListResponseSchema, {
            available: true,
            linked: true,
            minecraftName: 'Steve',
            travellers: [{ ...traveller, arrivedAs: { id: 'Pikachu-Alola-Bias', name: 'x' } }],
        });
        accepts(MinecraftTravelResponseSchema, {
            action: 'cancel',
            pokemon: {
                id: uuid(3),
                holder: 'roster',
                species: 'Raichu-Alola',
                dexNo: 26,
                shiny: false,
                gender: 'F',
                origin: 'minecraft',
                status: 'active',
                mirror: null,
                mirrorHash: null,
                releasedAt: null,
                createdAt: '2026-10-19T00:00:00.000Z',
            },
            traveller: null,
            replayed: false,
        });
    });

    void it('the widened enums: holder, origin, roster origin, save response, travelling state, blocked reason', () => {
        accepts(RegisterHolderSchema, 'minecraft');
        accepts(RegisterOriginSchema, 'minecraft');
        accepts(TravellingStateSchema, 'in-minecraft');
        accepts(TransferBlockedReasonSchema, 'in-minecraft');
        accepts(PmdRosterEntrySchema, {
            id: uuid(3),
            species: 'Pikachu',
            dexNo: 25,
            level: 5,
            xp: 125,
            moves: ['thundershock'],
            partySlot: -1,
            isBossRecruit: false,
            origin: 'minecraft',
            recruitedAt: '2026-10-19T00:00:00.000Z',
        });
        // A roster entry keeps `arrivedAs` through a cloud round-trip, so the art survives.
        const roster = {
            id: uuid(3),
            species: 'Pikachu',
            dexNo: 25,
            level: 5,
            xp: 125,
            moves: ['thundershock'],
            partySlot: -1,
            isBossRecruit: false,
            origin: 'minecraft',
            recruitedAt: '2026-11-05T00:00:00.000Z',
            arrivedAs: { id: 'pikachualolabias', name: 'Pikachu-Alola-Bias' },
        };
        assert.deepEqual(PmdRosterEntrySchema.parse(roster), roster);
        const saved = SaveResponseSchema.parse({
            savedAt: null,
            schemaVersion: null,
            blob: null,
            awayInMinecraft: [uuid(3)],
        });
        assert.deepEqual(saved.awayInMinecraft, [uuid(3)]);
    });
});
