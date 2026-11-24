/**
 * The signed-in account's Minecraft account link (api-time's
 * `/minecraft/account-link*`): read the link, unlink, start or cancel an
 * ownership challenge, and confirm the UUID the Minecraft server proved.
 * pmd-online's account page calls these.
 *
 * The Minecraft server's side, the signed proof
 * (`POST /internal/minecraft/account-link/proofs`,
 * `receiveMinecraftAccountLinkProof`), is @singularity/contracts', beside its
 * signing code and test vectors; contracts' `httpRoutes.minecraftAccountLink`
 * holds these five and it.
 *
 * Converted from openapi/paths/minecraft-account-link.yaml by
 * libs/contracts' scripts/yaml-to-zod (one-time conversion), and moved here
 * from libs/contracts (2026-11-24).
 */
import { defineRoute } from '@singularity/http-contract';
import { z } from 'zod';
import { requires } from '../document';
import { MinecraftAccountLinkConfirmRequest, MinecraftAccountLinkError, MinecraftAccountLinkStartRequest, MinecraftAccountLinkStartResponse, MinecraftAccountLinkState } from './schemas';

export const getMinecraftAccountLink = defineRoute({
    operationId: 'getMinecraftAccountLink',
    method: 'get',
    path: '/minecraft/account-link',
    tags: ['MinecraftAccountLink'],
    security: requires('cookieAuth', 'bearerAuth'),
    summary: 'Read availability and current private association',
    description: 'Signed-in account only. No public UUID ownership lookup. All writes and reads bind to the initiating website account; no role grants, Microsoft credentials, session tokens or provider-login changes. JSON request bodies only, at most 8192 raw bytes before parsing. Reject unknown fields. Browser mutations use existing session CSRF/origin protections. Unavailable service returns 503 with Retry-After (GET state may instead return availability unavailable). Conflicts never expose another website account. UUID is authoritative; display name is cosmetic.',
    responses: {
        200: { description: 'Successful operation', body: MinecraftAccountLinkState },
        400: { description: 'Invalid fields, malformed JSON or whitespace-only required text', body: MinecraftAccountLinkError },
        401: { description: 'Missing or invalid authentication; proof credentials only on proof ingest', body: MinecraftAccountLinkError },
        403: { description: 'Authenticated but missing permission (never used to reveal an inaccessible report ID)', body: MinecraftAccountLinkError },
        404: { description: 'Not found; unauthorized report IDs are indistinguishable from missing IDs', body: MinecraftAccountLinkError },
        409: { description: 'Conflict; no write applied', body: MinecraftAccountLinkError },
        413: { description: 'Raw request exceeds 8192 bytes, refused before parsing', body: MinecraftAccountLinkError },
        415: { description: 'Only application/json is accepted for request bodies; no attachments or logs', body: MinecraftAccountLinkError },
        429: { description: 'Rate limited; Retry-After is required', body: MinecraftAccountLinkError, headers: z.object({
            'Retry-After': z.int().min(1).max(3600).optional().meta({ description: 'Required whole seconds until retry is allowed (rate limit) or service recovery may be retried (unavailable).' }),
        }) },
        503: { description: 'Temporarily unavailable; Retry-After is required', body: MinecraftAccountLinkError, headers: z.object({
            'Retry-After': z.int().min(1).max(3600).optional().meta({ description: 'Required whole seconds until retry is allowed (rate limit) or service recovery may be retried (unavailable).' }),
        }) },
    },
});

export const unlinkMinecraftAccount = defineRoute({
    operationId: 'unlinkMinecraftAccount',
    method: 'delete',
    path: '/minecraft/account-link',
    tags: ['MinecraftAccountLink'],
    security: requires('cookieAuth', 'bearerAuth'),
    summary: 'Unlink the current account',
    description: 'Signed-in account only. No public UUID ownership lookup. All writes and reads bind to the initiating website account; no role grants, Microsoft credentials, session tokens or provider-login changes. JSON request bodies only, at most 8192 raw bytes before parsing. Reject unknown fields. Browser mutations use existing session CSRF/origin protections. Unavailable service returns 503 with Retry-After (GET state may instead return availability unavailable). Conflicts never expose another website account. UUID is authoritative; display name is cosmetic. Idempotent; atomically removes the association and invalidates all outstanding challenges and pending confirmations. It grants or revokes no roles.',
    responses: {
        200: { description: 'Successful operation', body: MinecraftAccountLinkState },
        400: { description: 'Invalid fields, malformed JSON or whitespace-only required text', body: MinecraftAccountLinkError },
        401: { description: 'Missing or invalid authentication; proof credentials only on proof ingest', body: MinecraftAccountLinkError },
        403: { description: 'Authenticated but missing permission (never used to reveal an inaccessible report ID)', body: MinecraftAccountLinkError },
        404: { description: 'Not found; unauthorized report IDs are indistinguishable from missing IDs', body: MinecraftAccountLinkError },
        409: { description: 'Conflict; no write applied', body: MinecraftAccountLinkError },
        413: { description: 'Raw request exceeds 8192 bytes, refused before parsing', body: MinecraftAccountLinkError },
        415: { description: 'Only application/json is accepted for request bodies; no attachments or logs', body: MinecraftAccountLinkError },
        429: { description: 'Rate limited; Retry-After is required', body: MinecraftAccountLinkError, headers: z.object({
            'Retry-After': z.int().min(1).max(3600).optional().meta({ description: 'Required whole seconds until retry is allowed (rate limit) or service recovery may be retried (unavailable).' }),
        }) },
        503: { description: 'Temporarily unavailable; Retry-After is required', body: MinecraftAccountLinkError, headers: z.object({
            'Retry-After': z.int().min(1).max(3600).optional().meta({ description: 'Required whole seconds until retry is allowed (rate limit) or service recovery may be retried (unavailable).' }),
        }) },
    },
});

