import { z } from 'zod';
import { gameWeekKey } from './game-day';
import { HomeDirectoryEntrySchema, HomeVisibilitySchema, PlayerBadgeIdSchema, PlayerCardSchema } from './home';
import {
    GUILD_TAG_LIMITS,
    GuildEmblemSchema,
    GuildIdSchema,
    GuildTagSchema,
    passesChatFilter,
} from './guild-mark';
import { pageOf } from './paging';
import { RaidWeekKeySchema, RaidWeekSchema } from './raid-gen';
import { WorldCardTokenSchema } from './world';

/**
 * Player guilds, phase 1: the Guild Roll (pmd-online doc 87 §6).
 *
 * There is no separate guild hall (owner, 2026-12-09): the Lampkeepers' hall
 * is where every player guild is registered, and its roll lists them. A guild
 * is a name, a tag, an emblem and a roster. api-time holds it (`/pmd/guilds/*`,
 * `http/pmd-guilds/routes.ts`) and nothing else does: there is no shared
 * storage and no guild bank. The Guild channel (doc 102) is the town relay's
 * (`world.ts`), and nothing said in it is kept. A guild's card shows only facts the
 * server already holds: its roster, how many members hold each badge, the
 * board rescues its members were paid for, the raid claims they made and the
 * pennants of its finished weeks (`GUILD_LAMPS`).
 *
 * `z.object` strips unknown keys, as in `world.ts`: a newer server adding a
 * field must not break an older client.
 */

// The emblem, the tag and the id live in `guild-mark.ts`, which the player
// card and the world wire read too; import them from here.
export {
    GUILD_EMBLEM_COLORS,
    GUILD_EMBLEM_SHAPES,
    GUILD_EMBLEM_SYMBOLS,
    GuildEmblemColorSchema,
    GuildEmblemSchema,
    GuildEmblemShapeSchema,
    GuildEmblemSymbolSchema,
    GuildIdSchema,
    GuildTagSchema,
} from './guild-mark';
export type { GuildEmblem, GuildEmblemColor, GuildEmblemShape, GuildEmblemSymbol } from './guild-mark';

/** Bounds on a guild, enforced by api-time. */
export const GUILD_LIMITS = {
    /** A name's length, in UTF-16 code units (`GuildNameSchema`). */
    nameMinChars: 3,
    nameMaxChars: 24,
    /** A tag's length: letters or digits only (`GuildTagSchema`). */
    tagMinChars: GUILD_TAG_LIMITS.minChars,
    tagMaxChars: GUILD_TAG_LIMITS.maxChars,
    /** Members, the leader and officers included (409 `guild-full` past it). */
    maxMembers: 30,
    /** Officers, the leader not counted (409 `officer-limit` past it). */
    maxOfficers: 4,
    /** Guilds one account may belong to (409 `already-in-guild`). */
    guildsPerAccount: 1,
    /** Invites and applications one player may have pending at once (409 `request-limit`). */
    maxPendingPerPlayer: 5,
    /** Invites and applications one guild may have pending at once (409 `request-limit`). */
    maxPendingPerGuild: 30,
} as const;

/** The waits and ages behind the guild rules, enforced by api-time. */
export const GUILD_TIMERS = {
    /** Hours a player who left or was removed waits before joining or founding another (409 `rejoin-wait`). */
    rejoinWaitHours: 24,
    /** Days between two renames of one guild: one a week (409 `rename-cooldown`). */
    renameCooldownDays: 7,
    /**
     * Days a leader may be absent (no session) before api-time hands the guild
     * on: to the officer longest in the role, else to the member longest in
     * the guild. The old leader stays, as an officer when a seat is free,
     * else as a member.
     */
    absentLeaderHandoverDays: 30,
    /** Days an account must exist before it may found a guild (403 `account-too-young`). */
    foundMinAccountAgeDays: 7,
    /**
     * Days an account counts as young on the roll: a young account sees the
     * guilds open to new players first (`GuildSummarySchema.openToNewPlayers`).
     */
    youngAccountDays: 14,
} as const;

/**
 * What a member's last online time can say (`MyGuildMemberSchema.lastOnlineAt`).
 */
export const GUILD_LAST_ONLINE = {
    /**
     * Minutes the time is rounded down to: a whole UTC hour. A game being
     * played reports to the server only on its first request at least 30
     * minutes after the last report, so a finer time would claim more than
     * the server knows.
     */
    stepMinutes: 60,
    /** Days the server keeps the time for; a member not seen for longer has none. */
    keptDays: 90,
} as const;

/**
 * The save setting that is a player's Guild channel switch (doc 102 §4, idea
 * 3), `profile.settings.guildChat`: `true` is on, anything else (absent, as in
 * every save before it) is off. The client writes it, sends it to the relay as
 * the `friends` frame's `guild`, and api-time reads it off the stored save for
 * `MyGuildMemberSchema.playedThisWeek`.
 */
