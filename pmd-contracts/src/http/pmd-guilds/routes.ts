/**
 * Player guilds, phase 1: the Guild Roll (api-time's guilds controller,
 * `/pmd/guilds/*` and `/pmd/admin/guilds/*`; pmd-online doc 87 §6). The
 * rules are `guilds.ts`'s.
 *
 * Every refusal is a plain one whose `message` is the guild error code
 * (`GUILD_ERROR_CODES` in @singularity/pmd-contracts), the throttle's 429
 * included.
 */
import { defineRoute, doc, intParam } from '@singularity/http-contract';
import {
    CollectGuildNightRewardRequestSchema,
    CollectGuildNightRewardResponseSchema,
    FoundGuildRequestSchema,
    GUILD_ERROR_CODES as E,
    GUILD_LIMITS,
    GUILD_NIGHT,
    GUILD_NIGHT_REWARD,
    GUILD_PLACEHOLDER_TAG,
    GUILD_TIMERS,
    GuildBookPageSchema,
    GuildBookQuerySchema,
    GuildCardSchema,
    GuildDeclineRequestSchema,
    GuildHomesResponseSchema,
    GuildInviteRequestSchema,
    GuildNightBoardSchema,
    GuildNightComingRequestSchema,
    GuildNightPartRequestSchema,
    GuildNightRewardSchema,
    GuildRollPageSchema,
    MyGuildResponseSchema,
    RenameGuildRequestSchema,
    SetGuildMarkRequestSchema,
    SetGuildNightRequestSchema,
    UpdateGuildSettingsRequestSchema,
} from '../../core';
import { z } from 'zod';
import { PmdErrorResponse, pageQuery, session, signedIn } from '../pmd-common/schemas';

/** A guild route's 429: the filter answers `rate-limited` as the message, keeping the guard's `Retry-After`. */
const guildsThrottled = (bucket: string) => ({
    429: {
        description: `Over the \`${bucket}\` rate limit: \`${E.rateLimited}\`; \`Retry-After\` gives the seconds until a retry`,
        body: PmdErrorResponse,
        headers: z.object({
            'Retry-After': z.string().meta({ description: 'Seconds until the limit lets a request through again.' }),
        }),
    },
}) as const;

/** A positive integer path parameter, else a 400. */
const idParam = (description: string) => intParam(z.int().min(1).max(2_147_483_647)).meta({ description });

const guildIdParams = z.object({ id: idParam('The guild\'s id (`GuildSummary.id`).') });
const requestIdParams = z.object({ id: idParam('The invite\'s or application\'s id (`GuildRequest.id`).') });
const rewardIdParams = z.object({ id: idParam('The reward\'s id (`GuildNightReward.ready.id`).') });
const memberParams = z.object({ userId: idParam('The member\'s user id (`userId` on their player card).') });

/** The admin routes' 403: api-time's admin guard. */
const adminOnly = {
    403: { description: 'The caller does not hold `admin:access`', body: PmdErrorResponse },
} as const;

/** Promote and demote: the leader acting on one member of their guild. */
const memberResponses = (forbidden: string, conflict: string) => ({
    204: { description: 'Done: the member\'s new role is on the guild\'s card' },
    400: { description: `\`userId\` is not a positive integer, or \`${E.selfTarget}\``, body: PmdErrorResponse },
    ...signedIn,
    403: { description: forbidden, body: PmdErrorResponse },
    404: { description: `\`${E.notInGuild}\`, or \`${E.playerGone}\`: no such member of the caller's guild`, body: PmdErrorResponse },
    409: { description: conflict, body: PmdErrorResponse },
    ...guildsThrottled('guilds-write'),
}) as const;

// ── the roll ────────────────────────────────────────────────────────────────

export const pmdListGuilds = defineRoute({
    operationId: 'pmdListGuilds',
    method: 'get',
    path: '/pmd/guilds',
    tags: ['PmdGuilds'],
    security: session,
    summary: 'The Guild Roll: every guild, keyset-paged',
    description: doc`
        The roll the Lampkeepers' hall keeps: every guild, most members first,
        then oldest first. For a young account (younger than
        ${GUILD_TIMERS.youngAccountDays} days, \`GUILD_TIMERS.youngAccountDays\`) the guilds
        \`openToNewPlayers\` come first, in that same order, then the rest.
    `,
    query: z.object(pageQuery()),
    responses: {
        200: { description: 'A page of the roll', body: GuildRollPageSchema },
        400: { description: 'The query is not valid, or the cursor is not one this list issued', body: PmdErrorResponse },
        ...signedIn,
        ...guildsThrottled('guilds-read'),
    },
});

