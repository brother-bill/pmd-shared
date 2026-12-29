/**
 * Homes, friend plots and player cards (api-time): `PmdController`'s home
 * visiting and player-card routes, then every `PlotsController` route.
 */
import { defineRoute, doc, intParam } from '@singularity/http-contract';
import {
    FRIEND_PLOT_CONFIG,
    FriendPlotsResponseSchema,
    HomeDirectoryPageSchema,
    MyDeedsResponseSchema,
    MyHomeResponseSchema,
    MyPlayerCardSchema,
    PLAYER_NAME_LIMITS,
    PLAYER_NAME_PROBLEMS,
    PLAYER_REPORT_LIMITS,
    PlayerCardSchema,
    PlayerNameResponseSchema,
    PlayerReportRequestSchema,
    PutFriendPlotLayoutRequestSchema,
    SetPlayerNameRequestSchema,
    SetPlotPermissionRequestSchema,
    VisitHomeResponseSchema,
    WORLD_CARD_TOKEN_TTL_S,
    WorldPlayerCardRequestSchema,
    WorldPlayerCardResponseSchema,
} from '../../core';
import { z } from 'zod';
import { PmdHomeUpload } from './schemas';
import { idempotencyKeyHeader, optionalSession, pageQuery, PmdErrorResponse, session, signedIn, throttled } from '../pmd-common/schemas';

/** A player id in the path, as Nest's `ParseIntPipe` reads it. */
const playerId = (description: string) => intParam().meta({ description });

/** A host's id on a plots route: `FriendIdPipe`, a positive safe integer. */
const hostParam = () => intParam(z.int().min(1)).meta({ description: doc`
    The host: the player whose home the plots stand beside. A positive
    integer; anything else is a 400 \`Invalid positive id\`.
` });

/** A plot slot: `PlotSlotPipe`, exactly one digit `0`..`2`. */
const slotParam = () => intParam(z.int().min(0).max(FRIEND_PLOT_CONFIG.maxPlotsPerHome - 1)).meta({
    description: `Which of the host's ${String(FRIEND_PLOT_CONFIG.maxPlotsPerHome)} plots, from 0. Anything but one digit in range is a 400 \`Invalid plot slot\`.`,
});

/** What a plots route's 429 says: `FriendsThrottleFilter`'s body. */
const plotsThrottled = (bucket: string) => ({
    429: { description: `Over the \`${bucket}\` rate limit (\`message\` \`rate-limited\`); retry later`, body: PmdErrorResponse },
}) as const;

// ── PmdController: home visiting ────────────────────────────────────────────

export const pmdPutMyHome = defineRoute({
    operationId: 'pmdPutMyHome',
    method: 'put',
    path: '/pmd/homes/mine',
    tags: ['PmdHome'],
    security: session,
    summary: 'Upload my home layout, for visitors to walk through',
    description: doc`
        Stores the signed-in player's home layout, the copy a visitor walks
        through while the owner is offline. The client's \`pmdHome\` document
        is the original: the server validates shape and size, stores the
        layout verbatim and hands it back. Last write wins, one home per
        player, no history; \`visibility\` is taken from the uploaded layout
        itself. Two devices racing a first upload both succeed, the later
        write over the earlier.

        The answer is what is now stored; its \`updatedAt\` is the server's
        upload time, not the layout's own \`updatedAt\`. Shares the
        \`home-write\` bucket with closing the home.
    `,
    body: PmdHomeUpload,
    responses: {
        200: { description: 'Stored; the layout, its visibility and the server\'s upload time', body: MyHomeResponseSchema },
        400: { description: 'Not a valid home layout (over a size ceiling, a malformed room or placement)', body: PmdErrorResponse },
        ...signedIn,
        ...throttled('home-write'),
    },
});

export const pmdGetMyHome = defineRoute({
    operationId: 'pmdGetMyHome',
    method: 'get',
    path: '/pmd/homes/mine',
    tags: ['PmdHome'],
    security: session,
    summary: 'The home layout the server holds for me (nulls if none)',
    description: doc`
        The copy of the signed-in player's home the server holds, whatever
        its visibility. A player who has never uploaded one (or has closed
        it) gets \`layout\`, \`visibility\` and \`updatedAt\` all null, never a
        404: asking for your own house is not a lookup that can miss.
    `,
    responses: {
        200: { description: 'The stored home, or nulls when there is none', body: MyHomeResponseSchema },
        ...signedIn,
        ...throttled('home-read'),
    },
});

