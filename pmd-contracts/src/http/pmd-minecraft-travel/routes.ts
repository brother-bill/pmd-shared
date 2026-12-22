/**
 * The Minecraft server's signed travel channel (api-time
 * `MinecraftTravelServerController`, `/internal/minecraft/travel/*`), signed
 * `minecraft-travel-v1`. The Minecraft mod implements the other side in
 * another language, so every operation carries the whole protocol: the
 * headers and their formats, the signing string, the body rules, the clock
 * and nonce windows, the limits and every refusal.
 */
import { defineRoute, doc } from '@singularity/http-contract';
import {
    MINECRAFT_TRAVEL_HEADERS,
    MINECRAFT_TRAVEL_LIMITS,
    MINECRAFT_TRAVEL_MAX_CLOCK_SKEW_SECONDS,
    MINECRAFT_TRAVEL_NONCE_RETENTION_SECONDS,
    MINECRAFT_TRAVEL_PATHS,
    MINECRAFT_TRAVEL_SIGNATURE_VERSION,
    MINECRAFT_TRAVEL_SIGNED_METHOD,
    MINECRAFT_TRAVEL_SIGNING_PATTERNS,
    MinecraftClaimDeliveriesRequestSchema,
    MinecraftClaimDeliveriesResponseSchema,
    MinecraftConfirmDeliveryRequestSchema,
    MinecraftConfirmDeliveryResponseSchema,
    MinecraftDepositRequestSchema,
    MinecraftDepositResponseSchema,
    MinecraftReleaseRequestSchema,
    MinecraftReleaseResponseSchema,
    REGISTER_CONFIG,
    type MinecraftTravelPath,
} from '../../core';
import { z } from 'zod';
import { requires } from '../document';
import { PmdErrorResponse } from '../pmd-common/schemas';

const H = MINECRAFT_TRAVEL_HEADERS;
const MAX_BODY = MINECRAFT_TRAVEL_LIMITS.maxBodyBytes;
const SKEW = MINECRAFT_TRAVEL_MAX_CLOCK_SKEW_SECONDS;
const NONCE_TTL = MINECRAFT_TRAVEL_NONCE_RETENTION_SECONDS;

// The header formats are the signed fields' own (pmd-contracts' signing string
// refuses a value outside them), published as each header's `pattern`.
const P = MINECRAFT_TRAVEL_SIGNING_PATTERNS;
const SERVER_ID = P.serverId;
const KEY_ID = P.keyId;
const TIMESTAMP = P.timestamp;
const NONCE = P.nonce;
const HEX_SHA256 = P.bodySha256;

/** The seven signing headers, every one required exactly once on every route. */
const signedHeaders = () => z.object({
    [H.signatureVersion]: z.enum([MINECRAFT_TRAVEL_SIGNATURE_VERSION]).meta({ description: doc`
        The signing scheme: exactly \`${MINECRAFT_TRAVEL_SIGNATURE_VERSION}\`, the
        signing string's first line. Sent once with another value: 400
        \`unsupported_signature_version\`; absent or repeated: 401
        \`missing_signature\`.
    ` }),
    [H.serverId]: z.string().min(1).max(63).regex(SERVER_ID).meta({ description: doc`
        The Minecraft server signing, one of the approved servers
        (\`${SERVER_ID.source}\`). The travel key, the nonce and the
        per-server limit are all bound to it. Signing line 4.
    ` }),
    [H.keyId]: z.string().min(1).max(64).regex(KEY_ID).meta({ description: doc`
        Which of that server's travel keys signed (\`${KEY_ID.source}\`), so
        keys can rotate. No such key for that server: 401 \`unknown_key\`.
        Signing line 5.
    ` }),
    [H.timestamp]: z.string().length(10).regex(TIMESTAMP).meta({ description: doc`
        Canonical ten-digit Unix seconds (\`${TIMESTAMP.source}\`), at most
        ${SKEW} seconds from the API's clock either way (401 \`clock_skew\`).
        Signing line 6, exactly as sent.
    ` }),
    [H.nonce]: z.string().length(36).regex(NONCE).meta({ description: doc`
        A canonical lowercase uuid, fresh for every request and single-use
        per server across key rotations; kept ${NONCE_TTL} seconds once
        claimed (409 \`nonce_replayed\`). Signing line 7.
    ` }),
    [H.contentSha256]: z.string().length(64).regex(HEX_SHA256).meta({ description: doc`
        Lowercase hex SHA-256 of the exact raw body bytes sent (400
        \`body_hash_mismatch\` when it is not). Signing line 8.
    ` }),
    [H.signature]: z.string().length(64).regex(HEX_SHA256).meta({ description: doc`
        Lowercase hex HMAC-SHA256 of the signing string's UTF-8 bytes,
        keyed with the travel key \`${H.keyId}\` names; compared in constant
        time (401 \`signature_mismatch\`).
    ` }),
});

