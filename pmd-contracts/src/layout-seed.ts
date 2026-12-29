/**
 * Layout seeds: how a public seed becomes the seed a dungeon's floors are
 * built from, under a salt the server holds for each generator version
 * (pmd-online doc 87 §9.2, owner decision 2026-12-12).
 *
 * Two seeds. The **public seed** is the number a player sees and shares (an
 * expedition code's `seed`, the Share seed line). The **layout seed** is the
 * number the floors are built from (`DungeonRunService.runSeed()`). Without
 * the salt they were the same number; with it, only the server can turn a
 * public seed somebody chose into its floors, one seed per request.
 *
 * **The split between here and api-time is deliberate, as with
 * `pseudonymMessage` / `pseudonymFromDigest` and `PseudonymService`.** This
 * file owns the formats: the exact strings that are HMACed and how a digest
 * becomes a seed. api-time owns the key (`PMD_LAYOUT_SALT_SECRET`) and the
 * HMAC, with `node:crypto`. Nothing here hashes, so the file stays
 * browser-safe and the client can never derive a layout seed by itself.
 *
 * The derivation, all HMAC-SHA256:
 *
 * ```text
 * salt_V = HMAC(key = UTF-8 bytes of the master secret, layoutSaltMessage(V))
 * digest = HMAC(key = the 32 raw bytes of salt_V,       layoutSeedMessage(domain, input))
 * L      = layoutSeedFromDigest(digest)   // first four bytes, big-endian, unsigned
 * ```
 *
 * One master secret gives one salt per generator version, so a bump needs no
 * new secret and an old version's salt can still be derived to check a run
 * recorded on it. "Game version" is the generator version, not the build
 * stamp: the build changes several times a day while floors stay the same
 * (§9.2.2).
 *
 * The domains keep one salt from answering for another: `GET
 * /pmd/seeds/layout` only ever builds an `expedition` message, so it cannot
 * be asked for a day's floors. `daily` and `weekly` are SR-4's server-held
 * seeds (§9.2.4), released by its own route from the day's start.
 *
 * ⚠️ Changing a message format or the digest mapping moves every salted
 * seed's floors: it is a `GENERATOR_VERSION` bump in pmd-online, and the
 * golden vectors (`LAYOUT_SEED_VECTORS`) and api-time's spec go red with it.
 */
import { intParam } from '@singularity/http-contract';
import { z } from 'zod';
import { parseDayKey } from './daily-gen';
import { raidWeekMonday } from './raid-gen';
import { seededGeneratorVersionFor } from './seeded-gen';

// ── bounds ──────────────────────────────────────────────────────────────────

/** The highest generator version a layout seed is answered for: the expedition code's 8-bit field. */
export const LAYOUT_SEED_MAX_GENERATOR = 255;

/** The lowest generator version there is. */
export const LAYOUT_SEED_MIN_GENERATOR = 1;

/** The largest public or layout seed: both are unsigned 32-bit integers. */
export const LAYOUT_SEED_MAX = 0xffff_ffff;

// ── the messages ────────────────────────────────────────────────────────────

/** The prefix of the message whose HMAC under the master secret is a version's salt. */
export const LAYOUT_SALT_MESSAGE_PREFIX = 'pmd-layout-salt:v1:';

/** The prefix of the message whose HMAC under a version's salt is a layout seed. */
export const LAYOUT_SEED_MESSAGE_PREFIX = 'pmd-layout:v1:';

/**
 * What a layout seed is for. `expedition` takes a public seed; `daily` and
 * `weekly` take a game day key and a game week key, reserved for SR-4.
 */
export const LAYOUT_SEED_DOMAINS = ['expedition', 'daily', 'weekly'] as const;
export type LayoutSeedDomain = (typeof LAYOUT_SEED_DOMAINS)[number];

const isGenerator = (version: number) =>
    Number.isInteger(version) && version >= LAYOUT_SEED_MIN_GENERATOR && version <= LAYOUT_SEED_MAX_GENERATOR;

const isU32 = (seed: number) => Number.isInteger(seed) && seed >= 0 && seed <= LAYOUT_SEED_MAX;

/**
 * The exact string whose HMAC under the master secret is generator `version`'s
 * salt: `"pmd-layout-salt:v1:16"`.
 *
 * Throws on a version outside 1 to `LAYOUT_SEED_MAX_GENERATOR` or not a whole
 * number: a malformed message would still HMAC, into a salt no client ever
 * plays.
 */