export const pmdDeleteMyHome = defineRoute({
    operationId: 'pmdDeleteMyHome',
    method: 'delete',
    path: '/pmd/homes/mine',
    tags: ['PmdHome'],
    security: session,
    summary: 'Close my home — withdraw the copy visitors walk through',
    description: doc`
        Going private: the stored copy is deleted, not relabelled, so the
        home leaves the directory and every visit to it is a 404 at once.
        The player's local home is untouched. Idempotent and silent: 204
        whether or not there was a home to delete (the client fires this on
        every private toggle without reading the answer). Shares the
        \`home-write\` bucket with uploading.
    `,
    responses: {
        204: { description: 'No stored home remains (there may never have been one)' },
        ...signedIn,
        ...throttled('home-write'),
    },
});

export const pmdListHomes = defineRoute({
    operationId: 'pmdListHomes',
    method: 'get',
    path: '/pmd/homes',
    tags: ['PmdHome'],
    security: [],
    summary: 'Public homes to visit, newest-updated first',
    description: doc`
        The home directory: one page of homes whose visibility is \`public\`,
        newest server upload first. A \`friends\` home is never listed, even
        to a friend. Each entry carries the owner's player card and the
        home's tier; the layout is not included (visit the home for it).
        Public: the same answer for a guest and a signed-in player, throttled
        per IP for a guest and per account otherwise.
    `,
    query: z.object({
        ...pageQuery(),
    }),
    responses: {
        200: { description: 'One page of public homes', body: HomeDirectoryPageSchema },
        400: { description: '`limit` out of range, or a `cursor` this endpoint did not issue', body: PmdErrorResponse },
        ...throttled('home-read'),
    },
});

export const pmdVisitHome = defineRoute({
    operationId: 'pmdVisitHome',
    method: 'get',
    path: '/pmd/homes/{userId}',
    tags: ['PmdHome'],
    security: optionalSession,
    summary: 'Walk through a player\'s home — 404, never 403, when closed',
    description: doc`
        A player's stored home, with their player card. Who may see it: a
        \`public\` home, anyone (guests included); a \`friends\` home, its
        owner and players with a current friendship with the owner (checked
        on every visit, so unfriending closes the door at once); a
        \`private\` home, its owner only. A signed-in owner always gets their
        own home back whatever its visibility.

        A home the caller may not see answers exactly as a home that does
        not exist: 404 (\`message\` \`no home to visit here\`), never 403, so
        a stranger enumerating ids learns nothing. An expired or missing
        session is a guest, never a 401.
    `,
    params: z.object({
        userId: playerId('The home\'s owner: their player id.'),
    }),
    responses: {
        200: { description: 'The home and its owner\'s card', body: VisitHomeResponseSchema },
        400: { description: '`userId` is not an integer', body: PmdErrorResponse },
        404: { description: 'No home to visit: none stored, or not visible to this caller (`no home to visit here`)', body: PmdErrorResponse },
        ...throttled('home-read'),
    },
});

// ── PmdController: player card ──────────────────────────────────────────────

export const pmdGetMyPlayerCard = defineRoute({
    operationId: 'pmdGetMyPlayerCard',
    method: 'get',
    path: '/pmd/players/me',
    tags: ['PmdHome'],
    security: session,
    summary: 'My player card, as other players see it',
    description: doc`
        The signed-in player's card, a projection of their latest synced save
        (there is no card table): team name, party leader and rank tier, plus
        the account's pseudonym (\`alias\`, \`aliasAvatar\`), which is how the
        client learns its own. A player who has never synced gets an empty
        team name, no leader and tier 1. The card carries \`badges\`, the
        badge ids the account holds (absent means none); a client shows only
        the ids in \`PLAYER_BADGES\` and ignores the rest, so a badge added
        later never fails an older client. The body is the card plus
        \`helper\`, true when this account is a Helper, granted by the owner
        or held through the Discord Helper role (absent from an api-time that
        predates it, which reads as false), and \`unfitNames\`, the names of
        mine that other players are shown something else for (absent when
        there are none), so the game can ask me for a new one. Nobody else's
        card carries either.
    `,
    responses: {
        200: { description: 'My card, with my Helper flag and my unfit names', body: MyPlayerCardSchema },
        ...signedIn,
        ...throttled('home-read'),
    },
});

