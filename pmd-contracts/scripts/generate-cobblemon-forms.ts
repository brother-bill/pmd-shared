import { createHash } from 'node:crypto';
import { readFileSync, writeFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { runInNewContext } from 'node:vm';
import ts from 'typescript';
import { canonical, compare } from './pmd-source';

/**
 * Cobblemon form ↔ species catalogue table (parent #2973): every species+form
 * the Minecraft Monday server can produce, keyed by the id the PMD Travel mod
 * sends, with the catalogue id it travels as; and every non-battle catalogue
 * entry with the Cobblemon form a Pokémon coming back becomes.
 *
 * The input is minecraft-monday's forms inventory (Cobblemon 1.7.1 and the
 * installed addons, read from the jars and datapacks), vendored verbatim and
 * pinned by sha256; the other side is `src/species-catalog.generated.ts`,
 * whose version the table's version hashes, so a catalogue regeneration makes
 * this table stale too.
 */

export interface InventorySource {
    readonly repository: string;
    readonly path: string;
    /** The commit that last changed the file. */
    readonly commit: string;
    readonly sha256: string;
}

export const SOURCE: InventorySource = {
    repository: 'brother-bill/minecraft-monday',
    path: 'docs/pokemon-forms-inventory.json',
    commit: 'fa8c95dfd34bcbc755414a087e41b8e4e471c707',
    sha256: 'e9bdd9d84408696f552bbd83f0a82f36dd6e526a8b4ede9a5d2c10e0b071d541',
};

const SCHEMA = 'minecraft-monday/pokemon-forms-inventory@1';
const JSON_SCHEMA = 'singularity/cobblemon-forms@1';
const MAX_TEXT = 60;

const LIB = resolve(__dirname, '../..');
const INPUT = resolve(LIB, 'data/pokemon-forms-inventory.json');
const CATALOG = resolve(LIB, 'src/species-catalog.generated.ts');
const OUTPUT = resolve(LIB, 'src/cobblemon-forms.generated.ts');
const OUTPUT_JSON = resolve(LIB, 'data/cobblemon-forms.json');

export interface FormRules {
    /**
     * Cobblemon's own id for a form → the catalogue id Showdown spells the
     * same forme with. Every key must be a server form and every value a
     * catalogue entry of the same species, or generation fails.
     */
    readonly spellings: Readonly<Record<string, string>>;
    /**
     * Choice aspects on a species' standard form that name a catalogue
     * cosmetic forme Cobblemon has no form for (Vivillon's pattern, Minior's
     * core): the capture, as an id, is the forme. The only aspects that ever
     * pick a catalogue entry; each rule must yield at least one.
     */
    readonly aspectFormes: readonly { readonly species: string; readonly pattern: RegExp }[];
}

export const RULES: FormRules = {
    spellings: {
        eiscuenoiceface: 'eiscuenoice',
        // Showdown's base Xerneas is the Active forme; Cobblemon's standard form is Neutral.
        xerneasactive: 'xerneas',
        // Power Construct Zygarde: the same formes with a different ability.
        zygarde10c: 'zygarde10',
        zygarde50c: 'zygarde',
    },
    aspectFormes: [
        { species: 'vivillon', pattern: /^vivillon-wings-([a-z-]+)$/ },
        { species: 'minior', pattern: /^([a-z]+)-core$/ },
    ],
};

export type Bucket = 'exact' | 'mapped' | 'base-only' | 'battle-only' | 'refused';
export const BUCKETS: readonly Bucket[] = [
    'exact',
    'mapped',
    'base-only',
    'battle-only',
    'refused',
];
export type Match = 'exact' | 'nearest' | 'absent';

export interface FormRow {
    cobblemonId: string;
    species: string;
    form: string;
    aspects: string[];
    implemented: boolean;
    gender: 'M' | 'F' | null;
    catalogueId: string | null;
    bucket: Bucket;
    aspectFormes: { aspect: string; catalogueId: string }[];
}

export interface CatalogueRow {
    catalogueId: string;
    match: Match;
    cobblemonId: string | null;
}

interface CatalogEntry {
    id: string;
    dexNo: number;
    baseSpecies: string;
    battleOnly: boolean;
}

interface InventoryForm {
    species: string;
    dex: number;
    implemented: boolean;
    form: string;
    formOnlyShowdownId: string;
    standard: boolean;
    formAspects: string[];
    modShowdownId: string;
    cobblemonShowdownId: string;
    /** The catalogue's (`@pkmn`) battle-only revert forme(s) and `changesFrom`, by name. */
    revert: { battleOnly: string | string[] | null; changesFrom: string | null };
}

/** `@pkmn/dex`'s `toID`, diacritics folded: the catalogue's own key. */
export function toId(value: string): string {
    return value
        .normalize('NFD')
        .replace(/[\u0300-\u036f]/g, '')
        .toLowerCase()
        .replace(/[^a-z0-9]+/g, '');
}

function text(value: unknown, what: string, allowEmpty = false): string {
    if (
        typeof value !== 'string' ||
        (!value && !allowEmpty) ||
        value.length > MAX_TEXT ||
        value !== value.trim() ||
        value === '__proto__'
    ) {
        throw new Error(`Invalid ${what}: ${String(value)}`);
    }
    return value;
}

function id(value: unknown, what: string, allowEmpty = false): string {
    const result = text(value, what, allowEmpty);
    if (!/^[a-z0-9]*$/.test(result)) throw new Error(`Invalid ${what}: ${result}`);
    return result;
}

function record(value: unknown, what: string): Record<string, unknown> {
    if (!value || typeof value !== 'object' || Array.isArray(value)) {
        throw new Error(`Invalid ${what}`);
    }
    return value as Record<string, unknown>;
}

function list(value: unknown, what: string): unknown[] {
    if (!Array.isArray(value)) throw new Error(`Invalid ${what}`);
    return value;
}

/** The generated species catalogue, evaluated: its entries, version and `@pkmn/dex` version. */
export function loadSpeciesCatalog(source: string): {
    entries: CatalogEntry[];
    version: string;
    dexVersion: string;
} {
    const dexVersion = /^\/\/ @pkmn\/dex: (\S+) sha512-\S+$/m.exec(source)?.[1];
    if (!dexVersion) throw new Error('Species catalogue has no @pkmn/dex pin');
    const result = ts.transpileModule(source, {
        reportDiagnostics: true,
        compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 },
    });
    if (result.diagnostics?.some(d => d.category === ts.DiagnosticCategory.Error)) {
        throw new Error('Invalid or truncated species catalogue');
    }
    const exports: Record<string, unknown> = {};
    runInNewContext(result.outputText, { exports }, { timeout: 5000 });
    const version = exports.SPECIES_CATALOG_VERSION;
    if (typeof version !== 'string' || !/^[a-f0-9]{64}$/.test(version)) {
        throw new Error('Species catalogue has no version');
    }
    const entries = list(exports.SPECIES_CATALOG, 'species catalogue').map(raw => {
        const entry = record(raw, 'species catalogue entry');
        if (typeof entry.dexNo !== 'number' || typeof entry.battleOnly !== 'boolean') {
            throw new Error(`Invalid species catalogue entry ${String(entry.id)}`);
        }
        return {
            id: id(entry.id, 'catalogue id'),
            dexNo: entry.dexNo,
            baseSpecies: id(entry.baseSpecies, 'catalogue base species'),
            battleOnly: entry.battleOnly,
        };
    });
    return { entries, version, dexVersion };
}

