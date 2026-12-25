import { z } from 'zod';
import { ArrivedAsSchema, RegisteredPokemonSchema } from './register';
import { TRANSFER_CONFIG } from './transfer';
import { EvSpreadSchema, IvSpreadSchema } from './travel-stats';

/**
 * Travelling Pokémon: PMD ⇄ Minecraft (Cobblemon).
 *
 * PMD is the hub. A player sends a registered Pokémon from PMD to Minecraft;
 * the Minecraft server, which polls, claims the delivery for a player who is
 * online and hands the Pokémon over. A Pokémon deposited in Minecraft (one
 * that came from PMD, or one caught there) waits in PMD's hub as `arrived`
 * until the player brings it into the party. While any of that is under way
 * its register row is `holder: 'minecraft'`. What carries over and how is the
 * travel model's (`travel.ts`); this file is only the wire.
 *
 * Two halves, as in `transfer.ts`:
 *
 *  - the **player-facing** shapes api-time serves under
 *    `/api/pmd/transfer/minecraft`, consumed by pmd-online;
 *  - the **server-to-api-time** shapes the Minecraft mod POSTs to
 *    `/api/internal/minecraft/travel/*`, each request signed
 *    `minecraft-travel-v1` (below). A player never reaches these.
 */

// ── shared vocabulary ───────────────────────────────────────────────────────

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;

/** A canonical lowercase uuid: what the mod sends and what the signer signs. */
const UuidSchema = z.string().regex(UUID);

/** A showdown id: species (with forme), move, nature or ability. */
const ShowdownIdSchema = z
    .string()
    .min(1)
    .max(40)
    .regex(/^[a-z0-9]+$/);

/** A namespaced Minecraft resource id, e.g. `cobblemon:poke_ball`. */
const ResourceIdSchema = z
    .string()
    .max(192)
    .regex(/^[a-z0-9_.-]{1,64}:[a-z0-9_./-]{1,127}$/);

export const MINECRAFT_TRAVEL_LIMITS = {
    /** Every internal request body, signed or not, is refused past this. */
    maxBodyBytes: 65_536,
    /** A claim names at most this many online players… */
    claimOnlinePlayersMax: 200,
    /** …and takes at most this many deliveries at once. */
    claimLimitMax: 20,
    /** A claimed delivery is this server's for this long; unconfirmed, it is claimable again. */
    leaseSeconds: 120,
    aspectsMax: 32,
    aspectMaxLength: 64,
    nicknameMaxLength: 64,
    /** Above any server's configured `maxPokemonLevel`; the server's own cap is the real one. */
    levelMax: 1000,
} as const;

/** What a first visit is caught in. */
export const MINECRAFT_TRAVEL_DEFAULT_BALL = 'cobblemon:poke_ball';

const NicknameSchema = z.string().min(1).max(MINECRAFT_TRAVEL_LIMITS.nicknameMaxLength);
const LevelSchema = z.number().int().min(1).max(MINECRAFT_TRAVEL_LIMITS.levelMax);
const MovesSchema = z.array(ShowdownIdSchema).max(4);
const GenderSchema = z.enum(['M', 'F', 'N']);

/**
 * One Cobblemon Pokémon as the mod reads it: the travel model's view of the
 * native record. Spelled in showdown ids throughout — the mod strips the
 * `cobblemon:` namespace from natures and abilities, maps Cobblemon's stat
 * names onto `hp/atk/def/spa/spd/spe` and its genders onto `M/F/N`.
 */