export const pmdSetMyPlayerName = defineRoute({
    operationId: 'pmdSetMyPlayerName',
    method: 'put',
    path: '/pmd/players/me/name',
    tags: ['PmdHome'],
    security: session,
    summary: 'Choose the name other players see, or go back to my pseudonym',
    description: doc`
        Sets the name shown in place of the signed-in player's pseudonym:
        their card's \`alias\` (every surface that shows a card), the Zosma
        world ticket's \`alias\` and their wiki comment bylines. \`null\`
        goes back to the pseudonym. The portrait stays the pseudonym's.

        The name is checked by pmd-contracts' \`checkPlayerName\`, the same
        function the client runs: trimmed and every whitespace run folded to
        one space, then refused 400 \`name-invalid\` with a \`reason\`
        (${PLAYER_NAME_PROBLEMS.map(problem => `\`${problem}\``).join(', ')}) when it is empty, longer than
        ${String(PLAYER_NAME_LIMITS.maxUnits)} UTF-16 code units, carries a control or bidirectional
        formatting character, or would be masked by the chat filter. api-time
        also refuses, as \`filtered\`, a name its own list of names unfit for
        other players catches, which the client cannot check first. What is
        stored is the folded name.

        A new name may be chosen ${String(PLAYER_NAME_LIMITS.changesPerWindow)} times in any rolling
        ${String(PLAYER_NAME_LIMITS.changeWindowHours)} hours; one more inside the window is refused 429
        \`name-cooldown\`, its \`nextChangeAt\` the ISO time the oldest of
        those changes leaves the window. Going back to the pseudonym is always
        allowed, spends no change and does not move the window; sending the
        name already chosen changes nothing. Answers the caller's card as
        others now see it, the stored name, the pseudonym and
        \`nextChangeAt\` (null when another name may be chosen now).
    `,
    body: SetPlayerNameRequestSchema,
    responses: {
        200: { description: 'The name is set (or was already); my card as others now see it', body: PlayerNameResponseSchema },
        400: { description: 'Not a valid body, or `name-invalid` (`code`, with `reason`): the name breaks the rule', body: PmdErrorResponse },
        ...signedIn,
        429: {
            description: '`name-cooldown` (`code`, with `nextChangeAt`): every change in the rolling window is spent; or over the `player-name` rate limit',
            body: PmdErrorResponse,
        },
    },
});

export const pmdGetPlayerCard = defineRoute({
    operationId: 'pmdGetPlayerCard',
    method: 'get',
    path: '/pmd/players/{id}',
    tags: ['PmdHome'],
    security: [],
    summary: 'Another player\'s card: team name, leader, rank tier',
    description: doc`
        A player's card, a projection of their latest synced save: team
        name, party leader, rank tier and pseudonym. Public, the name on the
        door. A player who has never synced still has a card (empty team
        name, no leader, tier 1); only an id with no account is a 404
        (\`message\` \`no such player\`).
    `,
    params: z.object({
        id: playerId('The player\'s id.'),
    }),
    responses: {
        200: { description: 'The player\'s card', body: PlayerCardSchema },
        400: { description: '`id` is not an integer', body: PmdErrorResponse },
        404: { description: 'No account with that id (`no such player`)', body: PmdErrorResponse },
        ...throttled('home-read'),
    },
});