/**
 * The protocol every route of the channel shares, spelled out on each
 * operation so a client generated from any one of them has all of it.
 */
const protocol = (path: MinecraftTravelPath) => doc`
    **Credentials.** A travel key only: each approved Minecraft server has
    its own key ids and dedicated secrets, separate from the snapshot,
    account-link and moderation keys. A browser session, a JWT, an RCON
    credential or another Minecraft channel's key is never accepted, not
    even as a fallback. With travel off or not configured, every route is
    503 \`not_configured\`.

    **Body.** \`${MINECRAFT_TRAVEL_SIGNED_METHOD}\` with
    \`Content-Type: application/json\` (a \`charset\` parameter only if it is
    \`utf-8\`) and no \`Content-Encoding\` but \`identity\`: nothing is
    inflated, so the bytes hashed are the bytes sent (else 415
    \`unsupported_media_type\`). At most ${MAX_BODY} bytes (64 KiB): a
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
    ${MINECRAFT_TRAVEL_SIGNATURE_VERSION}
    ${MINECRAFT_TRAVEL_SIGNED_METHOD}
    ${path}
    <${H.serverId}>
    <${H.keyId}>
    <${H.timestamp}>
    <${H.nonce}>
    <${H.contentSha256}>
    \`\`\`

    Line 3 is this route's fixed signed path, \`${path}\`: the literal,
    never with \`/api\` or any proxy prefix. No query string is accepted
    (401 \`missing_signature\`). Lines 4 to 7 are those headers' values
    exactly as sent; line 8 is the lowercase hex SHA-256 of the raw body.
    \`${H.signature}\` is the lowercase hex HMAC-SHA256 of that string,
    keyed with the secret \`${H.keyId}\` names. pmd-contracts'
    \`minecraftTravelSigningString\` builds it, and refuses a field outside
    its header's format, so no value can smuggle in a line of its own. The
    current test vector is in pmd-contracts' \`test/minecraft-travel.spec.ts\`,
    which the mod's own test reuses.

    **Headers.** All seven \`X-Minecraft-Travel-*\` headers exactly once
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
    request is then refused (the limit, the body, a conflict): a retry
    always re-signs with a fresh nonce and timestamp.

    **Limits.** Fixed windows shared across every API replica: per source
    IP, 240 requests a minute, counted before the body is read; per server,
    300 verified requests a minute across the four routes, counted after
    the nonce; per Minecraft player, 30 deposits an hour. Over one: 429
    \`rate_limited\` with \`Retry-After\`. When the shared store cannot
    count or claim, the request is refused 503 \`unavailable\` with
    \`Retry-After: 60\`, never admitted on a local guess.

    **Verification order.** (1) per-IP limit (429, 503); (2) media type
    (415); (3) size (413); (4) travel configured (503 \`not_configured\`);
    (5) the version header (400 \`unsupported_signature_version\`), every
    header and no query string (401 \`missing_signature\`); (6) a key for
    that approved server and key id (401 \`unknown_key\`); (7) the body
    digest against \`${H.contentSha256}\` (400 \`body_hash_mismatch\`); (8)
    the HMAC, in constant time (401 \`signature_mismatch\`); (9) the clock
    (401 \`clock_skew\`); (10) the nonce (409 \`nonce_replayed\`); (11) the
    per-server limit (429); (12) the body's JSON and schema (400
    \`invalid_body\`); then the route itself.

    **Refusals.** Every refusal is \`{ statusCode, code, message }\`
    (\`PmdErrorResponse\`) with \`Cache-Control: no-store\`, as is every
    answer; \`message\` is constant per code and echoes nothing sent. Branch
    on \`code\`. Any failure of the API's own (a database error) is 503
    \`unavailable\` with \`Retry-After: 60\`: retry with a fresh signature.
`;