export const MinecraftPokemonSummarySchema = z.object({
    /** Cobblemon's own uuid for this Pokémon. */
    uuid: UuidSchema,
    /**
     * `species.showdownId` + `form.formOnlyShowdownId`, e.g. `raichualola`,
     * `pikachunormal`: a key of the Cobblemon forms table
     * (`cobblemon-forms.ts`), which says what it travels as.
     */
    showdownId: ShowdownIdSchema,
    dexNo: z.number().int().min(1).max(1025),
    /** Cobblemon aspects (`shiny`, `alolan`, …), verbatim. */
    aspects: z
        .array(
            z
                .string()
                .min(1)
                .max(MINECRAFT_TRAVEL_LIMITS.aspectMaxLength)
                .regex(/^[\x21-\x7e]+$/),
        )
        .max(MINECRAFT_TRAVEL_LIMITS.aspectsMax),
    level: LevelSchema,
    shiny: z.boolean(),
    gender: GenderSchema,
    nature: ShowdownIdSchema,
    ability: ShowdownIdSchema,
    moves: MovesSchema,
    ivs: IvSpreadSchema,
    evs: EvSpreadSchema,
    friendship: z.number().int().min(0).max(255),
    /** Minecraft item id; held items stay in their own game and are never converted. */
    heldItem: ResourceIdSchema.nullable(),
    ball: ResourceIdSchema,
    nickname: NicknameSchema.nullable(),
});
export type MinecraftPokemonSummary = z.infer<typeof MinecraftPokemonSummarySchema>;

/**
 * Cobblemon's own JSON for the Pokémon (`Pokemon.saveToJSON`), verbatim and
 * opaque to api-time: stored on the way in, handed back as a delivery's
 * `base` on the way out, so nothing Cobblemon models and the travel core does
 * not (marks, EV training, ribbons, the held item) is lost on a round trip.
 */
export const MinecraftNativeSchema = z.record(z.string(), z.unknown());
export type MinecraftNative = z.infer<typeof MinecraftNativeSchema>;

// ── the player-facing API ──────────────────────────────────────────────────

/**
 * Where a Minecraft traveller is, from PMD's point of view:
 *
 *  - `on-the-way`: sent from PMD, not yet delivered (the player has not been
 *    online since, or the server has not polled); cancellable;
 *  - `in-minecraft`: delivered;
 *  - `arrived`: deposited in Minecraft and waiting in PMD's hub to be brought.
 */
export const MinecraftTravellerStateSchema = z.enum(['arrived', 'on-the-way', 'in-minecraft']);
export type MinecraftTravellerState = z.infer<typeof MinecraftTravellerStateSchema>;

export const MinecraftTravellerSchema = z.object({
    registerId: z.uuid(),
    /**
     * The open transfer: the deposit to bring while `arrived`, the delivery to
     * cancel while `on-the-way`; null while `in-minecraft`.
     */
    transferId: z.uuid().nullable(),
    state: MinecraftTravellerStateSchema,
    species: z.string(),
    dexNo: z.number().int().min(0).max(1025),
    shiny: z.boolean(),
    gender: z.enum(['M', 'F']).nullable(),
    /** The travel core's level, uncapped: the highest any game has seen. */
    level: z.number().int().min(1),
    /** The level it has — or will have — in PMD: `min(level, 100)`. */
    pmdLevel: z.number().int().min(1).max(TRANSFER_CONFIG.pmdLevelCap),
    /** True when `level` is above PMD's cap — the UI explains the cap. */
    levelCapped: z.boolean(),
    nickname: z.string().nullable(),
    /**
     * The exact Cobblemon form, where `species` is the base species PMD shows
     * it as (`travel.ts` `originalForm`); null or absent = shown as itself.
     */
    arrivedAs: ArrivedAsSchema.nullable().optional(),
});
export type MinecraftTraveller = z.infer<typeof MinecraftTravellerSchema>;

/**
 * `GET /api/pmd/transfer/minecraft`. `available: false` when the server has
 * no Minecraft travel configured (the pane hides); `linked: false` (with no
 * travellers and a null name) when the player has not linked a Minecraft
 * account — the pane shows the link prompt rather than an error.
 */
export const MinecraftTravelListResponseSchema = z.object({
    available: z.boolean(),
    linked: z.boolean(),
    /** The linked Java Edition name, for "deliver to …". */
    minecraftName: z.string().nullable(),
    travellers: z.array(MinecraftTravellerSchema),
});
export type MinecraftTravelListResponse = z.infer<typeof MinecraftTravelListResponseSchema>;