export const pmdFoundGuild = defineRoute({
    operationId: 'pmdFoundGuild',
    method: 'post',
    path: '/pmd/guilds',
    tags: ['PmdGuilds'],
    security: session,
    summary: 'Found a guild, its leader the caller',
    description: doc`
        Registers a guild on the roll with the caller as its leader and only
        member. The name is unique case-folded (\`guildNameKey\`).

        Refused, with the code as the \`message\`: 400 \`${E.nameNotAllowed}\`
        or \`${E.tagNotAllowed}\`; 403 \`${E.accountTooYoung}\` (an account
        younger than ${GUILD_TIMERS.foundMinAccountAgeDays} days); 409
        \`${E.alreadyInGuild}\`, \`${E.nameTaken}\` or \`${E.rejoinWait}\`
        (the caller left or was removed less than
        ${GUILD_TIMERS.rejoinWaitHours} hours ago). Founding withdraws the
        caller's pending applications and declines their pending invites.
    `,
    body: FoundGuildRequestSchema,
    responses: {
        201: { description: 'Founded: the new guild\'s card', body: GuildCardSchema },
        400: { description: `Not a valid body, \`${E.nameNotAllowed}\` or \`${E.tagNotAllowed}\``, body: PmdErrorResponse },
        ...signedIn,
        403: { description: `\`${E.accountTooYoung}\``, body: PmdErrorResponse },
        409: { description: `\`${E.alreadyInGuild}\`, \`${E.nameTaken}\` or \`${E.rejoinWait}\``, body: PmdErrorResponse },
        ...guildsThrottled('guilds-write'),
    },
});

export const pmdGetMyGuild = defineRoute({
    operationId: 'pmdGetMyGuild',
    method: 'get',
    path: '/pmd/guilds/mine',
    tags: ['PmdGuilds'],
    security: session,
    summary: 'The caller\'s guild, and their pending invites and applications',
    description: doc`
        The caller's membership (null when they belong to no guild), with each
        member's \`lastOnlineAt\`, \`playedThisWeek\` for the members who share
        it with them, the guild's lamps this week and its guild night (all
        for its members only), whether others see the caller's guild mark
        (\`markShown\`) and the applications pending to their guild
        when they lead it or are an officer; the invites pending to them;
        their own pending applications; and when they
        may next join or found a guild.

        \`nightReward\` is the caller's own standing with guild night's reward:
        the amount, whether it is \`open\`, \`waiting\` for a guildmate or
        \`earned\` for the week, and one that is ready to collect
        (\`pmdCollectGuildNightReward\`). It is there with no membership too,
        as a reward stays earned after leaving. It is absent while the reward
        is off.
    `,
    responses: {
        200: { description: 'The caller\'s guild standing', body: MyGuildResponseSchema },
        ...signedIn,
        ...guildsThrottled('guilds-read'),
    },
});

export const pmdListGuildHomes = defineRoute({
    operationId: 'pmdListGuildHomes',
    method: 'get',
    path: '/pmd/guilds/mine/homes',
    tags: ['PmdGuilds'],
    security: session,
    summary: 'The homes in the caller\'s guild that are open to the caller',
    description: doc`
        One row per current member whose home \`GET /pmd/homes/{userId}\` would
        open for the caller, newest-updated first: every \`public\` home, and
        a \`friends\` home when its owner is the caller's friend. The caller's
        own home is a row too, unless it is private. A member with a private
        home or none, and one whose \`friends\` home is closed to the caller,
        is left out, and nothing in the answer says so. At most
        ${GUILD_LIMITS.maxMembers} rows (\`GUILD_LIMITS.maxMembers\`), so
        there is no paging.
    `,
    responses: {
        200: { description: 'The open homes; empty when none is open to the caller', body: GuildHomesResponseSchema },
        ...signedIn,
        404: { description: `\`${E.notInGuild}\``, body: PmdErrorResponse },
        ...guildsThrottled('guilds-read'),
    },
});

export const pmdGetGuildBook = defineRoute({
    operationId: 'pmdGetGuildBook',
    method: 'get',
    path: '/pmd/guilds/mine/book',
    tags: ['PmdGuilds'],
    security: session,
    summary: 'A week of the caller\'s guild\'s book',
    description: doc`
        What the guild's current members did in one week of the raid's clock
        (Monday 02:00 New York time): who joined, the SOSes they answered, who
        cleared the raid, and the week's lamps once all were lit. Days only,
        never a time, and nothing about what was not done. The page of the
        week it is now is the week so far. A week before the guild was
        founded, or one still to come, has an empty page.
    `,
    query: z.object(GuildBookQuerySchema.shape),
    responses: {
        200: { description: 'The week\'s page', body: GuildBookPageSchema },
        400: { description: 'The query is not valid: not a week key, or a week its year does not have', body: PmdErrorResponse },
        ...signedIn,
        404: { description: `\`${E.notInGuild}\``, body: PmdErrorResponse },
        ...guildsThrottled('guilds-read'),
    },
});

