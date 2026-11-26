import assert from 'node:assert/strict';
import { it } from 'node:test';
import { lockedPackage, type PackageLoader } from './pmd-source';
import { resolve } from 'node:path';
import {
    evaluateSpeciesCatalog,
    generateSpeciesCatalog,
    main,
    toId,
} from './generate-species-catalog';

interface FixtureSpecies {
    exists?: boolean;
    id: string;
    name: string;
    num: number;
    baseSpecies?: string;
    forme?: string;
    prevo?: string;
    evos?: string[];
    battleOnly?: string | string[];
    isMega?: boolean;
}

const named: FixtureSpecies[] = [
    { id: 'pichu', name: 'Pichu', num: 172, evos: ['Pikachu'] },
    { id: 'pikachu', name: 'Pikachu', num: 25, prevo: 'Pichu', evos: ['Raichu', 'Raichu-Alola'] },
    { id: 'raichu', name: 'Raichu', num: 26, prevo: 'Pikachu' },
    {
        id: 'raichualola',
        name: 'Raichu-Alola',
        num: 26,
        baseSpecies: 'Raichu',
        forme: 'Alola',
        prevo: 'Pikachu',
    },
    { id: 'charizard', name: 'Charizard', num: 6 },
    {
        id: 'charizardmegax',
        name: 'Charizard-Mega-X',
        num: 6,
        baseSpecies: 'Charizard',
        forme: 'Mega-X',
        battleOnly: 'Charizard',
        isMega: true,
    },
    {
        id: 'charizardgmax',
        name: 'Charizard-Gmax',
        num: 6,
        baseSpecies: 'Charizard',
        forme: 'Gmax',
    },
    { id: 'flabebe', name: 'Flabébé', num: 669 },
    // Out of range or not real: never catalogued.
    { id: 'missingno', name: 'MissingNo.', num: 0 },
    { id: 'pokestarsmeargle', name: 'Pokestar Smeargle', num: -5000 },
    { id: 'fakemon', name: 'Fakemon', num: 1026 },
    { id: 'ghost', name: 'Ghost', num: 100, exists: false },
];
const filler = (count: number): FixtureSpecies[] =>
    Array.from({ length: count }, (_, i) => ({
        id: `filler${i}`,
        name: `Filler${i}`,
        num: (i % 900) + 1,
    }));
const species = [...named, ...filler(1100)];

function packagesFor(
    table: FixtureSpecies[] = species,
    pin = '0.10.10 sha512-fixture==',
): PackageLoader {
    const all = table.map(s => ({
        baseSpecies: s.name,
        forme: '',
        prevo: '',
        evos: [],
        ...s,
    }));
    return name => {
        assert.equal(name, '@pkmn/dex');
        return { pin, exports: { Dex: { species: { all: () => all } } } };
    };
}

const versionOf = (output: string): string =>
    /SPECIES_CATALOG_VERSION = '([a-f0-9]{64})'/.exec(output)![1];
const line = (output: string, id: string): string =>
    output.split('\n').find(l => l.startsWith(`    { id: "${id}",`)) ?? '';

void it('catalogues every species and forme in dex 1..1025 with id edges, formes and battle-only flags', () => {
    const output = evaluateSpeciesCatalog(packagesFor());
    assert.equal(evaluateSpeciesCatalog(packagesFor()), output, 'byte-identical on regeneration');
    assert.equal(
        line(output, 'pikachu'),
        '    { id: "pikachu", name: "Pikachu", dexNo: 25, baseSpecies: "pikachu", forme: "", prevo: "pichu", evos: ["raichu", "raichualola"], battleOnly: false },',
    );
    assert.equal(
        line(output, 'raichualola'),
        '    { id: "raichualola", name: "Raichu-Alola", dexNo: 26, baseSpecies: "raichu", forme: "Alola", prevo: "pikachu", evos: [], battleOnly: false },',
    );
    assert.match(line(output, 'charizardmegax'), /battleOnly: true \},$/);
    assert.match(line(output, 'charizardgmax'), /battleOnly: true \},$/);
    assert.match(line(output, 'flabebe'), /name: "Flabébé"/);
    for (const id of ['missingno', 'pokestarsmeargle', 'fakemon', 'ghost']) {
        assert.equal(line(output, id), '', id);
    }
    assert.match(output, /\/\/ @pkmn\/dex: 0\.10\.10 sha512-fixture==\n/);
    // Sorted by dex number, the base forme first within one.
    const order = [...output.matchAll(/^ {4}\{ id: "([a-z0-9]+)"/gm)].map(m => m[1]);
    assert.ok(order.indexOf('charizard') < order.indexOf('charizardgmax'));
    assert.ok(order.indexOf('raichu') < order.indexOf('raichualola'));
    assert.ok(order.indexOf('raichualola') < order.indexOf('pichu'));
});