export const pmdGetWorldPlayerCard = defineRoute({
    operationId: 'pmdGetWorldPlayerCard',
    method: 'post',
    path: '/pmd/players/world-card',
    tags: ['PmdHome'],
    security: session,
    summary: 'A world stranger\'s card, by the relay\'s card token',
    description: doc`
        The card of a player met in a Zosma world (#4541), who carries no
        account id there: \`token\` is the card token the world relay
        answered a \`card\` frame with (pmd-world's WebSocket document,
        \`x-world-card-token\`), live for at most ${WORLD_CARD_TOKEN_TTL_S} s. A POST, so the
        token never sits in a URL.

        Answers the player's card without \`userId\` (projected from their
        latest synced save, as \`pmdGetPlayerCard\`), their \`stats\` (each
        \`null\` when the server cannot say) and the caller's \`relation\` to
        them: \`self\`, \`friend\`, \`incoming\` (their request to the
        caller is pending), \`outgoing\` (the caller's to them) or \`none\`.
        With \`incoming\` or \`outgoing\`, \`requestId\` is that request's id,
        to accept or decline it. The card's \`guild\` is the guild they
        wear, absent alike for a player in none and one who hides their mark.

        Refused 404 \`player-gone\` when the token does not verify, has
        expired, was minted for another account (its \`by\` is not the
        caller), or the player's account is not live: one answer for all, so
        a token cannot probe for accounts.
    `,
    body: WorldPlayerCardRequestSchema,
    responses: {
        200: { description: 'The card, the stats and the caller\'s relation to the player', body: WorldPlayerCardResponseSchema },
        400: { description: 'Not a valid body', body: PmdErrorResponse },
        ...signedIn,
        404: { description: '`player-gone`: the token is not valid, live and the caller\'s, or the player is not live', body: PmdErrorResponse },
        ...throttled('world-card'),
    },
});

export const pmdReportPlayer = defineRoute({
    operationId: 'pmdReportPlayer',
    method: 'post',
    path: '/pmd/players/report',
    tags: ['PmdHome'],
    security: session,
    summary: 'Report a player to the operator, from their player card',
    description: doc`
        The player card's "Report player" option (#5820). The player is
        named by exactly one of \`userId\`, for a card that carries one (a
        friend, a home's owner, any card opened by id), and \`token\`, for
        a player met in a Zosma world, who carries no account id there: the
        card token the world relay answered a \`card\` frame with, as
        \`pmdGetWorldPlayerCard\` takes it, live for at most
        ${WORLD_CARD_TOKEN_TTL_S} s, so the client asks for a fresh one when the player
        submits. \`reason\` is one of \`PLAYER_REPORT_REASONS\`; \`note\`
        is optional free text for the operator, at most
        ${String(PLAYER_REPORT_LIMITS.noteMaxChars)} characters, trimmed (blank is none).

        The report is stored for the operator, who reads it in the admin
        player inspector. It is not a sanction: nothing about the reported
        player changes, and they are never told.

        Refused, with the code as the \`message\`, in this order: 404
        \`player-gone\` when the token does not verify, has expired or was
        minted for another account, no live account has the \`userId\`, or
        the caller's account is not live (one answer for all, so a token
        cannot probe for accounts); 400 \`self-report\` when the player is
        the caller; 409 \`already-reported\` when the caller reported this
        player in the last ${String(PLAYER_REPORT_LIMITS.samePlayerCooldownHours)} hours; 429
        \`report-limit\` when the caller filed ${String(PLAYER_REPORT_LIMITS.perReporterPerDay)} reports in the
        last 24 hours. Throttled per account on top, \`player-report\`.
    `,
    body: PlayerReportRequestSchema,
    responses: {
        204: { description: 'Stored for the operator' },
        400: { description: 'Not a valid body (neither or both of `userId` and `token`), or `self-report`', body: PmdErrorResponse },
        ...signedIn,
        404: { description: '`player-gone`: the token is not valid, live and the caller\'s, no live account has the `userId`, or the caller is not live', body: PmdErrorResponse },
        409: { description: '`already-reported`: the caller reported this player within the cooldown', body: PmdErrorResponse },
        429: { description: '`report-limit` (the daily cap per reporter), or over the `player-report` rate limit; retry later', body: PmdErrorResponse },
    },
});

// ── PlotsController: friend plots ───────────────────────────────────────────