/** A route's own description, then the whole protocol for its signed path. */
const withProtocol = (path: MinecraftTravelPath, text: string) => `${text}\n${protocol(path)}`;

/** The per-status refusals every route shares; `extra` adds a route's own codes. */
const rejections = (extra: { 404: string; 409: string }) => ({
    400: { description: doc`
        \`unsupported_signature_version\` (the version header is not
        \`${MINECRAFT_TRAVEL_SIGNATURE_VERSION}\`), \`body_hash_mismatch\` (the
        body's digest is not \`${H.contentSha256}\`) or \`invalid_body\` (not
        UTF-8 JSON, outside the request schema, an aborted upload or a
        length that disagrees with the bytes)
    `, body: PmdErrorResponse },
    401: { description: doc`
        \`missing_signature\` (a signing header absent, repeated or
        malformed, or a query string), \`unknown_key\` (no travel key with
        that id for that approved server), \`signature_mismatch\` or
        \`clock_skew\` (more than ${SKEW} seconds off)
    `, body: PmdErrorResponse },
    404: { description: extra[404], body: PmdErrorResponse },
    409: { description: extra[409], body: PmdErrorResponse },
    413: { description: `\`body_too_large\`: the body exceeds ${MAX_BODY} bytes; refused before it is read further, with \`Connection: close\``, body: PmdErrorResponse },
    415: { description: '`unsupported_media_type`: the body is not uncompressed `application/json` (UTF-8)', body: PmdErrorResponse },
    429: { description: '`rate_limited`: over the per-IP, per-server or (deposits) per-player window; retry after `Retry-After`', body: PmdErrorResponse, headers: z.object({
        'Retry-After': z.int().min(1).max(3600).meta({ description: 'Whole seconds until the window that refused the request resets.' }),
    }) },
    503: { description: doc`
        \`not_configured\` (travel is off or not configured; no
        \`Retry-After\`) or \`unavailable\` (the shared store could not claim
        the nonce or count a limit, or the API failed; \`Retry-After: 60\`;
        retry with a fresh signature)
    `, body: PmdErrorResponse, headers: z.object({
        'Retry-After': z.int().min(1).max(3600).optional().meta({ description: 'Whole seconds before retrying; sent with `unavailable` (60), not with `not_configured`.' }),
    }) },
});

const NO_404 = 'Not this route\'s: `unknown_transfer` and `unknown_pokemon` are the confirm\'s and the release\'s. Listed because every route of the channel shares one refusal set';