void it('moves the version with the pin or the data, and only then', () => {
    const version = versionOf(evaluateSpeciesCatalog(packagesFor()));
    assert.equal(versionOf(evaluateSpeciesCatalog(packagesFor())), version);
    assert.notEqual(
        versionOf(evaluateSpeciesCatalog(packagesFor(species, '0.10.11 sha512-other=='))),
        version,
    );
    const evolved = species.map(s => (s.id === 'raichu' ? { ...s, evos: ['Pichu'] } : s));
    assert.notEqual(versionOf(evaluateSpeciesCatalog(packagesFor(evolved))), version);
});

void it('refuses truncated data, unpinned packages, dangling edges and ids that are not their names', () => {
    assert.throws(() => evaluateSpeciesCatalog(packagesFor(named)), /truncated/);
    assert.throws(
        () => evaluateSpeciesCatalog(packagesFor(species, '0.10.10')),
        /Unpinned package/,
    );
    const dangling = species.map(s => (s.id === 'raichu' ? { ...s, evos: ['Nonexistent'] } : s));
    assert.throws(() => evaluateSpeciesCatalog(packagesFor(dangling)), /Nonexistent/);
    const misnamed = species.map(s => (s.id === 'raichu' ? { ...s, id: 'raichux' } : s));
    assert.throws(() => evaluateSpeciesCatalog(packagesFor(misnamed)), /not its own name/);
    const duplicate = [...species, { id: 'raichu', name: 'Raichu', num: 26 }];
    assert.throws(() => evaluateSpeciesCatalog(packagesFor(duplicate)), /Duplicate species/);
    const prototype = [...species, { id: 'proto', name: '__proto__', num: 5 }];
    assert.throws(() => evaluateSpeciesCatalog(packagesFor(prototype)), /Invalid species name/);
    const offBase = species.map(s =>
        s.id === 'raichualola' ? { ...s, baseSpecies: 'Pikachu' } : s,
    );
    assert.throws(() => evaluateSpeciesCatalog(packagesFor(offBase)), /disagree on dex number/);
    assert.throws(
        () => evaluateSpeciesCatalog(() => ({ pin: '1 sha512-x==', exports: {} })),
        /Dex\.species\.all/,
    );
});

void it('folds names to the dex id, diacritics included', () => {
    assert.equal(toId('Flabébé'), 'flabebe');
    assert.equal(toId('Farfetch’d-Galar'), 'farfetchdgalar');
    assert.equal(toId('Type: Null'), 'typenull');
    assert.equal(toId('Zygarde-10%'), 'zygarde10');
});

const lockfileFor = (importer: string): string =>
    [
        'importers:',
        '',
        `  ${importer}:`,
        '    dependencies:',
        "      '@pkmn/dex':",
        '        specifier: ^0.10.6',
        '        version: 0.10.10',
        '',
        'packages:',
        '',
        "  '@pkmn/dex@0.10.10':",
        '    resolution: {integrity: sha512-abc+/=}',
        '',
    ].join('\n');

void it("reads the version pmd-online's own lockfile pins, or a root lockfile's apps/pmd-online importer", () => {
    const pinned = { version: '0.10.10', integrity: 'sha512-abc+/=' };
    assert.deepEqual(lockedPackage({ text: lockfileFor('.'), importer: '.' }, '@pkmn/dex'), pinned);
    assert.deepEqual(
        lockedPackage(
            { text: lockfileFor('apps/pmd-online'), importer: 'apps/pmd-online' },
            '@pkmn/dex',
        ),
        pinned,
    );
    // The layout decides the importer: a root lockfile has no `.` pin of pmd-online's.
    assert.throws(
        () => lockedPackage({ text: lockfileFor('apps/pmd-online'), importer: '.' }, '@pkmn/dex'),
        /Lockfile has no \. importer/,
    );
});

void it('requires an explicit verified PMD source, like the other catalogues', () => {
    assert.throws(() => main([]), /Usage/);
    assert.throws(() => main(['--check']), /Usage/);
    assert.throws(() => main(['--source', 'x', '--write']), /Usage/);
    assert.throws(
        () => generateSpeciesCatalog(resolve(__dirname, '../../../../..'), () => ''),
        /canonical PMD repository/,
    );
});
