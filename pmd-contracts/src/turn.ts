import { z } from 'zod';

/**
 * Short-lived TURN credentials (pmd-online doc 52 §2.4, #1230).
 *
 * api-time mints these for the client's P2P sessions, so a player behind a
 * symmetric NAT can still reach a party through a relay. The body is handed to
 * `RTCPeerConnection` as one `iceServers` entry — `urls`, `username`,
 * `credential` — and the two time fields tell the client when to ask again.
 *
 * `urls` are TURN only (`turn:` or `turns:`): STUN needs no credential, so a
 * STUN URL arriving here means the server is misconfigured, and the schema
 * says so rather than passing it through.
 *
 * `z.object` strips unknown keys, as in `world.ts`: a newer server adding an
 * optional field must not break an older client.
 */
export const TurnCredentialsSchema = z.object({
    urls: z
        .array(z.string().regex(/^turns?:/))
        .min(1)
        .max(4),
    username: z.string().max(128),
    credential: z.string().max(256),
    /** Lifetime the server minted, 60 s to 24 h. */
    ttlSeconds: z.number().int().min(60).max(86400),
    /** Unix seconds after which the relay refuses these credentials. */
    expiresAt: z.number().int(),
});
export type TurnCredentials = z.infer<typeof TurnCredentialsSchema>;

/** The code in the 503 body answered when this deployment has no TURN server configured. */
export const TURN_UNCONFIGURED_CODE = 'turn_unconfigured';