export const pmdGetGuild = defineRoute({
    operationId: 'pmdGetGuild',
    method: 'get',
    path: '/pmd/guilds/{id}',
    tags: ['PmdGuilds'],
    security: session,
    summary: 'A guild\'s card',
    description: doc`
        A guild's card: its summary, its roster (leader, officers, members,
        each oldest first), its server facts (members by badge, confirmed
        rescues and raid claims) and its pennants. Refused 404 \`${E.guildGone}\`.
    `,
    params: guildIdParams,
    responses: {
        200: { description: 'The guild\'s card', body: GuildCardSchema },
        400: { description: '`id` is not a positive integer', body: PmdErrorResponse },
        ...signedIn,
        404: { description: `\`${E.guildGone}\``, body: PmdErrorResponse },
        ...guildsThrottled('guilds-read'),
    },
});

// ── joining ─────────────────────────────────────────────────────────────────

export const pmdInviteToGuild = defineRoute({
    operationId: 'pmdInviteToGuild',
    method: 'post',
    path: '/pmd/guilds/mine/invites',
    tags: ['PmdGuilds'],
    security: session,
    summary: 'Invite a friend to the caller\'s guild',
    description: doc`
        The caller's guild's leader or an officer invites \`userId\`, who must
        be the caller's mutual friend. When that player already has an
        application pending to the guild, this accepts it instead.

        Refused, with the code as the \`message\`: 400 \`${E.selfTarget}\`;
        403 \`${E.notPermitted}\` (the caller is a member) or
        \`${E.notFriends}\`; 404 \`${E.notInGuild}\` or \`${E.playerGone}\`;
        409 \`${E.alreadyInGuild}\` (the friend belongs to a guild),
        \`${E.guildFull}\` (${GUILD_LIMITS.maxMembers} members),
        \`${E.requestPending}\`, \`${E.requestLimit}\` or
        \`${E.declinedForGood}\` (the friend declined this guild with
        \`dontAskAgain\`).
    `,
    body: GuildInviteRequestSchema,
    responses: {
        204: { description: 'Invited, or the friend\'s application accepted' },
        400: { description: `Not a valid body, or \`${E.selfTarget}\``, body: PmdErrorResponse },
        ...signedIn,
        403: { description: `\`${E.notPermitted}\` or \`${E.notFriends}\``, body: PmdErrorResponse },
        404: { description: `\`${E.notInGuild}\` or \`${E.playerGone}\``, body: PmdErrorResponse },
        409: {
            description: `\`${E.alreadyInGuild}\`, \`${E.guildFull}\`, \`${E.requestPending}\`, \`${E.requestLimit}\` or \`${E.declinedForGood}\``,
            body: PmdErrorResponse,
        },
        ...guildsThrottled('guilds-write'),
    },
});

export const pmdApplyToGuild = defineRoute({
    operationId: 'pmdApplyToGuild',
    method: 'post',
    path: '/pmd/guilds/{id}/applications',
    tags: ['PmdGuilds'],
    security: session,
    summary: 'Apply to join a guild',
    description: doc`
        The caller applies to the guild; its leader or an officer answers.
        When the guild already has an invite pending to the caller, this
        accepts it instead.

        With the guild's \`joinWithoutAsking\` on, applying joins at once
        while there is room: no application is stored, and a caller whose
        application was already waiting joins by applying again. A player this
        guild declined or removed is the exception: until somebody in the
        guild lets them in, their application waits for an answer, as if the
        setting were off. A full guild refuses with \`${E.guildFull}\` either
        way.

        A 204 means either: the caller is a member, or their application
        waits. Read \`GET /pmd/guilds/mine\` to tell which.

        Refused, with the code as the \`message\`: 404 \`${E.guildGone}\`; 409
        \`${E.alreadyInGuild}\`, \`${E.rejoinWait}\`, \`${E.guildFull}\`,
        \`${E.requestPending}\`, \`${E.requestLimit}\` or
        \`${E.declinedForGood}\` (the guild declined the caller with
        \`dontAskAgain\`).
    `,
    params: guildIdParams,
    responses: {
        204: { description: 'Applied, or a member at once: the guild\'s invite accepted, or `joinWithoutAsking` on' },
        400: { description: '`id` is not a positive integer', body: PmdErrorResponse },
        ...signedIn,
        404: { description: `\`${E.guildGone}\``, body: PmdErrorResponse },
        409: {
            description: `\`${E.alreadyInGuild}\`, \`${E.rejoinWait}\`, \`${E.guildFull}\`, \`${E.requestPending}\`, \`${E.requestLimit}\` or \`${E.declinedForGood}\``,
            body: PmdErrorResponse,
        },
        ...guildsThrottled('guilds-write'),
    },
});

