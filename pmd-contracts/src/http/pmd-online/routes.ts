/**
 * The player's online standing (the anti-cheat system's player-facing
 * routes, api-time's online-standing controller): what they have accepted,
 * what admins have told them, and whether they may play online.
 */
import { defineRoute, doc } from '@singularity/http-contract';
import { ONLINE_STANDING_ERRORS, OnlineConsentRequestSchema, OnlineStandingSchema } from '../../core';
import { z } from 'zod';
import { PmdErrorResponse, session, signedIn, uuidParam } from '../pmd-common/schemas';

export const pmdGetOnlineStanding = defineRoute({
    operationId: 'pmdGetOnlineStanding',
    method: 'get',
    path: '/pmd/online/standing',
    tags: ['PmdOnline'],
    security: session,
    summary: 'The signed-in player\'s online standing',
    description: doc`
        Whether the player has accepted the online-play notice as it reads now
        (\`consent\` against \`currentConsentVersion\`), what admins have told
        them (\`notices\`, unacknowledged first), the ban in force if any,
        the restriction in force if any (\`restriction\`, absent when there
        is none), and where to appeal. Answered to a banned player too: it is
        how they learn until when.

        The client reads it before online play and after a 403
        \`${ONLINE_STANDING_ERRORS.consentRequired}\` or
        \`${ONLINE_STANDING_ERRORS.banned}\` from the world ticket or the TURN
        credentials, and keeps a notice whose \`mustAcknowledge\` is true in
        front of the player until they acknowledge it.
    `,
    responses: {
        200: { description: 'The standing', body: OnlineStandingSchema },
        ...signedIn,
    },
});

export const pmdAcceptOnlineConsent = defineRoute({
    operationId: 'pmdAcceptOnlineConsent',
    method: 'post',
    path: '/pmd/online/consent',
    tags: ['PmdOnline'],
    security: session,
    summary: 'Accept the online-play notice',
    description: doc`
        Records that the player accepted the online-play notice at
        \`version\`, which must be the server's current one
        (\`currentConsentVersion\`, pmd-contracts' \`ONLINE_CONSENT_VERSION\`):
        a client showing an older text is refused 409
        \`${ONLINE_STANDING_ERRORS.consentRequired}\`, nothing recorded, the
        body carrying \`currentConsentVersion\` beside \`code\` and
        \`message\`; it updates, shows the current text, and asks again.

        Accepting the current version again is not an error: it answers the
        standing as it is, the first acceptance's \`acceptedAt\` kept.
        Accepting does not lift a ban.
    `,
    body: OnlineConsentRequestSchema,
    responses: {
        200: { description: 'Recorded: the standing, `consent` at the current version', body: OnlineStandingSchema },
        400: { description: 'Not a valid body: `version` missing or not a positive integer', body: PmdErrorResponse },
        ...signedIn,
        409: { description: doc`
            \`${ONLINE_STANDING_ERRORS.consentRequired}\`: \`version\` is not the
            current one; \`currentConsentVersion\` beside \`code\` and
            \`message\`, nothing recorded
        `, body: PmdErrorResponse },
    },
});

export const pmdAcknowledgeOnlineNotice = defineRoute({
    operationId: 'pmdAcknowledgeOnlineNotice',
    method: 'post',
    path: '/pmd/online/notices/{id}/ack',
    tags: ['PmdOnline'],
    security: session,
    summary: 'Acknowledge a notice from an admin',
    description: doc`
        Records that the player has read the notice: its \`acknowledgedAt\` is
        set, and it moves behind the unacknowledged ones. Any notice of the
        player's may be acknowledged, whatever its \`level\`; acknowledging one
        again keeps the first \`acknowledgedAt\` and answers as before.

        A notice that is not the signed-in player's is refused 404, the same
        refusal as an id that names none, so an id says nothing about another
        account. Acknowledging changes nothing else: it lifts no ban and
        undoes no change.
    `,
    params: z.object({ id: uuidParam('The notice\'s `id`.') }),
    responses: {
        200: { description: 'Acknowledged: the standing', body: OnlineStandingSchema },
        400: { description: '`id` is not a uuid', body: PmdErrorResponse },
        ...signedIn,
        404: { description: 'No such notice for this player', body: PmdErrorResponse },
    },
});

export const pmdOnlineRoutes = [pmdGetOnlineStanding, pmdAcceptOnlineConsent, pmdAcknowledgeOnlineNotice] as const;
