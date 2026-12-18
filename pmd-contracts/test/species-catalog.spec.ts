import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import {
    EVOLUTION_EDGES,
    REGISTER_FORM_SWAPS,
    SPECIES_CATALOG,
    SPECIES_CATALOG_VERSION,
    findSpecies,
    isForwardEvolution,
    speciesById,
    speciesByName,
    toShowdownId,
} from '../src';

void describe('species catalogue', () => {
    void it('holds every national dex number once or more, ids unique and edges resolving', () => {
        assert.match(SPECIES_CATALOG_VERSION, /^[a-f0-9]{64}$/);
        const dex = new Set(SPECIES_CATALOG.map(entry => entry.dexNo));
        for (let n = 1; n <= 1025; n++) assert.ok(dex.has(n), `dex ${n}`);
        assert.equal(dex.size, 1025);
        const ids = new Set(SPECIES_CATALOG.map(entry => entry.id));
        assert.equal(ids.size, SPECIES_CATALOG.length);
        for (const entry of SPECIES_CATALOG) {
            assert.equal(toShowdownId(entry.name), entry.id);
            const base = speciesById(entry.baseSpecies);
            assert.equal(base?.dexNo, entry.dexNo, entry.id);
            for (const ref of [entry.prevo, ...entry.evos]) {
                if (ref !== null) assert.ok(speciesById(ref), `${entry.id} → ${ref}`);
            }
            // An evo's prevo is this entry or another forme of it (Burmy-Sandy → Wormadam-Sandy, whose prevo is Burmy).
            for (const evo of entry.evos) {
                const prevo = speciesById(speciesById(evo)!.prevo ?? '');
                assert.equal(prevo?.baseSpecies, entry.baseSpecies, evo);
            }
        }
        assert.ok(Object.isFrozen(SPECIES_CATALOG));
    });

    void it('looks up by showdown id and by @pkmn name', () => {
        assert.equal(speciesById('raichualola')?.name, 'Raichu-Alola');
        assert.equal(speciesById('Raichu-Alola')?.id, 'raichualola', 'normalised first');
        assert.equal(speciesByName('Raichu-Alola')?.dexNo, 26);
        assert.equal(speciesByName('raichualola'), undefined, 'names are exact');
        assert.equal(speciesByName('Farfetch’d')?.id, 'farfetchd');
        assert.equal(speciesByName('Flabébé')?.id, 'flabebe');
        assert.equal(findSpecies('Mr. Mime')?.id, 'mrmime');
        assert.equal(findSpecies('mrmime')?.name, 'Mr. Mime');
        assert.equal(speciesById('charizardmegax')?.battleOnly, true);
        assert.equal(speciesById('charizard')?.battleOnly, false);
        for (const name of ['constructor', '__proto__', 'toString', '', 'fakemon']) {
            assert.equal(findSpecies(name), undefined, name);
        }
    });

    void it('isForwardEvolution: forward along the prevo chain, or a forme change, and nothing else', () => {
        const forward: [string, string][] = [
            ['Charmander', 'Charmeleon'],
            ['Charmander', 'Charizard'],
            ['Pichu', 'Raichu-Alola'],
            ['eevee', 'sylveon'],
            ['Meowth-Galar', 'Perrserker'],
            ['Farfetch’d-Galar', 'Sirfetch’d'],
            ['Wooper-Paldea', 'Clodsire'],
            ['Rotom', 'Rotom-Wash'],
            ['Rotom-Wash', 'Rotom'],
            ['Gimmighoul-Roaming', 'Gholdengo'],
        ];
        for (const [from, to] of forward)
            assert.equal(isForwardEvolution(from, to), true, `${from} → ${to}`);
        const not: [string, string][] = [
            ['Charizard', 'Charmander'],
            ['Charizard', 'Charizard'],
            ['Vaporeon', 'Jolteon'],
            ['Farfetch’d', 'Sirfetch’d'],
            ['Wooper', 'Clodsire'],
            ['Charizard', 'Charizard-Mega-X'],
            ['Pikachu', 'Pikachu-Gmax'],
            ['Bulbasaur', 'Rayquaza'],
            ['Pikachu', 'Fakemon'],
            ['constructor', 'Charizard'],
        ];
        for (const [from, to] of not)
            assert.equal(isForwardEvolution(from, to), false, `${from} → ${to}`);
    });

    void it("isForwardEvolution: a cosmetic forme stands for its base species and carries over, as brobot's isStep", () => {
        const forward: [string, string][] = [
            ['Shellos-East', 'Gastrodon-East'],
            ['gastrodoneast', 'gastrodon'],
            ['Shellos', 'Gastrodon'],
            ['Burmy-Trash', 'Mothim'],
            ['Burmy-Trash', 'Wormadam-Trash'],
            ['Burmy-Sandy', 'Wormadam-Sandy'],
            ['Burmy', 'Wormadam'],
            ['Burmy', 'Mothim'],
            ['Deerling-Winter', 'Sawsbuck'],
            ['Shellos-East', 'Shellos'],
            ['Pikachu', 'Raichu-Alola'],
            ['Rockruff-Dusk', 'Lycanroc-Dusk'],
            ['Rockruff', 'Lycanroc-Midnight'],
        ];
        for (const [from, to] of forward)
            assert.equal(isForwardEvolution(from, to), true, `${from} → ${to}`);
        const not: [string, string][] = [
            ['Shellos-East', 'Gastrodon'],
            ['Shellos', 'Gastrodon-East'],
            ['Burmy-Trash', 'Wormadam'],
            ['Burmy-Trash', 'Wormadam-Sandy'],
            ['Burmy', 'Wormadam-Trash'],
            ['Gastrodon-East', 'Shellos-East'],
            ['Rattata-Alola', 'Raticate'],
            ['Meowth-Galar', 'Persian'],
            ['Rockruff-Dusk', 'Lycanroc'],
        ];
        for (const [from, to] of not)
            assert.equal(isForwardEvolution(from, to), false, `${from} → ${to}`);
    });

    void it("agrees with PMD's own evolution edges", () => {
        // PMD evolves Rockruff into the Lycanroc form of the hour (owner,
        // 2026-12-14, #73 / ticket #6648): an edge into a form-swap sibling
        // holds when the catalogue has the edge into that group's base form.
        const hourForm = (from: string, to: string) =>
            REGISTER_FORM_SWAPS.some(group => group.includes(to) && isForwardEvolution(from, group[0]));
        for (const [to, edge] of Object.entries(EVOLUTION_EDGES)) {
            for (const from of edge.from) {
                assert.equal(isForwardEvolution(from, to) || hourForm(from, to), true, `${from} → ${to}`);
            }
            assert.equal(findSpecies(to)?.dexNo, edge.dexNo, to);
        }
    });
});