export const pmdAcceptGuildRequest = defineRoute({
    operationId: 'pmdAcceptGuildRequest',
    method: 'post',
    path: '/pmd/guilds/requests/{id}/accept',
    tags: ['PmdGuilds'],
    security: session,
    summary: 'Accept an invite to the caller, or an application to their guild',
    description: doc`
        Accepts a pending invite sent to the caller (they join the guild), or
        an application to the guild the caller leads or is an officer of (the
        applicant joins). Joining withdraws the joiner's other pending
        applications and declines their other invites.

        Refused, with the code as the \`message\`: 403
        \`${E.notRequestRecipient}\`; 404 \`${E.requestGone}\` or
        \`${E.guildGone}\`; 409 \`${E.alreadyInGuild}\`, \`${E.rejoinWait}\`
        or \`${E.guildFull}\`.
    `,
    params: requestIdParams,
    responses: {
        204: { description: 'Accepted: the player is a member' },
        400: { description: '`id` is not a positive integer', body: PmdErrorResponse },
        ...signedIn,
        403: { description: `\`${E.notRequestRecipient}\``, body: PmdErrorResponse },
        404: { description: `\`${E.requestGone}\` or \`${E.guildGone}\``, body: PmdErrorResponse },
        409: { description: `\`${E.alreadyInGuild}\`, \`${E.rejoinWait}\` or \`${E.guildFull}\``, body: PmdErrorResponse },
        ...guildsThrottled('guilds-write'),
    },
});

export const pmdDeclineGuildRequest = defineRoute({
    operationId: 'pmdDeclineGuildRequest',
    method: 'post',
    path: '/pmd/guilds/requests/{id}/decline',
    tags: ['PmdGuilds'],
    security: session,
    summary: 'Decline an invite or application, optionally for good',
    description: doc`
        Declines a pending invite sent to the caller, or an application to
        their guild; it is no longer listed. With \`dontAskAgain\`, that
        guild may not invite the player again (an invite), or the player may
        not apply to that guild again (an application): refused 409
        \`${E.declinedForGood}\`.

        Refused, with the code as the \`message\`: 403
        \`${E.notRequestRecipient}\`; 404 \`${E.requestGone}\`.
    `,
    params: requestIdParams,
    body: GuildDeclineRequestSchema,
    responses: {
        204: { description: 'Declined' },
        400: { description: '`id` is not a positive integer, or not a valid body', body: PmdErrorResponse },
        ...signedIn,
        403: { description: `\`${E.notRequestRecipient}\``, body: PmdErrorResponse },
        404: { description: `\`${E.requestGone}\``, body: PmdErrorResponse },
        ...guildsThrottled('guilds-write'),
    },
});

export const pmdLeaveGuild = defineRoute({
    operationId: 'pmdLeaveGuild',
    method: 'post',
    path: '/pmd/guilds/mine/leave',
    tags: ['PmdGuilds'],
    security: session,
    summary: 'Leave the caller\'s guild',
    description: doc`
        The caller leaves their guild and waits ${GUILD_TIMERS.rejoinWaitHours}
        hours before joining or founding another. A leader who is the last
        member disbands it.

        Refused, with the code as the \`message\`: 404 \`${E.notInGuild}\`;
        409 \`${E.leaderMustHandOver}\` (the leader, with members left:
        promote an officer to leader first).
    `,
    responses: {
        204: { description: 'Left' },
        ...signedIn,
        404: { description: `\`${E.notInGuild}\``, body: PmdErrorResponse },
        409: { description: `\`${E.leaderMustHandOver}\``, body: PmdErrorResponse },
        ...guildsThrottled('guilds-write'),
    },
});

// ── running a guild ─────────────────────────────────────────────────────────

