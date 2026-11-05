import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { it } from 'node:test';
import {
    RULES,
    SOURCE,
    evaluateCobblemonForms,
    loadSpeciesCatalog,
    main,
    toId,
    type CatalogueRow,
    type FormRow,
    type FormRules,
} from './generate-cobblemon-forms';

interface FixtureEntry {
    id: string;
    dexNo: number;
    baseSpecies?: string;
    battleOnly?: boolean;
}

const entries: FixtureEntry[] = [
    { id: 'bulbasaur', dexNo: 1 },
    { id: 'pikachu', dexNo: 25 },
    { id: 'pikachugmax', dexNo: 25, baseSpecies: 'pikachu', battleOnly: true },
    { id: 'raichu', dexNo: 26 },
    { id: 'raichualola', dexNo: 26, baseSpecies: 'raichu' },
    { id: 'unown', dexNo: 201 },
    { id: 'darmanitan', dexNo: 555 },
    { id: 'darmanitangalar', dexNo: 555, baseSpecies: 'darmanitan' },
    { id: 'darmanitangalarzen', dexNo: 555, baseSpecies: 'darmanitan', battleOnly: true },
    { id: 'vivillon', dexNo: 666 },
    { id: 'vivillonmodern', dexNo: 666, baseSpecies: 'vivillon' },
    { id: 'meowstic', dexNo: 678 },
    { id: 'meowsticf', dexNo: 678, baseSpecies: 'meowstic' },
    { id: 'zygarde', dexNo: 718 },
    { id: 'zygarde10', dexNo: 718, baseSpecies: 'zygarde' },
    { id: 'necrozma', dexNo: 800 },
    { id: 'necrozmaduskmane', dexNo: 800, baseSpecies: 'necrozma' },
    { id: 'necrozmaultra', dexNo: 800, baseSpecies: 'necrozma', battleOnly: true },
];

function catalogFor(
    table: FixtureEntry[] = entries,
    version = 'a'.repeat(64),
    dex = '0.10.10',
): string {
    return [
        `// @pkmn/dex: ${dex} sha512-fixture==`,
        `export const SPECIES_CATALOG_VERSION = '${version}';`,
        'export const SPECIES_CATALOG = Object.freeze([',
        ...table.map(
            e =>
                `    { id: "${e.id}", dexNo: ${e.dexNo}, baseSpecies: "${
                    e.baseSpecies ?? e.id
                }", battleOnly: ${e.battleOnly ?? false} },`,
        ),
        ']);',
        '',
    ].join('\n');
}

interface FixtureForm {
    species: string;
    dex: number;
    implemented: boolean;
    form: string;
    formOnlyShowdownId: string;
    standard: boolean;
    formAspects: string[];
    modShowdownId: string;
    cobblemonShowdownId: string;
    catalogue: { battleOnly: string | string[] | null; changesFrom: string | null };
}

function form(
    species: string,
    dex: number,
    name = 'Normal',
    extra: Partial<FixtureForm> = {},
): FixtureForm {
    const standard = name === 'Normal';
    const formOnly = extra.formOnlyShowdownId ?? toId(name);
    return {
        species: `cobblemon:${species}`,
        dex,
        implemented: true,
        form: name,
        formOnlyShowdownId: formOnly,
        standard,
        formAspects: [],
        modShowdownId: species + formOnly,
        cobblemonShowdownId: standard ? species : species + formOnly,
        catalogue: { battleOnly: null, changesFrom: null },
        ...extra,
    };
}

