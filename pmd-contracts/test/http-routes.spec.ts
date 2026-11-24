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
const PMD_TAGS = /^(Pmd[A-Z]\w*|MinecraftTravel)$/;

/** Every module namespace the root exports (`pmdSave` is `src/http/pmd-save/routes.ts`). */
const NAMESPACES = {
    pmdDaily: pmd.pmdDaily,
    pmdDevTools: pmd.pmdDevTools,
    pmdFriends: pmd.pmdFriends,
    pmdGifts: pmd.pmdGifts,
    pmdHome: pmd.pmdHome,
    pmdMarket: pmd.pmdMarket,
    pmdMinecraftTravel: pmd.pmdMinecraftTravel,
    pmdPatchNotes: pmd.pmdPatchNotes,
    pmdPopulation: pmd.pmdPopulation,
    pmdRegister: pmd.pmdRegister,
    pmdRescue: pmd.pmdRescue,
    pmdSave: pmd.pmdSave,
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
                assert.match(name, /^(pmd|minecraftTravel)[A-Z]/);
                const statuses = Object.keys(route.responses);
                assert.ok(statuses.some(status => status.startsWith('4')), `${name}: no 4xx`);
                for (const status of statuses.filter(status => /^[45]/.test(status))) {
                    assert.equal(route.responses[status as keyof typeof route.responses]?.body, PmdErrorResponse, `${name} ${status}`);
                }
            }
        });

        await it('take a session, except the public reads and the signed channel', () => {
            for (const route of pmdRoutes) {
                const schemes = (route.security ?? []).flatMap(requirement => Object.keys(requirement));
                if (route.path.startsWith('/internal/')) assert.deepEqual(schemes, ['minecraftTravelSignature'], route.operationId);
                else assert.ok(schemes.every(scheme => scheme === 'cookieAuth'), `${route.operationId}: ${schemes.join()}`);
                if (route.security !== undefined && route.security.length > 0 && !route.path.startsWith('/internal/')) {
                    assert.ok(schemes.includes('cookieAuth'), route.operationId);
                }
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
            for (const alias of pmd.PMD_SCHEMA_ALIASES) {
                assert.ok(!(`Pmd${alias.slice(0, -'Schema'.length)}` in pmdSchemas), `${alias} is an alias, not a component`);
            }
        });
    });
}

void runTests();
