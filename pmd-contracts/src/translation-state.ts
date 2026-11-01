import { z } from 'zod';
import { toHex, utf8 } from './canonical-json';

/**
 * Per-locale translation staleness: the ONE implementation shared by
 * pmd-online (its i18n maintenance script and spec) and api-time (the admin
 * translation endpoints). Neither may re-implement any of it: a hash or a
 * serializer that exists twice is one that will eventually disagree with
 * itself, and then the two sides argue about which strings are stale.
 *
 * The model. `en` is the source; `es`, `ja`, ... are translations of it. A
 * translation goes stale when the English it was written against changes,
 * and nothing in the locale file itself can tell you that. So a state
 * manifest records, per key and per locale, the hash of the ENGLISH text the
 * locale's string was last written against:
 *
 *   {
 *       "version": 1,
 *       "source": "en",
 *       "locales": ["es", "ja"],
 *       "hash": "sha256-16",
 *       "keys": {
 *           "menu.start": ["3f2a...", null],
 *           ...
 *       }
 *   }
 *
 * Each key's array is positional over `locales`: slot `i` is the 16-hex
 * source hash for `locales[i]`, or `null` when that locale has no string.
 * A key's staleness for a locale is then pure computation
 * (`keyState`): compare the recorded hash with the hash of today's English.
 * Editing `en` changes no state at all; every other locale becomes stale by
 * computation. Editing `es` records the hash of the English it was written
 * against. Reconciling (`reconcileState`) makes the manifest agree with the
 * packs without ever overwriting a recorded hash, so a `--check` can fail a
 * PR that forgot to run it, with reasons.
 *
 * Everything here is pure: every function returns new objects and mutates
 * no argument.
 */

// ── keys ────────────────────────────────────────────────────────────────────

/**
 * One segment of a translation key: anything but a dot or whitespace, at
 * least one character. Dots are the nesting separator (`flattenPack`), so a
 * segment cannot contain one, and a key with whitespace is a typo waiting to
 * be looked up and never found.
 */
export const TRANSLATION_KEY_SEGMENT_RE = /^[^.\s]+$/;

/**
 * A flat translation key: dot-separated segments, no spaces, no empty
 * segment. `menu.start`, `dungeon.floor.cleared`; not `menu..start`,
 * `.menu`, `menu start`. Shared with every validator so the script, the
 * endpoint and the client agree on what a key is.
 */
export const TRANSLATION_KEY_RE = /^[^.\s]+(?:\.[^.\s]+)*$/;

export const TranslationKeySchema = z.string().regex(TRANSLATION_KEY_RE);

/** The locale every other one is translated from. */
export const TRANSLATION_SOURCE_LOCALE = 'en';

/** The translated locales a fresh manifest tracks, in slot order. */
export const DEFAULT_TRANSLATION_LOCALES: readonly string[] = ['es', 'ja'];

/** Hash algorithm tag written into the manifest. */
export const TRANSLATION_HASH_ALGORITHM = 'sha256-16';

const SOURCE_HASH_RE = /^[0-9a-f]{16}$/;

// ── types ───────────────────────────────────────────────────────────────────

/** The nested JSON of one locale file: string leaves under object nodes. */
export interface TranslationPack {
    [segment: string]: string | TranslationPack;
}

/** A pack with dot-joined leaf keys, in the pack's own order. */
export type FlatPack = Record<string, string>;

/** Every locale's pack, keyed by locale, `en` included. */
export type TranslationPacks = Readonly<Record<string, TranslationPack>>;

export const TranslationStateSchema = z
    .object({
        version: z.literal(1),
        source: z.literal(TRANSLATION_SOURCE_LOCALE),
        locales: z.array(z.string().min(1)).min(1),
        hash: z.literal(TRANSLATION_HASH_ALGORITHM),
        keys: z.record(TranslationKeySchema, z.array(z.string().regex(SOURCE_HASH_RE).nullable())),
    })
    .superRefine((state, ctx) => {
        if (new Set(state.locales).size !== state.locales.length) {
            ctx.addIssue({ code: 'custom', path: ['locales'], message: 'duplicate locale' });
        }
        if (state.locales.includes(TRANSLATION_SOURCE_LOCALE)) {
            ctx.addIssue({
                code: 'custom',
                path: ['locales'],
                message: 'the source locale is not a translation',
            });
        }
        for (const [key, slots] of Object.entries(state.keys)) {
            if (slots.length !== state.locales.length) {
                ctx.addIssue({
                    code: 'custom',
                    path: ['keys', key],
                    message: `expected ${state.locales.length} slots, got ${slots.length}`,
                });
            }
        }
    });