function parseInventory(source: string): {
    forms: InventoryForm[];
    aspects: string[];
    server: string[];
    catalogue: { reconstructedFrom: string; entries: number };
} {
    const root = record(JSON.parse(source), 'inventory');
    if (root.schema !== SCHEMA) throw new Error(`Inventory schema is not ${SCHEMA}`);
    const inputs = record(root.inputs, 'inventory inputs');
    const catalogue = record(inputs.catalogue, 'inventory catalogue');
    const summary = record(root.summary, 'inventory summary');
    const forms = list(root.forms, 'inventory forms').map((raw, i): InventoryForm => {
        const form = record(raw, `inventory form ${i}`);
        const name = text(form.species, `species of form ${i}`);
        if (typeof form.dex !== 'number' || !Number.isInteger(form.dex)) {
            throw new Error(`Invalid dex number for ${name}`);
        }
        if (typeof form.implemented !== 'boolean' || typeof form.standard !== 'boolean') {
            throw new Error(`Invalid flags for ${name}`);
        }
        const matched = record(form.catalogue, `catalogue match of ${name}`);
        const battleOnly = matched.battleOnly ?? null;
        return {
            species: name,
            dex: form.dex,
            implemented: form.implemented,
            form: text(form.form, `form of ${name}`),
            formOnlyShowdownId: id(form.formOnlyShowdownId, `form id of ${name}`, true),
            standard: form.standard,
            formAspects: list(form.formAspects, `aspects of ${name}`).map(aspect =>
                text(aspect, `aspect of ${name}`),
            ),
            modShowdownId: id(form.modShowdownId, `mod id of ${name}`),
            cobblemonShowdownId: id(form.cobblemonShowdownId, `Cobblemon id of ${name}`),
            revert: {
                battleOnly:
                    battleOnly === null
                        ? null
                        : Array.isArray(battleOnly)
                        ? battleOnly.map(n => text(n, `battle-only forme of ${name}`))
                        : text(battleOnly, `battle-only forme of ${name}`),
                changesFrom:
                    matched.changesFrom == null
                        ? null
                        : text(matched.changesFrom, `changesFrom of ${name}`),
            },
        };
    });
    if (summary.speciesForms !== forms.length) throw new Error('Inventory forms are truncated');
    const aspects = list(root.aspects, 'inventory aspects').map((raw, i) =>
        text(record(raw, `aspect ${i}`).aspect, `aspect ${i}`),
    );
    const server = list(inputs.server, 'inventory server inputs').map(raw =>
        text(raw, 'server input'),
    );
    if (typeof catalogue.entries !== 'number') throw new Error('Invalid inventory catalogue');
    return {
        forms,
        aspects,
        server,
        catalogue: {
            reconstructedFrom: text(catalogue.reconstructedFrom, 'catalogue source'),
            entries: catalogue.entries,
        },
    };
}

