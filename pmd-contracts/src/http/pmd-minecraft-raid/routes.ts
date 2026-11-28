/**
 * The weekly raid PMD Online shares with Minecraft (#4967,
 * `../../minecraft-raid.ts`), in two parts:
 *
 *  - the public hub read, `GET /minecraft/raid` (api-time
 *    `MinecraftRaidHubController`): this week's raid, next week's and how
 *    many players have cleared this week. No credential, no player named.
 *  - the Minecraft server's signed channel (api-time
 *    `MinecraftRaidServerController`, `/internal/minecraft/raid/*`), signed
 *    `minecraft-raid-v1`. The Minecraft mod implements the other side in
 *    another language, so the operation carries the whole protocol: the
 *    headers and their formats, the signing string, the body rules, the clock
 *    and nonce windows, the limits and every refusal.
 */
import { defineRoute, doc } from '@singularity/http-contract';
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
    MinecraftRaidClearRequestSchema,
    MinecraftRaidClearResponseSchema,
    MinecraftRaidResponseSchema,
} from '../../core';
import { z } from 'zod';
import { requires } from '../document';
import { PmdErrorResponse } from '../pmd-common/schemas';

/** api-time's `minecraft-raid-read` bucket (src/app/throttlers.ts), as the route states it. */
const HUB_BUCKET = 'minecraft-raid-read';

export const getMinecraftRaid = defineRoute({
    operationId: 'getMinecraftRaid',
    method: 'get',
    path: '/minecraft/raid',
    tags: ['MinecraftRaid'],
    security: [],
    summary: 'This week\'s raid and next week\'s, and how many players have cleared this week',
    description: doc`
        The raid hub: the weekly raid PMD Online and the Minecraft server
        share. \`current\` is the live game week, resolved against the
        server's clock (it rolls on Monday at 02:00 America/New_York, with
        the game day; \`dayRule: 1\` says so), and \`next\` the week after
        it. Each is the raid that week runs, an operator's override for it
        included, exactly as \`GET /pmd/raid\` and the Minecraft server's
        clear report resolve it, with the event the week is billed as
        (\`eventName\`, null for none). \`serverTime\` lets a client measure
        its own skew.

        \`clears.count\` is how many distinct Minecraft players the server
        has reported clearing \`current\`'s raid so far, each counted once
        however many clears they took part in. The answer names no player:
        no Minecraft uuid, account id or name.

        Public: the same for everybody, and no credential is read. Under the
        \`${HUB_BUCKET}\` throttle (120 a minute), keyed by account for a
        signed-in caller and by IP for a guest.
    `,
    responses: {
        200: { description: 'This week\'s raid, next week\'s and this week\'s clear count', body: MinecraftRaidResponseSchema },
        429: {
            description: `Over the \`${HUB_BUCKET}\` rate limit; retry after \`Retry-After\``,
            body: PmdErrorResponse,
            headers: z.object({
                'Retry-After': z.string().meta({ description: 'Whole seconds until the limit lets a request through again.' }),
            }),
        },
    },
});

const H = MINECRAFT_RAID_HEADERS;
const MAX_BODY = MINECRAFT_RAID_LIMITS.maxBodyBytes;
const SKEW = MINECRAFT_RAID_MAX_CLOCK_SKEW_SECONDS;
const NONCE_TTL = MINECRAFT_RAID_NONCE_RETENTION_SECONDS;
const PATH = MINECRAFT_RAID_PATHS.clears;

// The header formats are the signed fields' own (the signing string refuses a
// value outside them), published as each header's `pattern`.
const P = MINECRAFT_RAID_SIGNING_PATTERNS;

/** The seven signing headers, every one required exactly once. */
const signedHeaders = () => z.object({
    [H.signatureVersion]: z.enum([MINECRAFT_RAID_SIGNATURE_VERSION]).meta({ description: doc`
        The signing scheme: exactly \`${MINECRAFT_RAID_SIGNATURE_VERSION}\`, the
        signing string's first line. Sent once with another value: 400
        \`unsupported_signature_version\`; absent or repeated: 401
        \`missing_signature\`.
    ` }),
    [H.serverId]: z.string().min(1).max(63).regex(P.serverId).meta({ description: doc`
        The Minecraft server signing, one with raid keys
        (\`${P.serverId.source}\`). The raid key, the nonce and the
        per-server limit are all bound to it. Signing line 4.
    ` }),
    [H.keyId]: z.string().min(1).max(64).regex(P.keyId).meta({ description: doc`
        Which of that server's raid keys signed (\`${P.keyId.source}\`), so
        keys can rotate. No such raid key for that server: 401
        \`unknown_key\`. Signing line 5.
    ` }),
    [H.timestamp]: z.string().length(10).regex(P.timestamp).meta({ description: doc`
        Canonical ten-digit Unix seconds (\`${P.timestamp.source}\`), at most
        ${SKEW} seconds from the API's clock either way (401 \`clock_skew\`).
        Signing line 6, exactly as sent.
    ` }),
    [H.nonce]: z.string().length(36).regex(P.nonce).meta({ description: doc`
        A canonical lowercase uuid, fresh for every request and single-use
        per server across key rotations; kept ${NONCE_TTL} seconds once
        claimed (409 \`nonce_replayed\`). Signing line 7.
    ` }),
    [H.contentSha256]: z.string().length(64).regex(P.bodySha256).meta({ description: doc`
        Lowercase hex SHA-256 of the exact raw body bytes sent (400
        \`body_hash_mismatch\` when it is not). Signing line 8.
    ` }),
    [H.signature]: z.string().length(64).regex(P.bodySha256).meta({ description: doc`
        Lowercase hex HMAC-SHA256 of the signing string's UTF-8 bytes,
        keyed with the raid key \`${H.keyId}\` names; compared in constant
        time (401 \`signature_mismatch\`).
    ` }),
});

