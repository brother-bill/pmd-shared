import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import * as pmd from '../src';

/**
 * The PMD route definitions (src/http): what holds of each one alone, before
 * any document publishes it. That api-time's document holds every one, with
 * these very schemas as its components, is @singularity/contracts' spec
 * (`libs/contracts/src/pmd.test.ts`).
 */
const { PmdErrorResponse, pmdRoutes, pmdSchemas } = pmd;
const PMD_TAGS = /^(Pmd[A-Z]\w*|MinecraftTravel|MinecraftRaid)$/;

/**
 * The public reads outside `/pmd/` and `/internal/`, by operationId: a route
 * named for the shared resource, not the PMD prefix, with no credential.
 */
const PUBLIC_READS: Readonly<Record<string, string>> = {
    // The raid hub both games show (#4967): this week, next week, clear count.
    getMinecraftRaid: 'get /minecraft/raid',
};

/** Every module namespace the root exports (`pmdSave` is `src/http/pmd-save/routes.ts`). */
const NAMESPACES = {
    pmdCafe: pmd.pmdCafe,
    pmdDaily: pmd.pmdDaily,
    pmdDevTools: pmd.pmdDevTools,
    pmdFriendBoards: pmd.pmdFriendBoards,
    pmdFriends: pmd.pmdFriends,
    pmdGifts: pmd.pmdGifts,
    pmdGuilds: pmd.pmdGuilds,
    pmdHome: pmd.pmdHome,
    pmdLanterns: pmd.pmdLanterns,
    pmdMarket: pmd.pmdMarket,
    pmdMinecraftRaid: pmd.pmdMinecraftRaid,
    pmdMinecraftTravel: pmd.pmdMinecraftTravel,
    pmdOnline: pmd.pmdOnline,
    pmdPatchNotes: pmd.pmdPatchNotes,
    pmdPlayNumbers: pmd.pmdPlayNumbers,
    pmdPopulation: pmd.pmdPopulation,
    pmdRegister: pmd.pmdRegister,
    pmdReports: pmd.pmdReports,
    pmdRescue: pmd.pmdRescue,
    pmdRoster: pmd.pmdRoster,
    pmdSave: pmd.pmdSave,
    pmdSeeded: pmd.pmdSeeded,
    pmdSeeds: pmd.pmdSeeds,
    pmdStory: pmd.pmdStory,
    pmdTransfer: pmd.pmdTransfer,
    pmdWares: pmd.pmdWares,
    pmdWiki: pmd.pmdWiki,
    pmdWorld: pmd.pmdWorld,
};

/**
 * The refusals whose body is a keyed schema of their own rather than
 * PmdErrorResponse, by operationId and status: the client branches on the
 * body's `code` and reads its extra fields.
 */
const KEYED_REFUSALS: Readonly<Partial<Record<string, Readonly<Partial<Record<string, unknown>>>>>> = {
    pmdGetLayoutSeed: {
        410: pmd.LayoutSeedGeneratorRetiredResponseSchema,
        503: pmd.LayoutSaltUnconfiguredResponseSchema,
    },
    // The seeded routes derive their seed under the same salt (doc 87 §9.2.4).
    pmdGetSeededToday: { 503: pmd.LayoutSaltUnconfiguredResponseSchema },
    pmdOpenSeededAttempt: { 503: pmd.LayoutSaltUnconfiguredResponseSchema },
};

const isRoute = (value: unknown): value is (typeof pmdRoutes)[number] =>
    typeof value === 'object' && value !== null && 'operationId' in value && 'method' in value && 'path' in value;