export interface CobblemonFormsOutput {
    ts: string;
    json: string;
}

/** Build the table from the vendored inventory and the generated catalogue; exported for fixture tests. */
export function evaluateCobblemonForms(
    inventorySource: string,
    catalogSource: string,
    rules: FormRules = RULES,
    source: InventorySource = SOURCE,
): CobblemonFormsOutput {
    const sha256 = createHash('sha256').update(inventorySource).digest('hex');
    if (sha256 !== source.sha256) {
        throw new Error(`Vendored inventory is not the pinned ${source.path} (sha256 ${sha256})`);
    }
    const inventory = parseInventory(inventorySource);
    const catalog = loadSpeciesCatalog(catalogSource);
    // The revert formes come from the inventory's own @pkmn read; it must be this catalogue's.
    if (
        !inventory.catalogue.reconstructedFrom.startsWith(`@pkmn/dex@${catalog.dexVersion} `) ||
        inventory.catalogue.entries !== catalog.entries.length
    ) {
        throw new Error(
            `Inventory was matched against ${inventory.catalogue.reconstructedFrom}, not this catalogue (@pkmn/dex ${catalog.dexVersion})`,
        );
    }
    const byCatalogId = new Map(catalog.entries.map(entry => [entry.id, entry]));

    // Each species' showdown id is its standard form's Cobblemon id.
    const speciesIds = new Map<string, string>();
    for (const form of inventory.forms) {
        if (!form.standard) continue;
        if (speciesIds.has(form.species)) throw new Error(`Two standard forms of ${form.species}`);
        speciesIds.set(form.species, form.cobblemonShowdownId);
    }

    const usedSpellings = new Set<string>();
    const rows: { row: FormRow; dex: number; standard: boolean }[] = [];
    const seen = new Set<string>();
    for (const form of inventory.forms) {
        const speciesId = speciesIds.get(form.species);
        if (!speciesId) throw new Error(`${form.species} has no standard form`);
        // The mod's id rule, and Cobblemon's (which drops the standard form's suffix).
        if (
            form.modShowdownId !== speciesId + form.formOnlyShowdownId ||
            form.cobblemonShowdownId !== (form.standard ? speciesId : form.modShowdownId)
        ) {
            throw new Error(`${form.species} ${form.form} breaks the showdown id rule`);
        }
        if (seen.has(form.modShowdownId))
            throw new Error(`Duplicate form id ${form.modShowdownId}`);
        seen.add(form.modShowdownId);

        const row: FormRow = {
            cobblemonId: form.modShowdownId,
            species: form.species,
            form: form.form,
            aspects: [...form.formAspects].sort(compare),
            implemented: form.implemented,
            gender: null,
            catalogueId: null,
            bucket: 'refused',
            aspectFormes: [],
        };
        rows.push({ row, dex: form.dex, standard: form.standard });
        const base = byCatalogId.get(speciesId);
        if (!base || base.baseSpecies !== base.id) continue;
        if (base.dexNo !== form.dex) {
            throw new Error(`${form.species} and catalogue ${base.id} disagree on dex number`);
        }
        // A form whose own id is empty (Unown ! and ?) cannot be told from the base by id.
        if (!form.standard && !form.formOnlyShowdownId) {
            Object.assign(row, { bucket: 'base-only', catalogueId: speciesId });
            continue;
        }
        const own = form.cobblemonShowdownId;
        const spelled = Object.hasOwn(rules.spellings, own) ? rules.spellings[own] : undefined;
        if (spelled !== undefined) usedSpellings.add(own);
        const target = byCatalogId.get(spelled ?? own);
        if (!target || target.baseSpecies !== speciesId) {
            if (spelled !== undefined)
                throw new Error(`Spelling ${own} → ${spelled} names no forme of ${speciesId}`);
            Object.assign(row, { bucket: 'base-only', catalogueId: speciesId });
        } else if (target.battleOnly) {
            Object.assign(row, {
                bucket: 'battle-only',
                catalogueId: revertOf(form, speciesId, spelled === undefined, byCatalogId),
            });
        } else {
            Object.assign(row, {
                bucket: spelled === undefined ? 'exact' : 'mapped',
                catalogueId: target.id,
            });
        }
    }
    for (const own of Object.keys(rules.spellings)) {
        if (!usedSpellings.has(own)) throw new Error(`Spelling rule ${own} matches no server form`);
    }

    rows.sort(
        (a, b) =>
            a.dex - b.dex ||
            Number(b.standard) - Number(a.standard) ||
            compare(a.row.cobblemonId, b.row.cobblemonId),
    );
    const forms = rows.map(({ row }) => row);
    // By species showdown id, the standard form first.
    const bySpecies = new Map<string, FormRow[]>();
    for (const row of forms) {
        const speciesId = speciesIds.get(row.species)!;
        bySpecies.set(speciesId, [...(bySpecies.get(speciesId) ?? []), row]);
    }

    // Gender formes: a form Cobblemon picks by `female` is Showdown's `-F`, its standard form the male.
    for (const [species, siblings] of bySpecies) {
        const female = siblings.filter(row => row.aspects.includes('female'));
        if (female.length === 0) continue;
        const [standard] = siblings;
        if (female.length > 1 || female[0].bucket !== 'exact' || standard.bucket !== 'exact') {
            throw new Error(`${species} has a female form the catalogue does not match exactly`);
        }
        female[0].gender = 'F';
        standard.gender = 'M';
    }

    // Aspects that pick a catalogue cosmetic forme no Cobblemon form reaches.
    const reached = new Set(forms.map(row => row.catalogueId));
    for (const rule of rules.aspectFormes) {
        const standard = forms.find(row => row.cobblemonId === `${rule.species}normal`);
        if (!standard || standard.bucket !== 'exact') {
            throw new Error(`Aspect rule for ${rule.species} names no matched species`);
        }
        for (const aspect of [...new Set(inventory.aspects)].sort(compare)) {
            const capture = rule.pattern.exec(aspect)?.[1];
            if (!capture) continue;
            const forme = byCatalogId.get(rule.species + toId(capture));
            if (!forme || forme.battleOnly || forme.baseSpecies !== rule.species) continue;
            if (reached.has(forme.id)) continue;
            standard.aspectFormes.push({ aspect, catalogueId: forme.id });
        }
        if (standard.aspectFormes.length === 0) {
            throw new Error(`Aspect rule for ${rule.species} picks no catalogue forme`);
        }
    }

    const catalogue: CatalogueRow[] = catalog.entries
        .filter(entry => !entry.battleOnly)
        .map(entry => {
            const siblings = bySpecies.get(entry.baseSpecies);
            if (!siblings || !siblings[0].implemented) {
                return { catalogueId: entry.id, match: 'absent', cobblemonId: null };
            }
            const hit =
                siblings.find(row => row.bucket === 'exact' && row.catalogueId === entry.id) ??
                siblings.find(row => row.bucket === 'mapped' && row.catalogueId === entry.id);
            return hit
                ? { catalogueId: entry.id, match: 'exact', cobblemonId: hit.cobblemonId }
                : { catalogueId: entry.id, match: 'nearest', cobblemonId: siblings[0].cobblemonId };
        });

    const inputs = { inventory: sha256, speciesCatalog: catalog.version };
    const version = createHash('sha256')
        .update(canonical({ forms, catalogue, inputs }))
        .digest('hex');
    const meta = { version, source, server: inventory.server, catalog };
    return { ts: renderTs(meta, forms, catalogue), json: renderJson(meta, forms, catalogue) };
}