/** The manifest. `keys[k][i]` belongs to `locales[i]`. */
export type TranslationState = z.infer<typeof TranslationStateSchema>;

export type TranslationKeyState = 'missing' | 'stale' | 'current';

export type TranslationStateChange =
    /** `key` is new in `en`; a record was added. */
    | { kind: 'added'; key: string }
    /** `key` is gone from `en`; its record was removed. */
    | { kind: 'removed'; key: string }
    /** `locale` has a string for `key` and no hash; today's `en` hash was recorded. */
    | { kind: 'recorded'; key: string; locale: string }
    /** `locale` no longer has a string for `key`; its slot was cleared. */
    | { kind: 'cleared'; key: string; locale: string };

export interface TranslationEdit {
    key: string;
    locale: string;
    value: string;
}

/** A refused or malformed pack, key, locale or edit. */
export class TranslationStateError extends Error {
    constructor(message: string) {
        super(message);
        this.name = 'TranslationStateError';
    }
}

// ── packs ───────────────────────────────────────────────────────────────────

function isPlainObject(value: unknown): value is Record<string, unknown> {
    return typeof value === 'object' && value !== null && !Array.isArray(value);
}

/** A flat lookup that admits the key may be absent (a `Record` index type does not). */
function lookup(flat: Readonly<FlatPack>, key: string): string | undefined {
    return (flat as Readonly<Record<string, string | undefined>>)[key];
}

/** A record lookup that admits the key may be absent. */
function slotsOf(
    keys: Readonly<Record<string, readonly (string | null)[]>>,
    key: string,
): readonly (string | null)[] | undefined {
    return (keys as Readonly<Record<string, readonly (string | null)[] | undefined>>)[key];
}

/**
 * Dot-joined leaf keys from a nested pack, in the pack's own order.
 *
 * Nested objects only: an array, a number, a null or any other non-string
 * leaf is an error, as is an empty object (it has no leaves, so it could not
 * come back out of `unflattenPack`) and a segment that is empty, contains a
 * dot or whitespace. Takes the parsed JSON as `unknown` because that is what
 * a locale file read from disk or a request body is.
 */
export function flattenPack(pack: unknown): FlatPack {
    if (!isPlainObject(pack)) {
        throw new TranslationStateError('flattenPack: a pack is an object of strings and objects');
    }
    const flat: FlatPack = {};
    walk(pack, [], flat);
    return flat;
}

function walk(node: Record<string, unknown>, path: string[], out: FlatPack): void {
    const entries = Object.entries(node);
    if (path.length > 0 && entries.length === 0) {
        throw new TranslationStateError(`flattenPack: empty object at ${path.join('.')}`);
    }
    for (const [segment, value] of entries) {
        if (!TRANSLATION_KEY_SEGMENT_RE.test(segment)) {
            throw new TranslationStateError(
                `flattenPack: bad key segment ${JSON.stringify(segment)} at ${
                    path.length ? path.join('.') : '<root>'
                }`,
            );
        }
        const key = [...path, segment];
        if (typeof value === 'string') {
            out[key.join('.')] = value;
        } else if (isPlainObject(value)) {
            walk(value, key, out);
        } else {
            throw new TranslationStateError(
                `flattenPack: ${
                    Array.isArray(value) ? 'array' : value === null ? 'null' : typeof value
                } at ${key.join('.')}`,
            );
        }
    }
}

/**
 * The nested pack back from flat keys, in the flat pack's order: a node is
 * created where its first leaf appears, and a later leaf under an existing
 * node is appended to it. So appending a new key to the flat pack appends it
 * to its section, and the file diff is one line.
 *
 * Errors: a key failing `TRANSLATION_KEY_RE`, a non-string value, and a key
 * that is both a leaf and a node (`a` and `a.b`).
 */