export const pmdListMyHomePlots = defineRoute({
    operationId: 'pmdListMyHomePlots',
    method: 'get',
    path: '/pmd/homes/mine/plots',
    tags: ['PmdHome'],
    security: session,
    summary: 'The friend plots beside my home',
    description: doc`
        Every plot slot beside the signed-in player's own home, sold or not
        (an unsold slot has a null \`owner\` and nothing placed), with each
        deed holder's card, what they placed and whether they may decorate.
        \`viewer\` describes the caller, who is the host here: never a friend
        of themselves, so \`canBuy\` is false. 404 \`home-gone\` when the
        player has no stored home.
    `,
    responses: {
        200: { description: 'Every slot of my home\'s plots', body: FriendPlotsResponseSchema },
        ...signedIn,
        404: { description: 'I have no stored home (`home-gone`)', body: PmdErrorResponse },
        ...plotsThrottled('home-read'),
    },
});

export const pmdListHomePlots = defineRoute({
    operationId: 'pmdListHomePlots',
    method: 'get',
    path: '/pmd/homes/{userId}/plots',
    tags: ['PmdHome'],
    security: optionalSession,
    summary: 'The friend plots beside a player\'s home',
    description: doc`
        Every plot slot beside a host's home, sold or not, under the same
        visibility as visiting the home: a \`public\` home's plots to anyone,
        a \`friends\` home's to its owner and the owner's friends, a
        \`private\` home's to its owner only. Anything else, or no stored
        home, is 404 \`home-gone\`, never 403.

        \`viewer\` describes the caller: whether they are the host's friend,
        which slot they hold a deed on, and \`canBuy\`, true only for a friend
        holding no deed here, under the per-player deed limit, with a slot
        free. A guest (or an expired session) is no friend and can buy
        nothing.
    `,
    params: z.object({
        userId: hostParam(),
    }),
    responses: {
        200: { description: 'Every slot of the host\'s plots, and what the caller may do', body: FriendPlotsResponseSchema },
        400: { description: '`userId` is not a positive integer (`Invalid positive id`)', body: PmdErrorResponse },
        404: { description: 'No home this caller may see (`home-gone`)', body: PmdErrorResponse },
        ...plotsThrottled('home-read'),
    },
});

export const pmdListMyDeeds = defineRoute({
    operationId: 'pmdListMyDeeds',
    method: 'get',
    path: '/pmd/plots/mine',
    tags: ['PmdHome'],
    security: session,
    summary: 'My deeds on friends\' plots, and refunds to collect',
    description: doc`
        The plots the signed-in player holds a deed on, by host then slot,
        each with the host's card, what is placed and its \`version\`; and
        the refunds not yet acknowledged, oldest first. A refund is owed when
        a host evicts the player (\`evicted\`) or the friendship ends
        (\`unfriended\`); giving a plot up voluntarily refunds nothing. Deeds
        are listed even when the host's home is now private, so the player
        can still pack up and give up.
    `,
    responses: {
        200: { description: 'My deeds and unacknowledged refunds', body: MyDeedsResponseSchema },
        ...signedIn,
        ...plotsThrottled('home-read'),
    },
});

export const pmdBuyPlotDeed = defineRoute({
    operationId: 'pmdBuyPlotDeed',
    method: 'post',
    path: '/pmd/homes/{userId}/plots/{slot}/deed',
    tags: ['PmdHome'],
    security: session,
    summary: 'Buy the deed to a plot beside a friend\'s home',
    description: doc`
        Records the signed-in player as the deed holder of one plot beside a
        friend's home. The deed is paid in the client's local Poké; the
        server only records the price (\`FRIEND_PLOT_CONFIG.deedPrice\`) to
        refund it if the host evicts the holder or the friendship ends. A
        new deed may not decorate until the host allows it.

        Refused 404 \`home-gone\` before anything else when either account
        no longer exists. Then idempotent per \`Idempotency-Key\`: a retry
        with a key already used for this host and slot answers 204 and
        records nothing more (even after the deed was given up), and a key
        already used for another host or slot is 422
        \`idempotency-mismatch\`.

        Otherwise refused, in this order: 403 \`own-home\` on the caller's
        own home; 403 \`not-friends\` without a current friendship with the
        host; 404 \`home-gone\` when the host has no stored home or it is
        private; 409 \`slot-taken\` when the slot is sold; 409
        \`already-owns-plot\` when the caller already holds a deed on this
        host's plots; 409 \`deed-limit\` at
        ${String(FRIEND_PLOT_CONFIG.maxDeedsPerPlayer)} deeds in all. Refusals are plain ones: the key is the \`message\`.
    `,
    params: z.object({
        userId: hostParam(),
        slot: slotParam(),
    }),
    headers: idempotencyKeyHeader(),
    responses: {
        204: { description: 'The caller holds the deed (bought now, or by an earlier try with this key)' },
        400: { description: 'A bad `userId` or `slot`, or a missing or non-uuid `Idempotency-Key` (`idempotency-required`)', body: PmdErrorResponse },
        ...signedIn,
        403: { description: 'Not allowed to buy here: `own-home` or `not-friends`', body: PmdErrorResponse },
        404: { description: 'No such account, or no home to buy beside (`home-gone`)', body: PmdErrorResponse },
        409: { description: 'Nothing bought: `slot-taken`, `already-owns-plot` or `deed-limit`', body: PmdErrorResponse },
        422: { description: 'The key was used for another host or slot (`idempotency-mismatch`)', body: PmdErrorResponse },
        ...plotsThrottled('home-write'),
    },
});