/**
 * The non-battle forme a battle-only one travels as: the catalogue's revert
 * forme when it names one (`Darmanitan-Galar` for Galarian Zen Mode), its
 * `changesFrom` for a Gigantamax, and the base species when that is ambiguous
 * (Ultra Necrozma reverts to either fusion) or unknown.
 */
function revertOf(
    form: InventoryForm,
    speciesId: string,
    direct: boolean,
    byCatalogId: ReadonlyMap<string, CatalogEntry>,
): string {
    const { battleOnly, changesFrom } = form.revert;
    const name = !direct
        ? null
        : typeof battleOnly === 'string'
        ? battleOnly
        : battleOnly === null
        ? changesFrom
        : null;
    const revert = name ? toId(name) : speciesId;
    const entry = byCatalogId.get(revert);
    if (!entry || entry.battleOnly || entry.baseSpecies !== speciesId) {
        throw new Error(
            `${form.modShowdownId} reverts to ${revert}, not a non-battle forme of ${speciesId}`,
        );
    }
    return revert;
}

interface Meta {
    version: string;
    source: InventorySource;
    server: string[];
    catalog: { version: string; dexVersion: string };
}

function counts<T extends string>(values: readonly T[], keys: readonly T[]): string {
    return keys.map(key => `${key} ${values.filter(value => value === key).length}`).join(', ');
}