export const pmdRemoveGuildMember = defineRoute({
    operationId: 'pmdRemoveGuildMember',
    method: 'delete',
    path: '/pmd/guilds/mine/members/{userId}',
    tags: ['PmdGuilds'],
    security: session,
    summary: 'Remove a member from the caller\'s guild',
    description: doc`
        Removes \`userId\` from the caller's guild; they wait
        ${GUILD_TIMERS.rejoinWaitHours} hours before joining or founding
        another. The leader removes anyone; an officer removes members only.

        Refused, with the code as the \`message\`: 400 \`${E.selfTarget}\`
        (leave instead); 403 \`${E.notPermitted}\`; 404 \`${E.notInGuild}\` or
        \`${E.playerGone}\`.
    `,
    params: memberParams,
    responses: {
        204: { description: 'Removed' },
        400: { description: `\`userId\` is not a positive integer, or \`${E.selfTarget}\``, body: PmdErrorResponse },
        ...signedIn,
        403: { description: `\`${E.notPermitted}\`: an officer removes members only`, body: PmdErrorResponse },
        404: { description: `\`${E.notInGuild}\`, or \`${E.playerGone}\`: no such member of the caller's guild`, body: PmdErrorResponse },
        ...guildsThrottled('guilds-write'),
    },
});

export const pmdPromoteGuildMember = defineRoute({
    operationId: 'pmdPromoteGuildMember',
    method: 'post',
    path: '/pmd/guilds/mine/members/{userId}/promote',
    tags: ['PmdGuilds'],
    security: session,
    summary: 'Promote a member to officer, or an officer to leader',
    description: doc`
        The leader only. A member becomes an officer; an officer becomes the
        leader, and the caller an officer in their place.

        Refused, with the code as the \`message\`: 400 \`${E.selfTarget}\`;
        403 \`${E.notPermitted}\`; 404 \`${E.notInGuild}\` or
        \`${E.playerGone}\`; 409 \`${E.officerLimit}\`
        (${GUILD_LIMITS.maxOfficers} officers) or \`${E.roleUnchanged}\`.
    `,
    params: memberParams,
    responses: memberResponses(`\`${E.notPermitted}\`: only the leader promotes`, `\`${E.officerLimit}\` or \`${E.roleUnchanged}\``),
});

export const pmdDemoteGuildMember = defineRoute({
    operationId: 'pmdDemoteGuildMember',
    method: 'post',
    path: '/pmd/guilds/mine/members/{userId}/demote',
    tags: ['PmdGuilds'],
    security: session,
    summary: 'Demote an officer to member',
    description: doc`
        The leader only: an officer becomes a member.

        Refused, with the code as the \`message\`: 400 \`${E.selfTarget}\`;
        403 \`${E.notPermitted}\`; 404 \`${E.notInGuild}\` or
        \`${E.playerGone}\`; 409 \`${E.roleUnchanged}\` (already a member).
    `,
    params: memberParams,
    responses: memberResponses(`\`${E.notPermitted}\`: only the leader demotes`, `\`${E.roleUnchanged}\``),
});

export const pmdRenameGuild = defineRoute({
    operationId: 'pmdRenameGuild',
    method: 'put',
    path: '/pmd/guilds/mine/name',
    tags: ['PmdGuilds'],
    security: session,
    summary: 'Rename the caller\'s guild, once a week',
    description: doc`
        The leader only, once every ${GUILD_TIMERS.renameCooldownDays} days
        (\`GuildMembership.renameAvailableAt\`). An admin's name reset clears
        the wait.

        Refused, with the code as the \`message\`: 400
        \`${E.nameNotAllowed}\`; 403 \`${E.notPermitted}\`; 404
        \`${E.notInGuild}\`; 409 \`${E.nameTaken}\` or
        \`${E.renameCooldown}\`.
    `,
    body: RenameGuildRequestSchema,
    responses: {
        200: { description: 'Renamed: the guild\'s card', body: GuildCardSchema },
        400: { description: `Not a valid body, or \`${E.nameNotAllowed}\``, body: PmdErrorResponse },
        ...signedIn,
        403: { description: `\`${E.notPermitted}\`: only the leader renames`, body: PmdErrorResponse },
        404: { description: `\`${E.notInGuild}\``, body: PmdErrorResponse },
        409: { description: `\`${E.nameTaken}\` or \`${E.renameCooldown}\``, body: PmdErrorResponse },
        ...guildsThrottled('guilds-write'),
    },
});

