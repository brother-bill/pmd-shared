/**
 * World tickets and TURN credentials (api-time `PmdWorldController` and
 * `PmdTurnController`): what a signed-in player trades their session for
 * before opening a Zosma world socket or a P2P party.
 */
import { defineRoute, doc } from '@singularity/http-contract';
import {
    ONLINE_STANDING_ERRORS,
    TURN_UNCONFIGURED_CODE,
    TurnCredentialsSchema,
    WorldTicketRequestSchema,
    WorldTicketResponseSchema,
} from '../../core';
import { PmdErrorResponse, session, signedIn, throttled } from '../pmd-common/schemas';

export const pmdMintWorldTicket = defineRoute({
    operationId: 'pmdMintWorldTicket',
    method: 'post',
    path: '/pmd/world/ticket',
    tags: ['PmdWorld'],
    security: session,
    summary: 'A 60-second ticket for opening a Zosma world socket',
    description: doc`
        An HS256 JWT carrying \`sub\` (the account id, as a string), the
        player pseudonym as \`alias\`, \`aud: pmd-world\`, a random \`jti\` and,
        when the account's creation time is known, \`ca\` (it, in unix seconds).
        It is presented to the world server, never the session itself; the
        client treats it as opaque. \`expiresIn\` is 60: long enough to open a
        socket. The world server admits each \`jti\` once, so a ticket captured
        in flight cannot open a second session. It is signed with its own key,
        never the access-token key.

        The body names the save the client will play (\`slot\`, the
        \`revision\` of its last answer about that slot, and the save's
        \`saveBlobHash\`), so a world session never starts from a save the
        server has not seen.

        Open only to accounts the \`pmd.world.open\` feature flag admits during
        the beta: anyone else is refused 403 \`world_closed\`, checked first, so
        a closed beta says the same to everyone whatever the server's
        configuration. Then the player's online standing
        (\`GET /pmd/online/standing\`): 403
        \`${ONLINE_STANDING_ERRORS.consentRequired}\` until they have accepted
        the online-play notice at its current version, then 403
        \`${ONLINE_STANDING_ERRORS.banned}\` while a ban is in force. Then 503
        \`world_not_configured\` when the server has no usable ticket key
        (\`PMD_WORLD_TICKET_SECRET\` unset, or equal to the access-token key).
        Last, 409 \`${ONLINE_STANDING_ERRORS.saveOutOfSync}\` when the stored save
        of \`slot\` is not at \`revision\` with \`blobHash\`: the client pushes
        its save (\`PUT /pmd/save\`), or adopts the stored one, and asks again.
    `,
    body: WorldTicketRequestSchema,
    responses: {
        201: { description: 'The ticket', body: WorldTicketResponseSchema },
        400: { description: 'Not a valid body: `slot` not a save slot, `revision` not a revision, `blobHash` not 64 lowercase hex', body: PmdErrorResponse },
        ...signedIn,
        403: { description: doc`
            \`world_closed\`: this account is not in the beta;
            \`${ONLINE_STANDING_ERRORS.consentRequired}\`: the current online-play
            notice is not accepted; \`${ONLINE_STANDING_ERRORS.banned}\`: a ban is
            in force
        `, body: PmdErrorResponse },
        409: { description: doc`
            \`${ONLINE_STANDING_ERRORS.saveOutOfSync}\`: the stored save of
            \`slot\` is not that \`revision\` and \`blobHash\`; no ticket minted
        `, body: PmdErrorResponse },
        ...throttled('world-ticket'),
        503: { description: '`world_not_configured`: `PMD_WORLD_TICKET_SECRET` is not set (or not usable)', body: PmdErrorResponse },
    },
});

export const pmdGetTurnCredentials = defineRoute({
    operationId: 'pmdGetTurnCredentials',
    method: 'get',
    path: '/pmd/turn-credentials',
    tags: ['PmdWorld'],
    security: session,
    summary: 'TURN relay credentials for this player',
    description: doc`
        TURN REST credentials for the client's P2P sessions, handed to
        \`RTCPeerConnection\` as one \`iceServers\` entry: \`username\` is
        \`<expiresAt>:<user id>\` and \`credential\` is
        base64(HMAC-SHA1(secret, username)). Nothing is stored. \`ttlSeconds\`
        is the server's configured lifetime (an hour by default, clamped to
        60 s to 24 h). The expiry is bucketed to a quarter of the TTL, rounded
        up, so repeat fetches within a bucket return the same username, and a
        set lives between one and 1.25 times the TTL.

        Refused 403 \`${ONLINE_STANDING_ERRORS.consentRequired}\` until the
        player has accepted the online-play notice at its current version, then
        403 \`${ONLINE_STANDING_ERRORS.banned}\` while a ban is in force (the
        world ticket's checks, in its order; \`GET /pmd/online/standing\` says
        which and until when). Then 503 \`${TURN_UNCONFIGURED_CODE}\` when this
        deployment has no TURN relay configured (\`PMD_TURN_SECRET\` or
        \`PMD_TURN_URLS\` unset, or the URLs not one to four
        \`turn:\`/\`turns:\` URLs); the client then joins without TURN.
    `,
    responses: {
        200: { description: 'The credentials', body: TurnCredentialsSchema },
        ...signedIn,
        403: { description: doc`
            \`${ONLINE_STANDING_ERRORS.consentRequired}\`: the current online-play
            notice is not accepted; \`${ONLINE_STANDING_ERRORS.banned}\`: a ban is
            in force
        `, body: PmdErrorResponse },
        ...throttled('turn-credentials'),
        503: { description: `\`${TURN_UNCONFIGURED_CODE}\`: \`PMD_TURN_SECRET\` or \`PMD_TURN_URLS\` is not set`, body: PmdErrorResponse },
    },
});

export const pmdWorldRoutes = [pmdMintWorldTicket, pmdGetTurnCredentials] as const;