const forms: FixtureForm[] = [
    form('bulbasaur', 1),
    form('pikachu', 25),
    form('pikachu', 25, 'Gmax', {
        formAspects: ['gmax'],
        catalogue: { battleOnly: null, changesFrom: 'Pikachu' },
    }),
    form('pikachu', 25, 'Alola-Bias', { formAspects: ['region-bias-alola'] }),
    form('raichu', 26, 'Normal', { implemented: false }),
    form('raichu', 26, 'Alola', { implemented: false, formAspects: ['alolan'] }),
    form('unown', 201),
    form('unown', 201, '!', { formOnlyShowdownId: '', formAspects: ['character-!'] }),
    form('darmanitan', 555),
    form('darmanitan', 555, 'Galar', { formAspects: ['galarian', 'standard-mode'] }),
    form('darmanitan', 555, 'Galar-Zen', {
        formAspects: ['zen-mode', 'galarian'],
        catalogue: { battleOnly: 'Darmanitan-Galar', changesFrom: 'Darmanitan-Galar' },
    }),
    form('vivillon', 666),
    form('meowstic', 678),
    form('meowstic', 678, 'F', { formAspects: ['female'] }),
    form('zygarde', 718),
    form('zygarde', 718, '10%-C', { formAspects: ['power-construct', '10-percent'] }),
    form('necrozma', 800),
    form('necrozma', 800, 'Ultra', {
        formAspects: ['ultra-fusion'],
        catalogue: { battleOnly: ['Necrozma-Dawn-Wings', 'Necrozma-Dusk-Mane'], changesFrom: null },
    }),
    form('fakemon', 2000),
];

const aspects = ['female', 'vivillon-wings-modern', 'vivillon-wings-void', 'zen-mode'];

function inventoryFor(
    table: FixtureForm[] = forms,
    patch?: (root: Record<string, unknown>) => void,
): string {
    const root: Record<string, unknown> = {
        schema: 'minecraft-monday/pokemon-forms-inventory@1',
        inputs: {
            server: [
                'Cobblemon 1.7.1 (jar)',
                'Mega Showdown 1.6.3 (jar)',
                'CCC 2.0',
                'Addon (jar)',
            ],
            catalogue: { reconstructedFrom: '@pkmn/dex@0.10.10 (npm)', entries: entries.length },
        },
        summary: { speciesForms: table.length },
        forms: table,
        aspects: aspects.map(aspect => ({ aspect })),
    };
    patch?.(root);
    return JSON.stringify(root, null, 1);
}

const RULES_FIXTURE: FormRules = {
    spellings: { zygarde10c: 'zygarde10' },
    aspectFormes: [{ species: 'vivillon', pattern: /^vivillon-wings-([a-z-]+)$/ }],
};

const sourceFor = (text: string) => ({
    ...SOURCE,
    sha256: createHash('sha256').update(text).digest('hex'),
});

function run(
    inventory = inventoryFor(),
    catalog = catalogFor(),
    rules: FormRules = RULES_FIXTURE,
): { ts: string; json: string; forms: FormRow[]; catalogue: CatalogueRow[]; version: string } {
    const output = evaluateCobblemonForms(inventory, catalog, rules, sourceFor(inventory));
    const parsed = JSON.parse(output.json) as {
        version: string;
        forms: FormRow[];
        catalogue: CatalogueRow[];
    };
    return { ...output, ...parsed };
}

const summary = (row: FormRow): string => `${row.cobblemonId} ${row.bucket} ${row.catalogueId}`;