export const MinecraftTravelActionSchema = z.enum(['send', 'bring', 'cancel']);
export type MinecraftTravelAction = z.infer<typeof MinecraftTravelActionSchema>;

/**
 * Every player-facing write, each requiring an `Idempotency-Key` header (a
 * client-minted uuid; a retry with the same key replays):
 *
 *  - `POST /api/pmd/transfer/minecraft/:registerId/send` — PMD → Minecraft.
 *    The row goes to `holder: 'minecraft'` and the traveller is `on-the-way`;
 *    the client removes the roster entry.
 *  - `POST /api/pmd/transfer/minecraft/arrivals/:transferId/bring` — an
 *    `arrived` deposit into the party. `traveller` is null (it is home); the
 *    client adds a roster entry with `id = pokemon.id`, `origin: 'minecraft'`,
 *    `registered: true`, and the mirror's level/xp/moves.
 *  - `POST /api/pmd/transfer/minecraft/:transferId/cancel` — an `on-the-way`
 *    delivery back into the party before the server claims it (a claimed one
 *    is refused while its lease runs). `traveller` is null.
 *
 * `pokemon` is the register row as it now stands; `replayed` is true when
 * nothing moved because the request had already been applied.
 */
export const MinecraftTravelResponseSchema = z.object({
    action: MinecraftTravelActionSchema,
    pokemon: RegisteredPokemonSchema,
    traveller: MinecraftTravellerSchema.nullable(),
    replayed: z.boolean(),
});
export type MinecraftTravelResponse = z.infer<typeof MinecraftTravelResponseSchema>;

/** Keyed error codes on the player-facing routes, carried as `{ code, message }` bodies. */
export const MINECRAFT_TRAVEL_ERRORS = {
    /** 503 — the server has no Minecraft travel configured. */
    notConfigured: 'minecraft_travel_not_configured',
    /** 409 — the account has no Minecraft link; link it first. */
    notLinked: 'minecraft_not_linked',
    /** 404 — no such active register row for this account. */
    pokemonNotFound: 'minecraft_pokemon_not_found',
    /** 404 — no such transfer for this account. */
    transferNotFound: 'minecraft_transfer_not_found',
    /** 409 — the Pokémon cannot move now; `reason` is a TransferBlockedReason. */
    blocked: 'minecraft_travel_blocked',
    /** 409 — the travel model refused it; `refusal` is a TravelRefusalCode (`travel.ts`). */
    refused: 'minecraft_travel_refused',
    /** 409 — cancel of a delivery the server has claimed or delivered. */
    alreadyClaimed: 'minecraft_transfer_claimed',
    /** 409 — another move of the same Pokémon is in flight. */
    inProgress: 'minecraft_travel_in_progress',
    /** 409 — the account has made the day's sends to Minecraft (`TRAVEL_RULES.sendsPerDay`). */
    dailySendLimit: 'minecraft_travel_daily_send_limit',
    /** 409 — no more legendaries to Minecraft today (`TRAVEL_RULES.minecraftLegendariesPerDay`). */
    dailyLegendaryLimit: 'minecraft_travel_daily_legendary_limit',
} as const;

// ── the server-to-api-time API ─────────────────────────────────────────────

/**
 * `POST /api/internal/minecraft/travel/deposits` — Minecraft → PMD.
 *
 * The mod takes the Pokémon out of the player's party or PC first (escrow),
 * then deposits it. `transferId` is the mod's own uuid and the idempotency
 * key: a retry with the same one replays. `registerId` is the register row it
 * travels as — the mod keeps a delivery's `registerId` in the Pokémon's
 * persistent data — or null for a Pokémon that has never been registered (one
 * caught in Minecraft), which api-time mints with `origin: 'minecraft'`.
 */
