import { createHash } from 'node:crypto';
import { execFileSync } from 'node:child_process';
import { readFileSync, realpathSync, writeFileSync } from 'node:fs';
import { dirname, relative, resolve } from 'node:path';
import { runInNewContext } from 'node:vm';
import ts from 'typescript';

const REGISTRY = 'src/app/shared/config/item-registry.ts';
const OUTPUT = resolve(__dirname, '../../src/rescue-gift-items.generated.ts');
const ROOT = resolve(__dirname, '../../../..');

export type GitReader = (source: string, args: readonly string[], timeout?: number) => string;

const readGit: GitReader = (source, args, timeout) =>
    execFileSync('git', ['-C', source, ...args], { encoding: 'utf8', timeout }).trim();

function git(source: string, ...args: string[]): string {
    return readGit(source, args);
}

/** Read only committed canonical inputs, never a working-tree catalog. */
export function generateRescueGiftItems(sourceArgument: string, read: GitReader = readGit): string {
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
        throw new Error('Local origin/main is stale; explicitly fetch the canonical PMD repository first');
    }
    if (read(source, ['status', '--porcelain', '--untracked-files=all'])) {
        throw new Error('Source checkout must be clean');
    }
    return evaluateRegistry(commit, path =>
        execFileSync('git', ['-C', source, 'show', `${commit}:${path}`], { encoding: 'utf8' }),
    );
}

/** Evaluate all runtime imports; exported for deterministic input-integrity tests. */
export function evaluateRegistry(commit: string, read: (path: string) => string): string {
    const hashes = new Map<string, string>();
    const modules = new Map<string, Record<string, unknown>>();
    const load = (path: string): Record<string, unknown> => {
        if (!path.startsWith('src/app/shared/') || path.includes('..')) {
            throw new Error(`Unsupported registry dependency: ${path}`);
        }
        const cached = modules.get(path);
        if (cached) return cached;
        const text = read(path);
        if (!text.trim()) throw new Error(`Empty registry input: ${path}`);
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
                    if (!specifier.startsWith('.'))
                        throw new Error(`Unsupported import: ${specifier}`);
                    return load(relative('/', resolve('/', dirname(path), `${specifier}.ts`)));
                },
            },
            { filename: path, timeout: 5000 },
        );
        return exports;
    };
    const { ITEM_REGISTRY: registry, POKE_MONEY_ITEM_ID: currency } = load(REGISTRY);
    if (!registry || typeof registry !== 'object' || currency !== 'poke_money') {
        throw new Error('Missing complete ITEM_REGISTRY or currency definition');
    }
    const entries = Object.entries(registry);
    if (entries.length < 200 || !Object.hasOwn(registry, currency)) {
        throw new Error('Registry is missing or truncated');
    }
    const categories = new Set<string>();
    for (const [id, value] of entries) {
        const item = value as { id?: string; category?: string };
        if (!/^[a-z0-9_]+$/.test(id) || id.length > 64 || item.id !== id || !item.category) {
            throw new Error(`Invalid registry entry: ${id}`);
        }
        categories.add(item.category);
    }
    for (const category of ['material', 'tool', 'furniture']) {
        if (!categories.has(category)) throw new Error(`Incomplete registry: missing ${category}`);
    }
    const ids = entries
        .map(([id]) => id)
        .filter(id => id !== currency)
        .sort();
    return [
        '// GENERATED FILE — DO NOT EDIT BY HAND.',
        '// Canonical PMD origin/main commit: ' + commit,
        '// Regenerate: pnpm run generate:rescue-gift-items --source <canonical-pmd-checkout>',
        '// Every evaluated runtime input (SHA-256); only the currency pseudo-item is excluded.',
        ...[...hashes]
            .sort(([a], [b]) => a.localeCompare(b))
            .map(([path, hash]) => `// ${path}: ${hash}`),
        '',
        'export const RESCUE_GIFT_ITEM_IDS: readonly string[] = Object.freeze([',
        ...ids.map(id => `    '${id}',`),
        ']);',
        '',
        'const knownGiftItems = new Set(RESCUE_GIFT_ITEM_IDS);',
        'export function isRescueGiftItemId(id: string): boolean {',
        '    return knownGiftItems.has(id);',
        '}',
        '',
    ].join('\n');
}

/** Ignore only the recorded generation SHA; input hashes and every other byte remain authoritative. */
export function sameGeneratedCatalog(recorded: string, current: string): boolean {
    const normalize = (text: string): string => {
        const prefix = '// Canonical PMD origin/main commit: ';
        const lines = text.split('\n');
        const metadata = lines.filter(line => line.startsWith(prefix));
        if (metadata.length !== 1 || !/^\/\/ Canonical PMD origin\/main commit: [a-f0-9]{40}$/.test(metadata[0])) {
            throw new Error('Missing, duplicate or malformed recorded generation commit');
        }
        return lines.map(line => line === metadata[0] ? `${prefix}<recorded-generation>` : line).join('\n');
    };
    return normalize(recorded) === normalize(current);
}

export function main(args: string[]): void {
    const sourceIndex = args.indexOf('--source');
    if (
        sourceIndex < 0 ||
        !args[sourceIndex + 1] ||
        args.some((arg, i) => i !== sourceIndex && i !== sourceIndex + 1 && arg !== '--check')
    ) {
        throw new Error('Usage: --source <canonical-pmd-checkout> [--check]');
    }
    // The compiled script lives in .test-dist/scripts; output is always this root lib.
    if (git(ROOT, 'rev-parse', '--show-toplevel') !== ROOT)
        throw new Error('Run from the root repository');
    const output = generateRescueGiftItems(args[sourceIndex + 1]);
    if (args.includes('--check')) {
        if (!sameGeneratedCatalog(readFileSync(OUTPUT, 'utf8'), output))
            throw new Error('Rescue gift catalog is stale');
    } else {
        writeFileSync(OUTPUT, output);
    }
}

if (require.main === module) main(process.argv.slice(2));