export const minecraftTravelDeposit = defineRoute({
    operationId: 'minecraftTravelDeposit',
    method: 'post',
    path: MINECRAFT_TRAVEL_PATHS.deposits,
    tags: ['MinecraftTravel'],
    security: requires('minecraftTravelSignature'),
    summary: 'Deposit a Pokémon from Minecraft into the PMD hub (server)',
    description: withProtocol(MINECRAFT_TRAVEL_PATHS.deposits, doc`
        Minecraft → PMD. The mod takes the Pokémon out of the player's party
        or PC first (escrow), then deposits it. 200 either way: \`accepted\`
        (it waits in PMD's hub as \`arrived\` until the player brings it into
        the party; \`registerId\` is the row it now travels as, minted when
        the request's was null, and \`displayedAs\` the name PMD shows it as
        when that is not its exact form, for the mod to tell the player), or
        \`refused\` with a \`reason\`, when the mod gives it back:
        \`not-linked\` (no PMD account is linked to \`playerUuid\`),
        \`unknown-species\` (the forms table lacks or refuses
        \`showdownId\`), \`not-forward-evolution\`, \`foreign-pokemon\`
        (\`registerId\` is another account's, or names no row),
        \`not-in-minecraft\` (\`registerId\` is not held by Minecraft with a
        delivered move as its latest: it is in PMD or on its way),
        \`register-closed\` or \`daily-limit\` (a Pokémon new to PMD, past
        the ${REGISTER_CONFIG.sealedArrivalsPerDay} an account may register in a game day from every
        source together: it can be deposited on a later day, with a new
        \`transferId\`).

        \`registerId\` is the row the Pokémon travelled to Minecraft as, kept
        in its persistent data, or null for one never registered (caught in
        Minecraft): that one is found again by its Cobblemon uuid, or
        minted. \`native\` is Cobblemon's own JSON, stored verbatim and handed
        back as a later delivery's \`base\`.

        Idempotent on \`transferId\`, the mod's own uuid: an accepted deposit
        replays from its ledger row, a refused one from its answer kept a
        week (\`replayed: true\`). The same \`transferId\` from another server
        or for another player is 409 \`transfer_conflict\`. Each deposit also
        counts against \`playerUuid\`'s window (30 an hour), after the
        signature and the body verify.
    `),
    headers: signedHeaders(),
    body: MinecraftDepositRequestSchema,
    responses: {
        200: { description: '`accepted` (waits in the hub) or `refused` with a reason (the mod gives it back); `replayed` on a repeated `transferId`', body: MinecraftDepositResponseSchema },
        ...rejections({
            404: NO_404,
            409: '`nonce_replayed` (re-sign with a fresh nonce), or `transfer_conflict`: that `transferId` was already used by another server or for another player',
        }),
    },
});

export const minecraftTravelClaimDeliveries = defineRoute({
    operationId: 'minecraftTravelClaimDeliveries',
    method: 'post',
    path: MINECRAFT_TRAVEL_PATHS.claimDeliveries,
    tags: ['MinecraftTravel'],
    security: requires('minecraftTravelSignature'),
    summary: 'Claim the deliveries waiting for players online on this server (server)',
    description: withProtocol(MINECRAFT_TRAVEL_PATHS.claimDeliveries, doc`
        The poll. The deliveries waiting for the \`onlinePlayers\` the server
        names, oldest first, at most \`limit\`, plus this server's own claims
        whose lease has lapsed, with the same \`transferId\`. Each is leased
        to this server until \`leaseExpiresAt\` (Unix seconds, now +
        ${MINECRAFT_TRAVEL_LIMITS.leaseSeconds} s); one left unconfirmed by then
        is handed to this server again on a later claim, and never to
        another server, which could not tell a re-claim from a first
        delivery. So the mod records every \`transferId\` it has handed over
        and, seeing one again, confirms instead of delivering twice. Two
        servers polling at once never get the same delivery. No online
        players is an empty answer.

        A delivery's \`base\` is the Pokémon's Cobblemon JSON from its last
        visit, with \`apply\` the fields that changed since; or null on a
        first visit, with \`apply\` everything needed to build it. Its
        \`showdownId\` is a key of the Cobblemon forms table.
    `),
    headers: signedHeaders(),
    body: MinecraftClaimDeliveriesRequestSchema,
    responses: {
        200: { description: 'The deliveries now leased to this server, and until when', body: MinecraftClaimDeliveriesResponseSchema },
        ...rejections({
            404: NO_404,
            409: '`nonce_replayed`: the nonce was already used; re-sign with a fresh one',
        }),
    },
});

