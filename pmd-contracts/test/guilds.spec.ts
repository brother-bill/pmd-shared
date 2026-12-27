import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import {
    CollectGuildNightRewardRequestSchema,
    CollectGuildNightRewardResponseSchema,
    FoundGuildRequestSchema,
    GUILD_CHAT_SETTING,
    GUILD_EMBLEM_COLORS,
    GUILD_EMBLEM_SHAPES,
    GUILD_EMBLEM_SYMBOLS,
    GUILD_ERROR_CODES,
    GUILD_LAMPS,
    GUILD_LAMP_DEEDS,
    GUILD_LAST_ONLINE,
    GUILD_LIMITS,
    GUILD_NIGHT,
    GUILD_NIGHT_ACTIVITIES,
    GUILD_NIGHT_REWARD,
    GUILD_NIGHT_REWARD_STATES,
    GUILD_PLACEHOLDER_TAG,
    GUILD_ROLES,
    GUILD_TIMERS,
    GuildBookPageSchema,
    GuildBookQuerySchema,
    GuildCardSchema,
    GuildDeclineRequestSchema,
    GuildEmblemSchema,
    GuildHomesResponseSchema,
    GuildNameSchema,
    GuildNightBoardSchema,
    GuildNightComingRequestSchema,
    GuildNightPartRequestSchema,
    GuildRollPageSchema,
    GuildSummarySchema,
    GuildTagSchema,
    MyGuildResponseSchema,
    PmdErrorResponse,
    SetGuildNightRequestSchema,
    UpdateGuildSettingsRequestSchema,
    gameWeekKey,
    guildNameKey,
    guildNightRewardWeek,
    guildNightRewardWindow,
    guildPlaceholderName,
    isGuildNameAllowed,
    pmdGuilds,
    pmdRoutes,
} from '../src';

/** Player guilds, phase 1: the Guild Roll (doc 87 §6). */

const card = {
    userId: 1, teamName: 'Lampkeepers', alias: 'Brave Charizard #4821',
    aliasAvatar: 'charizard', leaderSpecies: null, rankTier: 1,
};
const emblem = { shape: 'shield', symbol: 'beacon', primary: 'gold', secondary: 'navy' } as const;
const summary = {
    id: 3, name: 'Lamp Bearers', tag: 'LAMP', emblem, memberCount: 1,
    openToNewPlayers: true, foundedAt: '2026-12-09T12:00:00.000Z',
};
const guild = {
    ...summary,
    members: [{ player: card, role: 'leader', joinedAt: summary.foundedAt }],
    stats: { membersByBadge: [{ badge: 'helper', count: 1 }], confirmedRescues: 4, raidClaims: 2 },
};