export const MinecraftDepositRequestSchema = z.object({
    transferId: UuidSchema,
    playerUuid: UuidSchema,
    registerId: UuidSchema.nullable(),
    pokemon: MinecraftPokemonSummarySchema,
    native: MinecraftNativeSchema,
});
export type MinecraftDepositRequest = z.infer<typeof MinecraftDepositRequestSchema>;

/**
 * Why api-time refused a deposit; the mod gives the Pokémon back to the
 * player and says why. Keys, not prose — the mod owns the wording.
 *
 *  - `not-linked`: no PMD account is linked to `playerUuid`.
 *  - `unknown-species`: `showdownId` is not in the Cobblemon forms table, or
 *    is a form the table refuses.
 *  - `not-forward-evolution`: it is not the species it left as, nor one that
 *    species evolves into.
 *  - `foreign-pokemon`: `registerId` belongs to another account.
 *  - `not-in-minecraft`: `registerId` is not held by Minecraft (already home).
 *  - `register-closed`: `registerId` was released or transferred.
 *  - `daily-limit`: a first arrival past the account's
 *    `REGISTER_CONFIG.sealedArrivalsPerDay` for the game day. It stays in
 *    Minecraft and may be deposited on a later day, under a new `transferId`.
 *    A Pokémon coming back is never refused it. api-time must not send it
 *    before the mod release that knows it is live: an older mod cannot read
 *    the answer.
 */
export const MinecraftDepositRefusalSchema = z.enum([
    'not-linked',
    'unknown-species',
    'not-forward-evolution',
    'foreign-pokemon',
    'not-in-minecraft',
    'register-closed',
    'daily-limit',
]);
export type MinecraftDepositRefusal = z.infer<typeof MinecraftDepositRefusalSchema>;

export const MinecraftDepositResponseSchema = z.discriminatedUnion('outcome', [
    z.object({
        outcome: z.literal('accepted'),
        transferId: UuidSchema,
        /** The row it now travels as, minted if the request's was null. */
        registerId: UuidSchema,
        replayed: z.boolean(),
        /**
         * The catalogue name PMD shows it as when that is not its exact form
         * (`Pikachu` for `pikachualolabias`, `Venusaur` for a persisted Mega),
         * for the mod to tell the player; null or absent when it is exact.
         * Its exact form still comes back from the stored `base`.
         */
        displayedAs: z.string().min(1).max(40).nullable().optional(),
    }),
    z.object({
        outcome: z.literal('refused'),
        transferId: UuidSchema,
        reason: MinecraftDepositRefusalSchema,
        replayed: z.boolean(),
    }),
]);
export type MinecraftDepositResponse = z.infer<typeof MinecraftDepositResponseSchema>;

/**
 * `POST /api/internal/minecraft/travel/deliveries/claim` — which of the
 * waiting deliveries this server may hand over now: those for the players it
 * names as online, at most `limit`. Each is leased to the claiming server
 * until `leaseExpiresAt`; one left unconfirmed by then is claimable again, so
 * the mod records every `transferId` it has handed over and, seeing one
 * again, confirms rather than delivering twice.
 */
export const MinecraftClaimDeliveriesRequestSchema = z.object({
    onlinePlayers: z.array(UuidSchema).max(MINECRAFT_TRAVEL_LIMITS.claimOnlinePlayersMax),
    limit: z.number().int().min(1).max(MINECRAFT_TRAVEL_LIMITS.claimLimitMax),
});
export type MinecraftClaimDeliveriesRequest = z.infer<typeof MinecraftClaimDeliveriesRequestSchema>;

/**
 * What to change on a returning Pokémon's `base`: only the fields the travel
 * core changed while it was away (`travel.ts`, `arrive`), plus `level`,
 * which is always sent (`min(core level, the cap)`, and never lower than
 * `base`'s own). An absent field keeps `base`'s value. A `showdownId` is sent only when the species changed
 * while away (a forward evolution or forme change of `base`'s), and is always
 * a key of the Cobblemon forms table: the species' nearest form where
 * Cobblemon lacks the exact one (`catalogueToCobblemon`). An unchanged species
 * sends none, so `base` keeps its exact form. An ability the new species
 * cannot have is the mod's to replace with a legal one. `nickname: null`
 * clears the nickname.
 */