export const pmdUpdateGuildSettings = defineRoute({
    operationId: 'pmdUpdateGuildSettings',
    method: 'patch',
    path: '/pmd/guilds/mine/settings',
    tags: ['PmdGuilds'],
    security: session,
    summary: 'Change the tag, the emblem, "Open to new players" and joining without asking of the caller\'s guild',
    description: doc`
        The leader only, at any time: there is no wait between two changes.
        A setting left out of the body stays as it is; the emblem is sent
        whole. The name has its own route (\`pmdRenameGuild\`).

        \`joinWithoutAsking\` lets anyone who applies join at once while there
        is room, except a player the guild declined or removed
        (\`pmdApplyToGuild\`). Turning it on lets in nobody already waiting,
        and turning it off removes nobody. A server that does not store it yet
        leaves it off the card it answers: the setting is not on, and every
        application waits.

        Refused, with the code as the \`message\`: 400
        \`${E.tagNotAllowed}\`; 403 \`${E.notPermitted}\`; 404
        \`${E.notInGuild}\`.
    `,
    body: UpdateGuildSettingsRequestSchema,
    responses: {
        200: { description: 'Changed: the guild\'s card', body: GuildCardSchema },
        400: { description: `Not a valid body, one that names no setting, or \`${E.tagNotAllowed}\``, body: PmdErrorResponse },
        ...signedIn,
        403: { description: `\`${E.notPermitted}\`: only the leader changes the settings`, body: PmdErrorResponse },
        404: { description: `\`${E.notInGuild}\``, body: PmdErrorResponse },
        ...guildsThrottled('guilds-write'),
    },
});

// ── guild night ─────────────────────────────────────────────────────────────

export const pmdSetGuildNight = defineRoute({
    operationId: 'pmdSetGuildNight',
    method: 'put',
    path: '/pmd/guilds/mine/night',
    tags: ['PmdGuilds'],
    security: session,
    summary: 'Pick the evening of the caller\'s guild night, and what to do on it',
    description: doc`
        The leader or an officer. The night comes round every week at the
        weekday and time of \`startsAt\` by New York's clock, and lasts
        ${GUILD_NIGHT.hours} hours. \`GET /pmd/guilds/mine\` tells every
        member the next one (\`GuildMembership.night\`).

        It may be changed once every ${GUILD_NIGHT.changeWaitHours} hours,
        stopping it (\`pmdStopGuildNight\`) included. Sending the evening and
        the activity it already has changes nothing and is never refused for
        the wait. A new evening starts with nobody coming; a new activity on
        the same evening keeps who said they would come.

        Refused, with the code as the \`message\`: 400
        \`${E.nightOutOfRange}\` (a new evening that is past, or more than
        ${GUILD_NIGHT.maxDaysAhead} days ahead); 403 \`${E.notPermitted}\`;
        404 \`${E.notInGuild}\`; 409 \`${E.nightChangeWait}\`.
    `,
    body: SetGuildNightRequestSchema,
    responses: {
        200: { description: 'Picked: the guild\'s night', body: GuildNightBoardSchema },
        400: {
            description: `Not a valid body (\`startsAt\` is on a multiple of ${GUILD_NIGHT.stepMinutes} minutes), or \`${E.nightOutOfRange}\``,
            body: PmdErrorResponse,
        },
        ...signedIn,
        403: { description: `\`${E.notPermitted}\`: only the leader and officers pick it`, body: PmdErrorResponse },
        404: { description: `\`${E.notInGuild}\``, body: PmdErrorResponse },
        409: { description: `\`${E.nightChangeWait}\``, body: PmdErrorResponse },
        ...guildsThrottled('guilds-write'),
    },
});

export const pmdStopGuildNight = defineRoute({
    operationId: 'pmdStopGuildNight',
    method: 'delete',
    path: '/pmd/guilds/mine/night',
    tags: ['PmdGuilds'],
    security: session,
    summary: 'Stop the caller\'s guild night',
    description: doc`
        The leader or an officer: the guild has no night until one is picked
        again. This is a change like any other, once every
        ${GUILD_NIGHT.changeWaitHours} hours. With no night it does nothing.

        Refused, with the code as the \`message\`: 403
        \`${E.notPermitted}\`; 404 \`${E.notInGuild}\`; 409
        \`${E.nightChangeWait}\`.
    `,
    responses: {
        200: { description: 'Stopped: `next` is null', body: GuildNightBoardSchema },
        ...signedIn,
        403: { description: `\`${E.notPermitted}\`: only the leader and officers stop it`, body: PmdErrorResponse },
        404: { description: `\`${E.notInGuild}\``, body: PmdErrorResponse },
        409: { description: `\`${E.nightChangeWait}\``, body: PmdErrorResponse },
        ...guildsThrottled('guilds-write'),
    },
});

