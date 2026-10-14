import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import {
    NATURE_STARTERS, PARTNER_CANDIDATES, REGISTER_SPECIES_DEX,
    isPartnerCandidate, isStarterForNature, registerDexNo, registerEvolution,
} from '../src';

async function runTests(): Promise<void> {
    await describe('register authority', async () => {
        await it('accepts the mintable dex numbers, nature pairs and partner shortlist', () => {
            assert.equal(registerDexNo('Riolu'), 447);
            assert.equal(registerDexNo('Bulbasaur'), 1);
            assert.equal(registerDexNo('Rayquaza'), null);
            for (const [species, dexNo] of Object.entries(REGISTER_SPECIES_DEX)) {
                assert.equal(registerDexNo(species), dexNo);
            }
            for (const [nature, pair] of Object.entries(NATURE_STARTERS)) {
                for (const species of pair) assert.equal(isStarterForNature(nature, species), true);
            }
            assert.equal(isStarterForNature('Hardy', 'Pikachu'), false);
            assert.equal(isStarterForNature('Invented', 'Torchic'), false);
            for (const species of PARTNER_CANDIDATES) assert.equal(isPartnerCandidate(species), true);
            assert.equal(isPartnerCandidate('Rayquaza'), false);
        });

        await it('adopts authoritative dex numbers for direct and transitive forward evolution', () => {
            assert.deepEqual(registerEvolution('Charmander', 'Charmeleon'), { species: 'Charmeleon', dexNo: 5 });
            assert.deepEqual(registerEvolution('Charmander', 'Charizard'), { species: 'Charizard', dexNo: 6 });
            assert.deepEqual(registerEvolution('Eevee', 'Vaporeon'), { species: 'Vaporeon', dexNo: 134 });
            for (const [registered, claimed] of [
                ['Charmander', 'Charmander'], ['Charizard', 'Charmander'],
                ['Vaporeon', 'Jolteon'], ['Bulbasaur', 'Rayquaza'],
            ]) assert.equal(registerEvolution(registered, claimed), null);
        });

        await it('refuses prototype names across lookups and both evolution arguments without throwing', () => {
            for (const name of ['constructor', 'toString', '__proto__']) {
                assert.equal(registerDexNo(name), null);
                assert.equal(isStarterForNature(name, 'Torchic'), false);
                assert.equal(isStarterForNature('Hardy', name), false);
                assert.equal(isPartnerCandidate(name), false);
                assert.equal(registerEvolution(name, 'Charizard'), null);
                assert.equal(registerEvolution('Charmander', name), null);
                assert.equal(registerEvolution(name, name), null);
            }
        });
    });
}

runTests().catch((error: unknown) => {
    console.error(error);
    process.exitCode = 1;
});