export const MinecraftDeliveryApplySchema = z.strictObject({
    showdownId: ShowdownIdSchema.optional(),
    level: LevelSchema,
    moves: MovesSchema.optional(),
    nickname: NicknameSchema.nullable().optional(),
    nature: ShowdownIdSchema.optional(),
    ability: ShowdownIdSchema.optional(),
    ivs: IvSpreadSchema.optional(),
    evs: EvSpreadSchema.optional(),
    friendship: z.number().int().min(0).max(255).optional(),
});
export type MinecraftDeliveryApply = z.infer<typeof MinecraftDeliveryApplySchema>;

/**
 * A first visit: no `base`, so everything the mod needs to build the Pokémon.
 * `showdownId` is a Cobblemon forms table key, nearest where Cobblemon lacks
 * the exact forme (`catalogueToCobblemon`). IVs are seeded from the register id when the core does not know them (so a
 * re-send builds the same ones), EVs start at zero, and the ball is a Poké
 * Ball. An absent nature, ability or friendship is the server's to choose; an
 * empty `moves` means the species' level-up moves.
 */
export const MinecraftFreshApplySchema = z.strictObject({
    showdownId: ShowdownIdSchema,
    level: LevelSchema,
    shiny: z.boolean(),
    gender: GenderSchema,
    moves: MovesSchema,
    ivs: IvSpreadSchema,
    evs: EvSpreadSchema,
    ball: ResourceIdSchema,
    nickname: NicknameSchema.optional(),
    nature: ShowdownIdSchema.optional(),
    ability: ShowdownIdSchema.optional(),
    friendship: z.number().int().min(0).max(255).optional(),
});
export type MinecraftFreshApply = z.infer<typeof MinecraftFreshApplySchema>;

/**
 * A field that is always null in one branch of a union and carries a value in
 * the other: the other branch's schema, nullable, refined to null. It
 * validates exactly as `z.null()` would, but is published as a nullable field
 * (`type: [string, null]`, or a nullable reference) rather than a bare
 * `type: null`, which client generators cannot always name (typescript-angular
 * 7.18 imports a `Null` model nobody generates).
 *
 * Typed as what the refinement guarantees, a schema that accepts and yields
 * only `null`, so `z.infer` is `null` exactly as with `z.null()` and a
 * consumer still narrows the union on the field (`Extract<…, { base: null }>`).
 */
const nullInThisBranch = <T extends z.ZodType>(other: T): z.ZodType<null, null> =>
    other.nullable().refine(value => value === null, { message: 'Must be null in this branch' }) as unknown as z.ZodType<null, null>;

const deliveryIds = {
    transferId: UuidSchema,
    playerUuid: UuidSchema,
    /** Kept in the Pokémon's persistent data and sent back on its next deposit. */
    registerId: UuidSchema,
};

export const MinecraftDeliverySchema = z.union([
    z.object({ ...deliveryIds, base: nullInThisBranch(MinecraftNativeSchema), apply: MinecraftFreshApplySchema }),
    z.object({ ...deliveryIds, base: MinecraftNativeSchema, apply: MinecraftDeliveryApplySchema }),
]);
export type MinecraftDelivery = z.infer<typeof MinecraftDeliverySchema>;

export const MinecraftClaimDeliveriesResponseSchema = z.object({
    deliveries: z.array(MinecraftDeliverySchema).max(MINECRAFT_TRAVEL_LIMITS.claimLimitMax),
    /** Unix seconds; every delivery in this response is leased until then. */
    leaseExpiresAt: z.number().int().positive(),
});
export type MinecraftClaimDeliveriesResponse = z.infer<
    typeof MinecraftClaimDeliveriesResponseSchema
>;