export const pmdAnswerGuildNight = defineRoute({
    operationId: 'pmdAnswerGuildNight',
    method: 'put',
    path: '/pmd/guilds/mine/night/coming',
    tags: ['PmdGuilds'],
    security: session,
    summary: 'Say "I\'ll come" to the guild\'s next night, or take it back',
    description: doc`
        Any member, for the night they were shown, until it is over. The
        answer is for that night only: the next week's starts with nobody.
        Saying the same thing twice changes nothing.

        Refused, with the code as the \`message\`: 404 \`${E.notInGuild}\`;
        409 \`${E.nightChanged}\` (\`startsAt\` is not the guild's next night:
        it was changed, stopped or is over).
    `,
    body: GuildNightComingRequestSchema,
    responses: {
        200: { description: 'Answered: the guild\'s night', body: GuildNightBoardSchema },
        400: { description: 'Not a valid body', body: PmdErrorResponse },
        ...signedIn,
        404: { description: `\`${E.notInGuild}\``, body: PmdErrorResponse },
        409: { description: `\`${E.nightChanged}\``, body: PmdErrorResponse },
        ...guildsThrottled('guilds-write'),
    },
});

export const pmdReportGuildNightPart = defineRoute({
    operationId: 'pmdReportGuildNightPart',
    method: 'post',
    path: '/pmd/guilds/mine/night/part',
    tags: ['PmdGuilds'],
    security: session,
    summary: 'Report whom the caller met on guild night, or what they finished',
    description: doc`
        Two members of one guild who met, and both finished the same activity
        on the same night, are each paid ${GUILD_NIGHT_REWARD.poke} Poké, once
        a week for each account, whichever guild it is in. Any activity
        counts, not only the one the guild picked. The report that completes
        the pair pays both; each then collects theirs
        (\`pmdCollectGuildNightReward\`).

        \`passes\` are card tokens the world relay minted for the caller, each
        naming a guildmate who was in the same room. A pass that is not valid,
        or names nobody in the caller's guild, is left out and nothing in the
        answer says so. A raid run the two shared counts as having met.
        Sending a report again changes nothing.

        A night counts from ${GUILD_NIGHT_REWARD.opensBeforeMinutes} minutes
        before \`startsAt\` until ${GUILD_NIGHT_REWARD.closesAfterMinutes}
        minutes after its ${GUILD_NIGHT.hours} hours are over, by the server's
        clock. When the night is changed or stopped while it is on, whoever
        has reported a part in it can still finish it, and a guildmate can
        still join them.

        Refused, with the code as the \`message\`: 404 \`${E.notInGuild}\`;
        409 \`${E.nightNotOn}\` (\`startsAt\` is no such night, it is outside
        those hours, or the reward is off) or \`${E.joinedTooLate}\` (the
        caller joined after the night started).
    `,
    body: GuildNightPartRequestSchema,
    responses: {
        200: { description: 'Noted: the caller\'s own standing with the reward', body: GuildNightRewardSchema },
        400: { description: 'Not a valid body, or one with neither a pass nor an activity', body: PmdErrorResponse },
        ...signedIn,
        404: { description: `\`${E.notInGuild}\``, body: PmdErrorResponse },
        409: { description: `\`${E.nightNotOn}\` or \`${E.joinedTooLate}\``, body: PmdErrorResponse },
        ...guildsThrottled('guilds-night-part'),
    },
});

export const pmdCollectGuildNightReward = defineRoute({
    operationId: 'pmdCollectGuildNightReward',
    method: 'post',
    path: '/pmd/guilds/night-reward/{id}/collect',
    tags: ['PmdGuilds'],
    security: session,
    summary: 'Collect a guild night reward the caller earned',
    description: doc`
        Hands the reward to one save. The first \`collectKey\` takes it, and
        the same key sent again gets the same answer; any other key is
        answered \`collectedHere: false\` and must add nothing. The Poké goes
        into the save, which the client writes; the Post Vault does not
        change. It needs no guild: a reward stays earned after leaving.

        Refused 404 \`${E.rewardGone}\`, the code as the \`message\`, when
        there is no such reward or it is not the caller's.
    `,
    params: rewardIdParams,
    body: CollectGuildNightRewardRequestSchema,
    responses: {
        200: { description: 'Collected, by this key or by an earlier one', body: CollectGuildNightRewardResponseSchema },
        400: { description: '`id` is not a positive integer, or not a valid body', body: PmdErrorResponse },
        ...signedIn,
        404: { description: `\`${E.rewardGone}\``, body: PmdErrorResponse },
        ...guildsThrottled('guilds-write'),
    },
});