export const minecraftTravelConfirmDelivery = defineRoute({
    operationId: 'minecraftTravelConfirmDelivery',
    method: 'post',
    path: MINECRAFT_TRAVEL_PATHS.confirmDelivery,
    tags: ['MinecraftTravel'],
    security: requires('minecraftTravelSignature'),
    summary: 'Confirm a claimed delivery: delivered, or refused back to the PMD hub (server)',
    description: withProtocol(MINECRAFT_TRAVEL_PATHS.confirmDelivery, doc`
        From the server holding the claim, lapsed lease or not.
        \`delivered\` closes it with the Cobblemon uuid the Pokémon now has
        (the one a later release must name); it is \`in-minecraft\` from
        then on. \`refused\` (\`storage-full\`, \`unknown-species\`,
        \`invalid-delivery\`) closes it with the reason and puts the Pokémon
        back in PMD's hub as an \`arrived\` deposit for the player to bring.
        A delivery the mod merely cannot make yet (the player logged off)
        is not confirmed: its lease lapses and the next claim hands it back.

        Idempotent: the same outcome again (for \`delivered\`, with the same
        Cobblemon uuid) replays (\`replayed: true\`). The other outcome,
        another Cobblemon uuid, another server's claim, or a delivery never
        claimed or cancelled is 409 \`transfer_conflict\`; no delivery to
        Minecraft with that \`transferId\` is 404 \`unknown_transfer\`.
    `),
    headers: signedHeaders(),
    body: MinecraftConfirmDeliveryRequestSchema,
    responses: {
        200: { description: 'Recorded, or `replayed` for the same outcome again', body: MinecraftConfirmDeliveryResponseSchema },
        ...rejections({
            404: '`unknown_transfer`: no delivery to Minecraft has that `transferId`',
            409: '`nonce_replayed` (re-sign with a fresh nonce), or `transfer_conflict`: the confirm disagrees with the one on record, or the delivery is not this server\'s claim',
        }),
    },
});

export const minecraftTravelRelease = defineRoute({
    operationId: 'minecraftTravelRelease',
    method: 'post',
    path: MINECRAFT_TRAVEL_PATHS.releases,
    tags: ['MinecraftTravel'],
    security: requires('minecraftTravelSignature'),
    summary: 'A Pokémon PMD delivered was released in Minecraft: release its register row (server)',
    description: withProtocol(MINECRAFT_TRAVEL_PATHS.releases, doc`
        The player released, in Minecraft, a registered Pokémon PMD
        delivered: its register row is released too, final as a release in
        PMD is, and PMD stops listing it as in Minecraft. A brobot Pokémon
        released this way stays recorded in brobot as away in PMD: it is
        gone, and nothing can send it back.

        The row's latest move must be a delivery confirmed with that
        \`cobblemonUuid\`; anything else (no such row, another Cobblemon
        uuid, a Pokémon since deposited back) is 404 \`unknown_pokemon\`.
        Idempotent: a row already released that way replays
        (\`replayed: true\`).
    `),
    headers: signedHeaders(),
    body: MinecraftReleaseRequestSchema,
    responses: {
        200: { description: 'Released, or `replayed` when it already was', body: MinecraftReleaseResponseSchema },
        ...rejections({
            404: '`unknown_pokemon`: no Pokémon delivered to Minecraft matches that `registerId` and `cobblemonUuid`',
            409: '`nonce_replayed`: the nonce was already used; re-sign with a fresh one',
        }),
    },
});

export const minecraftTravelRoutes = [
    minecraftTravelDeposit,
    minecraftTravelClaimDeliveries,
    minecraftTravelConfirmDelivery,
    minecraftTravelRelease,
] as const;
