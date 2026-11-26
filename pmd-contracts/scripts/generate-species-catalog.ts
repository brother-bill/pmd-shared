import { createHash } from 'node:crypto';
import { readFileSync, writeFileSync } from 'node:fs';
import { resolve } from 'node:path';
import {
    canonical,
    compare,
    installedPackages,
    parseGeneratorArgs,
    pmdLockfile,
    readGit,
    sameCatalogContent,
    verifyCanonicalSource,
    type GitReader,
    type PackageLoader,
    type SourceCommit,
} from './pmd-source';

/**
 * Species catalogue for travelling Pokémon (`src/travel.ts`): every species
 * and forme with a national dex number from 1 to 1025, as `@pkmn/dex` names
 * it, with the prevo/evos edges forward evolution is checked along.
 *
 * Unlike the gift and acquisition catalogues it reads no PMD source file, only
 * the pinned package: the pin (version and integrity) in pmd-online's own
 * committed lockfile, at the verified canonical commit, is the whole input,
 * and the version hashes it with the catalogue. The commit itself is not
 * recorded: two commits pinning the same package generate the same file.
 */

const PACKAGE = '@pkmn/dex';
const MIN_DEX = 1;
const MAX_DEX = 1025;
/** 1025 species plus their formes; far fewer means a truncated input. */
const MIN_ENTRIES = 1100;
const MAX_NAME = 40;

const OUTPUT = resolve(__dirname, '../../src/species-catalog.generated.ts');
const ROOT = resolve(__dirname, '../../../../..');

export interface CatalogEntry {
    id: string;
    name: string;
    dexNo: number;
    baseSpecies: string;
    forme: string;
    prevo: string | null;
    evos: string[];
    battleOnly: boolean;
}

interface DexSpecies {
    exists?: unknown;
    id?: unknown;
    name?: unknown;
    num?: unknown;
    baseSpecies?: unknown;
    forme?: unknown;
    prevo?: unknown;
    evos?: unknown;
    battleOnly?: unknown;
    isMega?: unknown;
    isPrimal?: unknown;
}

/** `@pkmn/dex`'s `toID`, plus diacritics folded (`Flabébé` → `flabebe`, the dex's own key). */
export function toId(text: string): string {
    return text
        .normalize('NFD')
        .replace(/[\u0300-\u036f]/g, '')
        .toLowerCase()
        .replace(/[^a-z0-9]+/g, '');
}

function text(value: unknown, what: string, allowEmpty = false): string {
    if (
        typeof value !== 'string' ||
        (!value && !allowEmpty) ||
        value.length > MAX_NAME ||
        value !== value.trim() ||
        value === '__proto__'
    ) {
        throw new Error(`Invalid ${what}: ${String(value)}`);
    }
    return value;
}

/**
 * A forme no Pokémon keeps outside a battle: Megas, Primals, Gigantamax and
 * the dex's own `battleOnly` formes. Listed so a lookup still resolves one,
 * and refused as an evolution target.
 */
function isBattleOnly(data: DexSpecies, forme: string): boolean {
    return (
        Boolean(data.battleOnly) ||
        data.isMega === true ||
        data.isPrimal === true ||
        /(?:^|-)(?:Mega|Primal|Gmax)(?:-|$)/.test(forme)
    );
}

/** Build the catalogue from the pinned package; exported for deterministic fixture tests. */
export function evaluateSpeciesCatalog(packages: PackageLoader): string {
    const pinned = packages(PACKAGE);
    if (!/^\S+ sha512-\S+$/.test(pinned.pin)) throw new Error(`Unpinned package: ${PACKAGE}`);
    const all = (
        pinned.exports as { Dex?: { species?: { all?: () => unknown } } } | undefined
    )?.Dex?.species?.all?.();
    if (!Array.isArray(all)) throw new Error(`Missing ${PACKAGE} Dex.species.all()`);

    const raw: { entry: CatalogEntry; prevo: string; evos: string[]; base: string }[] = [];
    for (const data of all as DexSpecies[]) {
        if (data.exists === false) continue;
        if (typeof data.num !== 'number' || !Number.isInteger(data.num)) {
            throw new Error(`Invalid dex number for ${String(data.name)}`);
        }
        if (data.num < MIN_DEX || data.num > MAX_DEX) continue;
        const name = text(data.name, 'species name');
        const id = text(data.id, 'species id');
        if (!/^[a-z0-9]+$/.test(id) || toId(name) !== id) {
            throw new Error(`Species ${name} has id ${id}, not its own name's`);
        }
        const forme = text(data.forme ?? '', `forme of ${name}`, true);
        const prevo = text(data.prevo ?? '', `prevo of ${name}`, true);
        if (!Array.isArray(data.evos)) throw new Error(`Invalid evos of ${name}`);
        const evos = data.evos.map(evo => text(evo, `evo of ${name}`));
        raw.push({
            entry: {
                id,
                name,
                dexNo: data.num,
                baseSpecies: '',
                forme,
                prevo: null,
                evos: [],
                battleOnly: isBattleOnly(data, forme),
            },
            prevo,
            evos,
            base: text(data.baseSpecies, `base species of ${name}`),
        });
    }
    if (raw.length < MIN_ENTRIES) throw new Error('Species data is missing or truncated');

    // Edges name species; the catalogue records them by id, every one resolving.
    const byName = new Map<string, CatalogEntry>();
    const ids = new Set<string>();
    for (const { entry } of raw) {
        if (byName.has(entry.name) || ids.has(entry.id)) {
            throw new Error(`Duplicate species: ${entry.name}`);
        }
        byName.set(entry.name, entry);
        ids.add(entry.id);
    }
    const ref = (name: string, what: string): CatalogEntry => {
        const target = byName.get(name);
        if (!target) throw new Error(`${what} names ${name}, which is not in the catalogue`);
        return target;
    };
    for (const { entry, prevo, evos, base } of raw) {
        const baseEntry = ref(base, `${entry.name}'s base species`);
        if (baseEntry.dexNo !== entry.dexNo) {
            throw new Error(`${entry.name} and its base species ${base} disagree on dex number`);
        }
        entry.baseSpecies = baseEntry.id;
        entry.prevo = prevo ? ref(prevo, `${entry.name}'s prevo`).id : null;
        entry.evos = evos.map(evo => ref(evo, `${entry.name}'s evo`).id).sort(compare);
    }

    const catalog = raw
        .map(({ entry }) => entry)
        .sort(
            (a, b) =>
                a.dexNo - b.dexNo ||
                Number(a.id !== a.baseSpecies) - Number(b.id !== b.baseSpecies) ||
                compare(a.id, b.id),
        );
    const inputs = { [PACKAGE]: pinned.pin };
    const version = createHash('sha256').update(canonical({ catalog, inputs })).digest('hex');
    return render(pinned.pin, version, catalog);
}