async function runTests(): Promise<void> {
    await describe('the PMD route definitions', async () => {
        await it('are every route each module exports, each once', () => {
            const exported = Object.values(NAMESPACES).flatMap(namespace => Object.values(namespace).filter(isRoute));
            assert.equal(new Set(pmdRoutes).size, pmdRoutes.length);
            assert.deepEqual(new Set(exported), new Set(pmdRoutes));
            assert.ok(pmdRoutes.length >= 95, `${pmdRoutes.length} PMD routes`);
            const operationIds = pmdRoutes.map(route => route.operationId);
            assert.equal(new Set(operationIds).size, operationIds.length, 'operationIds are unique');
        });

        await it('each carry a description, a PMD tag and at least one 4xx, every refusal a PmdErrorResponse or its keyed body', () => {
            for (const route of pmdRoutes) {
                const name = route.operationId;
                assert.ok(route.description !== undefined && route.description.trim().length > 0, `${name}: description`);
                assert.ok(route.tags.length > 0 && route.tags.every(tag => PMD_TAGS.test(tag)), `${name}: tags ${route.tags.join()}`);
                if (!(name in PUBLIC_READS)) assert.match(name, /^(pmd|minecraftTravel|minecraftRaid)[A-Z]/);
                const statuses = Object.keys(route.responses);
                assert.ok(statuses.some(status => status.startsWith('4')), `${name}: no 4xx`);
                for (const status of statuses.filter(status => /^[45]/.test(status))) {
                    const expected = KEYED_REFUSALS[name]?.[status] ?? PmdErrorResponse;
                    assert.equal(route.responses[status as keyof typeof route.responses]?.body, expected, `${name} ${status}`);
                }
            }
        });

        await it('take a session, except the public reads and the signed channels', () => {
            for (const route of pmdRoutes) {
                if (route.operationId in PUBLIC_READS) {
                    assert.equal(`${route.method} ${route.path}`, PUBLIC_READS[route.operationId], route.operationId);
                    assert.deepEqual(route.security, [], `${route.operationId} is public`);
                    continue;
                }
                assert.ok(route.path.startsWith('/pmd/') || route.path.startsWith('/internal/'), `${route.operationId}: ${route.path}`);
                const schemes = (route.security ?? []).flatMap(requirement => Object.keys(requirement));
                if (route.path.startsWith('/internal/')) {
                    // Either Minecraft channel's scheme, alone: each has its own keys.
                    assert.equal(schemes.length, 1, route.operationId);
                    assert.ok(['minecraftTravelSignature', 'minecraftRaidSignature'].includes(schemes[0] ?? ''), `${route.operationId}: ${schemes.join()}`);
                    // And the one its path names: no route borrows the other channel's keys.
                    const channel = route.path.startsWith('/internal/minecraft/raid/') ? 'minecraftRaidSignature' : 'minecraftTravelSignature';
                    assert.deepEqual(schemes, [channel], route.operationId);
                } else assert.ok(schemes.every(scheme => scheme === 'cookieAuth'), `${route.operationId}: ${schemes.join()}`);
                if (route.security !== undefined && route.security.length > 0 && !route.path.startsWith('/internal/')) {
                    assert.ok(schemes.includes('cookieAuth'), route.operationId);
                }
            }
        });
    });

    await describe('the raid hub, GET /minecraft/raid', async () => {
        const { getMinecraftRaid, minecraftRaidRoutes, minecraftRaidServerRoutes } = pmd.pmdMinecraftRaid;

        await it('is public, answers the hub shape and documents its 429\'s Retry-After', () => {
            assert.deepEqual(minecraftRaidRoutes, [getMinecraftRaid, ...minecraftRaidServerRoutes]);
            assert.ok(minecraftRaidServerRoutes.every(route => route.path.startsWith('/internal/minecraft/raid/')));
            assert.deepEqual(getMinecraftRaid.tags, ['MinecraftRaid']);
            assert.equal(getMinecraftRaid.responses[200].body, pmd.MinecraftRaidResponseSchema);
            assert.ok('Retry-After' in getMinecraftRaid.responses[429].headers.shape);
            assert.deepEqual(Object.keys(getMinecraftRaid.responses).sort(), ['200', '429']);
        });

        await it('names no player: a uuid, a user id or a name is stripped from the answer', () => {
            const week = { weekKey: '2026-W49', raid: { boss: 'Lugia', dexNo: 249, sourceDungeonId: 'whirl-islands' }, eventName: null };
            const parsed = pmd.MinecraftRaidResponseSchema.parse({
                serverTime: '2026-12-01T12:00:00.000Z',
                dayRule: 1,
                current: { ...week, playerUuid: '123e4567-e89b-42d3-a456-426614174000' },
                next: { ...week, weekKey: '2026-W50', eventName: 'Winter Festival' },
                clears: { count: 3, userIds: [7], names: ['Steve'] },
            });
            assert.deepEqual(Object.keys(parsed.clears), ['count']);
            assert.deepEqual(Object.keys(parsed.current).sort(), ['eventName', 'raid', 'weekKey']);
        });
    });

    await describe('the Minecraft account-link routes', async () => {
        const { minecraftAccountLinkBrowserRoutes } = pmd.minecraftAccountLink;

        await it('are the five the signed-in browser calls, every one exported once, none a PMD route', () => {
            const exported = Object.values(pmd.minecraftAccountLink).filter(isRoute);
            assert.deepEqual(new Set(exported), new Set(minecraftAccountLinkBrowserRoutes));
            assert.deepEqual(minecraftAccountLinkBrowserRoutes.map(route => `${route.method} ${route.path}`), [
                'get /minecraft/account-link',
                'delete /minecraft/account-link',
                'post /minecraft/account-link/challenge',
                'delete /minecraft/account-link/challenge',
                'post /minecraft/account-link/challenge/confirm',
            ]);
            for (const route of minecraftAccountLinkBrowserRoutes) assert.ok(!pmdRoutes.includes(route), route.operationId);
        });

        await it('take the session cookie or a bearer token, and refuse with MinecraftAccountLinkError', () => {
            for (const route of minecraftAccountLinkBrowserRoutes) {
                assert.deepEqual(route.tags, ['MinecraftAccountLink'], route.operationId);
                assert.deepEqual(route.security, [{ cookieAuth: [] }, { bearerAuth: [] }], route.operationId);
                const responses: Readonly<Record<string, { body?: unknown } | undefined>> = route.responses;
                const statuses = Object.keys(responses);
                assert.ok(statuses.some(status => status.startsWith('4')), `${route.operationId}: no 4xx`);
                for (const status of statuses.filter(status => /^[45]/.test(status))) {
                    assert.equal(responses[status]?.body, pmd.MinecraftAccountLinkError, `${route.operationId} ${status}`);
                }
            }
        });

        await it('answer with the link state, which never carries a code', () => {
            const { getMinecraftAccountLink, startMinecraftAccountLinkChallenge } = pmd.minecraftAccountLink;
            assert.equal(getMinecraftAccountLink.responses[200].body, pmd.MinecraftAccountLinkState);
            assert.equal(startMinecraftAccountLinkChallenge.body, pmd.MinecraftAccountLinkStartRequest);
            assert.equal(startMinecraftAccountLinkChallenge.responses[201].body, pmd.MinecraftAccountLinkStartResponse);
            const state = {
                availability: 'available',
                association: null,
                challenge: {
                    challengeId: '123e4567-e89b-42d3-a456-426614174000',
                    expiresAt: '2026-10-15T12:05:00.000Z',
                    state: 'awaiting_proof',
                    pendingConfirmation: null,
                },
            };
            assert.equal(pmd.MinecraftAccountLinkState.safeParse(state).success, true);
            const withCode = { ...state, challenge: { ...state.challenge, code: 'AAAQEAYEAUDAOCAJBIFQYDIOB4' } };
            assert.equal(pmd.MinecraftAccountLinkState.safeParse(withCode).success, false);
        });
    });

    await describe('the signed export, POST /pmd/save/export', async () => {
        const { pmdExportSave, pmdSaveRoutes } = pmd.pmdSave;

        await it('is a save route, signed in and throttled, answering the signed file', () => {
            assert.ok(pmdSaveRoutes.includes(pmdExportSave));
            assert.ok(pmdRoutes.includes(pmdExportSave));
            assert.equal(`${pmdExportSave.method} ${pmdExportSave.path}`, 'post /pmd/save/export');
            assert.deepEqual(pmdExportSave.tags, ['PmdSave']);
            assert.deepEqual(pmdExportSave.security, [{ cookieAuth: [] }]);
            assert.equal(pmdExportSave.body, pmd.ExportSaveRequestSchema);
            assert.equal(pmdExportSave.responses[200].body, pmd.PmdSignedSaveFileSchema);
            assert.deepEqual(Object.keys(pmdExportSave.responses).sort(), ['200', '400', '401', '404', '409', '429', '503']);
            assert.match(pmdExportSave.responses[409].description, /save\.accountMismatch/);
            assert.ok(pmdExportSave.responses[503].description.includes(pmd.SAVE_ERRORS.exportUnavailable));
            assert.equal(pmd.SAVE_ERRORS.exportUnavailable, 'save.export.unavailable');
        });

        await it('takes a slot and the account the client believes it holds, both required', () => {
            assert.deepEqual(pmd.ExportSaveRequestSchema.parse({ slot: 2, expectedAccountId: 7, extra: true }), { slot: 2, expectedAccountId: 7 });
            assert.equal(pmd.ExportSaveRequestSchema.safeParse({ slot: 3, expectedAccountId: 7 }).success, false);
            assert.equal(pmd.ExportSaveRequestSchema.safeParse({ slot: 1 }).success, false);
            assert.equal(pmd.ExportSaveRequestSchema.safeParse({ slot: 1, expectedAccountId: 0 }).success, false);
        });

        await it('answers a file whose signature fields are present, unlike the plain envelope', () => {
            const required = (schema: typeof pmd.PmdSaveFileSchema | typeof pmd.PmdSignedSaveFileSchema, key: 'signed' | 'keyId' | 'signature') =>
                !schema.shape[key].safeParse(undefined).success;
            for (const key of ['signed', 'keyId', 'signature'] as const) {
                assert.equal(required(pmd.PmdSignedSaveFileSchema, key), true, `${key} is required in the export`);
                assert.equal(required(pmd.PmdSaveFileSchema, key), false, `${key} is optional in a file`);
            }
        });
    });

    await describe('the online standing routes, /pmd/online/*', async () => {
        const { pmdAcceptOnlineConsent, pmdAcknowledgeOnlineNotice, pmdGetOnlineStanding, pmdOnlineRoutes } = pmd.pmdOnline;
        const { consentRequired, banned, saveOutOfSync } = pmd.ONLINE_STANDING_ERRORS;

        await it('are the three, signed in, tagged PmdOnline, each answering the standing', () => {
            assert.deepEqual(pmdOnlineRoutes.map(route => `${route.method} ${route.path}`), [
                'get /pmd/online/standing',
                'post /pmd/online/consent',
                'post /pmd/online/notices/{id}/ack',
            ]);
            for (const route of pmdOnlineRoutes) {
                assert.ok(pmdRoutes.includes(route), route.operationId);
                assert.deepEqual(route.tags, ['PmdOnline'], route.operationId);
                assert.deepEqual(route.security, [{ cookieAuth: [] }], route.operationId);
                assert.equal(route.responses[200].body, pmd.OnlineStandingSchema, route.operationId);
            }
            assert.deepEqual(Object.keys(pmdGetOnlineStanding.responses).sort(), ['200', '401']);
        });

        await it('take the consent version, refusing a stale one 409 online_consent_required', () => {
            assert.equal(pmdAcceptOnlineConsent.body, pmd.OnlineConsentRequestSchema);
            assert.deepEqual(Object.keys(pmdAcceptOnlineConsent.responses).sort(), ['200', '400', '401', '409']);
            assert.ok(pmdAcceptOnlineConsent.responses[409].description.includes(consentRequired));
            assert.match(pmdAcceptOnlineConsent.responses[409].description, /currentConsentVersion/);
        });

        await it('acknowledge a notice by its uuid, 404 for one that is not the player\'s', () => {
            assert.deepEqual(Object.keys(pmdAcknowledgeOnlineNotice.responses).sort(), ['200', '400', '401', '404']);
            const id = '3f2b8c1e-9a4d-4e6b-8c2f-1d7a5e9b0c34';
            assert.deepEqual(pmdAcknowledgeOnlineNotice.params.parse({ id }), { id });
            assert.equal(pmdAcknowledgeOnlineNotice.params.safeParse({ id: '42' }).success, false);
        });

        await it('the world ticket takes the save it will play and refuses on standing, then on the save', () => {
            const { pmdMintWorldTicket } = pmd.pmdWorld;
            assert.equal(pmdMintWorldTicket.body, pmd.WorldTicketRequestSchema);
            assert.deepEqual(Object.keys(pmdMintWorldTicket.responses).sort(), ['201', '400', '401', '403', '409', '429', '503']);
            const forbidden = pmdMintWorldTicket.responses[403].description;
            for (const code of ['world_closed', consentRequired, banned]) assert.ok(forbidden.includes(code), code);
            assert.ok(pmdMintWorldTicket.responses[409].description.includes(saveOutOfSync));
            // world_closed first, then consent, then the ban: the order the description promises.
            const { description } = pmdMintWorldTicket;
            const at = (code: string) => description.indexOf(code);
            assert.ok(at('world_closed') >= 0 && at('world_closed') < at(consentRequired), 'world_closed before consent');
            assert.ok(at(consentRequired) < at(banned), 'consent before the ban');
            assert.ok(at(banned) < at(saveOutOfSync), 'the ban before the save');
        });

        await it('the friends token takes no body, refuses on standing, and answers the token and its lifetime', () => {
            const { pmdMintWorldFriendsToken, pmdWorldRoutes } = pmd.pmdWorld;
            assert.ok(pmdWorldRoutes.includes(pmdMintWorldFriendsToken));
            assert.ok(pmdRoutes.includes(pmdMintWorldFriendsToken));
            assert.equal(`${pmdMintWorldFriendsToken.method} ${pmdMintWorldFriendsToken.path}`, 'post /pmd/world/friends-token');
            assert.deepEqual(pmdMintWorldFriendsToken.tags, ['PmdWorld']);
            assert.deepEqual(pmdMintWorldFriendsToken.security, [{ cookieAuth: [] }]);
            assert.equal('body' in pmdMintWorldFriendsToken ? pmdMintWorldFriendsToken.body : undefined, undefined);
            assert.equal(pmdMintWorldFriendsToken.responses[201].body, pmd.WorldFriendsTokenResponseSchema);
            assert.deepEqual(Object.keys(pmdMintWorldFriendsToken.responses).sort(), ['201', '401', '403', '429', '503']);
            const forbidden = pmdMintWorldFriendsToken.responses[403].description;
            for (const code of [consentRequired, banned]) assert.ok(forbidden.includes(code), code);
            const { description } = pmdMintWorldFriendsToken;
            assert.ok(description.indexOf(consentRequired) < description.indexOf(banned), 'consent before the ban');
            assert.ok(description.includes(pmd.WORLD_FRIENDS_TOKEN_AUDIENCE));
            assert.ok(description.includes(`${pmd.WORLD_FRIENDS_TOKEN_TTL_S} s`));
        });

        await it('TURN credentials refuse on standing as the world ticket does', () => {
            const { pmdGetTurnCredentials } = pmd.pmdWorld;
            assert.deepEqual(Object.keys(pmdGetTurnCredentials.responses).sort(), ['200', '401', '403', '429', '503']);
            const forbidden = pmdGetTurnCredentials.responses[403].description;
            for (const code of [consentRequired, banned]) assert.ok(forbidden.includes(code), code);
            assert.ok(!forbidden.includes('world_closed'), 'TURN has no beta gate');
        });

        await it('a save push documents the clamp and the blob the client adopts', () => {
            const { pmdPutSave } = pmd.pmdSave;
            assert.equal(pmdPutSave.responses[200].body, pmd.SaveResponseSchema);
            assert.match(pmdPutSave.description, /clampImpossibleSave/);
            assert.match(pmdPutSave.description, /adjusted\.clamps/);
            assert.match(pmdPutSave.responses[200].description, /adjusted/);
        });

        await it('a save push documents the count of Pokémon registered to another account', () => {
            assert.match(pmd.pmdSave.pmdPutSave.responses[200].description, /registeredToAnotherAccount/);
        });
    });

    await describe('the bug report, POST /pmd/reports/bug', async () => {
        const { pmdFileBugReport, pmdReportsRoutes } = pmd.pmdReports;
        const { reportLimit, reportsClosed } = pmd.BUG_REPORT_ERROR_CODES;

        await it('is a PMD route a guest may call, tagged PmdReports, answering the ticket id', () => {
            assert.deepEqual(pmdReportsRoutes, [pmdFileBugReport]);
            assert.ok(pmdRoutes.includes(pmdFileBugReport));
            assert.equal(`${pmdFileBugReport.method} ${pmdFileBugReport.path}`, 'post /pmd/reports/bug');
            assert.deepEqual(pmdFileBugReport.tags, ['PmdReports']);
            assert.deepEqual(pmdFileBugReport.security, [{}, { cookieAuth: [] }]);
            assert.equal(pmdFileBugReport.body, pmd.BugReportRequestSchema);
            assert.equal(pmdFileBugReport.responses[201].body, pmd.BugReportResponseSchema);
            assert.deepEqual(Object.keys(pmdFileBugReport.responses).sort(), ['201', '400', '429', '503']);
        });

        await it('names its refusals and the throttle, and states the limits', () => {
            assert.ok(pmdFileBugReport.responses[429].description.includes(reportLimit));
            assert.ok(pmdFileBugReport.responses[429].description.includes('bug-report'));
            assert.ok(pmdFileBugReport.responses[503].description.includes(reportsClosed));
            const { description } = pmdFileBugReport;
            for (const limit of Object.values(pmd.BUG_REPORT_LIMITS)) assert.ok(description.includes(String(limit)), String(limit));
            assert.match(description, /scrubReportText/);
        });
    });

    await describe('the layout seed, GET /pmd/seeds/layout', async () => {
        const { pmdGetLayoutSeed, pmdSeedsRoutes } = pmd.pmdSeeds;
        const { generatorRetired, saltUnconfigured } = pmd.LAYOUT_SEED_ERRORS;

        await it('is a public PMD route, tagged PmdSeeds, taking the layout-seed query and answering the layout seed', () => {
            assert.deepEqual(pmdSeedsRoutes, [pmdGetLayoutSeed]);
            assert.ok(pmdRoutes.includes(pmdGetLayoutSeed));
            assert.equal(`${pmdGetLayoutSeed.method} ${pmdGetLayoutSeed.path}`, 'get /pmd/seeds/layout');
            assert.deepEqual(pmdGetLayoutSeed.tags, ['PmdSeeds']);
            assert.deepEqual(pmdGetLayoutSeed.security, []);
            // The query schema's own fields, in an object that is not the component.
            assert.notEqual(pmdGetLayoutSeed.query, pmd.LayoutSeedQuerySchema);
            assert.deepEqual(Object.keys(pmdGetLayoutSeed.query.shape), Object.keys(pmd.LayoutSeedQuerySchema.shape));
            for (const name of ['generator', 'seed'] as const) {
                assert.equal(pmdGetLayoutSeed.query.shape[name], pmd.LayoutSeedQuerySchema.shape[name], name);
            }
            assert.deepEqual(pmdGetLayoutSeed.query.parse({ generator: '16', seed: '7' }), { generator: 16, seed: 7 });
            assert.equal(pmdGetLayoutSeed.responses[200].body, pmd.LayoutSeedResponseSchema);
            assert.deepEqual(Object.keys(pmdGetLayoutSeed.responses).sort(), ['200', '400', '410', '429', '503']);
        });

        await it('refuses with the keyed bodies at the statuses LAYOUT_SEED_ERROR_STATUS names, under the seed-layout throttle', () => {
            const { responses } = pmdGetLayoutSeed;
            assert.equal(responses[400].body, PmdErrorResponse);
            assert.equal(responses[pmd.LAYOUT_SEED_ERROR_STATUS[generatorRetired]].body, pmd.LayoutSeedGeneratorRetiredResponseSchema);
            assert.equal(responses[pmd.LAYOUT_SEED_ERROR_STATUS[saltUnconfigured]].body, pmd.LayoutSaltUnconfiguredResponseSchema);
            assert.ok(responses[410].description.includes(generatorRetired));
            assert.ok(responses[503].description.includes(saltUnconfigured));
            assert.ok(responses[429].description.includes('seed-layout'));
            for (const code of [generatorRetired, saltUnconfigured]) assert.ok(pmdGetLayoutSeed.description.includes(code), code);
        });
    });

    await describe('a wiki discussion, GET and POST /pmd/wiki/discuss/{kind}/{id}', async () => {
        const { pmdOpenWikiDiscussion, pmdStartWikiDiscussion, pmdWikiRoutes } = pmd.pmdWiki;
        const { notFound, unavailable } = pmd.DISCUSSION_TOPIC_ERRORS;
        const both = [pmdOpenWikiDiscussion, pmdStartWikiDiscussion] as const;

        await it('are public PMD routes on one path, tagged PmdWiki, among the wiki routes', () => {
            assert.deepEqual(both.map(route => `${route.method} ${route.path}`), [
                'get /pmd/wiki/discuss/{kind}/{id}',
                'post /pmd/wiki/discuss/{kind}/{id}',
            ]);
            for (const route of both) {
                assert.ok((pmdWikiRoutes as readonly unknown[]).includes(route), route.operationId);
                assert.ok(pmdRoutes.includes(route), route.operationId);
                assert.deepEqual(route.tags, ['PmdWiki']);
                // Public, and no session read: not optionalSession's `[{}, { cookieAuth }]`.
                assert.deepEqual(route.security, []);
                // A press is a plain form with no fields.
                assert.equal('body' in route, false);
                assert.equal('query' in route, false);
            }
        });

        await it('take a kind of move or ability and a bounded id', () => {
            for (const { params } of both) {
                assert.deepEqual(params.parse({ kind: 'move', id: 'thunderpunch' }), { kind: 'move', id: 'thunderpunch' });
                assert.deepEqual(params.parse({ kind: 'ability', id: 'static' }), { kind: 'ability', id: 'static' });
                assert.equal(params.safeParse({ kind: 'item', id: 'leftovers' }).success, false);
                assert.equal(params.safeParse({ kind: 'move', id: '' }).success, false);
                assert.equal(params.safeParse({ kind: 'move', id: 'a'.repeat(pmd.DISCUSSION_TOPIC_KEY_MAX + 1) }).success, false);
            }
        });

        await it('GET redirects 302 and refuses 400, 404 topic_not_found and 429: with no post there is the forum, never a 503', () => {
            const { responses } = pmdOpenWikiDiscussion;
            assert.deepEqual(Object.keys(responses).sort(), ['302', '400', '404', '429']);
            assert.equal('body' in responses[302], false, 'a redirect has no body');
            assert.deepEqual(Object.keys(responses[302].headers.shape), ['Location']);
            const location = responses[302].headers.shape.Location;
            assert.equal(location.safeParse('https://discord.com/channels/1/2').success, true);
            assert.equal(location.safeParse('not a url').success, false);
            for (const status of [400, 404, 429] as const) assert.equal(responses[status].body, PmdErrorResponse, String(status));
            assert.ok(responses[404].description.includes(notFound));
            assert.ok(responses[429].description.includes('wiki-discuss'));
            assert.ok(pmdOpenWikiDiscussion.description.includes(notFound));
        });

        await it('POST redirects 303 and refuses another site 403 and a post it cannot make 503 as well', () => {
            const { responses } = pmdStartWikiDiscussion;
            assert.deepEqual(Object.keys(responses).sort(), ['303', '400', '403', '404', '429', '503']);
            assert.equal('body' in responses[303], false, 'a redirect has no body');
            assert.deepEqual(Object.keys(responses[303].headers.shape), ['Location']);
            for (const status of [400, 403, 404, 429, 503] as const) assert.equal(responses[status].body, PmdErrorResponse, String(status));
            assert.ok(responses[403].description.includes('origin_not_allowed'));
            assert.ok(responses[404].description.includes(notFound));
            assert.ok(responses[429].description.includes('wiki-discuss'));
            assert.ok(responses[503].description.includes(unavailable));
            for (const code of [notFound, unavailable, 'origin_not_allowed']) assert.ok(pmdStartWikiDiscussion.description.includes(code), code);
        });

        await it('say that following the link never creates a post, and a press creates one at most once, within the shared limit', () => {
            assert.match(pmdOpenWikiDiscussion.description, /never creates a post/);
            const { description } = pmdStartWikiDiscussion;
            assert.match(description, /creates the post at most once/);
            assert.match(description, /redirects to\s+that same post/);
            assert.match(description, /active-thread\s+limit/);
            assert.equal(pmd.DISCUSSION_POSTS_PER_HOUR, 30);
            assert.ok(description.includes(`may create ${pmd.DISCUSSION_POSTS_PER_HOUR} posts an`));
        });
    });

    await describe('seeded attempts, /pmd/seeded/*', async () => {
        const {
            pmdGetSeededToday,
            pmdOpenSeededAttempt,
            pmdSeededCheckpoint,
            pmdEndSeededAttempt,
            pmdGetSeededBoard,
            pmdGetSeededPublicBoard,
            pmdReportSeededBoardEntry,
            pmdGetSeededWeeklyReward,
            pmdSeededRoutes,
        } = pmd.pmdSeeded;
        const E = pmd.SEEDED_ATTEMPT_ERRORS;
        const status = pmd.SEEDED_ATTEMPT_ERROR_STATUS;
        const statusesOf = (route: { responses: object }) => Object.keys(route.responses).sort();

        await it('are eight PMD routes under the PmdSeeded tag, in the document beside the layout seed', () => {
            assert.deepEqual(pmdSeededRoutes, [
                pmdGetSeededToday,
                pmdOpenSeededAttempt,
                pmdSeededCheckpoint,
                pmdEndSeededAttempt,
                pmdGetSeededBoard,
                pmdGetSeededPublicBoard,
                pmdReportSeededBoardEntry,
                pmdGetSeededWeeklyReward,
            ]);
            for (const route of pmdSeededRoutes) {
                assert.ok(pmdRoutes.includes(route), route.operationId);
                assert.deepEqual(route.tags, ['PmdSeeded'], route.operationId);
            }
            assert.equal(pmdRoutes.indexOf(pmdGetSeededToday), pmdRoutes.indexOf(pmd.pmdSeeds.pmdGetLayoutSeed) + 1);
            assert.deepEqual(
                pmdSeededRoutes.map(route => `${route.method} ${route.path}`),
                [
                    'get /pmd/seeded/today',
                    'post /pmd/seeded/attempts',
                    'post /pmd/seeded/attempts/{attemptKey}/checkpoints',
                    'post /pmd/seeded/attempts/{attemptKey}/end',
                    'get /pmd/seeded/board',
                    'get /pmd/seeded/board/public',
                    'post /pmd/seeded/board/reports',
                    'get /pmd/seeded/weekly-reward',
                ],
            );
        });

        await it('shows the public board to anyone, and files a board report for a session only (SR-7)', () => {
            assert.deepEqual(pmdGetSeededPublicBoard.security, [{}, { cookieAuth: [] }]);
            assert.equal(pmdGetSeededPublicBoard.responses[200].body, pmd.SeededPublicBoardResponseSchema);
            assert.deepEqual(statusesOf(pmdGetSeededPublicBoard), ['200', '400', '429']);
            assert.deepEqual(pmdReportSeededBoardEntry.security, [{ cookieAuth: [] }]);
            assert.equal(pmdReportSeededBoardEntry.body, pmd.SeededBoardReportRequestSchema);
            assert.deepEqual(statusesOf(pmdReportSeededBoardEntry), ['204', '400', '401', '404', '409', '429']);
        });

        await it('releases today\'s seeds to anyone, and records attempts for a session only', () => {
            assert.deepEqual(pmdGetSeededToday.security, []);
            assert.equal(pmdGetSeededToday.responses[200].body, pmd.SeededTodayResponseSchema);
            assert.deepEqual(statusesOf(pmdGetSeededToday), ['200', '429', '503']);
            for (const route of [pmdOpenSeededAttempt, pmdSeededCheckpoint, pmdEndSeededAttempt, pmdGetSeededBoard, pmdGetSeededWeeklyReward]) {
                assert.deepEqual(route.security, [{ cookieAuth: [] }], route.operationId);
                assert.ok('401' in route.responses, route.operationId);
            }
        });

        await it('opens an attempt under an Idempotency-Key, refusing a second daily, a second rewarded weekly and a stale generator with 409', () => {
            assert.equal(pmdOpenSeededAttempt.body, pmd.OpenSeededAttemptRequestSchema);
            assert.equal(pmdOpenSeededAttempt.responses[201].body, pmd.SeededAttemptTicketSchema);
            assert.ok('Idempotency-Key' in pmdOpenSeededAttempt.headers.shape);
            assert.deepEqual(statusesOf(pmdOpenSeededAttempt), ['201', '400', '401', '409', '422', '429', '503']);
            for (const code of [E.dailySpent, E.generatorMismatch, E.rewardSpent]) {
                assert.equal(status[code], 409, code);
                assert.ok(pmdOpenSeededAttempt.responses[409].description.includes(code), code);
                assert.ok(pmdOpenSeededAttempt.description.includes(code), code);
            }
            assert.ok(pmdOpenSeededAttempt.responses[429].description.includes('seeded-attempt'));
        });

        await it('takes checkpoints and the end by attemptKey with no Idempotency-Key, each refusal at the status its code names', () => {
            assert.equal(pmdSeededCheckpoint.body, pmd.SeededCheckpointRequestSchema);
            assert.equal(pmdSeededCheckpoint.responses[201].body, pmd.SeededCheckpointReceiptSchema);
            assert.equal(pmdEndSeededAttempt.body, pmd.EndSeededAttemptRequestSchema);
            assert.equal(pmdEndSeededAttempt.responses[201].body, pmd.SeededAttemptResultSchema);
            const checkpointCodes = [E.attemptUnknown, E.attemptClosed, E.attemptEnded, E.floorRegressed, E.pace];
            for (const [route, codes] of [
                [pmdSeededCheckpoint, checkpointCodes],
                [pmdEndSeededAttempt, [...checkpointCodes, E.clearShort]],
            ] as const) {
                assert.equal((route as { headers?: unknown }).headers, undefined, route.operationId);
                assert.deepEqual(route.params.parse({ attemptKey: '123e4567-e89b-42d3-a456-426614174000' }), { attemptKey: '123e4567-e89b-42d3-a456-426614174000' }); // gitleaks:allow
                assert.ok(route.responses[429].description.includes('seeded-report'), route.operationId);
                for (const code of codes) {
                    const responses = route.responses as unknown as Record<string, { description: string }>;
                    assert.ok(responses[String(status[code])].description.includes(code), `${route.operationId} ${code}`);
                    assert.ok(route.description.includes(code), `${route.operationId} ${code}`);
                }
            }
        });
        await it('reads the friends board by mode and key, for a session only, with no attemptKey or seed on a row', () => {
            const row = {
                rank: 1, userId: 7, you: true, alias: 'Brave Charizard #4821', aliasAvatar: 'charizard',
                floor: 12, outcome: 'fainted', timeMs: 600_000,
            };
            assert.equal(pmdGetSeededBoard.responses[200].body, pmd.SeededBoardResponseSchema);
            assert.deepEqual(statusesOf(pmdGetSeededBoard), ['200', '400', '401', '429']);
            assert.ok(pmdGetSeededBoard.responses[429].description.includes('seeded-board'));
            assert.equal((pmdGetSeededBoard as { headers?: unknown }).headers, undefined);
            assert.deepEqual(Object.keys(pmdGetSeededBoard.query.shape).sort(), ['key', 'mode']);
            for (const query of [{ mode: 'daily', key: '2026-12-15' }, { mode: 'weekly', key: '2026-W51' }]) {
                assert.deepEqual(pmdGetSeededBoard.query.parse(query), query);
            }
            for (const query of [{ mode: 'daily' }, { key: '2026-12-15' }, { mode: 'monthly', key: '2026-12' }, { mode: 'daily', key: '2026-12-15T00:00:00Z' }]) {
                assert.equal(pmdGetSeededBoard.query.safeParse(query).success, false, JSON.stringify(query));
            }
            const board = pmd.SeededBoardResponseSchema.parse({ mode: 'daily', key: '2026-12-15', rows: [{ ...row, attemptKey: '123e4567-e89b-42d3-a456-426614174000', seed: 42, turns: 900 }] }); // gitleaks:allow
            assert.deepEqual(board.rows, [row], 'a row strips anything it does not name');
            assert.deepEqual(Object.keys(pmd.SeededBoardRowSchema.shape).sort(), ['alias', 'aliasAvatar', 'floor', 'outcome', 'rank', 'seal', 'timeMs', 'userId', 'you']);
            assert.equal(pmd.SEEDED_BOARD_LIMITS.maxRows, pmd.FRIEND_LIMITS.maxFriends + 1);
        });

        await it('reads this week\'s rewarded attempt for a session only, under its own throttle', () => {
            assert.equal(pmdGetSeededWeeklyReward.responses[200].body, pmd.SeededWeeklyRewardResponseSchema);
            assert.deepEqual(statusesOf(pmdGetSeededWeeklyReward), ['200', '401', '429']);
            assert.ok(pmdGetSeededWeeklyReward.responses[429].description.includes('seeded-weekly-reward'));
            assert.equal((pmdGetSeededWeeklyReward as { headers?: unknown }).headers, undefined);
            assert.equal((pmdGetSeededWeeklyReward as { query?: unknown }).query, undefined);
        });
    });

    await describe('the friend boards, /pmd/friend-boards/*', async () => {
        const { pmdGetFriendBoard, pmdPutFriendBoardResult, pmdFriendBoardsRoutes } = pmd.pmdFriendBoards;
        const statusesOf = (route: { responses: object }) => Object.keys(route.responses).sort();

        await it('are two PMD routes for a session only, under the PmdFriendBoards tag, after the seeded runs\'', () => {
            assert.deepEqual(pmdFriendBoardsRoutes, [pmdPutFriendBoardResult, pmdGetFriendBoard]);
            assert.deepEqual(pmdFriendBoardsRoutes.map(route => `${route.method} ${route.path}`), [
                'put /pmd/friend-boards/{board}/{key}',
                'get /pmd/friend-boards/{board}',
            ]);
            for (const route of pmdFriendBoardsRoutes) {
                assert.ok(pmdRoutes.includes(route), route.operationId);
                assert.deepEqual(route.tags, ['PmdFriendBoards'], route.operationId);
                assert.deepEqual(route.security, [{ cookieAuth: [] }], route.operationId);
            }
            const seeded = pmd.pmdSeeded.pmdSeededRoutes;
            assert.equal(pmdRoutes.indexOf(pmdPutFriendBoardResult), pmdRoutes.indexOf(seeded[seeded.length - 1]!) + 1);
        });

        await it('sends a result with no Idempotency-Key, answering the stored one, each refusal at the status its code names', () => {
            const { responses, description } = pmdPutFriendBoardResult;
            assert.equal(pmdPutFriendBoardResult.body, pmd.ColosseumDailyResultSchema);
            assert.equal(responses[200].body, pmd.FriendBoardResultResponseSchema);
            assert.equal((pmdPutFriendBoardResult as { headers?: unknown }).headers, undefined);
            assert.deepEqual(statusesOf(pmdPutFriendBoardResult), ['200', '400', '401', '403', '409', '429']);
            for (const code of pmd.FRIEND_BOARD_ERROR_CODES) {
                assert.ok(responses[pmd.FRIEND_BOARD_ERROR_STATUS[code]].description.includes(code), code);
                assert.ok(description.includes(code), code);
            }
            for (const code of [pmd.ONLINE_STANDING_ERRORS.banned, 'frozen']) {
                assert.ok(responses[403].description.includes(`\`${code}\``), code);
                assert.ok(description.includes(`\`${code}\``), code);
            }
            assert.ok(responses[429].description.includes('friend-board-write'));
        });

        await it('names the board and the game day in the path of a send, and the day in the query of a read', () => {
            const params = { board: 'colosseum-daily', key: '2026-12-22' };
            assert.deepEqual(pmdPutFriendBoardResult.params.parse(params), params);
            assert.equal(pmdPutFriendBoardResult.params.safeParse({ ...params, board: 'cafe-weekly' }).success, false, 'no board but the Daily Card');
            assert.equal(pmdPutFriendBoardResult.params.safeParse({ ...params, key: '2026-W51' }).success, false);
            assert.deepEqual(pmdGetFriendBoard.params.parse({ board: params.board }), { board: params.board });
            assert.deepEqual(pmdGetFriendBoard.query.parse({ key: params.key }), { key: params.key });
            assert.equal(pmdGetFriendBoard.query.safeParse({}).success, false, 'key is required');
        });

        await it('reads the board to a held account too: no 403, under friend-board-read', () => {
            assert.equal(pmdGetFriendBoard.responses[200].body, pmd.FriendBoardResponseSchema);
            assert.deepEqual(statusesOf(pmdGetFriendBoard), ['200', '400', '401', '429']);
            assert.ok(pmdGetFriendBoard.responses[429].description.includes('friend-board-read'));
        });
    });

    await describe('the café Weekly Shift, /pmd/cafe/weekly/*', async () => {
        const { pmdCafeRoutes, pmdGetCafeWeeklyBoard, pmdRecordCafeWeeklyResult } = pmd.pmdCafe;
        const { weekClosed } = pmd.CAFE_WEEKLY_ERRORS;
        const statusesOf = (route: { responses: object }) => Object.keys(route.responses).sort();

        await it('are two signed-in PMD routes under the PmdCafe tag', () => {
            assert.deepEqual(pmdCafeRoutes, [pmdRecordCafeWeeklyResult, pmdGetCafeWeeklyBoard]);
            assert.deepEqual(pmdCafeRoutes.map(route => `${route.method} ${route.path}`), ['post /pmd/cafe/weekly/results', 'get /pmd/cafe/weekly/board']);
            for (const route of pmdCafeRoutes) {
                assert.ok(pmdRoutes.includes(route), route.operationId);
                assert.deepEqual(route.tags, ['PmdCafe'], route.operationId);
                assert.deepEqual(route.security, [{ cookieAuth: [] }], route.operationId);
                assert.match(route.description, /client's\s+word/, route.operationId);
            }
        });

        await it('records a result with no Idempotency-Key, answers the best, and refuses a closed week 409', () => {
            assert.equal(pmdRecordCafeWeeklyResult.body, pmd.CafeWeeklyResultRequestSchema);
            assert.equal(pmdRecordCafeWeeklyResult.responses[201].body, pmd.CafeWeeklyBestSchema);
            assert.equal((pmdRecordCafeWeeklyResult as { headers?: unknown }).headers, undefined);
            assert.deepEqual(statusesOf(pmdRecordCafeWeeklyResult), ['201', '400', '401', '409', '429']);
            assert.ok(pmdRecordCafeWeeklyResult.responses[pmd.CAFE_WEEKLY_ERROR_STATUS[weekClosed]].description.includes(weekClosed));
            assert.ok(pmdRecordCafeWeeklyResult.description.includes(weekClosed));
            assert.ok(pmdRecordCafeWeeklyResult.responses[429].description.includes('`cafe-weekly-result`'));
        });

        await it('reads the board by week key alone', () => {
            assert.equal(pmdGetCafeWeeklyBoard.responses[200].body, pmd.CafeWeeklyBoardResponseSchema);
            assert.deepEqual(statusesOf(pmdGetCafeWeeklyBoard), ['200', '400', '401', '429']);
            assert.ok(pmdGetCafeWeeklyBoard.responses[429].description.includes('`cafe-weekly-board`'));
            assert.notEqual(pmdGetCafeWeeklyBoard.query, pmd.CafeWeeklyBoardQuerySchema);
            assert.deepEqual(pmdGetCafeWeeklyBoard.query.shape, pmd.CafeWeeklyBoardQuerySchema.shape);
            assert.deepEqual(pmdGetCafeWeeklyBoard.query.parse({ key: '2026-W52' }), { key: '2026-W52' });
            for (const query of [{}, { key: '2026-12-23' }, { key: '2026-W5' }]) {
                assert.equal(pmdGetCafeWeeklyBoard.query.safeParse(query).success, false, JSON.stringify(query));
            }
        });
    });

    await describe('the lantern wall, /pmd/lanterns', async () => {
        const { pmdGetLanternWall, pmdPutMyLantern, pmdLanternsRoutes } = pmd.pmdLanterns;
        const statusesOf = (route: { responses: object }) => Object.keys(route.responses).sort();

        await it('are two PMD routes under the PmdLanterns tag, after the story\'s', () => {
            assert.deepEqual(pmdLanternsRoutes, [pmdGetLanternWall, pmdPutMyLantern]);
            assert.deepEqual(pmdLanternsRoutes.map(route => `${route.method} ${route.path}`), ['get /pmd/lanterns', 'put /pmd/lanterns/mine']);
            for (const route of pmdLanternsRoutes) {
                assert.ok(pmdRoutes.includes(route), route.operationId);
                assert.deepEqual(route.tags, ['PmdLanterns'], route.operationId);
            }
            const story = pmd.pmdStory.pmdStoryRoutes;
            assert.equal(pmdRoutes.indexOf(pmdGetLanternWall), pmdRoutes.indexOf(story[story.length - 1]!) + 1);
        });

        await it('reads the wall to anyone, a session optional, never cached, under lantern-read', () => {
            assert.deepEqual(pmdGetLanternWall.security, [{}, { cookieAuth: [] }]);
            assert.equal(pmdGetLanternWall.responses[200].body, pmd.LanternWallResponseSchema);
            assert.ok('Cache-Control' in pmdGetLanternWall.responses[200].headers.shape);
            assert.ok(pmdGetLanternWall.responses[200].headers.shape['Cache-Control'].description?.includes('no-store'));
            assert.deepEqual(statusesOf(pmdGetLanternWall), ['200', '429']);
            assert.ok(pmdGetLanternWall.responses[429].description.includes('lantern-read'));
        });

        await it('writes the account\'s one lantern by PUT, for a session only, refusing unknown and retired words 400', () => {
            assert.deepEqual(pmdPutMyLantern.security, [{ cookieAuth: [] }]);
            assert.equal(pmdPutMyLantern.body, pmd.PutMyLanternRequestSchema);
            assert.equal(pmdPutMyLantern.responses[200].body, pmd.MyLanternResponseSchema);
            assert.equal((pmdPutMyLantern as { headers?: unknown }).headers, undefined, 'no Idempotency-Key: the body is the whole lantern');
            assert.deepEqual(statusesOf(pmdPutMyLantern), ['200', '400', '401', '429']);
            for (const code of pmd.LANTERN_ERROR_CODES) {
                assert.ok(pmdPutMyLantern.responses[400].description.includes(code), code);
                assert.ok(pmdPutMyLantern.description.includes(code), code);
            }
            assert.ok(pmdPutMyLantern.responses[429].description.includes('lantern-write'));
        });
    });

    await describe('the register\'s egg mint, POST /pmd/registry/egg (doc 91 EG-2)', async () => {
        const { pmdMintEgg, pmdRegisterRoutes } = pmd.pmdRegister;

        await it('is a register route for a session only, under registry-write, answering as every mint does', () => {
            assert.ok(pmdRegisterRoutes.includes(pmdMintEgg));
            assert.ok(pmdRoutes.includes(pmdMintEgg));
            assert.equal(`${pmdMintEgg.method} ${pmdMintEgg.path}`, 'post /pmd/registry/egg');
            assert.deepEqual(pmdMintEgg.tags, ['PmdRegister']);
            assert.deepEqual(pmdMintEgg.security, [{ cookieAuth: [] }]);
            assert.equal(pmdMintEgg.body, pmd.MintEggRequestSchema);
            assert.equal(pmdMintEgg.responses[201].body, pmd.MintResponseSchema);
            assert.deepEqual(Object.keys(pmdMintEgg.responses).sort(), ['201', '400', '401', '404', '409', '429']);
            assert.ok(pmdMintEgg.responses[429].description.includes('registry-write'));
        });

        await it('documents its refusals, and that the coat is the server\'s', () => {
            assert.match(pmdMintEgg.responses[400].description, /no Egg/);
            assert.match(pmdMintEgg.responses[400].description, /cannot hatch/);
            assert.match(pmdMintEgg.responses[404].description, /turned in/);
            assert.match(pmdMintEgg.responses[409].description, /due instant \(the `message` names it\)/);
            assert.match(pmdMintEgg.responses[409].description, /roster is full/);
            assert.match(pmdMintEgg.description, /The server rolls the coat/);
            assert.match(pmdMintEgg.description, /shows the returned row's coat/);
            assert.match(pmdMintEgg.description, /eggHatchDueAt/);
            assert.match(pmdMintEgg.description, /boardEgg/);
        });

        await it('takes a notice id of at most 64 characters and a species, and no coat', () => {
            const body = { missionId: 'daily-2026-12-15-3', species: 'Pichu' };
            assert.deepEqual(pmd.MintEggRequestSchema.parse(body), body);
            assert.deepEqual(pmd.MintEggRequestSchema.parse({ ...body, shiny: true }), body, 'a coat the client names is stripped');
            assert.equal(pmd.MintEggRequestSchema.safeParse({ ...body, missionId: 'x'.repeat(64) }).success, true);
            assert.equal(pmd.MintEggRequestSchema.safeParse({ ...body, missionId: 'x'.repeat(65) }).success, false);
            assert.equal(pmd.MintEggRequestSchema.safeParse({ missionId: body.missionId }).success, false);
            assert.equal(pmd.MintEggRequestSchema.safeParse({ species: body.species }).success, false);
        });
    });

    await describe('the block routes, /pmd/friends/blocks', async () => {
        const { pmdBlockPlayer, pmdBlockWorldPlayer, pmdFriendsRoutes, pmdListBlocks, pmdUnblockPlayer, pmdSendFriendRequest, pmdSendWorldFriendRequest } = pmd.pmdFriends;
        const blockRoutes = [pmdListBlocks, pmdBlockPlayer, pmdBlockWorldPlayer, pmdUnblockPlayer];
        /** The friend error codes a route's refusals name in their descriptions, the throttle's `rate-limited` aside. */
        const codesOf = (route: { readonly responses: Readonly<Record<string, { readonly description: string } | undefined>> }): string[] => {
            const { responses } = route;
            const text = Object.entries(responses).filter(([status]) => /^[45]/.test(status) && status !== '429').map(([, response]) => response?.description ?? '').join(' ');
            return pmd.FRIEND_ERROR_CODES.filter(code => new RegExp(`\`${code}\``).test(text));
        };

        await it('are four friends routes, signed in and tagged PmdFriends', () => {
            assert.deepEqual(blockRoutes.map(route => `${route.method} ${route.path}`), [
                'get /pmd/friends/blocks',
                'put /pmd/friends/blocks/{userId}',
                'put /pmd/friends/blocks/world',
                'delete /pmd/friends/blocks/{userId}',
            ]);
            for (const route of blockRoutes) {
                assert.ok(pmdFriendsRoutes.includes(route), route.operationId);
                assert.ok(pmdRoutes.includes(route), route.operationId);
                assert.deepEqual(route.tags, ['PmdFriends'], route.operationId);
                assert.deepEqual(route.security, [{ cookieAuth: [] }], route.operationId);
                assert.ok('Retry-After' in route.responses[429].headers.shape, route.operationId);
            }
        });

        await it('list the blocked players by card', () => {
            assert.equal(pmdListBlocks.responses[200].body, pmd.BlocksResponseSchema);
            assert.deepEqual(Object.keys(pmdListBlocks.responses).sort(), ['200', '401', '429']);
        });

        await it('block by user id or by a world card token, refusing self, gone players and the limit', () => {
            assert.equal(pmdBlockWorldPlayer.body, pmd.BlockWorldPlayerSchema);
            assert.deepEqual(pmdBlockPlayer.params.parse({ userId: '42' }), { userId: 42 });
            assert.equal(pmdBlockPlayer.params.safeParse({ userId: 'world' }).success, false);
            for (const route of [pmdBlockPlayer, pmdBlockWorldPlayer]) {
                assert.deepEqual(Object.keys(route.responses).sort(), ['204', '400', '401', '404', '409', '429'], route.operationId);
                assert.deepEqual(codesOf(route).sort(), ['block-limit', 'player-gone', 'self-request'], route.operationId);
                // A block ends the friendship as pmdRemoveFriend does, and its requests both ways.
                assert.match(route.description, /pmdRemoveFriend/, route.operationId);
                assert.match(route.description, /refunded/, route.operationId);
                assert.match(route.description, /pending friend requests between the two,\s+either way/, route.operationId);
            }
        });

        await it('unblock idempotently, with no code of its own', () => {
            assert.deepEqual(Object.keys(pmdUnblockPlayer.responses).sort(), ['204', '400', '401', '429']);
            assert.deepEqual(pmdUnblockPlayer.params.parse({ userId: '42' }), { userId: 42 });
        });

        await it('a request to a blocked account is refused; one from a blocked account is answered 204 and dropped', () => {
            for (const route of [pmdSendFriendRequest, pmdSendWorldFriendRequest]) {
                assert.ok(codesOf(route).includes('blocked'), route.operationId);
                assert.match(route.description, /answered 204, as if\s+sent, and dropped/, route.operationId);
            }
        });

        await it('interpolate their shared paragraphs without breaking the dedent', () => {
            for (const route of [...blockRoutes, pmdSendFriendRequest, pmdSendWorldFriendRequest]) {
                assert.ok(!/^[ \t]/m.test(route.description), `${route.operationId}: no indented line`);
            }
        });
    });

    await describe('pmdSchemas', async () => {
        await it('names every schema the library exports, and the routes\' own components', () => {
            assert.equal(pmdSchemas.PmdSaveBlob, pmd.PmdSaveBlobSchema);
            assert.equal(pmdSchemas.PmdHome, pmd.PmdHomeSchema);
            assert.equal(pmdSchemas.PmdErrorResponse, PmdErrorResponse);
            assert.equal(pmdSchemas.PmdHomeUpload, pmd.PmdHomeUpload);
            assert.equal(pmdSchemas.PmdMarketAck, pmd.PmdMarketAck);
            assert.equal(pmdSchemas.PmdRegistryPage, pmd.PmdRegistryPage);
            assert.equal(pmdSchemas.PmdSignedSaveFile, pmd.PmdSignedSaveFileSchema);
            assert.equal(pmdSchemas.PmdSaveStamp, pmd.SaveStampSchema);
            assert.equal(pmdSchemas.PmdOnlineStanding, pmd.OnlineStandingSchema);
            assert.equal(pmdSchemas.PmdPlayerNotice, pmd.PlayerNoticeSchema);
            assert.equal(pmdSchemas.PmdWorldTicketRequest, pmd.WorldTicketRequestSchema);
            assert.equal(pmdSchemas.PmdSaveAdjusted, pmd.SaveAdjustedSchema);
            for (const alias of pmd.PMD_SCHEMA_ALIASES) {
                assert.ok(!(`Pmd${alias.slice(0, -'Schema'.length)}` in pmdSchemas), `${alias} is an alias, not a component`);
            }
        });
    });
}

void runTests();