const protocol = doc`
    **Credentials.** A raid key only: each Minecraft server has its own key
    ids and dedicated secrets (api-time's \`MINECRAFT_RAID_KEYS\`), separate
    from the travel, snapshot, account-link and moderation keys. A browser
    session, a JWT, an RCON credential or another Minecraft channel's key is
    never accepted, not even as a fallback. With no raid key configured,
    the route is 503 \`not_configured\`.

    **Body.** \`${MINECRAFT_RAID_SIGNED_METHOD}\` with
    \`Content-Type: application/json\` (a \`charset\` parameter only if it is
    \`utf-8\`) and no \`Content-Encoding\` but \`identity\`: nothing is
    inflated, so the bytes hashed are the bytes sent (else 415
    \`unsupported_media_type\`). At most ${MAX_BODY} bytes (16 KiB): a
    declared \`Content-Length\` over that is refused before a byte is read,
    and a chunked body is cut off as it crosses it (413 \`body_too_large\`,
    \`Connection: close\`). Serialise the body once and send exactly those
    bytes: the API hashes the raw bytes as received, before parsing them,
    and never re-serialises JSON to verify anything. Only once the
    signature verifies are they parsed, as UTF-8 JSON, against the request
    schema (400 \`invalid_body\`, as is an aborted upload or a length that
    disagrees with the bytes).

    **Signing string.** Eight UTF-8 lines joined with LF (\`\\n\`), no
    trailing LF:

    \`\`\`
    ${MINECRAFT_RAID_SIGNATURE_VERSION}
    ${MINECRAFT_RAID_SIGNED_METHOD}
    ${PATH}
    <${H.serverId}>
    <${H.keyId}>
    <${H.timestamp}>
    <${H.nonce}>
    <${H.contentSha256}>
    \`\`\`

    Line 3 is the fixed signed path, \`${PATH}\`: the literal, never with
    \`/api\` or any proxy prefix. No query string is accepted (401
    \`missing_signature\`). Lines 4 to 7 are those headers' values exactly
    as sent; line 8 is the lowercase hex SHA-256 of the raw body.
    \`${H.signature}\` is the lowercase hex HMAC-SHA256 of that string,
    keyed with the secret \`${H.keyId}\` names. pmd-contracts'
    \`minecraftRaidSigningString\` builds it, and refuses a field outside
    its header's format, so no value can smuggle in a line of its own. The
    test vectors are the \`minecraftRaidSignature\` scheme's
    \`x-test-vectors\`, which the mod's own test signs.

    **Headers.** All seven \`X-Minecraft-Raid-*\` headers exactly once
    each, every one in its format, none carrying CR or LF. One absent,
    repeated (counted in the raw header list) or malformed is 401
    \`missing_signature\`.

    **Clock.** The timestamp may be at most ${SKEW} seconds from the API's
    clock either way (401 \`clock_skew\`).

    **Nonce.** Claimed per server (not per key, so it stays single-use
    across rotations) only after the signature and the clock verify, so
    nobody without the key can burn one, and kept ${NONCE_TTL} seconds: two
    skews and a margin, longer than any timestamp that could carry it. A
    nonce seen again is 409 \`nonce_replayed\`. It is spent even when the
    request is then refused (the limit, the body, the week, the boss): a
    retry always re-signs with a fresh nonce and timestamp, and keeps its
    \`clearId\`.

    **Limits.** Fixed windows shared across every API replica: per source
    IP, 120 requests a minute, counted before the body is read; per server,
    60 verified requests a minute, counted after the nonce. Over one: 429
    \`rate_limited\` with \`Retry-After\`. When the shared store cannot
    count or claim, the request is refused 503 \`unavailable\` with
    \`Retry-After: 60\`, never admitted on a local guess.

    **Verification order.** (1) per-IP limit (429, 503); (2) media type
    (415); (3) size (413); (4) raid keys configured (503
    \`not_configured\`); (5) the version header (400
    \`unsupported_signature_version\`), every header and no query string
    (401 \`missing_signature\`); (6) a raid key for that server and key id
    (401 \`unknown_key\`); (7) the body digest against
    \`${H.contentSha256}\` (400 \`body_hash_mismatch\`); (8) the HMAC, in
    constant time (401 \`signature_mismatch\`); (9) the clock (401
    \`clock_skew\`); (10) the nonce (409 \`nonce_replayed\`); (11) the
    per-server limit (429); (12) the body's JSON and schema (400
    \`invalid_body\`); then the route itself.

    **Refusals.** Every refusal is \`{ statusCode, code, message }\`
    (\`PmdErrorResponse\`) with \`Cache-Control: no-store\`, as is every
    answer; \`message\` is constant per code and echoes nothing sent. Branch
    on \`code\`. Any failure of the API's own (a database error) is 503
    \`unavailable\` with \`Retry-After: 60\`: retry with a fresh signature.
`;