async function runTests(): Promise<void> {
    await describe('the guild rules', async () => {
        await it('hold the caps and timers the brief sets', () => {
            assert.equal(GUILD_LIMITS.maxMembers, 30);
            assert.equal(GUILD_LIMITS.maxOfficers, 4);
            assert.equal(GUILD_LIMITS.guildsPerAccount, 1);
            assert.equal(GUILD_TIMERS.rejoinWaitHours, 24);
            assert.equal(GUILD_TIMERS.renameCooldownDays, 7);
            assert.equal(GUILD_TIMERS.absentLeaderHandoverDays, 30);
            assert.equal(GUILD_TIMERS.foundMinAccountAgeDays, 7);
            assert.deepEqual(GUILD_ROLES, ['leader', 'officer', 'member']);
        });

        await it('build an emblem from 8 shapes, 12 symbols and two palette colors, never an image', () => {
            assert.equal(GUILD_EMBLEM_SHAPES.length, 8);
            assert.equal(GUILD_EMBLEM_SYMBOLS.length, 12);
            assert.equal(new Set(GUILD_EMBLEM_SHAPES).size, 8);
            assert.equal(new Set(GUILD_EMBLEM_SYMBOLS).size, 12);
            assert.equal(new Set(GUILD_EMBLEM_COLORS).size, GUILD_EMBLEM_COLORS.length);
            assert.deepEqual(GuildEmblemSchema.parse(emblem), emblem);
            assert.deepEqual(GuildEmblemSchema.parse({ ...emblem, secondary: 'gold' }), { ...emblem, secondary: 'gold' });
            assert.equal(GuildEmblemSchema.safeParse({ ...emblem, shape: 'skull' }).success, false);
            assert.equal(GuildEmblemSchema.safeParse({ ...emblem, primary: '#ff0000' }).success, false);
            assert.deepEqual(Object.keys(GuildEmblemSchema.parse({ ...emblem, image: 'data:image/png;base64,' })).sort(),
                ['primary', 'secondary', 'shape', 'symbol']);
        });

        await it('take a name of 3–24 characters that the chat filter leaves alone', () => {
            for (const name of ['Lamp Bearers', 'Abc', 'Team Rocket & Co', "Night's Watch", 'Ñandú 99', 'x'.repeat(24)]) {
                assert.equal(GuildNameSchema.safeParse(name).success, true, name);
            }
            for (const name of ['ab', 'x'.repeat(25), ' Lamp', 'Lamp ', 'Lamp  Bearers', 'Lamp!', '-Lamp', 'Lamp-', 'Lamp\nBearers', 'Shit Lords']) {
                assert.equal(isGuildNameAllowed(name), false, name);
                assert.equal(GuildNameSchema.safeParse(name).success, false, name);
            }
        });

        await it('fold names case-insensitively for uniqueness', () => {
            assert.equal(guildNameKey('Lamp Bearers'), guildNameKey('lamp BEARERS'));
            assert.equal(guildNameKey('Ｌａｍｐ'), guildNameKey('lamp'));
            assert.notEqual(guildNameKey('Lamp Bearers'), guildNameKey('Lamp Bearer'));
        });

        await it('take a tag of 2–4 letters or digits', () => {
            for (const tag of ['LB', 'lamp', 'X9', '2026']) assert.equal(GuildTagSchema.safeParse(tag).success, true, tag);
            for (const tag of ['L', 'LAMPS', 'L B', 'É9', 'L-B', 'FUCK']) assert.equal(GuildTagSchema.safeParse(tag).success, false, tag);
        });

        await it('reset a name to one that is itself allowed', () => {
            assert.equal(isGuildNameAllowed(guildPlaceholderName(1)), true);
            assert.equal(isGuildNameAllowed(guildPlaceholderName(2_147_483_647)), true);
        });

        await it('reset a tag to one that is itself allowed', () => {
            assert.equal(GuildTagSchema.safeParse(GUILD_PLACEHOLDER_TAG).success, true);
        });
    });

    await describe('the guild night reward', async () => {
        const at = (iso: string) => new Date(iso);
        const windowOf = (iso: string) => {
            const { opensAt, closesAt } = guildNightRewardWindow(at(iso));
            return [opensAt.toISOString(), closesAt.toISOString()];
        };

        await it('holds the numbers of doc 107, one for each activity', () => {
            assert.equal(GUILD_NIGHT_REWARD.poke, 10_000);
            assert.equal(GUILD_NIGHT_REWARD.maxPassesPerReport, 10);
            assert.equal(GUILD_NIGHT_REWARD.unpaidKeptDays, 30);
            assert.deepEqual(GUILD_NIGHT_REWARD.needs, { raid: 1, cafe: 1, fishing: 10, colosseum: 1, 'home-visit': 5 });
            assert.deepEqual(Object.keys(GUILD_NIGHT_REWARD.needs), [...GUILD_NIGHT_ACTIVITIES]);
        });

        await it('opens 30 minutes before the night and closes an hour after its three', () => {
            assert.deepEqual(windowOf('2027-01-02T01:00:00.000Z'), ['2027-01-02T00:30:00.000Z', '2027-01-02T05:00:00.000Z']);
        });

        await it('is for the week the night starts in, though it ends in the next', () => {
            // Sunday 2027-01-10, 23:00 in New York: the week turns at 02:00, inside the window.
            const startsAt = at('2027-01-11T04:00:00.000Z');
            assert.equal(guildNightRewardWeek(startsAt), '2027-W01');
            assert.equal(gameWeekKey(guildNightRewardWindow(startsAt).closesAt), '2027-W02');
            // 01:45 on Monday is still the old week's; 02:00 is the new one's, though its window opens in the old.
            assert.equal(guildNightRewardWeek(at('2027-01-11T06:45:00.000Z')), '2027-W01');
            assert.equal(guildNightRewardWeek(at('2027-01-11T07:00:00.000Z')), '2027-W02');
            assert.equal(gameWeekKey(guildNightRewardWindow(at('2027-01-11T07:00:00.000Z')).opensAt), '2027-W01');
        });

        await it('is as long on the nights New York changes its clocks, and turns the week at 02:00 on either side', () => {
            // Spring, Sunday 2027-03-14: 02:00 EST becomes 03:00 EDT. The night starts at 00:00 EST.
            assert.deepEqual(windowOf('2027-03-14T05:00:00.000Z'), ['2027-03-14T04:30:00.000Z', '2027-03-14T09:00:00.000Z']);
            assert.equal(guildNightRewardWeek(at('2027-03-14T05:00:00.000Z')), '2027-W10');
            // The Mondays before and after: 02:00 is 07:00Z, then 06:00Z.
            assert.equal(guildNightRewardWeek(at('2027-03-08T06:45:00.000Z')), '2027-W09');
            assert.equal(guildNightRewardWeek(at('2027-03-08T07:00:00.000Z')), '2027-W10');
            assert.equal(guildNightRewardWeek(at('2027-03-15T05:45:00.000Z')), '2027-W10');
            assert.equal(guildNightRewardWeek(at('2027-03-15T06:00:00.000Z')), '2027-W11');

            // Autumn, Sunday 2027-11-07: 02:00 EDT becomes 01:00 EST. The night starts at 00:00 EDT.
            assert.deepEqual(windowOf('2027-11-07T04:00:00.000Z'), ['2027-11-07T03:30:00.000Z', '2027-11-07T08:00:00.000Z']);
            assert.equal(guildNightRewardWeek(at('2027-11-07T04:00:00.000Z')), '2027-W44');
            // The Mondays before and after: 02:00 is 06:00Z, then 07:00Z.
            assert.equal(guildNightRewardWeek(at('2027-11-01T05:45:00.000Z')), '2027-W43');
            assert.equal(guildNightRewardWeek(at('2027-11-01T06:00:00.000Z')), '2027-W44');
            assert.equal(guildNightRewardWeek(at('2027-11-08T06:45:00.000Z')), '2027-W44');
            assert.equal(guildNightRewardWeek(at('2027-11-08T07:00:00.000Z')), '2027-W45');
        });
    });

    await describe('the guild wire', async () => {
        await it('round-trips a card holding server facts only', () => {
            assert.deepEqual(GuildCardSchema.parse(guild), guild);
            assert.deepEqual(GuildRollPageSchema.parse({ items: [summary], nextCursor: null, hasMore: false }),
                { items: [summary], nextCursor: null, hasMore: false });
            assert.equal(GuildCardSchema.safeParse({ ...guild, members: [] }).success, false);
            assert.equal(GuildCardSchema.safeParse({ ...guild, memberCount: GUILD_LIMITS.maxMembers + 1 }).success, false);
            assert.equal(GuildCardSchema.safeParse({ ...guild, stats: { ...guild.stats, raidClaims: -1 } }).success, false);
            const parsed = GuildCardSchema.parse({ ...guild, stats: { ...guild.stats, storage: ['oran-berry'] } });
            assert.deepEqual(Object.keys(parsed.stats).sort(), ['confirmedRescues', 'membersByBadge', 'raidClaims']);
        });

        await it('says on a summary whether anyone joins without asking, absent from an older server', () => {
            for (const joinWithoutAsking of [true, false]) {
                const row = { ...summary, joinWithoutAsking };
                assert.deepEqual(GuildSummarySchema.parse(row), row);
                assert.deepEqual(GuildCardSchema.parse({ ...guild, joinWithoutAsking }), { ...guild, joinWithoutAsking });
            }
            assert.equal('joinWithoutAsking' in GuildSummarySchema.parse(summary), false);
            for (const bad of ['yes', 1, null]) {
                assert.equal(GuildSummarySchema.safeParse({ ...summary, joinWithoutAsking: bad }).success, false, String(bad));
            }
        });

        await it('answers the caller with no guild as a null membership', () => {
            const none = { membership: null, invites: [], applications: [], rejoinAvailableAt: null };
            assert.deepEqual(MyGuildResponseSchema.parse(none), none);
            const request = { id: 9, kind: 'invite', guild: summary, player: card, createdAt: summary.foundedAt };
            const member = {
                membership: { guild, role: 'leader', joinedAt: summary.foundedAt, renameAvailableAt: null, applications: [] },
                invites: [], applications: [], rejoinAvailableAt: null,
            };
            assert.deepEqual(MyGuildResponseSchema.parse(member), member);
            assert.deepEqual(MyGuildResponseSchema.parse({ ...none, invites: [request] }).invites, [request]);
        });

        await it('says when each member was last online on the caller\'s own guild only', () => {
            const seenAt = '2026-12-24T18:00:00.000Z';
            const mine = (members: unknown[]) => ({
                membership: { guild: { ...guild, members }, role: 'leader', joinedAt: summary.foundedAt, renameAvailableAt: null, applications: [] },
                invites: [], applications: [], rejoinAvailableAt: null,
            });
            const [member] = guild.members;
            const seen = { ...member, lastOnlineAt: seenAt };
            // Absent for a member not seen within the days kept, and for all of them from an older server.
            assert.deepEqual(MyGuildResponseSchema.parse(mine([seen, member])).membership?.guild.members, [seen, member]);
            for (const bad of ['yesterday', 0, null]) {
                assert.equal(MyGuildResponseSchema.safeParse(mine([{ ...member, lastOnlineAt: bad }])).success, false, String(bad));
            }
            // A card anyone may open drops it, whatever the server put there.
            assert.deepEqual(GuildCardSchema.parse({ ...guild, members: [seen] }).members, [member]);
            assert.deepEqual(GUILD_LAST_ONLINE, { stepMinutes: 60, keptDays: 90 });
        });

        await it('says a member played this week, never that they did not, on the caller\'s own guild only', () => {
            const mine = (members: unknown[]) => ({
                membership: { guild: { ...guild, members }, role: 'leader', joinedAt: summary.foundedAt, renameAvailableAt: null, applications: [] },
                invites: [], applications: [], rejoinAvailableAt: null,
            });
            const [member] = guild.members;
            const played = { ...member, playedThisWeek: true };
            assert.deepEqual(MyGuildResponseSchema.parse(mine([played, member])).membership?.guild.members, [played, member]);
            for (const bad of [false, null, '2026-12-24T18:00:00.000Z']) {
                assert.equal(MyGuildResponseSchema.safeParse(mine([{ ...member, playedThisWeek: bad }])).success, false, String(bad));
            }
            assert.deepEqual(GuildCardSchema.parse({ ...guild, members: [played] }).members, [member]);
            assert.equal(GUILD_CHAT_SETTING, 'guildChat');
        });

        await it('carries the week\'s lamps on the caller\'s own membership, absent from an older server', () => {
            assert.deepEqual(GUILD_LAMPS, { minSize: 2, maxSize: 5, activeDays: 14, minMembers: 2 });
            const mine = (lamps: object | undefined) => ({
                membership: {
                    guild, role: 'leader', joinedAt: summary.foundedAt, renameAvailableAt: null, applications: [],
                    ...(lamps === undefined ? {} : { lamps }),
                },
                invites: [], applications: [], rejoinAvailableAt: null,
            });
            // The last lamp's member has since left the guild.
            const lamps = {
                weekKey: '2026-W53', size: 3, mayLight: false,
                lit: [{ deed: 'board', userId: 1 }, { deed: 'raid', userId: 2 }, { deed: 'rescue' }],
            };
            assert.deepEqual(MyGuildResponseSchema.parse(mine(lamps)).membership?.lamps, lamps);
            const none = mine(undefined);
            assert.equal('lamps' in (MyGuildResponseSchema.parse(none).membership ?? {}), false);
            assert.equal(MyGuildResponseSchema.parse({ ...none, membership: { ...none.membership, lamps: null } }).membership?.lamps, null);
            for (const bad of [{ size: 1 }, { size: 6 }, { lit: [{ deed: 'coin' }] }, { mayLight: undefined }]) {
                assert.equal(MyGuildResponseSchema.safeParse(mine({ ...lamps, ...bad })).success, false, JSON.stringify(bad));
            }
            assert.deepEqual(GUILD_LAMP_DEEDS, ['board', 'rescue', 'raid']);
        });

        await it('hangs a guild\'s pennants on its card, absent from an older server', () => {
            const pennants = [{ boss: 'Rayquaza', dexNo: 384, weekKey: '2026-W53' }];
            assert.deepEqual(GuildCardSchema.parse({ ...guild, pennants }), { ...guild, pennants });
            assert.equal('pennants' in GuildCardSchema.parse(guild), false);
            // This week's lamps name members and what they did: never on a card anyone may open.
            assert.equal('lamps' in GuildCardSchema.parse({ ...guild, lamps: { size: 2 } }), false);
        });

        await it('lists open homes as directory rows that say who may visit, one per member at most, and never a private one', () => {
            const home = { owner: card, tier: 2, updatedAt: '2026-12-24T18:00:00.000Z', visibility: 'public' };
            const homes = [home, { ...home, owner: { ...card, userId: 2 }, visibility: 'friends' }];
            assert.deepEqual(GuildHomesResponseSchema.parse({ homes }), { homes });
            assert.deepEqual(GuildHomesResponseSchema.parse({ homes: [] }), { homes: [] });
            for (const bad of [{ ...home, visibility: 'private' }, { ...home, visibility: undefined }, { ...home, owner: undefined }]) {
                assert.equal(GuildHomesResponseSchema.safeParse({ homes: [bad] }).success, false, JSON.stringify(bad));
            }
            // A layout is what a visit answers, never this list.
            assert.deepEqual(GuildHomesResponseSchema.parse({ homes: [{ ...home, layout: {} }] }), { homes: [home] });
            const full = Array.from({ length: GUILD_LIMITS.maxMembers }, () => home);
            assert.equal(GuildHomesResponseSchema.safeParse({ homes: full }).success, true);
            assert.equal(GuildHomesResponseSchema.safeParse({ homes: [...full, home] }).success, false);
        });

        await it('names a book page by a week its year has, or by none', () => {
            for (const query of [{}, { week: '2026-W52' }, { week: '2026-W53' }]) {
                assert.deepEqual(GuildBookQuerySchema.parse(query), query);
            }
            for (const week of ['', '2025-W53', '2026-W54', '2026-W00', '2026-W5', '2026-12-21', ['2026-W52', '2026-W51']]) {
                assert.equal(GuildBookQuerySchema.safeParse({ week }).success, false, JSON.stringify(week));
            }
        });

        await it('tells a week of the book in days, never a time, and only what was done', () => {
            const empty = {
                weekKey: '2026-W51', firstWeekKey: '2026-W50', thisWeekKey: '2026-W52',
                joined: [], rescues: [], raid: null, lamps: null,
            };
            assert.deepEqual(GuildBookPageSchema.parse(empty), empty);
            const deed = { day: '2026-12-15', userId: 1 };
            const page = {
                ...empty,
                joined: [deed],
                rescues: [{ ...deed, count: 2 }],
                raid: { boss: 'Rayquaza', dexNo: 384, cleared: [deed] },
                lamps: { boss: 'Rayquaza', dexNo: 384, day: '2026-12-16', size: 5 },
            };
            assert.deepEqual(GuildBookPageSchema.parse(page), page);
            const timed = '2026-12-15T18:00:00.000Z';
            for (const bad of [
                { joined: [{ ...deed, day: timed }] },
                { rescues: [{ ...deed, count: 0 }] },
                { raid: { ...page.raid, cleared: [] } },
                { lamps: { ...page.lamps, day: timed } },
            ]) {
                assert.equal(GuildBookPageSchema.safeParse({ ...page, ...bad }).success, false, JSON.stringify(bad));
            }
        });

        await it('picks a night on any zone\'s whole hour, with one of the fixed activities', () => {
            // 20:00 in New York, in Kolkata (+05:30) and in Kathmandu (+05:45).
            for (const startsAt of ['2027-01-02T01:00:00.000Z', '2027-01-01T14:30:00Z', '2027-01-01T14:15:00.000Z']) {
                for (const activity of GUILD_NIGHT_ACTIVITIES) {
                    assert.deepEqual(SetGuildNightRequestSchema.parse({ startsAt, activity }), { startsAt, activity });
                }
            }
            const good = { startsAt: '2027-01-02T01:00:00.000Z', activity: 'raid' };
            for (const bad of [
                { startsAt: '2027-01-02T01:05:00.000Z' }, { startsAt: '2027-01-02T01:00:00.001Z' }, { startsAt: '2027-01-02' },
                { startsAt: null }, { activity: 'market' }, { activity: undefined },
            ]) {
                assert.equal(SetGuildNightRequestSchema.safeParse({ ...good, ...bad }).success, false, JSON.stringify(bad));
            }
        });

        await it('tells the next night and who is coming, or that there is none', () => {
            const next = { startsAt: '2027-01-02T01:00:00.000Z', activity: 'home-visit', coming: [1, 4] };
            for (const board of [
                { next, changeAvailableAt: '2027-01-01T01:00:00.000Z' }, { next: { ...next, coming: [] }, changeAvailableAt: null },
                { next: null, changeAvailableAt: null },
            ]) {
                assert.deepEqual(GuildNightBoardSchema.parse(board), board);
            }
            const everyone = Array.from({ length: GUILD_LIMITS.maxMembers }, (_, i) => i + 1);
            assert.equal(GuildNightBoardSchema.safeParse({ next: { ...next, coming: everyone }, changeAvailableAt: null }).success, true);
            assert.equal(GuildNightBoardSchema.safeParse({ next: { ...next, coming: [...everyone, 31] }, changeAvailableAt: null }).success, false);
            assert.equal(GUILD_NIGHT.changeWaitHours, 24);
        });

        await it('answers for the night that was shown, never for none', () => {
            const answer = { startsAt: '2027-01-02T01:00:00.000Z', coming: true };
            assert.deepEqual(GuildNightComingRequestSchema.parse(answer), answer);
            for (const bad of [{ coming: true }, { startsAt: answer.startsAt }, { ...answer, coming: 'yes' }]) {
                assert.equal(GuildNightComingRequestSchema.safeParse(bad).success, false, JSON.stringify(bad));
            }
        });

        await it('takes a report with a pass, an activity or both, and refuses an empty one or an eleventh pass', () => {
            const startsAt = '2027-01-02T01:00:00.000Z';
            const passes = Array.from({ length: GUILD_NIGHT_REWARD.maxPassesPerReport }, (_, i) => `pass-${i}`);
            for (const part of [
                { startsAt, passes: ['pass'] }, { startsAt, passes }, { startsAt, activity: 'fishing' }, { startsAt, passes, activity: 'raid' },
            ]) {
                assert.deepEqual(GuildNightPartRequestSchema.parse(part), part);
            }
            for (const bad of [
                { startsAt }, { startsAt, passes: [] }, { startsAt, passes: [...passes, 'pass-10'] }, { startsAt, passes: [''] },
                { startsAt, activity: 'market' }, { activity: 'raid' }, { startsAt: '2027-01-02', activity: 'raid' },
            ]) {
                assert.equal(GuildNightPartRequestSchema.safeParse(bad).success, false, JSON.stringify(bad));
            }
        });

        await it('collects with a uuid key, and says whether that key took it', () => {
            const collectKey = '00000000-0000-4000-8000-000000000001';
            assert.deepEqual(CollectGuildNightRewardRequestSchema.parse({ collectKey }), { collectKey });
            for (const bad of [{}, { collectKey: 'mine' }, { collectKey: null }]) {
                assert.equal(CollectGuildNightRewardRequestSchema.safeParse(bad).success, false, JSON.stringify(bad));
            }
            for (const collectedHere of [true, false]) {
                assert.deepEqual(CollectGuildNightRewardResponseSchema.parse({ collectedHere, poke: 10_000 }), { collectedHere, poke: 10_000 });
            }
            assert.equal(CollectGuildNightRewardResponseSchema.safeParse({ poke: 10_000 }).success, false);
        });

        await it('tells the night\'s reward beside the membership, with or without one, absent from an older server', () => {
            const older = { membership: null, invites: [], applications: [], rejoinAvailableAt: null };
            assert.deepEqual(MyGuildResponseSchema.parse(older), older);
            assert.equal('nightReward' in MyGuildResponseSchema.parse(older), false);
            for (const state of GUILD_NIGHT_REWARD_STATES) {
                for (const ready of [null, { id: 7, poke: 10_000 }]) {
                    const answer = { ...older, nightReward: { poke: 10_000, state, ready } };
                    assert.deepEqual(MyGuildResponseSchema.parse(answer), answer);
                }
            }
            for (const bad of [{ state: 'missed' }, { ready: undefined }, { ready: { id: 0, poke: 1 } }, { poke: 0 }]) {
                const nightReward = { poke: 10_000, state: 'open', ready: null, ...bad };
                assert.equal(MyGuildResponseSchema.safeParse({ ...older, nightReward }).success, false, JSON.stringify(bad));
            }
        });

        await it('founds with a valid name, tag and emblem, and declines without asking again by default', () => {
            const body = { name: 'Lamp Bearers', tag: 'LAMP', emblem, openToNewPlayers: false };
            assert.deepEqual(FoundGuildRequestSchema.parse(body), body);
            // Joining without asking is a setting for later, never asked when founding.
            assert.deepEqual(FoundGuildRequestSchema.parse({ ...body, joinWithoutAsking: true }), body);
            assert.equal(FoundGuildRequestSchema.safeParse({ ...body, name: 'ab' }).success, false);
            assert.equal(FoundGuildRequestSchema.safeParse({ ...body, tag: 'TOOLONG' }).success, false);
            assert.deepEqual(GuildDeclineRequestSchema.parse({}), { dontAskAgain: false });
            assert.deepEqual(GuildDeclineRequestSchema.parse({ dontAskAgain: true }), { dontAskAgain: true });
        });

        await it('changes any of the settings, leaving out what stays, and never none', () => {
            const all = { tag: 'LAMP', emblem, openToNewPlayers: false, joinWithoutAsking: true };
            assert.deepEqual(UpdateGuildSettingsRequestSchema.parse(all), all);
            for (const one of [{ tag: 'LB' }, { emblem }, { openToNewPlayers: false }, { joinWithoutAsking: true }, { joinWithoutAsking: false }]) {
                assert.deepEqual(UpdateGuildSettingsRequestSchema.parse(one), one);
            }
            // The name has its own route; a setting this version does not know is stripped.
            assert.deepEqual(UpdateGuildSettingsRequestSchema.parse({ tag: 'LB', name: 'Lamp Bearers' }), { tag: 'LB' });
            for (const bad of [
                {}, { name: 'Lamp Bearers' }, { tag: undefined }, { tag: 'TOOLONG' }, { tag: null },
                { emblem: { shape: 'shield' } }, { openToNewPlayers: 'yes' },
                { joinWithoutAsking: 'yes' }, { joinWithoutAsking: 1 }, { joinWithoutAsking: null },
            ]) {
                assert.equal(UpdateGuildSettingsRequestSchema.safeParse(bad).success, false, JSON.stringify(bad));
            }
        });

        await it('has error codes that are unique kebab-case keys', () => {
            const codes = Object.values(GUILD_ERROR_CODES);
            assert.equal(new Set(codes).size, codes.length);
            for (const code of codes) assert.match(code, /^[a-z]+(-[a-z]+)*$/);
        });
    });

    await describe('the guild routes', async () => {
        const { pmdGuildsRoutes, pmdGuildPlayerRoutes, pmdGuildAdminRoutes } = pmdGuilds;

        await it('are the roll, founding, joining, running a guild and the admin routes, each a PMD route tagged PmdGuilds', () => {
            assert.deepEqual(pmdGuildsRoutes.map(route => `${route.method} ${route.path}`), [
                'get /pmd/guilds',
                'post /pmd/guilds',
                'get /pmd/guilds/mine',
                'get /pmd/guilds/mine/homes',
                'get /pmd/guilds/mine/book',
                'get /pmd/guilds/{id}',
                'post /pmd/guilds/mine/invites',
                'post /pmd/guilds/{id}/applications',
                'post /pmd/guilds/requests/{id}/accept',
                'post /pmd/guilds/requests/{id}/decline',
                'post /pmd/guilds/mine/leave',
                'delete /pmd/guilds/mine/members/{userId}',
                'post /pmd/guilds/mine/members/{userId}/promote',
                'post /pmd/guilds/mine/members/{userId}/demote',
                'put /pmd/guilds/mine/name',
                'patch /pmd/guilds/mine/settings',
                'put /pmd/guilds/mine/night',
                'delete /pmd/guilds/mine/night',
                'put /pmd/guilds/mine/night/coming',
                'post /pmd/guilds/mine/night/part',
                'post /pmd/guilds/night-reward/{id}/collect',
                'put /pmd/guilds/mine/mark',
                'post /pmd/admin/guilds/{id}/reset-name',
                'post /pmd/admin/guilds/{id}/reset-tag',
                'delete /pmd/admin/guilds/{id}',
            ]);
            for (const route of pmdGuildsRoutes) {
                assert.ok(pmdRoutes.includes(route), route.operationId);
                assert.deepEqual(route.tags, ['PmdGuilds'], route.operationId);
                assert.deepEqual(route.security, [{ cookieAuth: [] }], route.operationId);
            }
        });

        await it('say that applying may join at once, and where the client reads which it was', () => {
            const { pmdApplyToGuild, pmdUpdateGuildSettings } = pmdGuilds;
            assert.match(pmdApplyToGuild.description, /`joinWithoutAsking`/);
            assert.match(pmdApplyToGuild.description, /`GET \/pmd\/guilds\/mine`/);
            assert.match(pmdUpdateGuildSettings.description, /`joinWithoutAsking`/);
        });

        await it('limit night reports by a bucket of their own, and say where the reward is read', () => {
            const { pmdGetMyGuild, pmdReportGuildNightPart } = pmdGuilds;
            const bucket = (description: string) => /`(guilds-[a-z-]+)`/.exec(description)?.[1];
            const own = bucket(pmdReportGuildNightPart.responses[429].description);
            assert.equal(own, 'guilds-night-part');
            for (const route of pmdGuildPlayerRoutes) {
                if (route !== pmdReportGuildNightPart) assert.notEqual(bucket(route.responses[429].description), own, route.operationId);
            }
            assert.match(pmdGetMyGuild.description, /`nightReward`/);
        });

        await it('name each refusal by its error code', () => {
            const codes = new Set<string>(Object.values(GUILD_ERROR_CODES));
            for (const route of pmdGuildsRoutes) {
                for (const [status, response] of Object.entries(route.responses)) {
                    if (!/^[45]/.test(status) || status === '401' || route.operationId.startsWith('pmdAdmin') && status === '403') continue;
                    if (status === '400' && !/`[a-z-]+`/.test(response.description.replace(/`(id|userId)`/g, ''))) continue;
                    const named = [...response.description.matchAll(/`([a-z]+(?:-[a-z]+)+|[a-z]+)`/g)].map(match => match[1]);
                    assert.ok(named.some(code => codes.has(code)), `${route.operationId} ${status}: ${response.description}`);
                    assert.equal((response as { body?: unknown }).body, PmdErrorResponse);
                }
            }
        });

        await it('keep the admin routes behind admin:access, answering 403 to anyone else', () => {
            assert.equal(pmdGuildAdminRoutes.length, 3);
            for (const route of pmdGuildAdminRoutes) {
                assert.ok(route.path.startsWith('/pmd/admin/guilds/'), route.operationId);
                assert.match(route.description, /admin:access/);
                assert.match(route.responses[403].description, /admin:access/);
            }
            for (const route of pmdGuildPlayerRoutes) assert.ok(!route.path.startsWith('/pmd/admin/'), route.operationId);
        });
    });
}

runTests().catch((error: unknown) => {
    console.error(error);
    process.exitCode = 1;
});