export function unflattenPack(flat: Readonly<FlatPack>): TranslationPack {
    const root: TranslationPack = {};
    for (const [key, value] of Object.entries(flat)) {
        if (!TRANSLATION_KEY_RE.test(key)) {
            throw new TranslationStateError(`unflattenPack: bad key ${JSON.stringify(key)}`);
        }
        if (typeof value !== 'string') {
            throw new TranslationStateError(`unflattenPack: non-string at ${key}`);
        }
        const segments = key.split('.');
        const leaf = segments.pop() as string;
        let node = root;
        for (let i = 0; i < segments.length; i++) {
            const segment = segments[i];
            const existing = node[segment] as string | TranslationPack | undefined;
            if (existing === undefined) {
                const child: TranslationPack = {};
                node[segment] = child;
                node = child;
            } else if (typeof existing === 'string') {
                throw new TranslationStateError(
                    `unflattenPack: ${segments
                        .slice(0, i + 1)
                        .join('.')} is both a string and a prefix of ${key}`,
                );
            } else {
                node = existing;
            }
        }
        const existingLeaf = node[leaf] as string | TranslationPack | undefined;
        if (existingLeaf !== undefined) {
            throw new TranslationStateError(
                typeof existingLeaf === 'string'
                    ? `unflattenPack: duplicate key ${key}`
                    : `unflattenPack: ${key} is both a string and a prefix of another key`,
            );
        }
        node[leaf] = value;
    }
    return root;
}

// ── hashing ─────────────────────────────────────────────────────────────────

/**
 * The first 16 hex characters of SHA-256 over the UTF-8 text: what a
 * manifest slot holds. WebCrypto, so the browser build and Node run the same
 * function; 64 bits is plenty to tell one English sentence from its edit and
 * short enough that the manifest stays readable.
 */
export async function sourceHash(text: string): Promise<string> {
    const digest = await globalThis.crypto.subtle.digest('SHA-256', utf8(text));
    return toHex(new Uint8Array(digest)).slice(0, 16);
}

async function sourceHashes(
    flat: Readonly<FlatPack>,
    keys: readonly string[],
): Promise<Map<string, string>> {
    const out = new Map<string, string>();
    await Promise.all(
        keys.map(async key => {
            const text = lookup(flat, key);
            if (text === undefined)
                throw new TranslationStateError(`sourceHashes: ${key} is not an en key`);
            out.set(key, await sourceHash(text));
        }),
    );
    return out;
}

/**
 * Where one locale's string for one key stands against today's English.
 *
 * - `missing`: the locale has no string.
 * - `current`: the recorded hash is the hash of `en`, or there is no record
 *   (`null` or `undefined`): a hand-added translation is presumed fresh, and
 *   `reconcileState` records it.
 * - `stale`: the recorded hash is some other English.
 */
export async function keyState(
    en: string,
    localeText: string | undefined,
    record: string | null | undefined,
): Promise<TranslationKeyState> {
    if (localeText === undefined) return 'missing';
    if (record == null) return 'current';
    return record === (await sourceHash(en)) ? 'current' : 'stale';
}

// ── state ───────────────────────────────────────────────────────────────────

/** A manifest with no keys, over `locales` (the defaults when omitted). */
export function emptyTranslationState(
    locales: readonly string[] = DEFAULT_TRANSLATION_LOCALES,
): TranslationState {
    return {
        version: 1,
        source: TRANSLATION_SOURCE_LOCALE,
        locales: [...locales],
        hash: TRANSLATION_HASH_ALGORITHM,
        keys: {},
    };
}

/** Parse and validate a manifest read from disk or a request. */
export function parseTranslationState(text: string): TranslationState {
    let json: unknown;
    try {
        json = JSON.parse(text);
    } catch (error) {
        throw new TranslationStateError(`parseTranslationState: ${(error as Error).message}`);
    }
    const parsed = TranslationStateSchema.safeParse(json);
    if (!parsed.success) {
        const first = parsed.error.issues[0];
        throw new TranslationStateError(
            `parseTranslationState: ${first.path.join('.') || '<root>'}: ${first.message}`,
        );
    }
    return parsed.data;
}

/** Code-unit order, the same `sort()` `canonicalJson` uses. */
function sortedKeys(keys: Iterable<string>): string[] {
    return [...keys].sort();
}

function withSortedKeys(
    state: TranslationState,
    keys: Readonly<Record<string, readonly (string | null)[]>>,
): TranslationState {
    const sorted: Record<string, (string | null)[]> = {};
    for (const key of sortedKeys(Object.keys(keys))) sorted[key] = [...keys[key]];
    return { ...state, locales: [...state.locales], keys: sorted };
}

