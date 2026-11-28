import { z } from 'zod';
import { RaidWeekSchema, addRaidWeeks } from './raid-gen';

/**
 * The weekly raid, shared with Minecraft (#4967).
 *
 * PMD Online's weekly shiny-legendary raid (`raid-gen.ts`) is the one raid:
 * the same week, the same boss, whichever game it is fought in. The Minecraft
 * server fights it on its own side and reports each clear to api-time, which
 * credits every player who took part with that week's prize. This file is the
 * wire only, in two halves:
 *
 *  - the **server-to-api-time** report the Minecraft mod POSTs to
 *    `/api/internal/minecraft/raid/clears`, signed `minecraft-raid-v1`
 *    (below). A player never reaches it.
 *  - the **public** hub shape (`MinecraftRaidResponseSchema`): this week's
 *    raid and next week's, and how many clears this week has seen. It names no
 *    player.
 *
 * No route is defined here: each arrives with the api-time handler that
 * serves it, since api-time's parity spec refuses a documented operation it
 * does not serve. Both are in `http/pmd-minecraft-raid/routes.ts`: the clear
 * report (`minecraftRaidReportClear`) and the hub (`getMinecraftRaid`).
 */

// ── shared vocabulary ───────────────────────────────────────────────────────

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;

/** A canonical lowercase uuid: what the mod sends and what the signer signs. */
const UuidSchema = z.string().regex(UUID);

/**
 * An ISO year-week that exists, e.g. `2026-W49`: the game week
 * (`gameWeekKey`, rolling Monday 02:00 New York). `W53` only in a year that
 * has one.
 */
const WeekKeySchema = z
    .string()
    .regex(/^\d{4}-W(0[1-9]|[1-4][0-9]|5[0-3])$/)
    .refine(weekKey => addRaidWeeks(weekKey, 0) !== null, { message: 'Not an ISO week' });

/** A Java Edition player name. */
const MinecraftNameSchema = z.string().regex(/^[A-Za-z0-9_]{3,16}$/);

export const MINECRAFT_RAID_LIMITS = {
    /** Every raid request body is refused past this, before it is hashed. */
    maxBodyBytes: 16_384,
    /** A clear names at least one player… */
    clearPlayersMin: 1,
    /** …and at most this many. */
    clearPlayersMax: 50,
    /** An event name on the hub. */
    eventNameMaxLength: 60,
} as const;

// ── the server-to-api-time API ─────────────────────────────────────────────

/** One player who took part in a clear. */
export const MinecraftRaidClearPlayerSchema = z.object({
    playerUuid: UuidSchema,
    /** Their Java Edition name as the server saw it, or null when it did not. */
    name: MinecraftNameSchema.nullable(),
});
export type MinecraftRaidClearPlayer = z.infer<typeof MinecraftRaidClearPlayerSchema>;

/**
 * `POST /api/internal/minecraft/raid/clears` — the Minecraft server's party
 * beat this week's raid boss.
 *
 * `clearId` is the mod's own uuid for this clear and the idempotency key of
 * the report: a retry with the same one replays the first answer. `weekKey`
 * and `dexNo` are the week and the boss the server fought; api-time refuses a
 * week that is not the live one (`raid_week_closed`) and a boss that is not
 * that week's (`raid_boss_mismatch`). Each player appears once.
 */
export const MinecraftRaidClearRequestSchema = z.object({
    clearId: UuidSchema,
    weekKey: WeekKeySchema,
    dexNo: z.number().int().min(1).max(1025),
    players: z
        .array(MinecraftRaidClearPlayerSchema)
        .min(MINECRAFT_RAID_LIMITS.clearPlayersMin)
        .max(MINECRAFT_RAID_LIMITS.clearPlayersMax)
        .refine(players => new Set(players.map(player => player.playerUuid)).size === players.length, {
            message: 'Each player appears once',
        }),
});
export type MinecraftRaidClearRequest = z.infer<typeof MinecraftRaidClearRequestSchema>;

/**
 * What a clear meant for one player: `grant` when this clear earns them the
 * week's prize, `already-claimed` when an earlier clear (in either game)
 * already did.
 */
export const MinecraftRaidPrizeSchema = z.enum(['grant', 'already-claimed']);
export type MinecraftRaidPrize = z.infer<typeof MinecraftRaidPrizeSchema>;

export const MinecraftRaidClearResultSchema = z.object({
    playerUuid: UuidSchema,
    /** True when a PMD account is linked to `playerUuid`. */
    linked: z.boolean(),
    prize: MinecraftRaidPrizeSchema,
});
export type MinecraftRaidClearResult = z.infer<typeof MinecraftRaidClearResultSchema>;

/**
 * The claim result: the week and raid the clear was credited to, and one
 * result per reported player, in the request's order.
 */
export const MinecraftRaidClearResponseSchema = z.object({
    weekKey: WeekKeySchema,
    raid: RaidWeekSchema,
    players: z.array(MinecraftRaidClearResultSchema).max(MINECRAFT_RAID_LIMITS.clearPlayersMax),
});
export type MinecraftRaidClearResponse = z.infer<typeof MinecraftRaidClearResponseSchema>;

/** Keyed refusals of a clear, carried as `{ code, message }` bodies (409). */
export const MINECRAFT_RAID_ERRORS = {
    /** `weekKey` is not the live game week. */
    weekClosed: 'raid_week_closed',
    /** `dexNo` is not the boss of `weekKey`. */
    bossMismatch: 'raid_boss_mismatch',
} as const;
export type MinecraftRaidErrorCode = (typeof MINECRAFT_RAID_ERRORS)[keyof typeof MINECRAFT_RAID_ERRORS];