void it('buckets every form by the id the mod sends', () => {
    const output = run();
    assert.equal(run().ts, output.ts, 'byte-identical on regeneration');
    assert.equal(run().json, output.json);
    assert.deepEqual(output.forms.map(summary), [
        'bulbasaurnormal exact bulbasaur',
        'pikachunormal exact pikachu',
        'pikachualolabias base-only pikachu',
        'pikachugmax battle-only pikachu',
        'raichunormal exact raichu',
        'raichualola exact raichualola',
        'unownnormal exact unown',
        'unown base-only unown',
        'darmanitannormal exact darmanitan',
        'darmanitangalar exact darmanitangalar',
        'darmanitangalarzen battle-only darmanitangalar',
        'vivillonnormal exact vivillon',
        'meowsticnormal exact meowstic',
        'meowsticf exact meowsticf',
        'zygardenormal exact zygarde',
        'zygarde10c mapped zygarde10',
        'necrozmanormal exact necrozma',
        'necrozmaultra battle-only necrozma',
        'fakemonnormal refused null',
    ]);
    const row = (id: string) => output.forms.find(r => r.cobblemonId === id)!;
    assert.deepEqual(row('darmanitangalarzen').aspects, ['galarian', 'zen-mode'], 'sorted');
    assert.equal(row('raichualola').implemented, false);
    assert.equal(row('meowsticnormal').gender, 'M');
    assert.equal(row('meowsticf').gender, 'F');
    assert.equal(row('pikachunormal').gender, null);
    assert.deepEqual(row('vivillonnormal').aspectFormes, [
        { aspect: 'vivillon-wings-modern', catalogueId: 'vivillonmodern' },
    ]);
    assert.match(output.ts, /^export const COBBLEMON_FORMS_VERSION = '([a-f0-9]{64})';$/m);
    assert.ok(output.ts.includes(`COBBLEMON_FORMS_VERSION = '${output.version}'`));
    assert.match(
        output.ts,
        /^\/\/ Cobblemon forms: exact 12, mapped 1, base-only 2, battle-only 3, refused 1\.$/m,
    );
});

void it('maps every non-battle catalogue entry back: exact, nearest or absent', () => {
    const { catalogue, ts } = run();
    assert.deepEqual(
        catalogue.map(r => `${r.catalogueId} ${r.match} ${r.cobblemonId}`),
        [
            'bulbasaur exact bulbasaurnormal',
            'pikachu exact pikachunormal',
            'raichu absent null',
            'raichualola absent null',
            'unown exact unownnormal',
            'darmanitan exact darmanitannormal',
            'darmanitangalar exact darmanitangalar',
            'vivillon exact vivillonnormal',
            'vivillonmodern nearest vivillonnormal',
            'meowstic exact meowsticnormal',
            'meowsticf exact meowsticf',
            'zygarde exact zygardenormal',
            'zygarde10 exact zygarde10c',
            'necrozma exact necrozmanormal',
            'necrozmaduskmane nearest necrozmanormal',
        ],
    );
    // The header lists what Cobblemon lacks, for the design doc to cite.
    assert.ok(
        ts.includes(
            '// nearest (2):\n//   vivillonmodern → vivillonnormal\n//   necrozmaduskmane → necrozmanormal\n',
        ),
    );
    assert.ok(ts.includes('// absent (2):\n//   raichu\n//   raichualola\n'));
});

void it('moves the version with the input, the catalogue or the table, and only then', () => {
    const { version } = run();
    assert.equal(run().version, version);
    assert.notEqual(run(inventoryFor(), catalogFor(entries, 'b'.repeat(64))).version, version);
    const renamed = forms.map(f => (f.form === 'Alola-Bias' ? { ...f, implemented: false } : f));
    assert.notEqual(run(inventoryFor(renamed)).version, version);
});

void it('refuses an input that is not the pinned one, or not the inventory', () => {
    assert.throws(
        () => evaluateCobblemonForms(inventoryFor(), catalogFor(), RULES_FIXTURE),
        /not the pinned docs\/pokemon-forms-inventory\.json/,
    );
    const schema = inventoryFor(forms, root => (root.schema = 'other@1'));
    assert.throws(() => run(schema), /schema/);
    const truncated = inventoryFor(forms, root => (root.summary = { speciesForms: 99 }));
    assert.throws(() => run(truncated), /truncated/);
    const otherDex = inventoryFor(forms, root => {
        (root.inputs as { catalogue: object }).catalogue = {
            reconstructedFrom: '@pkmn/dex@0.10.11 (npm)',
            entries: entries.length,
        };
    });
    assert.throws(() => run(otherDex), /not this catalogue/);
    assert.throws(() => run(inventoryFor(), catalogFor(entries.slice(1))), /not this catalogue/);
    assert.throws(
        () => run(inventoryFor(), catalogFor(entries, 'a'.repeat(64), '0.10.11')),
        /not this catalogue/,
    );
});