export const startMinecraftAccountLinkChallenge = defineRoute({
    operationId: 'startMinecraftAccountLinkChallenge',
    method: 'post',
    path: '/minecraft/account-link/challenge',
    tags: ['MinecraftAccountLink'],
    security: requires('cookieAuth', 'bearerAuth'),
    summary: 'Start a five-minute ownership challenge',
    description: 'Signed-in account only. No public UUID ownership lookup. All writes and reads bind to the initiating website account; no role grants, Microsoft credentials, session tokens or provider-login changes. JSON request bodies only, at most 8192 raw bytes before parsing. Reject unknown fields. Browser mutations use existing session CSRF/origin protections. Unavailable service returns 503 with Retry-After (GET state may instead return availability unavailable). Conflicts never expose another website account. UUID is authoritative; display name is cosmetic. At most one active challenge per account. A new challenge invalidates its predecessor and pending confirmation. An existing owner may start fresh proof for the same canonical UUID without unlinking; the association and display name remain unchanged until explicit confirmation. A different UUID requires deliberate unlinking followed by fresh proof and confirmation. Another account\'s association is never transferred (generic 409). Generate 128 unpredictable bits encoded as 26 uppercase RFC 4648 base32 characters without padding. Code returned once; same idempotency key returns 409 code_already_delivered, never another disclosure or replacement. Keep idempotency keys for 24 hours. No code in URLs or logs. Challenge and pending confirmation expire five minutes after creation; proof does not extend expiry.',
    body: MinecraftAccountLinkStartRequest,
    responses: {
        201: { description: 'Successful operation', body: MinecraftAccountLinkStartResponse },
        400: { description: 'Invalid fields, malformed JSON or whitespace-only required text', body: MinecraftAccountLinkError },
        401: { description: 'Missing or invalid authentication; proof credentials only on proof ingest', body: MinecraftAccountLinkError },
        403: { description: 'Authenticated but missing permission (never used to reveal an inaccessible report ID)', body: MinecraftAccountLinkError },
        404: { description: 'Not found; unauthorized report IDs are indistinguishable from missing IDs', body: MinecraftAccountLinkError },
        409: { description: 'Conflict; no write applied', body: MinecraftAccountLinkError },
        413: { description: 'Raw request exceeds 8192 bytes, refused before parsing', body: MinecraftAccountLinkError },
        415: { description: 'Only application/json is accepted for request bodies; no attachments or logs', body: MinecraftAccountLinkError },
        429: { description: 'Rate limited; Retry-After is required', body: MinecraftAccountLinkError, headers: z.object({
            'Retry-After': z.int().min(1).max(3600).optional().meta({ description: 'Required whole seconds until retry is allowed (rate limit) or service recovery may be retried (unavailable).' }),
        }) },
        503: { description: 'Temporarily unavailable; Retry-After is required', body: MinecraftAccountLinkError, headers: z.object({
            'Retry-After': z.int().min(1).max(3600).optional().meta({ description: 'Required whole seconds until retry is allowed (rate limit) or service recovery may be retried (unavailable).' }),
        }) },
    },
});