export const minecraftRaidReportClear = defineRoute({
    operationId: 'minecraftRaidReportClear',
    method: 'post',
    path: PATH,
    tags: ['MinecraftRaid'],
    security: requires('minecraftRaidSignature'),
    summary: 'Report a clear of this week\'s raid boss and learn each player\'s prize (server)',
    description: `${doc`
        The Minecraft server's party beat the week's raid boss, the same
        raid PMD Online runs that week (\`GET /pmd/raid\`, overrides
        included). The API records who took part and answers, per player
        and in the request's order, whether this clear earns them the
        week's Minecraft prize: \`grant\` (give it) or \`already-claimed\`
        (an earlier clear this week already did). \`linked\` says whether a
        PMD account is linked to that player's uuid at the time of the
        clear; an unlinked player is recorded all the same and still gets
        the prize. The PMD prize (\`POST /pmd/raid/claim\`) is separate and
        unaffected.

        \`weekKey\` must be the live game week (409
        \`${MINECRAFT_RAID_ERRORS.weekClosed}\`) and \`dexNo\` that week's
        boss (409 \`${MINECRAFT_RAID_ERRORS.bossMismatch}\`); nothing is
        recorded for a refused report. Each player is credited once a week:
        once per Minecraft uuid, and once per PMD account, so a player who
        relinks another uuid in the same week is \`already-claimed\`.

        Idempotent on \`clearId\`, the mod's own uuid for the clear: a retry
        with the same one answers \`grant\` again for every player that
        clear first credited. One report is one transaction: every player
        is recorded, or none.
    `}\n${protocol}`,
    headers: signedHeaders(),
    body: MinecraftRaidClearRequestSchema,
    responses: {
        200: { description: 'The week and raid credited, and each player\'s prize, in the request\'s order', body: MinecraftRaidClearResponseSchema },
        400: { description: doc`
            \`unsupported_signature_version\` (the version header is not
            \`${MINECRAFT_RAID_SIGNATURE_VERSION}\`), \`body_hash_mismatch\` (the
            body's digest is not \`${H.contentSha256}\`) or \`invalid_body\` (not
            UTF-8 JSON, outside the request schema, an aborted upload or a
            length that disagrees with the bytes)
        `, body: PmdErrorResponse },
        401: { description: doc`
            \`missing_signature\` (a signing header absent, repeated or
            malformed, or a query string), \`unknown_key\` (no raid key with
            that id for that server), \`signature_mismatch\` or
            \`clock_skew\` (more than ${SKEW} seconds off)
        `, body: PmdErrorResponse },
        409: { description: doc`
            \`nonce_replayed\` (re-sign with a fresh nonce),
            \`${MINECRAFT_RAID_ERRORS.weekClosed}\` (\`weekKey\` is not the live
            game week) or \`${MINECRAFT_RAID_ERRORS.bossMismatch}\` (\`dexNo\` is
            not that week's boss)
        `, body: PmdErrorResponse },
        413: { description: `\`body_too_large\`: the body exceeds ${MAX_BODY} bytes; refused before it is read further, with \`Connection: close\``, body: PmdErrorResponse },
        415: { description: '`unsupported_media_type`: the body is not uncompressed `application/json` (UTF-8)', body: PmdErrorResponse },
        429: { description: '`rate_limited`: over the per-IP or per-server window; retry after `Retry-After`', body: PmdErrorResponse, headers: z.object({
            'Retry-After': z.int().min(1).max(3600).meta({ description: 'Whole seconds until the window that refused the request resets.' }),
        }) },
        503: { description: doc`
            \`not_configured\` (no raid key is configured; no
            \`Retry-After\`) or \`unavailable\` (the shared store could not claim
            the nonce or count a limit, or the API failed; \`Retry-After: 60\`;
            retry with a fresh signature)
        `, body: PmdErrorResponse, headers: z.object({
            'Retry-After': z.int().min(1).max(3600).optional().meta({ description: 'Whole seconds before retrying; sent with `unavailable` (60), not with `not_configured`.' }),
        }) },
    },
});

/** The Minecraft server's signed routes: every one under `/internal/minecraft/raid/`. */
export const minecraftRaidServerRoutes = [minecraftRaidReportClear] as const;

export const minecraftRaidRoutes = [getMinecraftRaid, ...minecraftRaidServerRoutes] as const;