void it('refuses forms that break the id rule, repeat an id or disagree with the catalogue', () => {
    const misspelled = forms.map(f =>
        f.form === 'Alola' ? { ...f, modShowdownId: 'raichualolan' } : f,
    );
    assert.throws(() => run(inventoryFor(misspelled)), /breaks the showdown id rule/);
    const repeated = [...forms, form('pikachu', 25, 'Gmax', { formAspects: ['gmax'] })];
    assert.throws(() => run(inventoryFor(repeated)), /Duplicate form id pikachugmax/);
    const orphan = forms.filter(f => f.species !== 'cobblemon:meowstic' || !f.standard);
    assert.throws(() => run(inventoryFor(orphan)), /cobblemon:meowstic has no standard form/);
    const moved = forms.map(f => (f.species === 'cobblemon:bulbasaur' ? { ...f, dex: 2 } : f));
    assert.throws(() => run(inventoryFor(moved)), /disagree on dex number/);
    const stuck = forms.map(f =>
        f.form === 'Gmax'
            ? { ...f, catalogue: { battleOnly: null, changesFrom: 'Pikachu-Gmax' } }
            : f,
    );
    assert.throws(() => run(inventoryFor(stuck)), /reverts to pikachugmax/);
    const noFemale = entries.filter(e => e.id !== 'meowsticf');
    assert.throws(
        () =>
            run(
                inventoryFor(forms, root => {
                    (root.inputs as { catalogue: { entries: number } }).catalogue.entries =
                        noFemale.length;
                }),
                catalogFor(noFemale),
            ),
        /female form the catalogue does not match exactly/,
    );
});

void it('refuses rules that no longer match the server or the catalogue', () => {
    assert.throws(
        () =>
            run(inventoryFor(), catalogFor(), {
                ...RULES_FIXTURE,
                spellings: { ...RULES_FIXTURE.spellings, mewtwox: 'mewtwo' },
            }),
        /Spelling rule mewtwox matches no server form/,
    );
    assert.throws(
        () =>
            run(inventoryFor(), catalogFor(), {
                ...RULES_FIXTURE,
                spellings: { zygarde10c: 'pikachu' },
            }),
        /Spelling zygarde10c → pikachu names no forme of zygarde/,
    );
    assert.throws(
        () =>
            run(inventoryFor(), catalogFor(), {
                ...RULES_FIXTURE,
                aspectFormes: [{ species: 'vivillon', pattern: /^wings-(.+)$/ }],
            }),
        /Aspect rule for vivillon picks no catalogue forme/,
    );
    assert.throws(
        () =>
            run(inventoryFor(), catalogFor(), {
                ...RULES_FIXTURE,
                aspectFormes: [{ species: 'minior', pattern: /^(.+)-core$/ }],
            }),
        /Aspect rule for minior names no matched species/,
    );
    // The real rules name forms the fixture server lacks.
    assert.throws(() => run(inventoryFor(), catalogFor(), RULES), /matches no server form/);
});

void it('reads the generated species catalogue and its pins', () => {
    const catalog = loadSpeciesCatalog(catalogFor());
    assert.equal(catalog.version, 'a'.repeat(64));
    assert.equal(catalog.dexVersion, '0.10.10');
    assert.deepEqual(catalog.entries[2], {
        id: 'pikachugmax',
        dexNo: 25,
        baseSpecies: 'pikachu',
        battleOnly: true,
    });
    assert.throws(
        () => loadSpeciesCatalog(catalogFor().replace(/^\/\/ @pkmn.*\n/, '')),
        /no @pkmn\/dex pin/,
    );
    assert.throws(() => loadSpeciesCatalog(catalogFor().replace(/'a{64}'/, "'v1'")), /no version/);
    assert.throws(() => loadSpeciesCatalog(catalogFor().replace(/\]\);\n$/, '')), /truncated/);
});

void it('takes no argument but --check', () => {
    assert.throws(() => main(['--source', 'x']), /Usage/);
    assert.throws(() => main(['--', '--check', 'x']), /Usage/);
});
