/**
 * A player's gift inbox (api-time `PmdGiftsController`, `/pmd/gifts`): what
 * an admin sent them, accept, decline, and the one reply they may write.
 *
 * Every refusal is a keyed `gift.*` code (`GIFT_ERRORS` in
 * @singularity/pmd-contracts) as the `message`, the reply throttle's 429
 * included.
 */
import { defineRoute, doc } from '@singularity/http-contract';
import {
    AcceptGiftResponseSchema,
    DeclineGiftResponseSchema,
    GiftsResponseSchema,
    ReplyToGiftRequestSchema,
    ReplyToGiftResponseSchema,
} from '@singularity/pmd-contracts';
import { z } from 'zod';
import { PmdErrorResponse, session, signedIn, throttled, uuidParam } from '../pmd-common/schemas';

const giftParams = z.object({
    id: uuidParam('The gift\'s id (`PlayerGift.id`).'),
});

export const pmdListGifts = defineRoute({
    operationId: 'pmdListGifts',
    method: 'get',
    path: '/pmd/gifts',
    tags: ['PmdGifts'],
    security: session,
    summary: 'The caller’s pending and declined gifts',
    description: doc`
        The signed-in player's mailbox, newest first: \`pending\` and
        \`declined\` gifts only. Accepted gifts live on the register and the
        roster; withdrawn ones are gone. Asked on every boot.
    `,
    responses: {
        200: { description: 'The mailbox', body: GiftsResponseSchema },
        ...signedIn,
        ...throttled('gift-read'),
    },
});

export const pmdAcceptGift = defineRoute({
    operationId: 'pmdAcceptGift',
    method: 'post',
    path: '/pmd/gifts/{id}/accept',
    tags: ['PmdGifts'],
    security: session,
    summary: 'Accept a gift into the roster; the register mints it (idempotent)',
    description: doc`
        From \`pending\` or \`declined\`. No body: the gift id is the whole
        request, and what is minted comes from the gift, never the client.
        The register mints the gift's Pokémon into the caller's roster under
        the id the gift was created with (\`origin\` \`filed\`); the spec is
        not re-checked. A message-only gift mints nothing: its status moves,
        the roster is not counted, and \`pokemon\` is null.

        Idempotent: a replay, however late, answers with the same row and
        \`alreadyAccepted: true\`, and so does the loser of two racing
        accepts. Refused, with the code as the \`message\`: 404
        \`gift.unknown\` (no gift with this id is the caller's); 410
        \`gift.withdrawn\` (an admin took it back, before or during the
        accept); 409 \`gift.roster-full\` (the roster holds
        \`REGISTER_CONFIG.rosterCap\` active rows; the gift is left as it was,
        to accept once there is room).
    `,
    params: giftParams,
    responses: {
        200: { description: 'The gift, now accepted, and the register row it became (null for a message-only gift)', body: AcceptGiftResponseSchema },
        400: { description: '`id` is not a uuid', body: PmdErrorResponse },
        ...signedIn,
        404: { description: '`gift.unknown`', body: PmdErrorResponse },
        409: { description: '`gift.roster-full`: no room on the roster; nothing changed', body: PmdErrorResponse },
        410: { description: '`gift.withdrawn`', body: PmdErrorResponse },
        ...throttled('gift-write'),
    },
});

export const pmdDeclineGift = defineRoute({
    operationId: 'pmdDeclineGift',
    method: 'post',
    path: '/pmd/gifts/{id}/decline',
    tags: ['PmdGifts'],
    security: session,
    summary: 'Decline a gift for now; it stays acceptable (idempotent)',
    description: doc`
        From \`pending\`; no body. Not final: a declined gift stays in the
        mailbox and acceptable, with no expiry, until an admin withdraws it.
        Declining a declined gift answers with it unchanged, so a retry is
        harmless. Refused, with the code as the \`message\`: 404
        \`gift.unknown\` (no gift with this id is the caller's); 409
        \`gift.already-accepted\` (accepting is final); 410 \`gift.withdrawn\`.
    `,
    params: giftParams,
    responses: {
        200: { description: 'The gift as it now reads', body: DeclineGiftResponseSchema },
        400: { description: '`id` is not a uuid', body: PmdErrorResponse },
        ...signedIn,
        404: { description: '`gift.unknown`', body: PmdErrorResponse },
        409: { description: '`gift.already-accepted`', body: PmdErrorResponse },
        410: { description: '`gift.withdrawn`', body: PmdErrorResponse },
        ...throttled('gift-write'),
    },
});

export const pmdReplyToGift = defineRoute({
    operationId: 'pmdReplyToGift',
    method: 'post',
    path: '/pmd/gifts/{id}/reply',
    tags: ['PmdGifts'],
    security: session,
    summary: 'Write back to a gift that asked for a reply, once',
    description: doc`
        The player writes back, once, to a gift whose \`replyMode\` is
        \`freeText\`, from \`pending\`, \`declined\` or \`accepted\`. \`text\` is
        trimmed, then must be 1 to \`GIFT_LIMITS.replyMax\` characters of
        plain text (no HTML tags); it is stored as it came and rendered as
        text, never markup.

        Of two racing replies exactly one is stored. Refused, with the code
        as the \`message\`: 404 \`gift.unknown\` (no gift with this id is the
        caller's); 410 \`gift.withdrawn\`; 409 \`gift.reply-not-requested\`
        (\`replyMode\` is \`none\`) or \`gift.already-replied\`; 429
        \`gift.reply-rate-limited\` past \`GIFT_LIMITS.replyPerMinute\` (the
        \`gift-reply\` limit) or \`GIFT_LIMITS.replyPerDay\`
        (\`gift-reply-daily\`).
    `,
    params: giftParams,
    body: ReplyToGiftRequestSchema,
    responses: {
        200: { description: 'The gift as it now reads, `reply` filled in', body: ReplyToGiftResponseSchema },
        400: { description: '`id` is not a uuid, or `text` is blank, too long or carries an HTML tag', body: PmdErrorResponse },
        ...signedIn,
        404: { description: '`gift.unknown`', body: PmdErrorResponse },
        409: { description: '`gift.reply-not-requested` or `gift.already-replied`', body: PmdErrorResponse },
        410: { description: '`gift.withdrawn`', body: PmdErrorResponse },
        429: {
            description: '`gift.reply-rate-limited`: over the `gift-reply` (per minute) or `gift-reply-daily` limit; `Retry-After` gives the seconds until a retry',
            body: PmdErrorResponse,
            headers: z.object({
                'Retry-After': z.string().meta({ description: 'Seconds until the limit lets a reply through again.' }),
            }),
        },
    },
});

export const pmdGiftsRoutes = [pmdListGifts, pmdAcceptGift, pmdDeclineGift, pmdReplyToGift] as const;