function flattenPacks(
    packs: TranslationPacks,
    locales: readonly string[],
): Record<string, FlatPack> {
    const flat: Record<string, FlatPack> = {};
    for (const locale of [TRANSLATION_SOURCE_LOCALE, ...locales]) {
        const pack = packs[locale] as TranslationPack | undefined;
        flat[locale] = pack === undefined ? {} : flattenPack(pack);
    }
    return flat;
}

/**
 * Make `state` agree with `packs` without forgetting anything it knows.
 *
 * For every `en` key, a record exists; a locale with a string and no hash
 * gets today's `en` hash (presumed fresh); a locale with no string gets
 * `null`; a key absent from `en` is dropped; keys come out sorted. An
 * existing non-null hash is never rewritten: that is what remembers a stale
 * translation, and only `markCaughtUp` or `applyEdits` may move it.
 *
 * `state` may be omitted to bootstrap a manifest over the default locales.
 * `changes` is what moved, so a `--check` can fail with reasons; an empty
 * list means `state` already agreed with `packs` (modulo key order, which
 * `serializeState` normalises anyway).
 */
export async function reconcileState(
    packs: TranslationPacks,
    state: TranslationState | null | undefined = undefined,
): Promise<{ state: TranslationState; changes: TranslationStateChange[] }> {
    const base = state ?? emptyTranslationState();
    const { locales } = base;
    const flat = flattenPacks(packs, locales);
    const enKeys = Object.keys(flat[TRANSLATION_SOURCE_LOCALE]);
    const enKeySet = new Set(enKeys);
    const hashes = await sourceHashes(flat[TRANSLATION_SOURCE_LOCALE], enKeys);

    const changes: TranslationStateChange[] = [];
    const keys: Record<string, (string | null)[]> = {};

    for (const key of sortedKeys(enKeys)) {
        const existing = slotsOf(base.keys, key);
        if (existing === undefined) changes.push({ kind: 'added', key });
        keys[key] = locales.map((locale, i) => {
            const prior = existing?.[i] ?? null;
            const hasString = lookup(flat[locale], key) !== undefined;
            if (hasString) {
                if (prior !== null) return prior;
                if (existing !== undefined) changes.push({ kind: 'recorded', key, locale });
                return hashes.get(key) as string;
            }
            if (prior !== null) changes.push({ kind: 'cleared', key, locale });
            return null;
        });
    }

    for (const key of sortedKeys(Object.keys(base.keys))) {
        if (!enKeySet.has(key)) changes.push({ kind: 'removed', key });
    }

    return { state: withSortedKeys(base, keys), changes };
}

/**
 * "I updated `locale` for these keys by hand": set their slots to today's
 * `en` hash. Every key must exist in `enPack`; a key with no record yet
 * (the manifest was not reconciled) gets one.
 */
export async function markCaughtUp(
    state: TranslationState,
    locale: string,
    keys: readonly string[],
    enPack: TranslationPack,
): Promise<TranslationState> {
    const slot = state.locales.indexOf(locale);
    if (slot < 0) {
        throw new TranslationStateError(`markCaughtUp: unknown locale ${JSON.stringify(locale)}`);
    }
    const en = flattenPack(enPack);
    for (const key of keys) {
        if (lookup(en, key) === undefined) {
            throw new TranslationStateError(`markCaughtUp: ${key} is not an en key`);
        }
    }
    const hashes = await sourceHashes(en, keys);
    const next: Record<string, (string | null)[]> = { ...state.keys };
    for (const key of keys) {
        const slots = [...(slotsOf(next, key) ?? state.locales.map(() => null))];
        slots[slot] = hashes.get(key) as string;
        next[key] = slots;
    }
    return withSortedKeys(state, next);
}

/**
 * Apply one changeset of string edits to the packs and the manifest.
 *
 * An `en` edit changes the pack and nothing in the state: every other locale
 * is stale by computation. A non-`en` edit sets that locale's slot to the
 * hash of the English AFTER this changeset's own `en` edits, so editing `en`
 * and `es` for one key together leaves `es` current. A key new to `en` needs
 * an `en` edit in the same changeset; a translation of a string that does
 * not exist is refused. A locale not in `state.locales` is refused, and an
 * edit's key must match `TRANSLATION_KEY_RE`.
 *
 * Returns new packs (a locale pack missing from `packs` is created when
 * edited) and a new state; nothing passed in is mutated.
 */
