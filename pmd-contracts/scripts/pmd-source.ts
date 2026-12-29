import { createHash } from 'node:crypto';
import { execFileSync } from 'node:child_process';
import { readFileSync, realpathSync } from 'node:fs';
import { createRequire } from 'node:module';
import { dirname, join, relative, resolve } from 'node:path';
import { runInNewContext } from 'node:vm';
import ts from 'typescript';

/** Generated catalogs are read from these files in full; the spawn tables alone are ~600 KB. */
const MAX_GIT_OUTPUT = 64 * 1024 * 1024;

export type GitReader = (source: string, args: readonly string[], timeout?: number) => string;

export const readGit: GitReader = (source, args, timeout) =>
    execFileSync('git', ['-C', source, ...args], {
        encoding: 'utf8',
        timeout,
        maxBuffer: MAX_GIT_OUTPUT,
    }).trim();

/** Read a committed file without trimming: its exact bytes are what gets hashed. */
export function showCommitted(source: string, commit: string, path: string): string {
    return execFileSync('git', ['-C', source, 'show', `${commit}:${path}`], {
        encoding: 'utf8',
        maxBuffer: MAX_GIT_OUTPUT,
    });
}

/**
 * The canonical PMD origin as `git remote get-url` reports it. An https URL may
 * carry userinfo: the pointer-bump workflow rewrites `git@github.com:` to
 * `https://x-access-token:<token>@github.com/` through `url.<base>.insteadOf`,
 * and `get-url` applies that rewrite. The host and path are what make it
 * canonical; the credential is never printed.
 */
const CANONICAL_ORIGIN =
    /^(https:\/\/(?:[^@/\s]+@)?github\.com\/|git@github\.com:)brother-bill\/pmd-online(?:\.git)?$/;

const FULL_SHA = /^[a-f0-9]{40}$/;

/** Which commit a generator reads, beyond the default (the verified origin/main). */
export interface SourceCommit {
    /**
     * An earlier commit of origin/main, verified as its ancestor against the
     * live remote (`--at`).
     */
    readonly at?: string;
    /**
     * A commit the CALLER resolved from canonical main itself (`--candidate`):
     * the pointer bump's plan reads it with `ls-remote` on the submodule's
     * registered URL, then checks it out for the gate. Read without asking the
     * remote, because the gate may run where there is no GitHub credential
     * (the fleet's `pointer.bump` sandbox) and pmd-online is private. The
     * repository root, origin and clean tree are still checked, and the
     * commit must be present.
     */
    readonly candidate?: string;
}

/**
 * Resolve the canonical PMD checkout and the origin/main commit it may be read
 * at: the repository root, the canonical origin, a tracking ref equal to the
 * live remote (never implicitly fetched), and a clean working tree.
 *
 * `at` reads an earlier commit of that same history instead: a full SHA that
 * is an ancestor of (or equal to) the verified origin/main, so it is still
 * canonical main's content and never a branch or a fork. `candidate` is
 * `SourceCommit.candidate`: no remote is asked.
 */