export const pmdSurrenderPlotDeed = defineRoute({
    operationId: 'pmdSurrenderPlotDeed',
    method: 'delete',
    path: '/pmd/homes/{userId}/plots/{slot}/deed',
    tags: ['PmdHome'],
    security: session,
    summary: 'Give up my deed to a plot beside a friend\'s home',
    description: doc`
        The deed holder gives the plot up: the deed and what was placed on it
        are removed and the slot is free again. Voluntary, so nothing is
        refunded. Allowed whatever the host's home visibility, and without a
        friendship. Refused 404 \`home-gone\` when either account no longer
        exists, 404 \`plot-gone\` when the slot is not sold, 403
        \`not-plot-owner\` when someone else holds it.
    `,
    params: z.object({
        userId: hostParam(),
        slot: slotParam(),
    }),
    responses: {
        204: { description: 'Given up' },
        400: { description: 'A bad `userId` or `slot`', body: PmdErrorResponse },
        ...signedIn,
        403: { description: 'Someone else holds this deed (`not-plot-owner`)', body: PmdErrorResponse },
        404: { description: 'No such account (`home-gone`), or the slot is not sold (`plot-gone`)', body: PmdErrorResponse },
        ...plotsThrottled('home-write'),
    },
});

export const pmdSetMyPlotPermission = defineRoute({
    operationId: 'pmdSetMyPlotPermission',
    method: 'put',
    path: '/pmd/homes/mine/plots/{slot}/permission',
    tags: ['PmdHome'],
    security: session,
    summary: 'Allow or forbid decorating a plot beside my home',
    description: doc`
        The host sets whether the deed holder of one of their plots may place
        things on it (\`mayDecorate\`; every deed starts without). Does not
        change the plot's \`version\`. Forbidding does not clear what is
        already placed; from then on the holder can store only an empty
        layout (packing up). Refused 404 \`plot-gone\` when the slot is not
        sold.
    `,
    params: z.object({
        slot: slotParam(),
    }),
    body: SetPlotPermissionRequestSchema,
    responses: {
        204: { description: 'Set' },
        400: { description: 'A bad `slot`, or not a valid body', body: PmdErrorResponse },
        ...signedIn,
        404: { description: 'The slot is not sold (`plot-gone`)', body: PmdErrorResponse },
        ...plotsThrottled('home-write'),
    },
});

export const pmdEvictFromMyPlot = defineRoute({
    operationId: 'pmdEvictFromMyPlot',
    method: 'delete',
    path: '/pmd/homes/mine/plots/{slot}',
    tags: ['PmdHome'],
    security: session,
    summary: 'Evict the deed holder from a plot beside my home',
    description: doc`
        The host takes a plot back: the deed and what was placed on it are
        removed, the slot is free again, and the former holder is owed a
        refund of the price they paid (reason \`evicted\`), listed in their
        \`GET /pmd/plots/mine\` until acknowledged. Refused 404 \`plot-gone\`
        when the slot is not sold.
    `,
    params: z.object({
        slot: slotParam(),
    }),
    responses: {
        204: { description: 'Evicted; the refund is recorded' },
        400: { description: 'A bad `slot`', body: PmdErrorResponse },
        ...signedIn,
        404: { description: 'The slot is not sold (`plot-gone`)', body: PmdErrorResponse },
        ...plotsThrottled('home-write'),
    },
});