export async function applyEdits(
    packs: TranslationPacks,
    state: TranslationState,
    edits: readonly TranslationEdit[],
): Promise<{ packs: Record<string, TranslationPack>; state: TranslationState }> {
    const { locales } = state;
    for (const edit of edits) {
        if (!TRANSLATION_KEY_RE.test(edit.key)) {
            throw new TranslationStateError(`applyEdits: bad key ${JSON.stringify(edit.key)}`);
        }
        if (edit.locale !== TRANSLATION_SOURCE_LOCALE && !locales.includes(edit.locale)) {
            throw new TranslationStateError(
                `applyEdits: unknown locale ${JSON.stringify(edit.locale)}`,
            );
        }
        if (typeof edit.value !== 'string') {
            throw new TranslationStateError(
                `applyEdits: non-string value for ${edit.locale} ${edit.key}`,
            );
        }
    }

    const flat = flattenPacks(packs, locales);
    const touched = new Set<string>();
    for (const edit of edits) {
        if (edit.locale !== TRANSLATION_SOURCE_LOCALE) continue;
        flat[TRANSLATION_SOURCE_LOCALE][edit.key] = edit.value;
        touched.add(edit.key);
    }

    const en = flat[TRANSLATION_SOURCE_LOCALE];
    for (const edit of edits) {
        if (edit.locale === TRANSLATION_SOURCE_LOCALE) continue;
        if (lookup(en, edit.key) === undefined) {
            throw new TranslationStateError(
                `applyEdits: ${edit.key} is not an en key; a new key needs an en edit in the same changeset`,
            );
        }
        flat[edit.locale][edit.key] = edit.value;
        touched.add(edit.key);
    }

    const hashes = await sourceHashes(en, [...touched]);
    const keys: Record<string, (string | null)[]> = { ...state.keys };
    for (const edit of edits) {
        const slots = [...(slotsOf(keys, edit.key) ?? locales.map(() => null))];
        if (edit.locale !== TRANSLATION_SOURCE_LOCALE) {
            slots[locales.indexOf(edit.locale)] = hashes.get(edit.key) as string;
        }
        keys[edit.key] = slots;
    }

    const nextPacks: Record<string, TranslationPack> = {};
    for (const locale of Object.keys(packs)) {
        nextPacks[locale] =
            locale in flat ? unflattenPack(flat[locale]) : flattenAndCopy(packs[locale]);
    }
    for (const locale of Object.keys(flat)) {
        if (!(locale in nextPacks) && Object.keys(flat[locale]).length > 0) {
            nextPacks[locale] = unflattenPack(flat[locale]);
        }
    }
    return { packs: nextPacks, state: withSortedKeys(state, keys) };
}

/** A deep copy of a pack the changeset did not touch (a locale the state does not track). */
function flattenAndCopy(pack: TranslationPack): TranslationPack {
    return unflattenPack(flattenPack(pack));
}

// ── serialization ───────────────────────────────────────────────────────────

/**
 * A locale file's text: four-space JSON and a trailing newline, exactly what
 * `scripts/operator/merge-i18n.mjs` writes, so a rewrite of an untouched pack
 * is a no-op diff.
 */
export function serializePack(pack: TranslationPack): string {
    return JSON.stringify(pack, null, 4) + '\n';
}

/**
 * The manifest's text: header fields, then `keys` one key per line, sorted,
 * each array compact, so two PRs editing different keys merge line-wise.
 * Deterministic for a given state; `parseTranslationState` reads it back.
 */
export function serializeState(state: TranslationState): string {
    const lines = [
        '{',
        `    "version": ${JSON.stringify(state.version)},`,
        `    "source": ${JSON.stringify(state.source)},`,
        `    "locales": ${JSON.stringify(state.locales)},`,
        `    "hash": ${JSON.stringify(state.hash)},`,
    ];
    const keys = sortedKeys(Object.keys(state.keys));
    if (keys.length === 0) {
        lines.push('    "keys": {}');
    } else {
        lines.push('    "keys": {');
        keys.forEach((key, i) => {
            const comma = i < keys.length - 1 ? ',' : '';
            lines.push(
                `        ${JSON.stringify(key)}: ${JSON.stringify(state.keys[key])}${comma}`,
            );
        });
        lines.push('    }');
    }
    lines.push('}');
    return lines.join('\n') + '\n';
}