export function verifyCanonicalSource(
    sourceArgument: string,
    read: GitReader = readGit,
    pick: SourceCommit = {},
): { source: string; commit: string } {
    if (pick.at !== undefined && pick.candidate !== undefined) {
        throw new Error('--at and --candidate are exclusive');
    }
    const source = realpathSync(sourceArgument);
    if (realpathSync(read(source, ['rev-parse', '--show-toplevel'])) !== source) {
        throw new Error('Source must be the PMD repository root');
    }
    const origin = read(source, ['remote', 'get-url', 'origin']);
    if (!CANONICAL_ORIGIN.test(origin)) {
        throw new Error('Source is not the canonical PMD repository');
    }
    const clean = () => {
        if (read(source, ['status', '--porcelain', '--untracked-files=all'])) {
            throw new Error('Source checkout must be clean');
        }
    };
    if (pick.candidate !== undefined) {
        const candidate = fullSha(pick.candidate, '--candidate');
        clean();
        try {
            read(source, ['cat-file', '-e', `${candidate}^{commit}`]);
        } catch (cause) {
            throw new Error(`PMD commit ${candidate} is not in the source checkout`, { cause });
        }
        return { source, commit: candidate };
    }
    let remote: string;
    try {
        remote = read(source, ['ls-remote', '--exit-code', 'origin', 'refs/heads/main'], 15_000);
    } catch (cause) {
        throw new Error('Cannot verify current canonical PMD origin/main', { cause });
    }
    const match = /^([a-f0-9]{40})\trefs\/heads\/main$/.exec(remote);
    if (!match) throw new Error('Missing or malformed canonical PMD origin/main');
    const commit = read(source, ['rev-parse', '--verify', 'refs/remotes/origin/main^{commit}']);
    if (commit !== match[1]) {
        throw new Error(
            'Local origin/main is stale; explicitly fetch the canonical PMD repository first',
        );
    }
    clean();
    if (pick.at === undefined || pick.at === commit) return { source, commit };
    const at = fullSha(pick.at, '--at');
    try {
        read(source, ['merge-base', '--is-ancestor', at, commit]);
    } catch (cause) {
        throw new Error(
            `PMD commit ${at} is not on canonical origin/main (${commit}), or its history is not fetched`,
            { cause },
        );
    }
    return { source, commit: at };
}

function fullSha(value: string, flag: string): string {
    if (!FULL_SHA.test(value)) throw new Error(`${flag} must be a full 40-character commit SHA`);
    return value;
}

/** A commit's committer date, in UTC: what a client build stamp's day is compared with. */
export function committedAt(source: string, commit: string, read: GitReader = readGit): string {
    const seconds = Number(read(source, ['show', '-s', '--format=%ct', commit]));
    if (!Number.isSafeInteger(seconds) || seconds <= 0) {
        throw new Error(`Cannot read the commit date of ${commit}`);
    }
    return new Date(seconds * 1000).toISOString();
}

/** What every catalogue generator's command line takes. */
export interface GeneratorArgs {
    readonly source: string;
    readonly at?: string;
    readonly candidate?: string;
    readonly check: boolean;
    /** Compare (and with no `--check`, rewrite) on catalogue content alone: `sameCatalogContent`. */
    readonly contentOnly: boolean;
}

/**
 * `--source <checkout> [--at <commit> | --candidate <commit>] [--check]
 * [--content-only]`, each at most once, after an optional leading `--`.
 */
export function parseGeneratorArgs(args: readonly string[]): GeneratorArgs {
    const usage = new Error(
        'Usage: --source <canonical-pmd-checkout> [--at <commit> | --candidate <commit>] [--check] [--content-only]',
    );
    const values = new Map<string, string>();
    const flags = new Set<string>();
    // `pnpm run generate:<x> -- --check` hands the script its `--` too.
    for (let i = args[0] === '--' ? 1 : 0; i < args.length; i++) {
        const arg = args[i];
        if (arg === '--check' || arg === '--content-only') {
            if (flags.has(arg)) throw usage;
            flags.add(arg);
        } else if (arg === '--source' || arg === '--at' || arg === '--candidate') {
            const value = args[i + 1];
            if (values.has(arg) || !value || value.startsWith('--')) throw usage;
            values.set(arg, value);
            i++;
        } else {
            throw usage;
        }
    }
    const source = values.get('--source');
    if (source === undefined || (values.has('--at') && values.has('--candidate'))) throw usage;
    return {
        source,
        at: values.get('--at'),
        candidate: values.get('--candidate'),
        check: flags.has('--check'),
        contentOnly: flags.has('--content-only'),
    };
}

/**
 * Whether a generated module's committed text still matches a fresh
 * generation, by the rule its flags ask for: every byte but the provenance
 * (`sameGeneratedCatalog`), or the content alone (`sameCatalogContent`).
 */
export function generatedMatches(recorded: string, current: string, contentOnly: boolean): boolean {
    return contentOnly
        ? sameCatalogContent(recorded, current)
        : sameGeneratedCatalog(recorded, current);
}

/**
 * The `--check` failure: which file, against which PMD commit (the one the
 * freshly generated text records), and the command that regenerates it. The
 * pointer-bump gate prints it when it holds a pointer.
 */