/**
 * Why the mod could not hand a claimed delivery over. A refused delivery goes
 * back to PMD (the row returns to the party); a delivery the mod merely cannot
 * make yet (the player logged off) is not confirmed, and its lease lapses.
 *
 *  - `storage-full`: neither the party nor the PC has room.
 *  - `unknown-species`: this server does not have the species or forme.
 *  - `invalid-delivery`: `base` or `apply` could not be loaded.
 */
export const MinecraftDeliveryRefusalSchema = z.enum([
    'storage-full',
    'unknown-species',
    'invalid-delivery',
]);

/**
 * `POST /api/internal/minecraft/travel/deliveries/confirm`. `delivered`
 * names the Cobblemon uuid the Pokémon now has; `refused` names why. A repeat
 * of the same outcome for the same `transferId` replays; the other outcome is
 * a 409.
 */
export const MinecraftConfirmDeliveryRequestSchema = z.discriminatedUnion('outcome', [
    z.object({
        transferId: UuidSchema,
        outcome: z.literal('delivered'),
        reason: nullInThisBranch(MinecraftDeliveryRefusalSchema),
        cobblemonUuid: UuidSchema,
    }),
    z.object({
        transferId: UuidSchema,
        outcome: z.literal('refused'),
        reason: MinecraftDeliveryRefusalSchema,
        cobblemonUuid: nullInThisBranch(UuidSchema),
    }),
]);
export type MinecraftConfirmDeliveryRequest = z.infer<typeof MinecraftConfirmDeliveryRequestSchema>;

export const MinecraftConfirmDeliveryResponseSchema = z.object({
    transferId: UuidSchema,
    replayed: z.boolean(),
});
export type MinecraftConfirmDeliveryResponse = z.infer<
    typeof MinecraftConfirmDeliveryResponseSchema
>;

/**
 * `POST /api/internal/minecraft/travel/releases` — the player released a
 * registered Pokémon in Minecraft; its register row is released too (final,
 * as in PMD). `cobblemonUuid` must be the one its delivery was confirmed
 * with. Idempotent.
 */
export const MinecraftReleaseRequestSchema = z.object({
    registerId: UuidSchema,
    cobblemonUuid: UuidSchema,
});
export type MinecraftReleaseRequest = z.infer<typeof MinecraftReleaseRequestSchema>;

export const MinecraftReleaseResponseSchema = z.object({
    registerId: UuidSchema,
    replayed: z.boolean(),
});
export type MinecraftReleaseResponse = z.infer<typeof MinecraftReleaseResponseSchema>;

// ── signing: minecraft-travel-v1 ───────────────────────────────────────────

/**
 * Every internal request is signed, as `minecraft-account-link-proof-v1` is
 * (libs/contracts): hash the exact raw body bytes with SHA-256, then
 * HMAC-SHA256 the signing string below with the key `keyId` names. Both
 * digests are lowercase hex. All seven headers are required exactly once.
 * The signed path omits `/api` and any query string (none is accepted). The
 * receiver refuses a body over 64 KiB before hashing it, a timestamp more
 * than 60 s from its clock, and a (server, nonce) pair it has seen within
 * the retention window; it hashes the raw bytes before parsing them.
 *
 * The test vectors live beside this file (`./minecraft-travel-vectors.ts`),
 * and `test/minecraft-travel.spec.ts` reproduces them. The specification and
 * those vectors are published in the API's OpenAPI document, as the
 * `minecraftTravelSignature` security scheme's description and
 * `x-test-vectors` (libs/contracts `openapi/bundled.yaml`, from its
 * `src/http/document.ts`, which imports the vectors from here); libs/contracts'
 * specs check the published scheme against this file, and the mod's own test
 * reuses the published vectors. This file builds the signing string and does
 * no hashing, credential lookup, clock comparison or nonce storage.
 */
