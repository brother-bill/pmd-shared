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
 * Discussion topics for the wiki's Discuss button (#7235, owner 2026-12-20,
 * option C: one Discord forum post per move or ability, made on demand):
 * every move and every ability a player can meet, by the id the wiki pages
 * anchor it with.
 *
 * Like the species catalogue it reads no PMD source file, only the pinned
 * `@pkmn/dex` (the version and integrity pmd-online's committed lockfile pins
 * at the verified canonical commit), through a copy of pmd-online's own
 * existence filter, so the version hashes the pin and the list, and no commit
 * is recorded: two commits pinning the same package generate the same file.
 *
 * - The moves are what the static move pages list (`scripts/site-pages/pages/
 *   moves/page.ts`, `moveFacts`): every generation-9 move of `pmdGenerations`,
 *   which the in-game wiki counts as `MOVE_SUPPORT.total`. The id is the row's
 *   anchor, `moveAnchor(name)`: @pkmn's `toID` of the name, so the seventeen
 *   Hidden Power types (dex id `hiddenpower`) are `hiddenpowerbug` and so on.
 *   Each move carries its type, which names the page that lists it
 *   (`moveHref`: `/wiki/moves/<type lowercased>/#<id>`).
 * - The abilities are every ability a species holds: every slot (`0`, `1`,
 *   `H`, `S`) of every generation-9 species and forme `pmdGenerations` keeps,
 *   plus, for a species Explorers of Sky has (dex 1..493), the generation-4
 *   abilities `eosAbilities` gives it (`pmd-species-adapter.ts`). That covers
 *   both of the in-game wiki's ability tables (`ABILITY_TABLE`,
 *   `ABILITY_UNBUILT` in `wiki.content.ts`) and every Mega forme's ability.
 */

const PACKAGE = '@pkmn/dex';
const GEN = 9;
/** Explorers of Sky's generation, whose abilities `eosAbilities` gives dex 1..493. */
const EOS_GEN = 4;
const EOS_LAST_DEX = 493;
/** 892 moves and 310 abilities at @pkmn/dex 0.10.10; far fewer means a truncated input. */
const MIN_MOVES = 800;
const MIN_ABILITIES = 250;
const MAX_NAME = 40;
/** The eighteen types, pmd-online's `MOVE_TYPES`: one move page each. */
export const MOVE_TYPES: readonly string[] = [
    'Normal',
    'Fire',
    'Water',
    'Electric',
    'Grass',
    'Ice',
    'Fighting',
    'Poison',
    'Ground',
    'Flying',
    'Psychic',
    'Bug',
    'Rock',
    'Ghost',
    'Dragon',
    'Dark',
    'Steel',
    'Fairy',
];
/** `ability:` plus the id fits `DISCUSSION_TOPIC_KEY_MAX` (64). */
export const MAX_ID = 64 - 'ability:'.length;

const OUTPUT = resolve(__dirname, '../../src/discussion-topics.generated.ts');
const ROOT = resolve(__dirname, '../../../../..');

export type TopicKind = 'move' | 'ability';
const KINDS: readonly TopicKind[] = ['move', 'ability'];
/** The generated module's array of each kind's rows. */
const ROWS: Readonly<Record<TopicKind, string>> = { move: 'MOVE_ROWS', ability: 'ABILITY_ROWS' };

export interface TopicEntry {
    kind: TopicKind;
    id: string;
    name: string;
    /** A move's type (`Electric`); an ability has none. */
    type?: string;
}

interface DexData {
    exists?: unknown;
    kind?: unknown;
    id?: unknown;
    name?: unknown;
    isNonstandard?: unknown;
    type?: unknown;
}

interface DexSpecies extends DexData {
    num?: unknown;
    isCosmeticForme?: unknown;
    abilities?: unknown;
}

interface DexTable<T> {
    all?: () => unknown;
    get?: (name: string) => T | undefined;
}

interface DexGen {
    moves?: DexTable<DexData>;
    abilities?: DexTable<DexData>;
    species?: DexTable<DexSpecies>;
}

/**
 * @pkmn's `toID`, which is pmd-online's `moveAnchor`: the name lowercased,
 * everything but ASCII letters and digits dropped (no diacritic folding).
 */
export function toId(text: string): string {
    return text.toLowerCase().replace(/[^a-z0-9]+/g, '');
}

/**
 * pmd-online's `pmdExists` (`src/app/shared/lib/pokemon-data/pmd-generations.ts`),
 * the filter `pmdGenerations` reads the dex through: real data, past
 * generations' included (`isNonstandard` 'Past'), never CAP, custom, future
 * or LGPE-only content, and never the placeholder `noability`.
 */