export function staleCatalogMessage(what: string, script: string, generated: string): string {
    const commit = /^\/\/ Canonical PMD origin\/main commit: ([a-f0-9]{40})$/m.exec(generated)?.[1];
    if (!commit) throw new Error('Missing recorded generation commit');
    return (
        `${what} is stale against PMD ${commit}. Regenerate it from a clean pmd-online checkout ` +
        `whose origin/main is fetched: pnpm --filter @singularity/pmd-contracts run ${script} ` +
        `--source <pmd-online checkout> --at ${commit}`
    );
}

export interface ModuleLoader {
    load(path: string): Record<string, unknown>;
    /** SHA-256 of every evaluated input, by path. */
    readonly hashes: ReadonlyMap<string, string>;
}

/**
 * Evaluate committed PMD modules and their relative runtime imports, hashing
 * every file evaluated. Bare imports are refused unless `external` supplies
 * them (it throws for a package it does not allow).
 */
export function createModuleLoader(
    read: (path: string) => string,
    label: string,
    external?: (specifier: string) => unknown,
): ModuleLoader {
    const hashes = new Map<string, string>();
    const modules = new Map<string, Record<string, unknown>>();
    const load = (path: string): Record<string, unknown> => {
        // Shared code, and a feature folder's own config: pmd-online's feature
        // layout moved the dungeon spawn tables to src/app/features/dungeon/.
        if (!/^src\/app\/(?:shared|features)\//.test(path) || path.includes('..')) {
            throw new Error(`Unsupported ${label} dependency: ${path}`);
        }
        const cached = modules.get(path);
        if (cached) return cached;
        const text = read(path);
        if (!text.trim()) throw new Error(`Empty ${label} input: ${path}`);
        hashes.set(path, createHash('sha256').update(text).digest('hex'));
        const result = ts.transpileModule(text, {
            fileName: path,
            reportDiagnostics: true,
            compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 },
        });
        if (result.diagnostics?.some(d => d.category === ts.DiagnosticCategory.Error)) {
            throw new Error(`Invalid or truncated TypeScript: ${path}`);
        }
        const exports: Record<string, unknown> = {};
        modules.set(path, exports);
        runInNewContext(
            result.outputText,
            {
                exports,
                require: (specifier: string) => {
                    if (!specifier.startsWith('.')) {
                        if (!external) throw new Error(`Unsupported import: ${specifier}`);
                        return external(specifier);
                    }
                    return load(relative('/', resolve('/', dirname(path), `${specifier}.ts`)));
                },
            },
            { filename: path, timeout: 5000 },
        );
        return exports;
    };
    return { load, hashes };
}

/**
 * One generated module's source line: the PMD commit it was read at and that
 * commit's date, for a reader that has to order the catalogue against a
 * client build (`GIFT_CATALOG_SOURCE`).
 */
export function renderSourceLine(name: string, commit: string, date: string): string {
    return `export const ${name} = { commit: '${commit}', committedAt: '${date}' } as const;`;
}
const SOURCE_LINE =
    /^export const [A-Z][A-Z0-9_]*_SOURCE = \{ commit: '[a-f0-9]{40}', committedAt: '\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{3}Z' \} as const;$/;

/**
 * Ignore only the recorded generation provenance (the commit header and, where
 * a module has one, its `*_SOURCE` line); input hashes and every other byte
 * remain authoritative. So a check against a newer PMD commit that changed no
 * input passes, and the file is rewritten only when its content moves.
 */