export function layoutSaltMessage(version: number): string {
    if (!isGenerator(version)) {
        throw new RangeError(
            `layoutSaltMessage: generator ${version} is not a whole number from ${LAYOUT_SEED_MIN_GENERATOR} to ${LAYOUT_SEED_MAX_GENERATOR}`,
        );
    }
    return `${LAYOUT_SALT_MESSAGE_PREFIX}${version}`;
}

/**
 * The exact string whose HMAC under a version's salt is a layout seed:
 * `"pmd-layout:v1:expedition:123456789"`, `"pmd-layout:v1:daily:2026-12-14"`,
 * `"pmd-layout:v1:weekly:2026-W51"`.
 *
 * - `expedition`: `input` is the public seed, an unsigned 32-bit integer,
 *   written in plain decimal (no sign, no leading zeros, no exponent).
 * - `daily`: `input` is a real game day key, `YYYY-MM-DD`.
 * - `weekly`: `input` is a real game week key, `YYYY-Www`, in a week its
 *   year has.
 *
 * `round` is which start of the day or week it is (doc 87 §12): 0 for the
 * first, and one more each time it started again. A later round's message
 * ends in it, `"pmd-layout:v1:weekly:2026-W53:r1"`, so a run that starts
 * again never lays floors anyone has seen, on whatever generator. An
 * expedition has no rounds.
 *
 * Throws on an input its domain does not take, for the reason
 * `layoutSaltMessage` does.
 */
export function layoutSeedMessage(domain: 'expedition', input: number): string;
export function layoutSeedMessage(domain: 'daily' | 'weekly', input: string, round?: number): string;
export function layoutSeedMessage(domain: LayoutSeedDomain, input: number | string, round?: number): string;
export function layoutSeedMessage(domain: LayoutSeedDomain, input: number | string, round = 0): string {
    const refuse = (what: string) => new RangeError(`layoutSeedMessage: ${domain} needs ${what}, got ${String(input)}`);
    switch (domain) {
        case 'expedition':
            if (typeof input !== 'number' || !isU32(input)) throw refuse('an unsigned 32-bit public seed');
            break;
        case 'daily':
            if (typeof input !== 'string' || !parseDayKey(input)) throw refuse('a YYYY-MM-DD game day key');
            break;
        case 'weekly':
            if (typeof input !== 'string' || raidWeekMonday(input) === null) throw refuse('a YYYY-Www game week key');
            break;
        default:
            throw new RangeError(`layoutSeedMessage: unknown domain ${String(domain)}`);
    }
    if (!Number.isInteger(round) || round < 0 || (domain === 'expedition' && round !== 0)) {
        throw new RangeError(`layoutSeedMessage: ${domain} takes no round ${round}`);
    }
    return `${LAYOUT_SEED_MESSAGE_PREFIX}${domain}:${String(input)}${round === 0 ? '' : `:r${round}`}`;
}

/**
 * The layout seed in an HMAC digest: its first four bytes, big-endian, as an
 * unsigned 32-bit integer (0 to `LAYOUT_SEED_MAX`). A client starts the run
 * from `layoutSeed | 0`, as `seedFor` does for a code.
 *
 * Takes the raw digest (a `Uint8Array`; node's `Buffer` is one). Throws on
 * fewer than four bytes rather than reading `undefined` as zero.
 */
export function layoutSeedFromDigest(digest: Uint8Array): number {
    if (digest.length < 4) {
        throw new RangeError(`layoutSeedFromDigest: need at least 4 bytes, got ${digest.length}`);
    }
    return ((digest[0] << 24) | (digest[1] << 16) | (digest[2] << 8) | digest[3]) >>> 0;
}

// ── which versions are answered ─────────────────────────────────────────────

/**
 * The oldest generator version `GET /pmd/seeds/layout` still answers on game
 * day `dayKey`: the version pinned for the game day before it
 * (`seededGeneratorVersionFor`). A client that has not reloaded since the
 * last bump keeps working for one game day, and nothing older does: that is
 * how a version change retires old seeds (§9.2.2). Anything from here to
 * `LAYOUT_SEED_MAX_GENERATOR` is answered, a version newer than api-time
 * knows of included.
 *
 * This reads the pin table alone, which is closed at generator 22. For the
 * generators taken into use since (doc 87 §12), api-time holds the same rule
 * to its own record: the version in use when the previous game day started.
 *
 * Null when `dayKey` is not a real `YYYY-MM-DD` date.
 */