function renderTs(
    meta: Meta,
    forms: readonly FormRow[],
    catalogue: readonly CatalogueRow[],
): string {
    const json = JSON.stringify;
    const lacking = (match: Match): string[] => {
        const rows = catalogue.filter(row => row.match === match);
        return [
            `// ${match} (${rows.length}):`,
            ...rows.map(row =>
                row.cobblemonId
                    ? `//   ${row.catalogueId} → ${row.cobblemonId}`
                    : `//   ${row.catalogueId}`,
            ),
        ];
    };
    return [
        '// GENERATED FILE — DO NOT EDIT BY HAND.',
        '// Regenerate: pnpm run generate:cobblemon-forms (from libs/pmd-shared/pmd-contracts)',
        `// Source: ${meta.source.repository} ${meta.source.path} at ${meta.source.commit},`,
        '// vendored as data/pokemon-forms-inventory.json:',
        `// sha256: ${meta.source.sha256}`,
        `// Server: ${meta.server.slice(0, 3).join(', ')} and ${
            meta.server.length - 3
        } more (the inventory's inputs.server).`,
        `// Catalogue: species-catalog.generated.ts ${meta.catalog.version} (@pkmn/dex ${meta.catalog.dexVersion}).`,
        '// The version hashes the input, the catalogue version and both tables. A copy of the',
        '// tables is data/cobblemon-forms.json, for the PMD Travel mod to ship as a resource.',
        '//',
        `// Cobblemon forms: ${counts(
            forms.map(row => row.bucket),
            BUCKETS,
        )}.`,
        '//',
        '// Catalogue formes Cobblemon lacks (catalogueToCobblemon): nearest travels as the',
        "// species' base Cobblemon form; absent has no Cobblemon species, or one not implemented.",
        '// A forme an aspect picks on the way out (aspectFormes) still comes back as nearest.',
        ...lacking('nearest'),
        ...lacking('absent'),
        '',
        "export type CobblemonFormBucket = 'exact' | 'mapped' | 'base-only' | 'battle-only' | 'refused';",
        '',
        'export interface CobblemonAspectForme {',
        '    readonly aspect: string;',
        '    readonly catalogueId: string;',
        '}',
        '',
        'export interface CobblemonForm {',
        '    /** `species.showdownId` + `form.formOnlyShowdownId`, as the mod sends it: `pikachunormal`, `raichualola`. */',
        '    readonly cobblemonId: string;',
        '    /** The Cobblemon species identifier, e.g. `cobblemon:pikachu`. */',
        '    readonly species: string;',
        "    /** The Cobblemon form name; `'Normal'` for the standard form. */",
        '    readonly form: string;',
        "    /** The form's own aspects, the ones Cobblemon picks it by. */",
        '    readonly aspects: readonly string[];',
        '    readonly implemented: boolean;',
        "    /** Set where Showdown's forme depends on gender (`meowsticf`): the gender this form is. */",
        "    readonly gender: 'M' | 'F' | null;",
        '    /** The species-catalogue entry it travels as; null only when `refused`. */',
        '    readonly catalogueId: string | null;',
        '    readonly bucket: CobblemonFormBucket;',
        '    /** Aspects that pick a catalogue cosmetic forme instead (Vivillon patterns, Minior cores). */',
        '    readonly aspectFormes: readonly CobblemonAspectForme[];',
        '}',
        '',
        "export type CatalogueFormMatch = 'exact' | 'nearest' | 'absent';",
        '',
        'export interface CatalogueFormTarget {',
        '    readonly catalogueId: string;',
        '    readonly match: CatalogueFormMatch;',
        "    /** The Cobblemon form, in the mod's spelling; null only when `absent`. */",
        '    readonly cobblemonId: string | null;',
        '}',
        '',
        `export const COBBLEMON_FORMS_VERSION = '${meta.version}';`,
        '',
        'export const COBBLEMON_FORMS: readonly CobblemonForm[] = Object.freeze([',
        ...forms.map(
            row =>
                `    { cobblemonId: ${json(row.cobblemonId)}, species: ${json(
                    row.species,
                )}, form: ${json(row.form)}, aspects: [${row.aspects
                    .map(a => json(a))
                    .join(', ')}], implemented: ${row.implemented}, gender: ${json(
                    row.gender,
                )}, catalogueId: ${json(row.catalogueId)}, bucket: ${json(
                    row.bucket,
                )}, aspectFormes: [${row.aspectFormes
                    .map(f => `{ aspect: ${json(f.aspect)}, catalogueId: ${json(f.catalogueId)} }`)
                    .join(', ')}] },`,
        ),
        ']);',
        '',
        'export const CATALOGUE_COBBLEMON_FORMS: readonly CatalogueFormTarget[] = Object.freeze([',
        ...catalogue.map(
            row =>
                `    { catalogueId: ${json(row.catalogueId)}, match: ${json(
                    row.match,
                )}, cobblemonId: ${json(row.cobblemonId)} },`,
        ),
        ']);',
        '',
    ].join('\n');
}