export const MINECRAFT_TRAVEL_SIGNATURE_VERSION = 'minecraft-travel-v1';
export const MINECRAFT_TRAVEL_SIGNED_METHOD = 'POST';
export const MINECRAFT_TRAVEL_MAX_CLOCK_SKEW_SECONDS = 60;
/** Two skews and a margin: a nonce outlives every timestamp that could carry it. */
export const MINECRAFT_TRAVEL_NONCE_RETENTION_SECONDS = 125;

/** The signed paths (the request path without `/api`). */
export const MINECRAFT_TRAVEL_PATHS = {
    deposits: '/internal/minecraft/travel/deposits',
    claimDeliveries: '/internal/minecraft/travel/deliveries/claim',
    confirmDelivery: '/internal/minecraft/travel/deliveries/confirm',
    releases: '/internal/minecraft/travel/releases',
} as const;
export type MinecraftTravelPath =
    (typeof MINECRAFT_TRAVEL_PATHS)[keyof typeof MINECRAFT_TRAVEL_PATHS];

export const MINECRAFT_TRAVEL_HEADERS = {
    signatureVersion: 'X-Minecraft-Travel-Signature-Version',
    serverId: 'X-Minecraft-Travel-Server-Id',
    keyId: 'X-Minecraft-Travel-Key-Id',
    timestamp: 'X-Minecraft-Travel-Timestamp',
    nonce: 'X-Minecraft-Travel-Nonce',
    contentSha256: 'X-Minecraft-Travel-Content-SHA256',
    signature: 'X-Minecraft-Travel-Signature',
} as const;

export interface MinecraftTravelSigningFields {
    path: MinecraftTravelPath;
    serverId: string;
    keyId: string;
    /** Canonical ten-digit Unix seconds, exactly as transmitted. */
    timestamp: string;
    /** Single-use canonical lowercase uuid. */
    nonce: string;
    /** Lowercase hex SHA-256 of the exact raw body. */
    bodySha256: string;
}

/**
 * The format of each signed field, which is its header's format too: the
 * route definitions in libs/contracts publish these exact patterns.
 */
export const MINECRAFT_TRAVEL_SIGNING_PATTERNS: Readonly<Record<Exclude<keyof MinecraftTravelSigningFields, 'path'>, RegExp>> = {
    serverId: /^[a-z0-9][a-z0-9_-]{0,62}$/,
    keyId: /^[A-Za-z0-9_-]{1,64}$/,
    timestamp: /^[1-9][0-9]{9}$/,
    nonce: UUID,
    bodySha256: /^[0-9a-f]{64}$/,
};

const SIGNING_PATTERNS = MINECRAFT_TRAVEL_SIGNING_PATTERNS;

const SIGNED_PATHS: ReadonlySet<string> = new Set(Object.values(MINECRAFT_TRAVEL_PATHS));

/**
 * `minecraft-travel-v1`, `POST`, the path, server id, key id, timestamp,
 * nonce and body digest: UTF-8 lines joined with LF, no trailing LF. Throws
 * on a path that is not one of the four or a field outside its format, so a
 * value can never smuggle in a line of its own.
 */
export function minecraftTravelSigningString(fields: MinecraftTravelSigningFields): string {
    if (!SIGNED_PATHS.has(fields.path)) {
        throw new Error('minecraft travel signing: invalid path');
    }
    for (const name of Object.keys(SIGNING_PATTERNS) as (keyof typeof SIGNING_PATTERNS)[]) {
        // The explicit newline check stops `$` from accepting a final LF.
        const value = fields[name];
        if (
            typeof value !== 'string' ||
            value.length > 64 ||
            /[\r\n]/.test(value) ||
            !SIGNING_PATTERNS[name].test(value)
        ) {
            throw new Error(`minecraft travel signing: invalid ${name}`);
        }
    }
    return [
        MINECRAFT_TRAVEL_SIGNATURE_VERSION,
        MINECRAFT_TRAVEL_SIGNED_METHOD,
        fields.path,
        fields.serverId,
        fields.keyId,
        fields.timestamp,
        fields.nonce,
        fields.bodySha256,
    ].join('\n');
}
