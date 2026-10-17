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
 * Resolve the canonical PMD checkout and the origin/main commit it may be read
 * at: the repository root, the canonical origin, a tracking ref equal to the
 * live remote (never implicitly fetched), and a clean working tree.
 */
export function verifyCanonicalSource(
    sourceArgument: string,
    read: GitReader = readGit,
): { source: string; commit: string } {
    const source = realpathSync(sourceArgument);
    if (realpathSync(read(source, ['rev-parse', '--show-toplevel'])) !== source) {
        throw new Error('Source must be the PMD repository root');
    }
    const origin = read(source, ['remote', 'get-url', 'origin']);
    if (
        !/^(https:\/\/github\.com\/|git@github\.com:)brother-bill\/pmd-online(?:\.git)?$/.test(
            origin,
        )
    ) {
        throw new Error('Source is not the canonical PMD repository');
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
    if (read(source, ['status', '--porcelain', '--untracked-files=all'])) {
        throw new Error('Source checkout must be clean');
    }
    return { source, commit };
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
        if (!path.startsWith('src/app/shared/') || path.includes('..')) {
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

/** Ignore only the recorded generation SHA; input hashes and every other byte remain authoritative. */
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
            .map(line => (line === metadata[0] ? `${prefix}<recorded-generation>` : line))
            .join('\n');
    };
    return normalize(recorded) === normalize(current);
}

/** The species data `pmd-generations.ts` wraps; resolved only at the version the root lockfile pins. */
export const PINNED_PACKAGES: readonly string[] = ['@pkmn/data', '@pkmn/dex'];
const PMD_IMPORTER = 'apps/pmd-online';

export interface PinnedPackage {
    /** `<version> <lockfile integrity>`, recorded and hashed like an input file. */
    readonly pin: string;
    readonly exports: unknown;
}
export type PackageLoader = (name: string) => PinnedPackage;

/**
 * The version and integrity the root lockfile pins for one of pmd-online's
 * dependencies. A plain-text read: the lockfile layout is pnpm's v9 format.
 */
export function lockedPackage(
    lockfile: string,
    name: string,
): { version: string; integrity: string } {
    const lines = lockfile.split('\n');
    const importer = lines.indexOf(`  ${PMD_IMPORTER}:`);
    if (importer < 0) throw new Error(`Lockfile has no ${PMD_IMPORTER} importer`);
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
    if (!version) throw new Error(`${PMD_IMPORTER} does not pin ${name}`);
    const at = lines.indexOf(`  '${name}@${version}':`);
    const integrity = /^ {4}resolution: \{integrity: (sha512-[A-Za-z0-9+/]+={0,2})\}$/.exec(
        lines[at + 1] ?? '',
    );
    if (at < 0 || !integrity) throw new Error(`Lockfile has no integrity for ${name}@${version}`);
    return { version, integrity: integrity[1] };
}

/** The PMD checkout's installed packages, refused unless each is the locked version. */
export function installedPackages(source: string, lockfile: string): PackageLoader {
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
