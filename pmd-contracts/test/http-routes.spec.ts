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
    pmdDaily: pmd.pmdDaily,
    pmdDevTools: pmd.pmdDevTools,
    pmdFriends: pmd.pmdFriends,
    pmdGifts: pmd.pmdGifts,
    pmdHome: pmd.pmdHome,
    pmdMarket: pmd.pmdMarket,
    pmdMinecraftRaid: pmd.pmdMinecraftRaid,
    pmdMinecraftTravel: pmd.pmdMinecraftTravel,
    pmdPatchNotes: pmd.pmdPatchNotes,
    pmdPopulation: pmd.pmdPopulation,
    pmdRegister: pmd.pmdRegister,
    pmdRescue: pmd.pmdRescue,
    pmdSave: pmd.pmdSave,
    pmdStory: pmd.pmdStory,
    pmdTransfer: pmd.pmdTransfer,
    pmdWares: pmd.pmdWares,
    pmdWiki: pmd.pmdWiki,
    pmdWorld: pmd.pmdWorld,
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

        await it('each carry a description, a PMD tag and at least one 4xx, every refusal a PmdErrorResponse', () => {
            for (const route of pmdRoutes) {
                const name = route.operationId;
                assert.ok(route.description !== undefined && route.description.trim().length > 0, `${name}: description`);
                assert.ok(route.tags.length > 0 && route.tags.every(tag => PMD_TAGS.test(tag)), `${name}: tags ${route.tags.join()}`);
                if (!(name in PUBLIC_READS)) assert.match(name, /^(pmd|minecraftTravel|minecraftRaid)[A-Z]/);
                const statuses = Object.keys(route.responses);
                assert.ok(statuses.some(status => status.startsWith('4')), `${name}: no 4xx`);
                for (const status of statuses.filter(status => /^[45]/.test(status))) {
                    assert.equal(route.responses[status as keyof typeof route.responses]?.body, PmdErrorResponse, `${name} ${status}`);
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
            for (const alias of pmd.PMD_SCHEMA_ALIASES) {
                assert.ok(!(`Pmd${alias.slice(0, -'Schema'.length)}` in pmdSchemas), `${alias} is an alias, not a component`);
            }
        });
    });
}

void runTests();
