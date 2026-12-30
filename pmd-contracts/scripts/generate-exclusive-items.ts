import { readFileSync, writeFileSync } from 'node:fs';
import { resolve } from 'node:path';
import {
    createModuleLoader,
    generatedMatches,
    parseGeneratorArgs,
    readGit,
    sameCatalogContent,
    showCommitted,
    staleCatalogMessage,
    verifyCanonicalSource,
    type GitReader,
    type SourceCommit,
} from './pmd-source';

const REGISTRY = 'src/app/shared/config/item-registry.ts';
const OUTPUT = resolve(__dirname, '../../src/exclusive-items.generated.ts');
const ROOT = resolve(__dirname, '../../../../..');

/** The game had 909 on 2026-12-29 and only adds to them: far fewer is a registry read in part. */
const FEWEST = 500;

/** Read only committed canonical inputs, never a working-tree registry. */
export function generateExclusiveItems(
    sourceArgument: string,
    read: GitReader = readGit,
    pick: SourceCommit = {},
): string {
    const { source, commit } = verifyCanonicalSource(sourceArgument, read, pick);
    return evaluateExclusiveItems(commit, path => showCommitted(source, commit, path));
}

/**
 * Every item of the game's registry in the category `exclusive`: what the
 * game's own `isExclusiveItem` answers true for. Exported for the tests.
 */
export function evaluateExclusiveItems(commit: string, read: (path: string) => string): string {
    const { load, hashes } = createModuleLoader(read, 'registry');
    const { ITEM_REGISTRY: registry } = load(REGISTRY);
    if (!registry || typeof registry !== 'object') throw new Error('Missing ITEM_REGISTRY');
    const ids: string[] = [];
    for (const [id, value] of Object.entries(registry)) {
        const item = value as { id?: string; category?: string };
        if (!/^[a-z0-9_]+$/.test(id) || id.length > 64 || item.id !== id || !item.category) {
            throw new Error(`Invalid registry entry: ${id}`);
        }
        if (item.category === 'exclusive') ids.push(id);
    }
    if (ids.length < FEWEST) throw new Error(`Only ${ids.length} exclusive items: the registry is truncated`);
    return [
        '// GENERATED FILE — DO NOT EDIT BY HAND.',
        '// Canonical PMD origin/main commit: ' + commit,
        '// Regenerate: pnpm run generate:exclusive-items --source <canonical-pmd-checkout>',
        "// Every evaluated runtime input (SHA-256); the registry's items in the category `exclusive`.",
        ...[...hashes]
            .sort(([a], [b]) => a.localeCompare(b))
            .map(([path, hash]) => `// ${path}: ${hash}`),
        '',
        "/** The ids of the game's exclusive items, sorted. */",
        'export const EXCLUSIVE_ITEM_IDS: readonly string[] = Object.freeze([',
        ...ids.sort().map(id => `    '${id}',`),
        ']);',
        '',
    ].join('\n');
}

export function main(args: string[]): void {
    const { source, at, candidate, check, contentOnly } = parseGeneratorArgs(args);
    // The compiled script lives in .test-dist/scripts; output is always this root lib.
    if (readGit(ROOT, ['rev-parse', '--show-toplevel']) !== ROOT)
        throw new Error('Run from the root repository');
    const output = generateExclusiveItems(source, readGit, { at, candidate });
    if (check) {
        if (!generatedMatches(readFileSync(OUTPUT, 'utf8'), output, contentOnly))
            throw new Error(staleCatalogMessage('Exclusive item list', 'generate:exclusive-items', output));
    } else if (!contentOnly || !sameCatalogContent(readFileSync(OUTPUT, 'utf8'), output)) {
        writeFileSync(OUTPUT, output);
    }
}

if (require.main === module) main(process.argv.slice(2));