export function pmdExists(d: DexData): boolean {
    if (!d.exists) return false;
    if ('isNonstandard' in d && d.isNonstandard !== null && d.isNonstandard !== 'Past') {
        return false;
    }
    if (d.kind === 'Ability' && d.id === 'noability') return false;
    return true;
}

function text(value: unknown, what: string): string {
    if (
        typeof value !== 'string' ||
        !value ||
        value.length > MAX_NAME ||
        value !== value.trim() ||
        value === '__proto__'
    ) {
        throw new Error(`Invalid ${what}: ${String(value)}`);
    }
    return value;
}

function list<T>(table: DexTable<T> | undefined, what: string): T[] {
    const all = table?.all?.();
    if (!Array.isArray(all)) throw new Error(`Missing ${PACKAGE} ${what}.all()`);
    return all as T[];
}

function generation(dex: { forGen?: (gen: number) => unknown } | undefined, gen: number): DexGen {
    const data = dex?.forGen?.(gen);
    if (!data || typeof data !== 'object') throw new Error(`Missing ${PACKAGE} Dex.forGen(${gen})`);
    return data as DexGen;
}

/** A species' abilities, every slot, as names. */
function abilityNames(species: DexSpecies, name: string): string[] {
    const { abilities } = species;
    if (!abilities || typeof abilities !== 'object') throw new Error(`Invalid abilities of ${name}`);
    return Object.values(abilities).map(ability => text(ability, `ability of ${name}`));
}

/** Build the topic list from the pinned package; exported for deterministic fixture tests. */
export function evaluateDiscussionTopics(packages: PackageLoader): string {
    const pinned = packages(PACKAGE);
    if (!/^\S+ sha512-\S+$/.test(pinned.pin)) throw new Error(`Unpinned package: ${PACKAGE}`);
    const dex = (pinned.exports as { Dex?: { forGen?: (gen: number) => unknown } } | undefined)
        ?.Dex;
    const today = generation(dex, GEN);
    const eos = generation(dex, EOS_GEN);

    const topics: TopicEntry[] = [];
    const seen = new Set<string>();
    const add = (kind: TopicKind, name: string, type?: string): void => {
        const id = toId(name);
        if (!id || id.length > MAX_ID) throw new Error(`The ${kind} ${name} has no usable id`);
        const key = `${kind}:${id}`;
        if (seen.has(key)) throw new Error(`Duplicate ${kind} id ${id} (${name})`);
        seen.add(key);
        topics.push(type === undefined ? { kind, id, name } : { kind, id, name, type });
    };

    // The moves: `pmdGenerations.get(9).moves`, as the move pages list them.
    let moves = 0;
    for (const move of list(today.moves, 'moves')) {
        if (!pmdExists(move)) continue;
        const name = text(move.name, 'move name');
        if (typeof move.type !== 'string' || !MOVE_TYPES.includes(move.type)) {
            throw new Error(`The move ${name} has no move page type: ${String(move.type)}`);
        }
        add('move', name, move.type);
        moves++;
    }
    if (moves < MIN_MOVES) throw new Error('Move data is missing or truncated');

    // The abilities: every one a species holds, as the game reads it.
    const ability = (name: string, holder: string): string => {
        const data = today.abilities?.get?.(name);
        if (!data || !pmdExists(data)) {
            throw new Error(`${holder} holds ${name}, which is not a generation-${GEN} ability`);
        }
        return text(data.name, 'ability name');
    };
    const held = new Set<string>();
    for (const species of list(today.species, 'species')) {
        // `pmdGenerations.get(9).species`: the filter, cosmetic formes left out.
        if (!pmdExists(species) || species.isCosmeticForme) continue;
        if (typeof species.num !== 'number' || !Number.isInteger(species.num)) {
            throw new Error(`Invalid dex number for ${String(species.name)}`);
        }
        if (species.num <= 0) continue;
        const name = text(species.name, 'species name');
        for (const slot of abilityNames(species, name)) held.add(ability(slot, name));
        if (species.num <= EOS_LAST_DEX) {
            const then = eos.species?.get?.(name);
            if (then && pmdExists(then)) {
                for (const slot of abilityNames(then, name)) held.add(ability(slot, name));
            }
        }
    }
    if (held.size < MIN_ABILITIES) throw new Error('Ability data is missing or truncated');
    for (const name of held) add('ability', name);

    topics.sort((a, b) => KINDS.indexOf(a.kind) - KINDS.indexOf(b.kind) || compare(a.id, b.id));
    const inputs = { [PACKAGE]: pinned.pin };
    const version = createHash('sha256').update(canonical({ topics, inputs })).digest('hex');
    return render(pinned.pin, version, topics);
}