export const GUILD_CHAT_SETTING = 'guildChat';

/**
 * The week's lamps (pmd-online doc 102 §4, idea 2). A guild's row of lamps
 * goes up when the raid's week starts (`gameWeekKey`: Monday 02:00 New York
 * time) and its size stays as it was then: half the members active in the
 * last `activeDays` days, rounded down, from `minSize` to `maxSize`. A guild
 * with fewer than `minMembers` members then has no row.
 */
export const GUILD_LAMPS = {
    minSize: 2,
    maxSize: 5,
    activeDays: 14,
    minMembers: 2,
} as const;

/**
 * What lights a member's one lamp of the week, done while they are a member:
 * a job turned in from the daily board, an SOS from the rescue board answered,
 * or the week's raid prize claimed.
 */
export const GUILD_LAMP_DEEDS = ['board', 'rescue', 'raid'] as const;
export const GuildLampDeedSchema = z.enum(GUILD_LAMP_DEEDS);
export type GuildLampDeed = z.infer<typeof GuildLampDeedSchema>;

/**
 * Guild night (pmd-online doc 102 §4, idea 7): one evening a week and one
 * thing to do, which a guild's leader or an officer picks. It comes round at
 * the same time on the same weekday by New York's clock, as the raid's week
 * does. Doing one of the activities with a guildmate pays both of them, once a
 * week (`GUILD_NIGHT_REWARD`); saying "I'll come" pays nothing.
 */
export const GUILD_NIGHT = {
    /** Hours a night lasts: it is the guild's `next` until they are over, then the following week's is. */
    hours: 3,
    /** A night starts on a multiple of this many minutes, which every time zone's whole hours are. */
    stepMinutes: 15,
    /** Days ahead a newly picked evening may first be: a week, and room for a change of the clocks. */
    maxDaysAhead: 8,
    /** Hours between two changes, stopping included: one a day (409 `night-change-wait`). */
    changeWaitHours: 24,
} as const;

/** What a guild may do on its night. A home visit names no home: the guild's `homes` are open to its members. */
export const GUILD_NIGHT_ACTIVITIES = ['raid', 'cafe', 'fishing', 'colosseum', 'home-visit'] as const;
export const GuildNightActivitySchema = z.enum(GUILD_NIGHT_ACTIVITIES);
export type GuildNightActivity = z.infer<typeof GuildNightActivitySchema>;

/**
 * Guild night's reward (pmd-online doc 107): two members of one guild who met,
 * and both finished the same activity during the night, each get `poke`, once
 * a week per account. Any activity counts, whichever the guild picked. The
 * server decides; the client reads the numbers to know when to report and
 * what to show.
 */
export const GUILD_NIGHT_REWARD = {
    /** Poké for each of the two, into the save; the same for everybody. */
    poke: 10_000,
    /** Minutes before the night starts from which meeting and playing count (`guildNightRewardWindow`). */
    opensBeforeMinutes: 30,
    /** Minutes after the night's `GUILD_NIGHT.hours` until which they still count, to finish what was going on. */
    closesAfterMinutes: 60,
    /** Meeting passes one report may carry (`GuildNightPartRequestSchema.passes`). */
    maxPassesPerReport: 10,
    /** Days the server keeps what it noted of a night that paid nothing. */
    unpaidKeptDays: 30,
    /** How much of each activity is taking part: winning is never needed. */
    needs: {
        /** Raids in which the party reached the boss. */
        raid: 1,
        /** Whole shifts worked together. */
        cafe: 1,
        /** Catches landed, by each of the two. */
        fishing: 10,
        /** Runs finished, by each of the two. */
        colosseum: 1,
        /** Minutes in the same home. */
        'home-visit': 5,
    } satisfies Record<GuildNightActivity, number>,
    /** Whether the reward is on, a `feature_flag` row; off without one. */
    enabledFlagKey: 'pmd.guild_night_reward.enabled',
} as const;

const MS_PER_MINUTE = 60_000;

/** When a night's reward can be earned: from `opensAt` until just before `closesAt`. */
export interface GuildNightRewardWindow {
    readonly opensAt: Date;
    readonly closesAt: Date;
}

/**
 * The window of the night that starts at `startsAt`. Elapsed time, not New
 * York's clock: it is as long on the nights the clocks change.
 */
export function guildNightRewardWindow(startsAt: Date): GuildNightRewardWindow {
    const start = startsAt.getTime();
    return {
        opensAt: new Date(start - GUILD_NIGHT_REWARD.opensBeforeMinutes * MS_PER_MINUTE),
        closesAt: new Date(start + (GUILD_NIGHT.hours * 60 + GUILD_NIGHT_REWARD.closesAfterMinutes) * MS_PER_MINUTE),
    };
}

/**
 * The week a night's reward is for (`gameWeekKey`): the one the night starts
 * in, even when it is earned after the week has turned.
 */