export const cancelMinecraftAccountLinkChallenge = defineRoute({
    operationId: 'cancelMinecraftAccountLinkChallenge',
    method: 'delete',
    path: '/minecraft/account-link/challenge',
    tags: ['MinecraftAccountLink'],
    security: requires('cookieAuth', 'bearerAuth'),
    summary: 'Cancel challenge and pending confirmation',
    description: 'Signed-in account only. No public UUID ownership lookup. All writes and reads bind to the initiating website account; no role grants, Microsoft credentials, session tokens or provider-login changes. JSON request bodies only, at most 8192 raw bytes before parsing. Reject unknown fields. Browser mutations use existing session CSRF/origin protections. Unavailable service returns 503 with Retry-After (GET state may instead return availability unavailable). Conflicts never expose another website account. UUID is authoritative; display name is cosmetic. Idempotent; invalidates the current challenge and pending confirmation only. Does not unlink an existing association.',
    responses: {
        200: { description: 'Successful operation', body: MinecraftAccountLinkState },
        400: { description: 'Invalid fields, malformed JSON or whitespace-only required text', body: MinecraftAccountLinkError },
        401: { description: 'Missing or invalid authentication; proof credentials only on proof ingest', body: MinecraftAccountLinkError },
        403: { description: 'Authenticated but missing permission (never used to reveal an inaccessible report ID)', body: MinecraftAccountLinkError },
        404: { description: 'Not found; unauthorized report IDs are indistinguishable from missing IDs', body: MinecraftAccountLinkError },
        409: { description: 'Conflict; no write applied', body: MinecraftAccountLinkError },
        413: { description: 'Raw request exceeds 8192 bytes, refused before parsing', body: MinecraftAccountLinkError },
        415: { description: 'Only application/json is accepted for request bodies; no attachments or logs', body: MinecraftAccountLinkError },
        429: { description: 'Rate limited; Retry-After is required', body: MinecraftAccountLinkError, headers: z.object({
            'Retry-After': z.int().min(1).max(3600).optional().meta({ description: 'Required whole seconds until retry is allowed (rate limit) or service recovery may be retried (unavailable).' }),
        }) },
        503: { description: 'Temporarily unavailable; Retry-After is required', body: MinecraftAccountLinkError, headers: z.object({
            'Retry-After': z.int().min(1).max(3600).optional().meta({ description: 'Required whole seconds until retry is allowed (rate limit) or service recovery may be retried (unavailable).' }),
        }) },
    },
});

export const confirmMinecraftAccountLink = defineRoute({
    operationId: 'confirmMinecraftAccountLink',
    method: 'post',
    path: '/minecraft/account-link/challenge/confirm',
    tags: ['MinecraftAccountLink'],
    security: requires('cookieAuth', 'bearerAuth'),
    summary: 'Explicitly confirm the proved UUID in the initiating browser',
    description: 'Signed-in account only. No public UUID ownership lookup. All writes and reads bind to the initiating website account; no role grants, Microsoft credentials, session tokens or provider-login changes. JSON request bodies only, at most 8192 raw bytes before parsing. Reject unknown fields. Browser mutations use existing session CSRF/origin protections. Unavailable service returns 503 with Retry-After (GET state may instead return availability unavailable). Conflicts never expose another website account. UUID is authoritative; display name is cosmetic. Requires an unexpired pending confirmation bound to both IDs and the current account. Atomically consume the pending confirmation and either establish the unique account-to-UUID association for an unlinked account or refresh only the cosmetic display name on the existing same-UUID association. Fresh proof alone changes neither the association nor the display name. A different UUID requires deliberate unlinking followed by fresh proof and confirmation; another account\'s association is never transferred. Same-account same-confirmation retries return the current association without a second refresh; other conflicts return 409 without account details. Expired confirmations return 409 expired; missing or inaccessible IDs return indistinguishable 404. No proof alone establishes a link.',
    body: MinecraftAccountLinkConfirmRequest,
    responses: {
        200: { description: 'Successful operation', body: MinecraftAccountLinkState },
        400: { description: 'Invalid fields, malformed JSON or whitespace-only required text', body: MinecraftAccountLinkError },
        401: { description: 'Missing or invalid authentication; proof credentials only on proof ingest', body: MinecraftAccountLinkError },
        403: { description: 'Authenticated but missing permission (never used to reveal an inaccessible report ID)', body: MinecraftAccountLinkError },
        404: { description: 'Not found; unauthorized report IDs are indistinguishable from missing IDs', body: MinecraftAccountLinkError },
        409: { description: 'Conflict; no write applied', body: MinecraftAccountLinkError },
        413: { description: 'Raw request exceeds 8192 bytes, refused before parsing', body: MinecraftAccountLinkError },
        415: { description: 'Only application/json is accepted for request bodies; no attachments or logs', body: MinecraftAccountLinkError },
        429: { description: 'Rate limited; Retry-After is required', body: MinecraftAccountLinkError, headers: z.object({
            'Retry-After': z.int().min(1).max(3600).optional().meta({ description: 'Required whole seconds until retry is allowed (rate limit) or service recovery may be retried (unavailable).' }),
        }) },
        503: { description: 'Temporarily unavailable; Retry-After is required', body: MinecraftAccountLinkError, headers: z.object({
            'Retry-After': z.int().min(1).max(3600).optional().meta({ description: 'Required whole seconds until retry is allowed (rate limit) or service recovery may be retried (unavailable).' }),
        }) },
    },
});

/** What the signed-in browser calls, in the document's order. */
export const minecraftAccountLinkBrowserRoutes = [
    getMinecraftAccountLink,
    unlinkMinecraftAccount,
    startMinecraftAccountLinkChallenge,
    cancelMinecraftAccountLinkChallenge,
    confirmMinecraftAccountLink,
] as const;