// ── the public hub ─────────────────────────────────────────────────────────

/** One week on the hub: its raid, and the event it is billed as, if any. */
export const MinecraftRaidWeekViewSchema = z.object({
    weekKey: WeekKeySchema,
    raid: RaidWeekSchema,
    /** The event this week is billed as, e.g. "Winter Festival"; null for none. */
    eventName: z.string().min(1).max(MINECRAFT_RAID_LIMITS.eventNameMaxLength).nullable(),
});
export type MinecraftRaidWeekView = z.infer<typeof MinecraftRaidWeekViewSchema>;

/**
 * The public raid hub: this week's raid and next week's, resolved against the
 * server clock, and how many clears this week has seen. No player uuid, user
 * id or name. `dayRule` is `GAME_DAY_RULE.version`: the weeks are game weeks.
 */
export const MinecraftRaidResponseSchema = z.object({
    serverTime: z.iso.datetime(),
    dayRule: z.literal(1),
    current: MinecraftRaidWeekViewSchema,
    next: MinecraftRaidWeekViewSchema,
    clears: z.object({
        count: z.number().int().min(0),
    }),
});
export type MinecraftRaidResponse = z.infer<typeof MinecraftRaidResponseSchema>;

// ── signing: minecraft-raid-v1 ─────────────────────────────────────────────

/**
 * Every raid request is signed exactly as `minecraft-travel-v1` is
 * (`minecraft-travel.ts`), under its own version, headers and paths: hash the
 * exact raw body bytes with SHA-256, then HMAC-SHA256 the signing string below
 * with the key `keyId` names. Both digests are lowercase hex. All seven
 * headers are required exactly once. The signed path omits `/api` and any
 * query string (none is accepted). The receiver refuses a body over
 * `MINECRAFT_RAID_LIMITS.maxBodyBytes` before hashing it, a timestamp more
 * than 60 s from its clock, and a (server, nonce) pair it has seen within the
 * retention window; it hashes the raw bytes before parsing them.
 *
 * The test vectors live beside this file (`./minecraft-raid-vectors.ts`), and
 * `test/minecraft-raid.spec.ts` reproduces them; the Minecraft mod's own test
 * signs the same ones. This file builds the signing string and does no
 * hashing, credential lookup, clock comparison or nonce storage.
 */
export const MINECRAFT_RAID_SIGNATURE_VERSION = 'minecraft-raid-v1';
export const MINECRAFT_RAID_SIGNED_METHOD = 'POST';
export const MINECRAFT_RAID_MAX_CLOCK_SKEW_SECONDS = 60;
/** Two skews and a margin: a nonce outlives every timestamp that could carry it. */
export const MINECRAFT_RAID_NONCE_RETENTION_SECONDS = 125;

/** The signed paths (the request path without `/api`). */
export const MINECRAFT_RAID_PATHS = {
    clears: '/internal/minecraft/raid/clears',
} as const;
export type MinecraftRaidPath = (typeof MINECRAFT_RAID_PATHS)[keyof typeof MINECRAFT_RAID_PATHS];

export const MINECRAFT_RAID_HEADERS = {
    signatureVersion: 'X-Minecraft-Raid-Signature-Version',
    serverId: 'X-Minecraft-Raid-Server-Id',
    keyId: 'X-Minecraft-Raid-Key-Id',
    timestamp: 'X-Minecraft-Raid-Timestamp',
    nonce: 'X-Minecraft-Raid-Nonce',
    contentSha256: 'X-Minecraft-Raid-Content-SHA256',
    signature: 'X-Minecraft-Raid-Signature',
} as const;

export interface MinecraftRaidSigningFields {
    path: MinecraftRaidPath;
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
 * The format of each signed field, which is its header's format too: travel's
 * patterns, restated so neither protocol can drift with the other.
 */
export const MINECRAFT_RAID_SIGNING_PATTERNS: Readonly<Record<Exclude<keyof MinecraftRaidSigningFields, 'path'>, RegExp>> = {
    serverId: /^[a-z0-9][a-z0-9_-]{0,62}$/,
    keyId: /^[A-Za-z0-9_-]{1,64}$/,
    timestamp: /^[1-9][0-9]{9}$/,
    nonce: UUID,
    bodySha256: /^[0-9a-f]{64}$/,
};

const SIGNING_PATTERNS = MINECRAFT_RAID_SIGNING_PATTERNS;

const SIGNED_PATHS: ReadonlySet<string> = new Set(Object.values(MINECRAFT_RAID_PATHS));

/**
 * `minecraft-raid-v1`, `POST`, the path, server id, key id, timestamp, nonce
 * and body digest: UTF-8 lines joined with LF, no trailing LF. Throws on a
 * path that is not a raid path or a field outside its format, so a value can
 * never smuggle in a line of its own.
 */
export function minecraftRaidSigningString(fields: MinecraftRaidSigningFields): string {
    if (!SIGNED_PATHS.has(fields.path)) {
        throw new Error('minecraft raid signing: invalid path');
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
            throw new Error(`minecraft raid signing: invalid ${name}`);
        }
    }
    return [
        MINECRAFT_RAID_SIGNATURE_VERSION,
        MINECRAFT_RAID_SIGNED_METHOD,
        fields.path,
        fields.serverId,
        fields.keyId,
        fields.timestamp,
        fields.nonce,
        fields.bodySha256,
    ].join('\n');
}
