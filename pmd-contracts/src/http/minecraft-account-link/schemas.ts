/**
 * The schemas of the signed-in account's Minecraft account link
 * (api-time `MinecraftAccountLinkController`, `/minecraft/account-link*`):
 * what pmd-online's account page reads and sends, and the refusal every
 * account-link route answers with, the Minecraft server's signed proof
 * included.
 *
 * Converted from openapi/schemas/minecraft-account-link.yaml by
 * libs/contracts' scripts/yaml-to-zod (one-time conversion), and moved here
 * from libs/contracts (2026-11-24), which re-exports every one under the same
 * component name (`MinecraftAccountLinkState`, not `Pmd...`: none ends in
 * `Schema`, so `pmdSchemas` does not sweep them in).
 */
import { z } from 'zod';

export const MinecraftAccountLinkAssociation = z.strictObject({
    minecraftUuid: z.uuid().min(36).max(36).regex(/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/),
    displayName: z.string().min(1).max(16).regex(/^[A-Za-z0-9_]{1,16}$/),
    linkedAt: z.iso.datetime({ offset: true }).max(24).regex(/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d{1,3})?Z$/),
}).meta({ description: 'Current signed-in account only. UUID is authoritative; displayName is cosmetic, never an authority check. No public UUID lookup.' });
export type MinecraftAccountLinkAssociation = z.infer<typeof MinecraftAccountLinkAssociation>;

export const MinecraftAccountLinkPendingConfirmation = z.strictObject({
    confirmationId: z.uuid().min(36).max(36).regex(/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/),
    minecraftUuid: z.uuid().min(36).max(36).regex(/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/),
    displayName: z.string().min(1).max(16).regex(/^[A-Za-z0-9_]{1,16}$/),
    expiresAt: z.iso.datetime({ offset: true }).max(24).regex(/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d{1,3})?Z$/),
}).meta({ description: 'Private to the initiating browser account. Proof receipt creates this pending value, never a link.' });
export type MinecraftAccountLinkPendingConfirmation = z.infer<typeof MinecraftAccountLinkPendingConfirmation>;

export const MinecraftAccountLinkChallenge = z.strictObject({
    challengeId: z.uuid().min(36).max(36).regex(/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/),
    expiresAt: z.iso.datetime({ offset: true }).max(24).regex(/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d{1,3})?Z$/),
    state: z.enum(['awaiting_proof', 'awaiting_confirmation']),
    pendingConfirmation: MinecraftAccountLinkPendingConfirmation.nullable(),
}).meta({ description: 'No code on subsequent reads. Pending confirmation is non-null only after valid proof; expires with the challenge.' });
export type MinecraftAccountLinkChallenge = z.infer<typeof MinecraftAccountLinkChallenge>;

export const MinecraftAccountLinkState = z.strictObject({
    availability: z.enum(['available', 'unavailable']),
    association: MinecraftAccountLinkAssociation.nullable(),
    challenge: MinecraftAccountLinkChallenge.nullable(),
});
export type MinecraftAccountLinkState = z.infer<typeof MinecraftAccountLinkState>;

export const MinecraftAccountLinkStartRequest = z.strictObject({
    idempotencyKey: z.uuid().min(36).max(36).regex(/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/),
}).meta({ description: 'A retry with this key must never disclose the code again: return 409 code_already_delivered; read current state instead.' });
export type MinecraftAccountLinkStartRequest = z.infer<typeof MinecraftAccountLinkStartRequest>;

export const MinecraftAccountLinkStartResponse = z.strictObject({
    challengeId: z.uuid().min(36).max(36).regex(/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/),
    code: z.string().min(26).max(26).regex(/^[A-Z2-7]{25}[AEIMQUY4]$/),
    expiresAt: z.iso.datetime({ offset: true }).max(24).regex(/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d{1,3})?Z$/),
}).meta({ description: 'The code is returned once only, never in a URL, subsequent read, log or error. Generate 16 cryptographically random bytes (128 bits), RFC 4648 uppercase base32 without padding (26 characters, canonical trailing bits). Expires five minutes after server creation.' });
export type MinecraftAccountLinkStartResponse = z.infer<typeof MinecraftAccountLinkStartResponse>;

export const MinecraftAccountLinkConfirmRequest = z.strictObject({
    challengeId: z.uuid().min(36).max(36).regex(/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/),
    confirmationId: z.uuid().min(36).max(36).regex(/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/),
}).meta({ description: 'Explicit confirmation by the initiating signed-in browser account. The server binds both IDs and the proved UUID to that account and rechecks uniqueness atomically.' });
export type MinecraftAccountLinkConfirmRequest = z.infer<typeof MinecraftAccountLinkConfirmRequest>;

export const MinecraftAccountLinkError = z.strictObject({
    statusCode: z.int().min(400).max(599),
    code: z.enum(['invalid_request', 'unauthenticated', 'forbidden', 'not_found', 'conflict', 'expired', 'unavailable', 'code_already_delivered', 'payload_too_large', 'unsupported_media_type', 'rate_limited', 'signature_mismatch', 'clock_skew', 'nonce_replayed', 'attempts_exhausted']),
    message: z.string().min(1).max(200).regex(/\S/),
}).meta({ description: 'Conflicts never reveal another website account or whether that account owns a UUID. Code failures must not distinguish another account\'s challenge.' });
export type MinecraftAccountLinkError = z.infer<typeof MinecraftAccountLinkError>;