export const pmdPutPlotLayout = defineRoute({
    operationId: 'pmdPutPlotLayout',
    method: 'put',
    path: '/pmd/homes/{userId}/plots/{slot}/layout',
    tags: ['PmdHome'],
    security: session,
    summary: 'Replace what I placed on my plot beside a friend\'s home',
    description: doc`
        The deed holder replaces the plot's whole \`placed\` list. Optimistic
        concurrency: \`baseVersion\` must be the plot's current \`version\`,
        which a stored write then increments. Allowed whatever the host's
        home visibility. An empty \`placed\` (packing up) is always allowed;
        placing anything needs the host's permission.

        Refused 404 \`home-gone\` when either account no longer exists, 404
        \`plot-gone\` when the slot is not sold, 403 \`not-plot-owner\` when
        someone else holds it, 403 \`decoration-forbidden\` when \`placed\` is
        not empty and the host has not allowed decorating, 409
        \`version-conflict\` when \`baseVersion\` is stale (read the plot again
        and retry).
    `,
    params: z.object({
        userId: hostParam(),
        slot: slotParam(),
    }),
    body: PutFriendPlotLayoutRequestSchema,
    responses: {
        204: { description: 'Stored; the plot\'s version is one higher' },
        400: { description: 'A bad `userId` or `slot`, or not a valid layout (over the placement ceiling, a placement off the plot)', body: PmdErrorResponse },
        ...signedIn,
        403: { description: 'Not this caller\'s to change: `not-plot-owner` or `decoration-forbidden`', body: PmdErrorResponse },
        404: { description: 'No such account (`home-gone`), or the slot is not sold (`plot-gone`)', body: PmdErrorResponse },
        409: { description: 'Nothing written: `baseVersion` is not the current version (`version-conflict`)', body: PmdErrorResponse },
        ...plotsThrottled('home-write'),
    },
});

export const pmdAckPlotRefund = defineRoute({
    operationId: 'pmdAckPlotRefund',
    method: 'post',
    path: '/pmd/plots/refunds/{id}/ack',
    tags: ['PmdHome'],
    security: session,
    summary: 'Acknowledge a plot refund (the client has credited it)',
    description: doc`
        Marks one of the signed-in player's plot refunds acknowledged, so
        \`GET /pmd/plots/mine\` stops listing it. Idempotent: acknowledging
        one already acknowledged answers 204 and keeps the first time.
        Refused 404 \`refund-gone\` when no refund with that id is the
        caller's.
    `,
    params: z.object({
        id: intParam(z.int().min(1)).meta({ description: doc`
            The refund's id, from \`GET /pmd/plots/mine\`. A positive integer;
            anything else is a 400 \`Invalid positive id\`.
        ` }),
    }),
    responses: {
        204: { description: 'Acknowledged' },
        400: { description: '`id` is not a positive integer', body: PmdErrorResponse },
        ...signedIn,
        404: { description: 'No such refund of mine (`refund-gone`)', body: PmdErrorResponse },
        ...plotsThrottled('home-write'),
    },
});

export const pmdHomeRoutes = [
    pmdPutMyHome,
    pmdGetMyHome,
    pmdDeleteMyHome,
    pmdListHomes,
    pmdVisitHome,
    pmdGetMyPlayerCard,
    pmdSetMyPlayerName,
    pmdGetPlayerCard,
    pmdGetWorldPlayerCard,
    pmdReportPlayer,
    pmdListMyHomePlots,
    pmdListHomePlots,
    pmdListMyDeeds,
    pmdBuyPlotDeed,
    pmdSurrenderPlotDeed,
    pmdSetMyPlotPermission,
    pmdEvictFromMyPlot,
    pmdPutPlotLayout,
    pmdAckPlotRefund,
] as const;
