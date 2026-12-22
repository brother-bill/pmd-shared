import { readFileSync, writeFileSync } from 'node:fs';
import { resolve } from 'node:path';
import {
    createModuleLoader,
    generatedMatches,
    parseGeneratorArgs,
    readGit,
    sameCatalogContent,
    sameGeneratedCatalog,
    showCommitted,
    staleCatalogMessage,
    verifyCanonicalSource,
    type GitReader,
    type SourceCommit,
} from './pmd-source';

export { sameGeneratedCatalog, type GitReader };

const REGISTRY = 'src/app/shared/config/item-registry.ts';
/** The game's own answer to what one player may hand another (pmd-online doc 54 §2). */
const TRADE = 'src/app/shared/lib/items/item-trade.ts';
const OUTPUT = resolve(__dirname, '../../src/rescue-gift-items.generated.ts');
const ROOT = resolve(__dirname, '../../../../..');

function git(source: string, ...args: string[]): string {
    return readGit(source, args);
}

/** Read only committed canonical inputs, never a working-tree catalog. */
export function generateRescueGiftItems(
    sourceArgument: string,
    read: GitReader = readGit,
    pick: SourceCommit = {},
): string {
    const { source, commit } = verifyCanonicalSource(sourceArgument, read, pick);
    return evaluateRegistry(commit, path => showCommitted(source, commit, path));
}

/**
 * Every registry item a party trade allows, by the game's own `isTradeable`,
 * so the list follows a change to that rule. Evaluates all runtime imports;
 * exported for deterministic input-integrity tests.
 */
export function evaluateRegistry(commit: string, read: (path: string) => string): string {
    const { load, hashes } = createModuleLoader(read, 'registry');
    const {
        ITEM_REGISTRY: registry,
        POKE_MONEY_ITEM_ID: currency,
        EGG_ITEM_ID: egg,
    } = load(REGISTRY);
    const { isTradeable } = load(TRADE);
    if (typeof isTradeable !== 'function') throw new Error('Missing isTradeable rule');
    if (!registry || typeof registry !== 'object' || currency !== 'poke_money') {
        throw new Error('Missing complete ITEM_REGISTRY or currency definition');
    }
    // The Egg comes only from a board notice's "???" and is tied to the save's
    // `eggs` record (pmd-online doc 91 §3, §8): one a rescue handed over would
    // be an item with no record behind it, so it is no gift, as Poké is none.
    if (egg !== 'egg') throw new Error('Missing EGG_ITEM_ID definition');
    const entries = Object.entries(registry);
    if (entries.length < 200 || !Object.hasOwn(registry, currency) || !Object.hasOwn(registry, egg)) {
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
        .filter(id => isTradeable(id) === true)
        .sort();
    // Whatever the trade rule becomes, neither of these is ever a gift.
    for (const id of [currency, egg]) {
        if (ids.includes(id)) throw new Error(`The trade rule allows ${id}`);
    }
    if (ids.length < 200) throw new Error('The trade rule allows too few items');
    return [
        '// GENERATED FILE — DO NOT EDIT BY HAND.',
        '// Canonical PMD origin/main commit: ' + commit,
        '// Regenerate: pnpm run generate:rescue-gift-items --source <canonical-pmd-checkout>',
        '// Every evaluated runtime input (SHA-256); the items a party trade allows (isTradeable).',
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

export function main(args: string[]): void {
    const { source, at, candidate, check, contentOnly } = parseGeneratorArgs(args);
    // The compiled script lives in .test-dist/scripts; output is always this root lib.
    if (git(ROOT, 'rev-parse', '--show-toplevel') !== ROOT)
        throw new Error('Run from the root repository');
    const output = generateRescueGiftItems(source, readGit, { at, candidate });
    if (check) {
        if (!generatedMatches(readFileSync(OUTPUT, 'utf8'), output, contentOnly))
            throw new Error(
                staleCatalogMessage('Rescue gift catalog', 'generate:rescue-gift-items', output),
            );
    } else if (!contentOnly || !sameCatalogContent(readFileSync(OUTPUT, 'utf8'), output)) {
        writeFileSync(OUTPUT, output);
    }
}

if (require.main === module) main(process.argv.slice(2));
