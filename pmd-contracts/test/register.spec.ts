import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import {
    NATURE_STARTERS, PARTNER_CANDIDATES, REGISTER_FORM_SWAPS, REGISTER_SPECIES_DEX, RegisteredPokemonSchema,
    isPartnerCandidate, isStarterForNature, registerDexNo, registerEvolution, registerFormChange,
    registerSpeciesChange,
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

        await it('lets a usual form become its regional form, the region being the Spring\'s to enforce', () => {
            // #6996: a registered quiz-starter Cubone evolved into Marowak-Alola at Saltlight.
            assert.deepEqual(registerEvolution('Cubone', 'Marowak-Alola'), { species: 'Marowak-Alola', dexNo: 105 });
            assert.deepEqual(registerEvolution('Pikachu', 'Raichu-Alola'), { species: 'Raichu-Alola', dexNo: 26 });
            assert.deepEqual(registerSpeciesChange('Cubone', 'Marowak-Alola'), { species: 'Marowak-Alola', dexNo: 105 });
            // Still forward and along the line: no regional form of another line, nor back.
            assert.equal(registerEvolution('Pikachu', 'Weezing-Galar'), null);
            assert.equal(registerEvolution('Cubone', 'Raichu-Alola'), null);
            assert.equal(registerEvolution('Marowak-Alola', 'Cubone'), null);
            assert.equal(registerEvolution('Marowak', 'Marowak-Alola'), null);
        });

        await it('changes between Lycanroc forms in any direction, with the table\'s dex number', () => {
            const lycanroc = ['Lycanroc', 'Lycanroc-Dusk', 'Lycanroc-Midnight'];
            assert.deepEqual(REGISTER_FORM_SWAPS, [lycanroc]);
            for (const registered of lycanroc) {
                for (const claimed of lycanroc) {
                    if (registered === claimed) continue;
                    const expected = { species: claimed, dexNo: 745 };
                    assert.deepEqual(registerFormChange(registered, claimed), expected);
                    assert.deepEqual(registerSpeciesChange(registered, claimed), expected);
                }
            }
        });

        await it('refuses a form change to the same species or out of the group', () => {
            for (const [registered, claimed] of [
                ['Lycanroc', 'Lycanroc'], ['Lycanroc-Dusk', 'Lycanroc-Dusk'],
                ['Lycanroc', 'Rockruff'], ['Lycanroc-Midnight', 'Rockruff'], ['Lycanroc', 'Charizard'],
                ['Rockruff', 'Lycanroc'], ['Charizard', 'Lycanroc'], ['Vaporeon', 'Jolteon'],
            ]) assert.equal(registerFormChange(registered, claimed), null, `${registered} -> ${claimed}`);
            for (const [registered, claimed] of [
                ['Lycanroc', 'Lycanroc'], ['Lycanroc', 'Rockruff'], ['Lycanroc', 'Charizard'],
                ['Lycanroc-Dusk', 'Rockruff'], ['Vaporeon', 'Jolteon'],
            ]) assert.equal(registerSpeciesChange(registered, claimed), null, `${registered} -> ${claimed}`);
        });

        await it('a species change keeps every forward evolution', () => {
            for (const [registered, claimed, dexNo] of [
                ['Charmander', 'Charmeleon', 5], ['Charmander', 'Charizard', 6], ['Eevee', 'Vaporeon', 134],
                ['Rockruff', 'Lycanroc', 745], ['Rockruff', 'Lycanroc-Dusk', 745], ['Rockruff', 'Lycanroc-Midnight', 745],
            ] as const) {
                assert.deepEqual(registerSpeciesChange(registered, claimed), { species: claimed, dexNo });
                assert.deepEqual(registerSpeciesChange(registered, claimed), registerEvolution(registered, claimed));
            }
            assert.equal(registerSpeciesChange('Charizard', 'Charmander'), null);
            assert.equal(registerSpeciesChange('Bulbasaur', 'Rayquaza'), null);
        });

        await it('a row may say the exact form it arrived as; an older server omits it', () => {
            const row = {
                id: '6b0a8f4e-2c1d-4e3f-9a8b-7c6d5e4f3a2b', holder: 'roster', species: 'Venusaur',
                dexNo: 3, shiny: false, gender: 'F', origin: 'minecraft', status: 'active',
                mirror: null, mirrorHash: null, releasedAt: null, createdAt: '2026-11-05T00:00:00.000Z',
            };
            const arrivedAs = { id: 'venusaurmega', name: 'Venusaur-Mega' };
            assert.deepEqual(RegisteredPokemonSchema.parse({ ...row, arrivedAs }).arrivedAs, arrivedAs);
            assert.equal(RegisteredPokemonSchema.parse({ ...row, arrivedAs: null }).arrivedAs, null);
            assert.equal(Object.hasOwn(RegisteredPokemonSchema.parse(row), 'arrivedAs'), false);
            for (const bad of [{ id: 'Venusaur-Mega', name: 'x' }, { id: 'venusaurmega', name: '' }, 'venusaurmega']) {
                assert.equal(RegisteredPokemonSchema.safeParse({ ...row, arrivedAs: bad }).success, false);
            }
        });

        await it('refuses prototype names across lookups and both species-change arguments without throwing', () => {
            for (const name of ['constructor', 'toString', '__proto__']) {
                assert.equal(registerDexNo(name), null);
                assert.equal(isStarterForNature(name, 'Torchic'), false);
                assert.equal(isStarterForNature('Hardy', name), false);
                assert.equal(isPartnerCandidate(name), false);
                assert.equal(registerEvolution(name, 'Charizard'), null);
                assert.equal(registerEvolution('Charmander', name), null);
                assert.equal(registerEvolution(name, name), null);
                assert.equal(registerFormChange(name, 'Lycanroc-Dusk'), null);
                assert.equal(registerFormChange('Lycanroc', name), null);
                assert.equal(registerFormChange(name, name), null);
                assert.equal(registerSpeciesChange(name, 'Lycanroc-Dusk'), null);
                assert.equal(registerSpeciesChange('Lycanroc', name), null);
                assert.equal(registerSpeciesChange(name, name), null);
            }
        });
    });
}

runTests().catch((error: unknown) => {
    console.error(error);
    process.exitCode = 1;
});