export function guildNightRewardWeek(startsAt: Date): string {
    return gameWeekKey(startsAt);
}

/** The roles in a guild, highest first. One leader; up to `GUILD_LIMITS.maxOfficers` officers. */
export const GUILD_ROLES = ['leader', 'officer', 'member'] as const;
export const GuildRoleSchema = z.enum(GUILD_ROLES);
export type GuildRole = z.infer<typeof GuildRoleSchema>;

/** Letters, digits, spaces and `' - . &`, starting and ending with a letter or digit, no two spaces together. */
const GUILD_NAME_PATTERN = /^[\p{L}\p{N}](?:[\p{L}\p{N}'\-.&]| (?! ))*$/u;

/**
 * Is this a name a guild may take? Its length, its characters (`GuildNameSchema`)
 * and the chat filter (`filterChatText`): a name the filter would change is
 * refused, never stored filtered. Uniqueness is api-time's, by `guildNameKey`.
 */
export function isGuildNameAllowed(name: string): boolean {
    return (
        name.length >= GUILD_LIMITS.nameMinChars &&
        name.length <= GUILD_LIMITS.nameMaxChars &&
        GUILD_NAME_PATTERN.test(name) &&
        /[\p{L}\p{N}]$/u.test(name) &&
        passesChatFilter(name)
    );
}

/**
 * A guild's name: 3–24 characters, as `isGuildNameAllowed` reads it. The
 * client trims what the player typed before sending it; the schema does not,
 * so what is checked is what is stored.
 */
export const GuildNameSchema = z
    .string()
    .min(GUILD_LIMITS.nameMinChars)
    .max(GUILD_LIMITS.nameMaxChars)
    .refine(isGuildNameAllowed, { error: 'not an allowed guild name' });

/**
 * The key two names collide on: names are unique case-folded, so `Lamp Bearers`
 * and `lamp bearers` are one name. NFKC first, so a full-width or ligature
 * spelling folds onto the plain one.
 */
export function guildNameKey(name: string): string {
    return name.normalize('NFKC').toLowerCase();
}

/**
 * The name an admin's reset gives a guild (`pmdAdminResetGuildName`): neutral,
 * unique by its id, and one the leader may rename at once.
 */
export function guildPlaceholderName(guildId: number): string {
    return `Guild ${guildId}`;
}

/**
 * The tag an admin's reset gives a guild (`pmdAdminResetGuildTag`): neutral,
 * and one the leader may change at once. Every reset guild has the same one,
 * as tags are not unique.
 */
export const GUILD_PLACEHOLDER_TAG = 'GLD';

/**
 * One guild on the roll, and what an invite or application names: enough to
 * draw it and decide whether to apply.
 *
 * - `openToNewPlayers`: the leader welcomes players new to the game. A young
 *   account (`GUILD_TIMERS.youngAccountDays`) sees these first on the roll.
 * - `joinWithoutAsking`: applying joins at once while there is room
 *   (`GuildSettingsSchema`, `pmdApplyToGuild`). An older server omits it,
 *   meaning false.
 */
export const GuildSummarySchema = z.object({
    id: GuildIdSchema,
    name: z.string(),
    tag: z.string(),
    emblem: GuildEmblemSchema,
    memberCount: z.number().int().min(1).max(GUILD_LIMITS.maxMembers),
    openToNewPlayers: z.boolean(),
    joinWithoutAsking: z.boolean().optional(),
    foundedAt: z.iso.datetime(),
});
export type GuildSummary = z.infer<typeof GuildSummarySchema>;

/** `GET /pmd/guilds`: a page of the roll. */
export const GuildRollPageSchema = pageOf(GuildSummarySchema);
export type GuildRollPage = z.infer<typeof GuildRollPageSchema>;

/** One member on a guild's card: their player card, role, and when they joined. */
export const GuildMemberSchema = z.object({
    player: PlayerCardSchema,
    role: GuildRoleSchema,
    joinedAt: z.iso.datetime(),
});
export type GuildMember = z.infer<typeof GuildMemberSchema>;

/** How many of a guild's members hold one badge (`PlayerCardSchema.badges`). */
export const GuildBadgeCountSchema = z.object({
    badge: PlayerBadgeIdSchema,
    count: z.number().int().min(1).max(GUILD_LIMITS.maxMembers),
});
export type GuildBadgeCount = z.infer<typeof GuildBadgeCountSchema>;

/**
 * What a guild's card says about it: server facts only, never anything a
 * save claims.
 *
 * - `membersByBadge`: per badge, how many members hold it; a badge no member
 *   holds is absent.
 * - `confirmedRescues`: rescues from the rescue board that a current member
 *   was paid for, whenever each was made (before or after they joined), with
 *   or without the rescued player's thank-you (owner, 2026-12-20, #7037).
 *   Rescue codes never count, and one rescue counts once, for its paid
 *   rescuer. The field keeps its old name, from when only confirmed rescues
 *   counted, for wire compatibility.
 * - `raidClaims`: raid rewards current members claimed while members.
 */
export const GuildStatsSchema = z.object({
    membersByBadge: z.array(GuildBadgeCountSchema),
    confirmedRescues: z.number().int().min(0),
    raidClaims: z.number().int().min(0),
});
export type GuildStats = z.infer<typeof GuildStatsSchema>;

/**
 * A pennant under a guild's banner: the raid boss of a week whose lamps were
 * all lit. A picture, for good; it gives nothing.
 *
 * - `boss`, `dexNo`: that week's raid boss, as `RaidWeekSchema` names it.
 * - `weekKey`: the week it went up, e.g. `2026-W53`.
 */
export const GuildPennantSchema = z.object({
    boss: z.string(),
    dexNo: z.number().int().min(1),
    weekKey: z.string(),
});
export type GuildPennant = z.infer<typeof GuildPennantSchema>;

/**
 * `GET /pmd/guilds/{id}`: a guild's card, its roster leader first, then
 * officers, then members, each oldest first.
 *
 * - `pennants`: one for each raid boss, from the first week of theirs whose
 *   lamps were all lit, oldest first. An older server omits it.
 */
export const GuildCardSchema = GuildSummarySchema.extend({
    members: z.array(GuildMemberSchema).min(1).max(GUILD_LIMITS.maxMembers),
    stats: GuildStatsSchema,
    pennants: z.array(GuildPennantSchema).optional(),
});
export type GuildCard = z.infer<typeof GuildCardSchema>;

/**
 * A member as the guild's own members see them (`GET /pmd/guilds/mine`
 * only): never on a card anyone may open.
 *
 * - `lastOnlineAt`: when the account was last online on any device, rounded
 *   down to `GUILD_LAST_ONLINE.stepMinutes`, so never later than it was. A
 *   member playing now can show a time nearly two hours old. Absent for a
 *   member not seen within `GUILD_LAST_ONLINE.keptDays`; the times begin on
 *   2026-12-01, so before 2027-03-01 absent can mean fewer days than that. An
 *   older server omits it for every member, which says nothing about any of
 *   them.
 * - `playedThisWeek`: they have the Guild channel on (`GUILD_CHAT_SETTING`)
 *   and their stored save moved since the week began (`gameWeekKey`). The word
 *   for a member who is not in the relay's `guildAround`. Only ever `true`,
 *   and only to a caller who has the channel on too, with no block between the
 *   two: absent covers all of those, an older server and a member who has not
 *   played, so it must never be shown as "has not played". The caller's own
 *   row never has it.
 */
export const MyGuildMemberSchema = GuildMemberSchema.extend({
    lastOnlineAt: z.iso.datetime().optional(),
    playedThisWeek: z.literal(true).optional(),
});
export type MyGuildMember = z.infer<typeof MyGuildMemberSchema>;

/** The caller's own guild's card: `GuildCardSchema`, its members as fellow members see them. */
export const MyGuildCardSchema = GuildCardSchema.extend({
    members: z.array(MyGuildMemberSchema).min(1).max(GUILD_LIMITS.maxMembers),
});
export type MyGuildCard = z.infer<typeof MyGuildCardSchema>;

/**
 * Who asked whom: an `invite` is a guild's leader or officer asking a friend
 * of theirs, an `application` a player asking a guild.
 */
export const GUILD_REQUEST_KINDS = ['invite', 'application'] as const;
export const GuildRequestKindSchema = z.enum(GUILD_REQUEST_KINDS);
export type GuildRequestKind = z.infer<typeof GuildRequestKindSchema>;

/**
 * A pending invite or application. `player` is the one invited or applying.
 * An invite is answered by that player; an application by the guild's leader
 * or an officer.
 */
export const GuildRequestSchema = z.object({
    id: z.number().int().min(1),
    kind: GuildRequestKindSchema,
    guild: GuildSummarySchema,
    player: PlayerCardSchema,
    createdAt: z.iso.datetime(),
});
export type GuildRequest = z.infer<typeof GuildRequestSchema>;

/**
 * One lit lamp: what lit it, and the member it carries the name of. `userId`
 * is a member on the guild's card; absent once they are not in the guild,
 * and the lamp stays lit.
 */
export const GuildLampSchema = z.object({
    deed: GuildLampDeedSchema,
    userId: z.number().int().min(1).optional(),
});
export type GuildLamp = z.infer<typeof GuildLampSchema>;

/**
 * This week's row of lamps, for the guild's own members.
 *
 * - `size`: how many lamps the row has, fixed for the week (`GUILD_LAMPS`).
 * - `lit`: the lit ones, in the order they were lit; `size` of them, and the
 *   week's pennant is up.
 * - `mayLight`: whether the caller's next deed (`GUILD_LAMP_DEEDS`) lights
 *   one: false once they lit theirs this week, in this guild or another, or
 *   the row is full.
 */
export const GuildLampRowSchema = z.object({
    weekKey: z.string(),
    size: z.number().int().min(GUILD_LAMPS.minSize).max(GUILD_LAMPS.maxSize),
    lit: z.array(GuildLampSchema).max(GUILD_LAMPS.maxSize),
    mayLight: z.boolean(),
});
export type GuildLampRow = z.infer<typeof GuildLampRowSchema>;

/**
 * One guild night, for the guild's own members.
 *
 * - `startsAt`: when it starts; it lasts `GUILD_NIGHT.hours`.
 * - `coming`: the members who said "I'll come" to this one, by `userId`, so
 *   the order says nothing. Each is a member on the guild's card. The next
 *   week's night starts with nobody, and nothing tells who did not answer.
 */
export const GuildNightSchema = z.object({
    startsAt: z.iso.datetime(),
    activity: GuildNightActivitySchema,
    coming: z.array(z.number().int().min(1)).max(GUILD_LIMITS.maxMembers),
});
export type GuildNight = z.infer<typeof GuildNightSchema>;

/**
 * The guild's night as every member reads it, and as each night route
 * answers.
 *
 * - `next`: the night that is on, else the next one; null when the guild has
 *   picked none or stopped it.
 * - `changeAvailableAt`: when the evening or the activity may next be
 *   changed; null when it may be now.
 */
export const GuildNightBoardSchema = z.object({
    next: GuildNightSchema.nullable(),
    changeAvailableAt: z.iso.datetime().nullable(),
});
export type GuildNightBoard = z.infer<typeof GuildNightBoardSchema>;

/**
 * Where the caller stands with a week's reward: `open`, still to be earned;
 * `waiting`, they finished an activity and no guildmate they met has finished
 * it yet; `earned`, they have that week's, in this guild or another.
 */
export const GUILD_NIGHT_REWARD_STATES = ['open', 'waiting', 'earned'] as const;
export const GuildNightRewardStateSchema = z.enum(GUILD_NIGHT_REWARD_STATES);
export type GuildNightRewardState = z.infer<typeof GuildNightRewardStateSchema>;

/**
 * Guild night's reward as the caller alone reads it: nothing here says who
 * else took part, or who did not.
 *
 * - `poke`: what the reward gives (`GUILD_NIGHT_REWARD.poke`).
 * - `state`: for the week of the night whose window is open
 *   (`guildNightRewardWeek`), else for the week it is now. `waiting` only
 *   while the window is open.
 * - `ready`: an earned reward not collected yet, the oldest when there are
 *   several, with the `id` and the amount `pmdCollectGuildNightReward` hands
 *   over; null when there is none. It may be an earlier week's, so it says
 *   nothing about `state`.
 */
export const GuildNightRewardSchema = z.object({
    poke: z.number().int().min(1),
    state: GuildNightRewardStateSchema,
    ready: z.object({
        id: z.number().int().min(1),
        poke: z.number().int().min(1),
    }).nullable(),
});
export type GuildNightReward = z.infer<typeof GuildNightRewardSchema>;

/**
 * The caller's place in their guild.
 *
 * - `renameAvailableAt`: when the guild may next be renamed; null when it may
 *   be now.
 * - `applications`: the applications pending to the guild, for its leader and
 *   officers to answer; always empty for a member.
 * - `lamps`: this week's row of lamps; null when the guild has none this week
 *   (fewer than `GUILD_LAMPS.minMembers` members when the week started,
 *   founded since included). An older server omits it.
 * - `night`: the guild's night. An older server omits it.
 * - `markShown`: whether other players see the caller's guild on their player
 *   card and by their name in town (`pmdSetGuildMark`); true until the member
 *   turns it off. An older server omits it, and then there is no switch.
 */
export const GuildMembershipSchema = z.object({
    guild: MyGuildCardSchema,
    role: GuildRoleSchema,
    joinedAt: z.iso.datetime(),
    renameAvailableAt: z.iso.datetime().nullable(),
    applications: z.array(GuildRequestSchema).max(GUILD_LIMITS.maxPendingPerGuild),
    lamps: GuildLampRowSchema.nullable().optional(),
    night: GuildNightBoardSchema.optional(),
    markShown: z.boolean().optional(),
});
export type GuildMembership = z.infer<typeof GuildMembershipSchema>;

/**
 * `GET /pmd/guilds/mine`: the caller's guild, if any, and what is pending
 * for them.
 *
 * - `membership`: null when they belong to none.
 * - `invites`: invites pending to them, oldest first.
 * - `applications`: their own applications pending, oldest first.
 * - `rejoinAvailableAt`: when they may join or found a guild again after
 *   leaving or being removed (`GUILD_TIMERS.rejoinWaitHours`); null when
 *   they may now.
 * - `nightReward`: guild night's reward. Beside `membership`, not in it: a
 *   reward that was earned can still be collected after leaving the guild. An
 *   older server omits it, and so does one with the reward off
 *   (`GUILD_NIGHT_REWARD.enabledFlagKey`); then nothing is shown about one.
 */
export const MyGuildResponseSchema = z.object({
    membership: GuildMembershipSchema.nullable(),
    invites: z.array(GuildRequestSchema).max(GUILD_LIMITS.maxPendingPerPlayer),
    applications: z.array(GuildRequestSchema).max(GUILD_LIMITS.maxPendingPerPlayer),
    rejoinAvailableAt: z.iso.datetime().nullable(),
    nightReward: GuildNightRewardSchema.optional(),
});
export type MyGuildResponse = z.infer<typeof MyGuildResponseSchema>;

/**
 * One open home in the caller's guild: its row of the home directory, and
 * whether everyone may visit or only its owner's friends. A private home has
 * no row, so `private` is not a value here.
 */
export const GuildHomeSchema = HomeDirectoryEntrySchema.extend({
    visibility: HomeVisibilitySchema.exclude(['private']),
});
export type GuildHome = z.infer<typeof GuildHomeSchema>;

/**
 * `GET /pmd/guilds/mine/homes`: the homes of the guild's current members that
 * `pmdVisitHome` would open for the caller, newest-updated first: every
 * `public` one, a `friends` one whose owner is the caller's friend, and the
 * caller's own unless it is private.
 */
export const GuildHomesResponseSchema = z.object({
    homes: z.array(GuildHomeSchema).max(GUILD_LIMITS.maxMembers),
});
export type GuildHomesResponse = z.infer<typeof GuildHomesResponseSchema>;

/** `GET /pmd/guilds/mine/book`: which week's page; absent for the week it is now. */
export const GuildBookQuerySchema = z.object({
    week: RaidWeekKeySchema.optional().meta({ description: 'The page\'s week, e.g. `2026-W52`; the week it is now when absent.' }),
});
export type GuildBookQuery = z.infer<typeof GuildBookQuerySchema>;

/** What a member did, by the game day (`gameDayKey`, e.g. `2026-12-22`), never a finer time. */
const GuildBookDeedSchema = z.object({
    day: z.iso.date(),
    userId: z.number().int().min(1),
});

/**
 * `GET /pmd/guilds/mine/book`: one week of the guild's book (pmd-online doc
 * 102 §4, idea 8), for its own members. It says what was done and never what
 * was not: a week without a raid clear or a full row of lamps has null
 * there, whatever the reason.
 *
 * Every `userId` is a member on the guild's card. A page is worked out when
 * it is read, so a member who leaves takes their lines with them. Lines run
 * by day, then by `userId`: within a day the order says nothing.
 *
 * - `weekKey`: the page's week, e.g. `2026-W52`.
 * - `firstWeekKey`, `thisWeekKey`: the week the guild was founded and the
 *   week it is now, the book's first and last pages; `addRaidWeeks` turns to
 *   the ones between. A week outside them has an empty page.
 * - `joined`: who joined, the founder included.
 * - `rescues`: the SOSes a member answered that day, counted as
 *   `GuildStatsSchema.confirmedRescues` counts them, but only while a member.
 * - `raid`: the week's boss (`RaidWeekSchema`) and who claimed its prize
 *   while a member; null when nobody has.
 * - `lamps`: the week's row of `size` lamps, once all are lit: the day the
 *   last one was, and the boss its pennant names.
 */
export const GuildBookPageSchema = z.object({
    weekKey: z.string(),
    firstWeekKey: z.string(),
    thisWeekKey: z.string(),
    joined: z.array(GuildBookDeedSchema).max(GUILD_LIMITS.maxMembers),
    rescues: z.array(GuildBookDeedSchema.extend({ count: z.number().int().min(1) })).max(7 * GUILD_LIMITS.maxMembers),
    raid: RaidWeekSchema.pick({ boss: true, dexNo: true })
        .extend({ cleared: z.array(GuildBookDeedSchema).min(1).max(GUILD_LIMITS.maxMembers) })
        .nullable(),
    lamps: RaidWeekSchema.pick({ boss: true, dexNo: true })
        .extend({
            day: z.iso.date(),
            size: z.number().int().min(GUILD_LAMPS.minSize).max(GUILD_LAMPS.maxSize),
        })
        .nullable(),
});
export type GuildBookPage = z.infer<typeof GuildBookPageSchema>;

/** `POST /pmd/guilds`: found a guild; the caller is its leader and only member. */
export const FoundGuildRequestSchema = z.object({
    name: GuildNameSchema,
    tag: GuildTagSchema,
    emblem: GuildEmblemSchema,
    openToNewPlayers: z.boolean(),
});
export type FoundGuildRequest = z.infer<typeof FoundGuildRequestSchema>;

/** `POST /pmd/guilds/mine/invites`: invite a friend (a mutual friend, `friends.ts`), by account id. */
export const GuildInviteRequestSchema = z.object({
    userId: z.number().int().min(1).max(2_147_483_647),
});
export type GuildInviteRequest = z.infer<typeof GuildInviteRequestSchema>;

/**
 * `POST /pmd/guilds/requests/{id}/decline`. `dontAskAgain`: no more of this
 * kind between the two. A declined invite with it set stops that guild
 * inviting the player; a declined application stops the player applying to
 * that guild. Either is refused 409 `declined-for-good` after.
 */
export const GuildDeclineRequestSchema = z.object({
    dontAskAgain: z.boolean().default(false),
});
export type GuildDeclineRequest = z.infer<typeof GuildDeclineRequestSchema>;

/** `PUT /pmd/guilds/mine/name`: rename the caller's guild (its leader, once a week). */
export const RenameGuildRequestSchema = z.object({
    name: GuildNameSchema,
});
export type RenameGuildRequest = z.infer<typeof RenameGuildRequestSchema>;

/**
 * What a guild's leader may change after founding, apart from its name
 * (`RenameGuildRequestSchema`, which has a wait of its own). A new setting is
 * a field here.
 *
 * - `joinWithoutAsking`: anyone who applies joins at once while there is room,
 *   except a player the guild declined or removed, whose application waits for
 *   an answer (pmd-online doc 87 §6.5). Not asked when founding: a new guild
 *   starts with it off.
 */
export const GuildSettingsSchema = z.object({
    tag: GuildTagSchema,
    emblem: GuildEmblemSchema,
    openToNewPlayers: z.boolean(),
    joinWithoutAsking: z.boolean(),
});
export type GuildSettings = z.infer<typeof GuildSettingsSchema>;

/**
 * `PATCH /pmd/guilds/mine/settings`: change the caller's guild (its leader
 * only). A setting left out stays as it is, so a client that does not know a
 * newer setting never changes it; the emblem is sent whole. At least one
 * setting this server knows must be named.
 */
export const UpdateGuildSettingsRequestSchema = GuildSettingsSchema.partial().refine(
    settings => Object.values<unknown>(settings).some(value => value !== undefined),
    { error: 'name at least one setting to change' },
);
export type UpdateGuildSettingsRequest = z.infer<typeof UpdateGuildSettingsRequestSchema>;

/**
 * `PUT /pmd/guilds/mine/night`: the guild's evening and what to do on it (its
 * leader or an officer).
 *
 * `startsAt` is the first night, as an instant: the client turns "Friday at
 * 20:00" in the player's own zone into the next such moment, and each
 * following week's night is worked out from it.
 */
export const SetGuildNightRequestSchema = z.object({
    startsAt: z.iso.datetime().refine(at => Date.parse(at) % (GUILD_NIGHT.stepMinutes * 60_000) === 0, {
        error: `not on a multiple of ${GUILD_NIGHT.stepMinutes} minutes`,
    }),
    activity: GuildNightActivitySchema,
});
export type SetGuildNightRequest = z.infer<typeof SetGuildNightRequestSchema>;

/**
 * `PUT /pmd/guilds/mine/night/coming`: the caller's "I'll come" to one night,
 * or taking it back. `startsAt` is the night they were shown
 * (`GuildNightSchema.startsAt`), so nobody says yes to an evening they have
 * not seen (409 `night-changed`).
 */
export const GuildNightComingRequestSchema = z.object({
    startsAt: z.iso.datetime(),
    coming: z.boolean(),
});
export type GuildNightComingRequest = z.infer<typeof GuildNightComingRequestSchema>;

/**
 * `POST /pmd/guilds/mine/night/part`: what the caller did on a guild night.
 * At least one of `passes` and `activity`; sending the same again changes
 * nothing.
 *
 * - `startsAt`: the night it was done on (`GuildNightSchema.startsAt`).
 * - `passes`: "we met", the card tokens the relay gave the caller for
 *   guildmates in the same room (`WorldCardTokenClaimsSchema`). Each lasts
 *   `WORLD_CARD_TOKEN_TTL_S`, so it is sent at once, and counts for both
 *   players.
 * - `activity`: "I finished it", as `GUILD_NIGHT_REWARD.needs` counts it.
 */
export const GuildNightPartRequestSchema = z.object({
    startsAt: z.iso.datetime(),
    passes: z.array(WorldCardTokenSchema).min(1).max(GUILD_NIGHT_REWARD.maxPassesPerReport).optional(),
    activity: GuildNightActivitySchema.optional(),
}).refine(part => part.passes !== undefined || part.activity !== undefined, {
    error: 'name a pass, an activity or both',
});
export type GuildNightPartRequest = z.infer<typeof GuildNightPartRequestSchema>;

/**
 * `POST /pmd/guilds/night-reward/{id}/collect`. `collectKey` is a uuid the
 * client makes and stores in the save before it first asks, and sends again
 * on every retry: the first one the server sees is kept with the reward.
 */
export const CollectGuildNightRewardRequestSchema = z.object({
    collectKey: z.uuid(),
});
export type CollectGuildNightRewardRequest = z.infer<typeof CollectGuildNightRewardRequestSchema>;

/**
 * The reward handed over.
 *
 * - `collectedHere`: whether this request's `collectKey` is the one that took
 *   it, a retry of it included. The client adds the Poké only when it is
 *   true, and once per reward; false means another save took it.
 * - `poke`: the amount.
 */
export const CollectGuildNightRewardResponseSchema = z.object({
    collectedHere: z.boolean(),
    poke: z.number().int().min(1),
});
export type CollectGuildNightRewardResponse = z.infer<typeof CollectGuildNightRewardResponseSchema>;

/** `PUT /pmd/guilds/mine/mark`: show or hide the caller's own guild mark (`GuildMembershipSchema.markShown`). */
export const SetGuildMarkRequestSchema = z.object({
    shown: z.boolean(),
});
export type SetGuildMarkRequest = z.infer<typeof SetGuildMarkRequestSchema>;

/** The refusals a guild route gets, each the error's `message`. */
export const GUILD_ERROR_CODES = {
    /** 404: no such guild, or it was disbanded. */
    guildGone: 'guild-gone',
    /** 404: the account named is not live, or is not in the caller's guild. */
    playerGone: 'player-gone',
    /** 404: no such invite or application, or it is no longer pending. */
    requestGone: 'request-gone',
    /** 404: the caller belongs to no guild. */
    notInGuild: 'not-in-guild',
    /** 404: no such guild night reward, or it is not the caller's. */
    rewardGone: 'reward-gone',
    /** 400: the name is not allowed (`isGuildNameAllowed`): its length, its characters or the chat filter. */
    nameNotAllowed: 'name-not-allowed',
    /** 400: the tag is not 2–4 letters or digits, or the chat filter would change it. */
    tagNotAllowed: 'tag-not-allowed',
    /** 400: a guild's new evening is not in the next `GUILD_NIGHT.maxDaysAhead` days. */
    nightOutOfRange: 'night-out-of-range',
    /** 400: the request names the caller (inviting, removing, promoting or demoting themselves). */
    selfTarget: 'self-target',
    /** 403: the account is younger than `GUILD_TIMERS.foundMinAccountAgeDays`. */
    accountTooYoung: 'account-too-young',
    /** 403: the caller's role may not do this (an officer acts only on members; promote, demote, rename and the settings are the leader's; guild night the leader's and the officers'). */
    notPermitted: 'not-permitted',
    /** 403: the invited player is not the inviter's mutual friend. */
    notFriends: 'not-friends',
    /** 403: the caller may not answer this request (an invite not to them, an application not to their guild). */
    notRequestRecipient: 'not-request-recipient',
    /** 409: the caller (or the player joining) already belongs to a guild. */
    alreadyInGuild: 'already-in-guild',
    /** 409: another guild has this name, case-folded (`guildNameKey`). */
    nameTaken: 'name-taken',
    /** 409: the guild has `GUILD_LIMITS.maxMembers` members. */
    guildFull: 'guild-full',
    /** 409: the guild has `GUILD_LIMITS.maxOfficers` officers. */
    officerLimit: 'officer-limit',
    /** 409: an invite or application between the two is already pending. */
    requestPending: 'request-pending',
    /** 409: the player or the guild has `maxPendingPerPlayer` or `maxPendingPerGuild` requests pending. */
    requestLimit: 'request-limit',
    /** 409: the other side declined with `dontAskAgain`. */
    declinedForGood: 'declined-for-good',
    /** 409: the player left or was removed less than `GUILD_TIMERS.rejoinWaitHours` ago. */
    rejoinWait: 'rejoin-wait',
    /** 409: the guild was renamed less than `GUILD_TIMERS.renameCooldownDays` ago. */
    renameCooldown: 'rename-cooldown',
    /** 409: the guild's night was changed less than `GUILD_NIGHT.changeWaitHours` ago. */
    nightChangeWait: 'night-change-wait',
    /** 409: `startsAt` is not the guild's `next` night any more: read it again. */
    nightChanged: 'night-changed',
    /** 409: `startsAt` is no night whose reward the caller can earn now (`guildNightRewardWindow`). */
    nightNotOn: 'night-not-on',
    /** 409: the caller joined the guild after the night started: the next one counts. */
    joinedTooLate: 'joined-too-late',
    /** 409: the leader leaves while others remain: promote an officer to leader first. */
    leaderMustHandOver: 'leader-must-hand-over',
    /** 409: promoting a leader, or demoting a member: no higher or lower role. */
    roleUnchanged: 'role-unchanged',
    /** 429: over the guild routes' rate limit. */
    rateLimited: 'rate-limited',
} as const;
export type GuildErrorCode = (typeof GUILD_ERROR_CODES)[keyof typeof GUILD_ERROR_CODES];