function render(pin: string, version: string, catalog: readonly CatalogEntry[]): string {
    const json = JSON.stringify;
    return [
        '// GENERATED FILE — DO NOT EDIT BY HAND.',
        '// Regenerate: pnpm run generate:species-catalog --source <canonical-pmd-checkout>',
        `// Source: ${PACKAGE} at the version and integrity pmd-online's lockfile pins:`,
        `// ${PACKAGE}: ${pin}`,
        '// Every species and forme with national dex 1..1025. Edges (baseSpecies, prevo,',
        '// evos) are showdown ids. The version hashes the pin and the catalogue.',
        '',
        'export interface SpeciesCatalogEntry {',
        '    /** Showdown id, e.g. `raichualola`: species plus forme, lowercase alphanumerics. */',
        '    readonly id: string;',
        "    /** The `@pkmn` name, e.g. `Raichu-Alola`: PMD's and brobot's species spelling. */",
        '    readonly name: string;',
        '    readonly dexNo: number;',
        '    /** Showdown id of the base species; equal to `id` for a base forme. */',
        '    readonly baseSpecies: string;',
        "    /** `''` for the base forme. */",
        '    readonly forme: string;',
        '    /** Showdown id of the species it evolves from, if any. */',
        '    readonly prevo: string | null;',
        '    /** Showdown ids of the species it evolves into. */',
        '    readonly evos: readonly string[];',
        '    /** A Mega, Primal, Gigantamax or other forme that exists only in battle. */',
        '    readonly battleOnly: boolean;',
        '}',
        '',
        `export const SPECIES_CATALOG_VERSION = '${version}';`,
        '',
        'export const SPECIES_CATALOG: readonly SpeciesCatalogEntry[] = Object.freeze([',
        ...catalog.map(
            entry =>
                `    { id: ${json(entry.id)}, name: ${json(entry.name)}, dexNo: ${
                    entry.dexNo
                }, baseSpecies: ${json(entry.baseSpecies)}, forme: ${json(
                    entry.forme,
                )}, prevo: ${json(entry.prevo)}, evos: [${entry.evos
                    .map(evo => json(evo))
                    .join(', ')}], battleOnly: ${entry.battleOnly} },`,
        ),
        ']);',
        '',
    ].join('\n');
}

/**
 * The catalogue from the canonical PMD checkout's installed package, refused
 * unless it is the version pmd-online's lockfile pins at the verified commit
 * (`pmdLockfile`; `rootLockfile` is read only for a commit that has none).
 */
export function generateSpeciesCatalog(
    sourceArgument: string,
    rootLockfile: () => string,
    read: GitReader = readGit,
    packages?: PackageLoader,
    pick: SourceCommit = {},
): string {
    const { source, commit } = verifyCanonicalSource(sourceArgument, read, pick);
    return evaluateSpeciesCatalog(
        packages ?? installedPackages(source, pmdLockfile(source, commit, read, rootLockfile)),
    );
}

export function main(args: string[]): void {
    const { source, at, candidate, check, contentOnly } = parseGeneratorArgs(args);
    // The compiled script lives in .test-dist/scripts; output is always this root lib.
    if (readGit(ROOT, ['rev-parse', '--show-toplevel']) !== ROOT)
        throw new Error('Run from the root repository');
    // pmd-online's committed lockfile pins the species data; singularity's
    // committed root lockfile only for a pmd-online commit without one.
    const rootLockfile = () => readGit(ROOT, ['show', 'HEAD:pnpm-lock.yaml']);
    const output = generateSpeciesCatalog(source, rootLockfile, readGit, undefined, {
        at,
        candidate,
    });
    // No commit is recorded, so the strict check is byte for byte.
    const matches = (recorded: string): boolean =>
        contentOnly ? sameCatalogContent(recorded, output) : recorded === output;
    if (check) {
        if (!matches(readFileSync(OUTPUT, 'utf8'))) throw new Error('Species catalog is stale');
    } else if (!contentOnly || !matches(readFileSync(OUTPUT, 'utf8'))) {
        writeFileSync(OUTPUT, output);
    }
}

if (require.main === module) main(process.argv.slice(2));