function render(pin: string, version: string, topics: readonly TopicEntry[]): string {
    const json = JSON.stringify;
    const count = (kind: TopicKind): number => topics.filter(topic => topic.kind === kind).length;
    return [
        '// GENERATED FILE — DO NOT EDIT BY HAND.',
        '// Regenerate: pnpm run generate:discussion-topics --source <canonical-pmd-checkout>',
        `// Source: ${PACKAGE} at the version and integrity pmd-online's lockfile pins:`,
        `// ${PACKAGE}: ${pin}`,
        "// Read through a copy of pmd-online's pmdExists (src/app/shared/lib/pokemon-data/",
        '// pmd-generations.ts). Moves: every generation-9 move, as the static move pages',
        '// list them (scripts/site-pages/pages/moves/page.ts, MOVE_SUPPORT.total), each',
        '// with the type whose page lists it (moveHref).',
        '// Abilities: every ability a species holds, any slot, plus the generation-4',
        "// abilities eosAbilities gives dex 1..493. Ids are @pkmn's toID of the name (moveAnchor).",
        `// ${count('move')} moves and ${count('ability')} abilities. The version hashes the pin and the list.`,
        '',
        "export type DiscussionTopicKind = 'move' | 'ability';",
        '',
        'export interface DiscussionTopicEntry {',
        '    readonly kind: DiscussionTopicKind;',
        "    /** @pkmn's `toID` of the name, e.g. `thunderpunch`: the wiki's anchor. */",
        '    readonly id: string;',
        '    /** The `@pkmn` name, e.g. `Thunder Punch`. */',
        '    readonly name: string;',
        "    /** A move's type, e.g. `Electric`, whose wiki page lists it; an ability has none. */",
        '    readonly type?: string;',
        '}',
        '',
        `export const DISCUSSION_TOPICS_VERSION = '${version}';`,
        '',
        // One array of plain rows per kind, then joined: 1.2k literals each
        // carrying a literal `kind` make a union TypeScript cannot represent.
        ...KINDS.flatMap(kind => [
            `const ${ROWS[kind]}: readonly { readonly id: string; readonly name: string${
                kind === 'move' ? '; readonly type: string' : ''
            } }[] = [`,
            ...topics
                .filter(topic => topic.kind === kind)
                .map(
                    topic =>
                        `    { id: ${json(topic.id)}, name: ${json(topic.name)}${
                            topic.type === undefined ? '' : `, type: ${json(topic.type)}`
                        } },`,
                ),
            '];',
            '',
        ]),
        'export const DISCUSSION_TOPICS: readonly DiscussionTopicEntry[] = Object.freeze([',
        ...KINDS.map(
            kind =>
                `    ...${ROWS[kind]}.map(row => Object.freeze({ kind: '${kind}' as const, ...row })),`,
        ),
        ']);',
        '',
    ].join('\n');
}

/**
 * The topics from the canonical PMD checkout's installed package, refused
 * unless it is the version pmd-online's lockfile pins at the verified commit
 * (`pmdLockfile`; `rootLockfile` is read only for a commit that has none).
 */
export function generateDiscussionTopics(
    sourceArgument: string,
    rootLockfile: () => string,
    read: GitReader = readGit,
    packages?: PackageLoader,
    pick: SourceCommit = {},
): string {
    const { source, commit } = verifyCanonicalSource(sourceArgument, read, pick);
    return evaluateDiscussionTopics(
        packages ?? installedPackages(source, pmdLockfile(source, commit, read, rootLockfile)),
    );
}

/** How many topics a generated file lists, for the line `main` prints. */
export function topicCount(generated: string): number {
    return generated.split('\n').filter(line => line.startsWith('    { id: ')).length;
}

export function main(args: string[], log: (line: string) => void = console.info): void {
    const { source, at, candidate, check, contentOnly } = parseGeneratorArgs(args);
    // The compiled script lives in .test-dist/scripts; output is always this root lib.
    if (readGit(ROOT, ['rev-parse', '--show-toplevel']) !== ROOT)
        throw new Error('Run from the root repository');
    // pmd-online's committed lockfile pins the dex; singularity's committed
    // root lockfile only for a pmd-online commit without one.
    const rootLockfile = () => readGit(ROOT, ['show', 'HEAD:pnpm-lock.yaml']);
    const output = generateDiscussionTopics(source, rootLockfile, readGit, undefined, {
        at,
        candidate,
    });
    // No commit is recorded, so the strict check is byte for byte.
    const matches = (recorded: string): boolean =>
        contentOnly ? sameCatalogContent(recorded, output) : recorded === output;
    if (check) {
        if (!matches(readFileSync(OUTPUT, 'utf8'))) throw new Error('Discussion topics are stale');
    } else if (!contentOnly || !matches(readFileSync(OUTPUT, 'utf8'))) {
        writeFileSync(OUTPUT, output);
    }
    log(`${topicCount(output)} discussion topics`);
}

if (require.main === module) main(process.argv.slice(2));