export function oldestLiveGeneratorVersion(dayKey: string): number | null {
    const date = parseDayKey(dayKey);
    if (!date) return null;
    // Date.UTC as calendar arithmetic only: day - 1 rolls the month and year.
    const before = new Date(Date.UTC(date.getUTCFullYear(), date.getUTCMonth(), date.getUTCDate() - 1));
    return seededGeneratorVersionFor(before.toISOString().slice(0, 10));
}

// ── GET /pmd/seeds/layout ───────────────────────────────────────────────────

/**
 * `GET /api/pmd/seeds/layout?generator=<V>&seed=<P>`: one public seed, under
 * the client's own generator version. There is no batch form, now or later.
 *
 * Both parameters are plain decimal strings on the wire (`intParam`: no sign
 * `+`, exponent, hex, blank or space), decoded to integers; anything else, or
 * out of range, is a 400. A version below the oldest live one passes this
 * schema and is refused by the route with `generator_retired`.
 */
export const LayoutSeedQuerySchema = z.object({
    /** The client's own `GENERATOR_VERSION`. */
    generator: intParam(z.int().min(LAYOUT_SEED_MIN_GENERATOR).max(LAYOUT_SEED_MAX_GENERATOR)).meta({
        description: `The client's own generator version, ${LAYOUT_SEED_MIN_GENERATOR} to ${LAYOUT_SEED_MAX_GENERATOR}, in plain decimal.`,
    }),
    /** The public seed, unsigned 32-bit. */
    seed: intParam(z.int().min(0).max(LAYOUT_SEED_MAX)).meta({
        description: `The public seed, 0 to ${LAYOUT_SEED_MAX}, in plain decimal.`,
    }),
});
export type LayoutSeedQuery = z.infer<typeof LayoutSeedQuerySchema>;

/** The 200 body: the request echoed, and the layout seed to build the floors from. */
export const LayoutSeedResponseSchema = z.object({
    generator: z.int().min(LAYOUT_SEED_MIN_GENERATOR).max(LAYOUT_SEED_MAX_GENERATOR),
    seed: z.int().min(0).max(LAYOUT_SEED_MAX),
    /** Unsigned; the run starts from `layoutSeed | 0`. */
    layoutSeed: z.int().min(0).max(LAYOUT_SEED_MAX),
});
export type LayoutSeedResponse = z.infer<typeof LayoutSeedResponseSchema>;

/** The keyed refusals of `GET /pmd/seeds/layout`, beside a plain 400 and 429. */
export const LAYOUT_SEED_ERRORS = {
    /** 410: `generator` is below `oldestLiveGeneratorVersion(today)`. The body carries `oldestLive`. */
    generatorRetired: 'generator_retired',
    /** 503: `PMD_LAYOUT_SALT_SECRET` is not set in production. The client plays the run offline. */
    saltUnconfigured: 'layout_salt_unconfigured',
} as const;
export type LayoutSeedErrorCode = (typeof LAYOUT_SEED_ERRORS)[keyof typeof LAYOUT_SEED_ERRORS];

/** The HTTP status each keyed refusal is sent with. */
export const LAYOUT_SEED_ERROR_STATUS: Readonly<Record<LayoutSeedErrorCode, 410 | 503>> = Object.freeze({
    generator_retired: 410,
    layout_salt_unconfigured: 503,
});

/**
 * The 410 body: this build's generator is retired. A fresh run plays offline
 * on its own floors; a salted code is refused as an out-of-date build
 * ("Reload for the update", §9.2.3).
 */
export const LayoutSeedGeneratorRetiredResponseSchema = z.object({
    code: z.literal(LAYOUT_SEED_ERRORS.generatorRetired),
    message: z.string(),
    /** The oldest generator version answered today. */
    oldestLive: z.int().min(LAYOUT_SEED_MIN_GENERATOR).max(LAYOUT_SEED_MAX_GENERATOR),
});
export type LayoutSeedGeneratorRetiredResponse = z.infer<typeof LayoutSeedGeneratorRetiredResponseSchema>;

/** The 503 body: the server has no salt secret, so no layout seed is answered. */
export const LayoutSaltUnconfiguredResponseSchema = z.object({
    code: z.literal(LAYOUT_SEED_ERRORS.saltUnconfigured),
    message: z.string(),
});
export type LayoutSaltUnconfiguredResponse = z.infer<typeof LayoutSaltUnconfiguredResponseSchema>;