/** One record per line, so a regeneration diffs by form. */
function renderJson(
    meta: Meta,
    forms: readonly FormRow[],
    catalogue: readonly CatalogueRow[],
): string {
    const json = JSON.stringify;
    const rows = (items: readonly object[]): string =>
        items.map((item, i) => `    ${json(item)}${i < items.length - 1 ? ',' : ''}`).join('\n');
    return [
        '{',
        `  "schema": ${json(JSON_SCHEMA)},`,
        `  "version": ${json(meta.version)},`,
        `  "source": ${json({ ...meta.source, speciesCatalogVersion: meta.catalog.version })},`,
        '  "forms": [',
        rows(forms),
        '  ],',
        '  "catalogue": [',
        rows(catalogue),
        '  ]',
        '}',
        '',
    ].join('\n');
}

export function main(argv: string[]): void {
    // pnpm 11 forwards the `--` of `pnpm run generate:cobblemon-forms -- --check`.
    const args = argv.filter(arg => arg !== '--');
    if (args.some(arg => arg !== '--check')) throw new Error('Usage: [--check]');
    const output = evaluateCobblemonForms(
        readFileSync(INPUT, 'utf8'),
        readFileSync(CATALOG, 'utf8'),
    );
    if (args.includes('--check')) {
        if (
            readFileSync(OUTPUT, 'utf8') !== output.ts ||
            readFileSync(OUTPUT_JSON, 'utf8') !== output.json
        ) {
            throw new Error('Cobblemon forms table is stale');
        }
    } else {
        writeFileSync(OUTPUT, output.ts);
        writeFileSync(OUTPUT_JSON, output.json);
    }
}

if (require.main === module) main(process.argv.slice(2));