export function sameGeneratedCatalog(recorded: string, current: string): boolean {
    const normalize = (text: string): string => {
        const prefix = '// Canonical PMD origin/main commit: ';
        const lines = text.split('\n');
        const metadata = lines.filter(line => line.startsWith(prefix));
        if (
            metadata.length !== 1 ||
            !/^\/\/ Canonical PMD origin\/main commit: [a-f0-9]{40}$/.test(metadata[0])
        ) {
            throw new Error('Missing, duplicate or malformed recorded generation commit');
        }
        return lines
            .map(line =>
                line === metadata[0]
                    ? `${prefix}<recorded-generation>`
                    : SOURCE_LINE.test(line)
                    ? line.replace(/ = \{.*$/, ' = <recorded-generation>')
                    : line,
            )
            .join('\n');
    };
    return normalize(recorded) === normalize(current);
}

const VERSION_LINE = /^export const [A-Z][A-Z0-9_]*_VERSION = '[a-f0-9]{64}';$/;

/**
 * The catalogue alone: the leading comment block (commit, input hashes), the
 * `*_VERSION` line those hashes move and the `*_SOURCE` line are left out.
 *
 * What the pointer-bump gate compares (`--content-only`). The strict check
 * fails whenever any evaluated input changes, and `balance.config.ts` is an
 * input of all three catalogues and changes in most pmd-online merges; the
 * gate would then rewrite every catalogue on nearly every bump, and moving
 * `ACQUISITION_CATALOG_VERSION` refuses wild-recruit grants
 * (`acquisition.catalog-mismatch`) until api-time and pmd-online are both
 * redeployed from it. So the gate rewrites a catalogue only when what it
 * lists changes, which is the drift that matters: an item, species, move or
 * pool the server does not know.
 */
export function sameCatalogContent(recorded: string, current: string): boolean {
    const content = (text: string): string => {
        const lines = text.split('\n');
        let start = 0;
        while (start < lines.length && lines[start].startsWith('//')) start++;
        if (start === 0) throw new Error('Missing generated-file header');
        return lines
            .slice(start)
            .filter(line => !VERSION_LINE.test(line) && !SOURCE_LINE.test(line))
            .join('\n');
    };
    return content(recorded) === content(current);
}

/** The species data `pmd-generations.ts` wraps; resolved only at the version pmd-online's lockfile pins. */
export const PINNED_PACKAGES: readonly string[] = ['@pkmn/data', '@pkmn/dex'];

/**
 * pmd-online's own install root (its lockfile's `.` importer), since it left
 * singularity's workspace on 2026-11-25 (ticket 4804).
 */
export const OWN_IMPORTER = '.';
/**
 * Before that, singularity's root lockfile pinned pmd-online's dependencies
 * under this importer: read only for a pmd-online commit with no lockfile.
 */
export const ROOT_IMPORTER = 'apps/pmd-online';
const LOCKFILE = 'pnpm-lock.yaml';

/** A committed lockfile and the importer that holds pmd-online's dependencies in it. */
export interface PmdLockfile {
    readonly text: string;
    readonly importer: string;
}

/**
 * The lockfile that pins pmd-online's dependencies at `commit`: pmd-online's
 * own committed `pnpm-lock.yaml` (importer `.`), or, for a commit from before
 * it had one, the root lockfile `rootLockfile` returns (importer
 * `apps/pmd-online`), read only then. A committed file either way, never a
 * working tree.
 */
export function pmdLockfile(
    source: string,
    commit: string,
    read: GitReader,
    rootLockfile: () => string,
): PmdLockfile {
    const listed = read(source, ['ls-tree', '--name-only', commit, '--', LOCKFILE]);
    if (listed === LOCKFILE) {
        return { text: read(source, ['show', `${commit}:${LOCKFILE}`]), importer: OWN_IMPORTER };
    }
    if (listed) throw new Error(`Unexpected ${LOCKFILE} listing at ${commit}: ${listed}`);
    return { text: rootLockfile(), importer: ROOT_IMPORTER };
}

export interface PinnedPackage {
    /** `<version> <lockfile integrity>`, recorded and hashed like an input file. */
    readonly pin: string;
    readonly exports: unknown;
}
export type PackageLoader = (name: string) => PinnedPackage;

/**
 * The version and integrity a lockfile pins for one of pmd-online's
 * dependencies, under `lockfile.importer`. A plain-text read: the lockfile
 * layout is pnpm's v9 format.
 */
export function lockedPackage(
    lockfile: PmdLockfile,
    name: string,
): { version: string; integrity: string } {
    const { importer: key } = lockfile;
    const lines = lockfile.text.split('\n');
    const importers = lines.indexOf('importers:');
    let importer = -1;
    for (let i = importers + 1; importers >= 0 && i < lines.length && !/^\S/.test(lines[i]); i++) {
        if (lines[i] === `  ${key}:`) {
            importer = i;
            break;
        }
    }
    if (importer < 0) throw new Error(`Lockfile has no ${key} importer`);
    let version: string | undefined;
    for (let i = importer + 1; i < lines.length && !/^ {0,2}\S/.test(lines[i]); i++) {
        if (lines[i] !== `      '${name}':`) continue;
        const pinned = /^ {8}version: ([0-9][0-9A-Za-z.+-]*)$/.exec(lines[i + 2] ?? '');
        if (!/^ {8}specifier: /.test(lines[i + 1] ?? '') || !pinned) {
            throw new Error(`Malformed lockfile pin for ${name}`);
        }
        version = pinned[1];
        break;
    }
    if (!version) throw new Error(`Lockfile importer ${key} does not pin ${name}`);
    const at = lines.indexOf(`  '${name}@${version}':`);
    const integrity = /^ {4}resolution: \{integrity: (sha512-[A-Za-z0-9+/]+={0,2})\}$/.exec(
        lines[at + 1] ?? '',
    );
    if (at < 0 || !integrity) throw new Error(`Lockfile has no integrity for ${name}@${version}`);
    return { version, integrity: integrity[1] };
}

/** The PMD checkout's installed packages, refused unless each is the locked version. */
export function installedPackages(source: string, lockfile: PmdLockfile): PackageLoader {
    const requireFromSource = createRequire(join(source, 'package.json'));
    return name => {
        if (!PINNED_PACKAGES.includes(name)) throw new Error(`Unsupported import: ${name}`);
        const locked = lockedPackage(lockfile, name);
        const manifest = JSON.parse(
            readFileSync(requireFromSource.resolve(`${name}/package.json`), 'utf8'),
        ) as { version?: unknown };
        if (manifest.version !== locked.version) {
            throw new Error(
                `Installed ${name}@${String(manifest.version)} is not the locked ${
                    locked.version
                }; run pnpm install`,
            );
        }
        return { pin: `${locked.version} ${locked.integrity}`, exports: requireFromSource(name) };
    };
}

/** Genderless, a fixed gender, or the chance a roll is male. */
export type Gender = 'N' | 'M' | 'F' | { male: number };

/** `rollGender`'s reading of the same species data (doc 16). */
export function genderOf(
    species: string,
    data: { gender?: unknown; genderRatio?: { M?: unknown } },
): Gender {
    if (data.gender === 'N' || data.gender === 'M' || data.gender === 'F') return data.gender;
    const male = data.genderRatio?.M ?? 0.5;
    if (typeof male !== 'number' || !(male > 0 && male < 1)) {
        throw new Error(`Invalid gender ratio for ${species}`);
    }
    return { male };
}

/** The sprite id `getPMDSpriteInfo` answers for a body drawn as the Substitute doll. */
export const SUBSTITUTE_SPRITE_ID = '0000';

/**
 * Is `species`, whose sprite is `spriteId`, left out because the game cannot
 * draw it? A species with no sprite never spawns and is never given. A form
 * with none on a species that has one (Galarian Stunfisk, pmd-online doc 109)
 * draws the same doll and is in the game: pmd-online's `canLiveWild` says so,
 * read off its adapter (`SPECIES_ADAPTER`'s exports). An adapter from before
 * it drops every Substitute, as that game did.
 */
export function leftOutForNoSprite(adapter: Record<string, unknown>, species: string, spriteId: unknown): boolean {
    if (spriteId !== SUBSTITUTE_SPRITE_ID) return false;
    const { canLiveWild } = adapter;
    return typeof canLiveWild !== 'function' || (canLiveWild as (name: string) => unknown)(species) !== true;
}

export function compare(a: string, b: string): number {
    return a < b ? -1 : a > b ? 1 : 0;
}

/** Sorted keys, no whitespace: the bytes a catalog version hashes. */
export function canonical(value: unknown): string {
    if (Array.isArray(value)) return `[${value.map(canonical).join(',')}]`;
    if (value && typeof value === 'object') {
        return `{${Object.entries(value)
            .sort(([a], [b]) => compare(a, b))
            .map(([key, item]) => `${JSON.stringify(key)}:${canonical(item)}`)
            .join(',')}}`;
    }
    return JSON.stringify(value);
}