export const pmdSetGuildMark = defineRoute({
    operationId: 'pmdSetGuildMark',
    method: 'put',
    path: '/pmd/guilds/mine/mark',
    tags: ['PmdGuilds'],
    security: session,
    summary: 'Show or hide the caller\'s own guild mark',
    description: doc`
        Any member, for their own mark only: whether other players see the
        guild's tag and emblem on the member's player card and by their name
        in town. A new member's mark is shown. Hidden, both read as for a
        player in no guild; the guild's own roster does not change. In town it
        takes effect with the member's next world ticket.

        Refused 404 \`${E.notInGuild}\`, the code as the \`message\`.
    `,
    body: SetGuildMarkRequestSchema,
    responses: {
        204: { description: 'Saved: `markShown` is `shown`' },
        400: { description: 'Not a valid body', body: PmdErrorResponse },
        ...signedIn,
        404: { description: `\`${E.notInGuild}\``, body: PmdErrorResponse },
        ...guildsThrottled('guilds-write'),
    },
});

// ── admin ───────────────────────────────────────────────────────────────────

export const pmdAdminResetGuildName = defineRoute({
    operationId: 'pmdAdminResetGuildName',
    method: 'post',
    path: '/pmd/admin/guilds/{id}/reset-name',
    tags: ['PmdGuilds'],
    security: session,
    summary: 'Admin: reset a guild\'s name',
    description: doc`
        Needs \`admin:access\`. Replaces the guild's name with
        \`guildPlaceholderName(id)\` and clears the rename wait, so its leader
        may choose a new one at once. For a name that got past the filter or
        a report (reason \`guild\`). Refused 404 \`${E.guildGone}\`.
    `,
    params: guildIdParams,
    responses: {
        200: { description: 'Reset: the guild\'s card', body: GuildCardSchema },
        400: { description: '`id` is not a positive integer', body: PmdErrorResponse },
        ...signedIn,
        ...adminOnly,
        404: { description: `\`${E.guildGone}\``, body: PmdErrorResponse },
    },
});

export const pmdAdminResetGuildTag = defineRoute({
    operationId: 'pmdAdminResetGuildTag',
    method: 'post',
    path: '/pmd/admin/guilds/{id}/reset-tag',
    tags: ['PmdGuilds'],
    security: session,
    summary: 'Admin: reset a guild\'s tag',
    description: doc`
        Needs \`admin:access\`. Replaces the guild's tag with
        \`${GUILD_PLACEHOLDER_TAG}\` (\`GUILD_PLACEHOLDER_TAG\`) and leaves its
        name and emblem alone; its leader may choose a new tag at once. For a
        report (reason \`guild\`). Refused 404 \`${E.guildGone}\`.
    `,
    params: guildIdParams,
    responses: {
        200: { description: 'Reset: the guild\'s card', body: GuildCardSchema },
        400: { description: '`id` is not a positive integer', body: PmdErrorResponse },
        ...signedIn,
        ...adminOnly,
        404: { description: `\`${E.guildGone}\``, body: PmdErrorResponse },
    },
});

export const pmdAdminDisbandGuild = defineRoute({
    operationId: 'pmdAdminDisbandGuild',
    method: 'delete',
    path: '/pmd/admin/guilds/{id}',
    tags: ['PmdGuilds'],
    security: session,
    summary: 'Admin: disband a guild',
    description: doc`
        Needs \`admin:access\`. Removes the guild from the roll with every
        membership, invite and application; its members wait no rejoin time.
        Refused 404 \`${E.guildGone}\`.
    `,
    params: guildIdParams,
    responses: {
        204: { description: 'Disbanded' },
        400: { description: '`id` is not a positive integer', body: PmdErrorResponse },
        ...signedIn,
        ...adminOnly,
        404: { description: `\`${E.guildGone}\``, body: PmdErrorResponse },
    },
});

/** The player-facing guild routes. */
export const pmdGuildPlayerRoutes = [
    pmdListGuilds,
    pmdFoundGuild,
    pmdGetMyGuild,
    pmdListGuildHomes,
    pmdGetGuildBook,
    pmdGetGuild,
    pmdInviteToGuild,
    pmdApplyToGuild,
    pmdAcceptGuildRequest,
    pmdDeclineGuildRequest,
    pmdLeaveGuild,
    pmdRemoveGuildMember,
    pmdPromoteGuildMember,
    pmdDemoteGuildMember,
    pmdRenameGuild,
    pmdUpdateGuildSettings,
    pmdSetGuildNight,
    pmdStopGuildNight,
    pmdAnswerGuildNight,
    pmdReportGuildNightPart,
    pmdCollectGuildNightReward,
    pmdSetGuildMark,
] as const;

/** The admin guild routes (`admin:access`). */
export const pmdGuildAdminRoutes = [pmdAdminResetGuildName, pmdAdminResetGuildTag, pmdAdminDisbandGuild] as const;

export const pmdGuildsRoutes = [...pmdGuildPlayerRoutes, ...pmdGuildAdminRoutes] as const;
