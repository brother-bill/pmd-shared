import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { describe, it } from 'node:test';
import {
    DEFAULT_TRANSLATION_LOCALES,
    TRANSLATION_KEY_RE,
    TranslationStateError,
    applyEdits,
    emptyTranslationState,
    flattenPack,
    keyState,
    markCaughtUp,
    parseTranslationState,
    reconcileState,
    serializePack,
    serializeState,
    sourceHash,
    unflattenPack,
} from '../src';
import type { TranslationPack, TranslationState } from '../src';

const nodeHash = (text: string) =>
    createHash('sha256').update(text, 'utf8').digest('hex').slice(0, 16);

const en: TranslationPack = {
    menu: { start: 'Start', quit: 'Quit' },
    dungeon: { floor: { cleared: 'Floor cleared!' } },
};
const es: TranslationPack = {
    menu: { start: 'Empezar', quit: 'Salir' },
    dungeon: { floor: { cleared: '¡Piso superado!' } },
};
const ja: TranslationPack = { menu: { start: 'スタート' } };

const H_START = nodeHash('Start');
const H_QUIT = nodeHash('Quit');
const H_CLEARED = nodeHash('Floor cleared!');

function state(
    keys: TranslationState['keys'],
    locales: readonly string[] = DEFAULT_TRANSLATION_LOCALES,
): TranslationState {
    return { ...emptyTranslationState(locales), keys };
}

function frozen<T>(value: T): T {
    return JSON.parse(JSON.stringify(value)) as T;
}

async function runTests(): Promise<void> {
    await describe('TRANSLATION_KEY_RE', async () => {
        await it('accepts dot-separated segments and nothing with a space or an empty segment', () => {
            for (const key of [
                'menu',
                'menu.start',
                'dungeon.floor.cleared',
                'a-b_c.d1',
                'ü.日本',
            ]) {
                assert.ok(TRANSLATION_KEY_RE.test(key), key);
            }
            for (const key of [
                '',
                '.',
                'menu.',
                '.menu',
                'menu..start',
                'menu start',
                'menu.\tstart',
                'a.b\n',
            ]) {
                assert.ok(!TRANSLATION_KEY_RE.test(key), JSON.stringify(key));
            }
        });
    });

    await describe('flattenPack / unflattenPack', async () => {
        await it('dot-joins leaves and preserves key order both ways', () => {
            const flat = flattenPack(en);
            assert.deepEqual(Object.keys(flat), [
                'menu.start',
                'menu.quit',
                'dungeon.floor.cleared',
            ]);
            assert.equal(flat['dungeon.floor.cleared'], 'Floor cleared!');
            const back = unflattenPack(flat);
            assert.deepEqual(back, en);
            assert.equal(JSON.stringify(back), JSON.stringify(en));
        });

        await it('appends a later leaf to its existing section', () => {
            const pack = unflattenPack({ 'a.x': '1', 'b.y': '2', 'a.z': '3' });
            assert.equal(
                JSON.stringify(pack),
                JSON.stringify({ a: { x: '1', z: '3' }, b: { y: '2' } }),
            );
        });

        await it('refuses arrays, non-string leaves, empty objects and bad segments', () => {
            assert.throws(() => flattenPack({ a: ['x'] }), /array at a/);
            assert.throws(() => flattenPack({ a: { b: 1 } }), /number at a\.b/);
            assert.throws(() => flattenPack({ a: null }), /null at a/);
            assert.throws(() => flattenPack({ a: {} }), /empty object at a/);
            assert.throws(() => flattenPack({ 'a.b': 'x' }), /bad key segment "a\.b"/);
            assert.throws(() => flattenPack({ a: { 'b c': 'x' } }), /bad key segment "b c" at a/);
            assert.throws(() => flattenPack({ '': 'x' }), TranslationStateError);
            assert.throws(() => flattenPack(['x']), TranslationStateError);
            assert.throws(() => flattenPack('x'), TranslationStateError);
            assert.deepEqual(flattenPack({}), {});
        });

        await it('refuses a flat key that is both a leaf and a node', () => {
            assert.throws(
                () => unflattenPack({ a: 'x', 'a.b': 'y' }),
                /a is both a string and a prefix of a\.b/,
            );
            assert.throws(
                () => unflattenPack({ 'a.b': 'y', a: 'x' }),
                /a is both a string and a prefix/,
            );
            assert.throws(() => unflattenPack({ 'a..b': 'y' }), /bad key/);
            assert.throws(() => unflattenPack({ a: 1 as unknown as string }), /non-string at a/);
        });
    });

    await describe('sourceHash', async () => {
        await it('is the first 16 hex of SHA-256 over the UTF-8 text', async () => {
            for (const text of ['', 'Start', 'Floor cleared!', 'Pokémon 雪 🎮']) {
                assert.equal(await sourceHash(text), nodeHash(text));
                assert.match(await sourceHash(text), /^[0-9a-f]{16}$/);
            }
            assert.notEqual(await sourceHash('Start'), await sourceHash('Start '));
        });
    });

    await describe('keyState', async () => {
        await it('is missing without a string, current on a matching or absent record, stale otherwise', async () => {
            assert.equal(await keyState('Start', undefined, H_START), 'missing');
            assert.equal(await keyState('Start', undefined, undefined), 'missing');
            assert.equal(await keyState('Start', 'Empezar', H_START), 'current');
            assert.equal(await keyState('Start', 'Empezar', null), 'current');
            assert.equal(await keyState('Start', 'Empezar', undefined), 'current');
            assert.equal(await keyState('Start!', 'Empezar', H_START), 'stale');
        });
    });

    await describe('reconcileState', async () => {
        await it('bootstraps a sorted manifest from the packs', async () => {
            const { state: next, changes } = await reconcileState({ en, es, ja });
            assert.deepEqual(
                next,
                state({
                    'dungeon.floor.cleared': [H_CLEARED, null],
                    'menu.quit': [H_QUIT, null],
                    'menu.start': [H_START, H_START],
                }),
            );
            assert.deepEqual(changes, [
                { kind: 'added', key: 'dungeon.floor.cleared' },
                { kind: 'added', key: 'menu.quit' },
                { kind: 'added', key: 'menu.start' },
            ]);
        });

        await it('reports nothing when the manifest already agrees', async () => {
            const first = (await reconcileState({ en, es, ja })).state;
            const { state: again, changes } = await reconcileState({ en, es, ja }, first);
            assert.deepEqual(again, first);
            assert.deepEqual(changes, []);
        });

        await it('records, clears, adds and removes without rewriting a hash', async () => {
            const stale = 'ffffffffffffffff';
            const prior = state({
                'menu.start': [stale, null],
                'menu.quit': [H_QUIT, H_QUIT],
                'gone.key': [stale, stale],
            });
            const { state: next, changes } = await reconcileState({ en, es, ja }, prior);
            assert.deepEqual(next.keys, {
                'dungeon.floor.cleared': [H_CLEARED, null],
                'menu.quit': [H_QUIT, null],
                'menu.start': [stale, H_START],
            });
            assert.deepEqual(changes, [
                { kind: 'added', key: 'dungeon.floor.cleared' },
                { kind: 'cleared', key: 'menu.quit', locale: 'ja' },
                { kind: 'recorded', key: 'menu.start', locale: 'ja' },
                { kind: 'removed', key: 'gone.key' },
            ]);
            assert.deepEqual(prior.keys['gone.key'], [stale, stale], 'input untouched');
        });

        await it("treats a locale with no pack as empty and keeps the state's locales", async () => {
            const { state: next } = await reconcileState({ en }, emptyTranslationState(['fr']));
            assert.deepEqual(next.locales, ['fr']);
            assert.deepEqual(next.keys['menu.start'], [null]);
        });
    });

    await describe('markCaughtUp', async () => {
        await it('sets the slots to the current en hash and adds a missing record', async () => {
            const prior = state({ 'menu.start': ['ffffffffffffffff', null] });
            const next = await markCaughtUp(prior, 'es', ['menu.start', 'menu.quit'], en);
            assert.deepEqual(next.keys, {
                'menu.quit': [H_QUIT, null],
                'menu.start': [H_START, null],
            });
            assert.deepEqual(prior.keys, { 'menu.start': ['ffffffffffffffff', null] });
            await assert.rejects(
                markCaughtUp(prior, 'fr', ['menu.start'], en),
                /unknown locale "fr"/,
            );
            await assert.rejects(
                markCaughtUp(prior, 'es', ['menu.nope'], en),
                /menu\.nope is not an en key/,
            );
        });
    });

    await describe('applyEdits', async () => {
        await it('an en edit changes the pack and nothing in the state', async () => {
            const prior = (await reconcileState({ en, es, ja })).state;
            const packs = frozen({ en, es, ja });
            const next = await applyEdits(packs, prior, [
                { key: 'menu.start', locale: 'en', value: 'Begin' },
            ]);
            assert.deepEqual(next.state, prior);
            assert.equal((next.packs.en.menu as TranslationPack).start, 'Begin');
            assert.deepEqual(packs, { en, es, ja }, 'inputs untouched');
            assert.equal(
                await keyState('Begin', 'Empezar', next.state.keys['menu.start'][0]),
                'stale',
            );
        });

        await it("a locale edit records the hash of the en text after the changeset's en edits", async () => {
            const prior = (await reconcileState({ en, es, ja })).state;
            const next = await applyEdits({ en, es, ja }, prior, [
                { key: 'menu.start', locale: 'es', value: 'Comenzar' },
                { key: 'menu.start', locale: 'en', value: 'Begin' },
            ]);
            assert.deepEqual(next.state.keys['menu.start'], [nodeHash('Begin'), H_START]);
            assert.equal((next.packs.es.menu as TranslationPack).start, 'Comenzar');
            assert.equal(
                await keyState('Begin', 'Comenzar', next.state.keys['menu.start'][0]),
                'current',
            );
            assert.equal(
                await keyState('Begin', 'スタート', next.state.keys['menu.start'][1]),
                'stale',
            );
        });

        await it('a new key needs an en edit in the same changeset, and lands at the end of its section', async () => {
            const prior = (await reconcileState({ en, es, ja })).state;
            await assert.rejects(
                applyEdits({ en, es, ja }, prior, [
                    { key: 'menu.options', locale: 'es', value: 'Opciones' },
                ]),
                /menu\.options is not an en key/,
            );
            const next = await applyEdits({ en, es }, prior, [
                { key: 'menu.options', locale: 'ja', value: 'オプション' },
                { key: 'menu.options', locale: 'en', value: 'Options' },
            ]);
            assert.deepEqual(next.state.keys['menu.options'], [null, nodeHash('Options')]);
            assert.deepEqual(Object.keys(next.state.keys), [
                'dungeon.floor.cleared',
                'menu.options',
                'menu.quit',
                'menu.start',
            ]);
            assert.deepEqual(Object.keys(next.packs.en.menu as TranslationPack), [
                'start',
                'quit',
                'options',
            ]);
            assert.deepEqual(
                next.packs.ja,
                { menu: { options: 'オプション' } },
                'a missing locale pack is created',
            );
            assert.deepEqual(next.packs.es, es, 'an unedited pack is copied as is');
        });

        await it('refuses a bad key, an unknown locale and a non-string value', async () => {
            const prior = emptyTranslationState();
            await assert.rejects(
                applyEdits({ en }, prior, [{ key: 'menu..x', locale: 'en', value: 'x' }]),
                /bad key/,
            );
            await assert.rejects(
                applyEdits({ en }, prior, [{ key: 'menu.x', locale: 'fr', value: 'x' }]),
                /unknown locale/,
            );
            await assert.rejects(
                applyEdits({ en }, prior, [
                    { key: 'menu.x', locale: 'en', value: 1 as unknown as string },
                ]),
                /non-string value/,
            );
        });
    });

    await describe('serializers', async () => {
        await it('serializePack is four-space JSON with a trailing newline', () => {
            assert.equal(serializePack(en), JSON.stringify(en, null, 4) + '\n');
            assert.equal(serializePack({}), '{}\n');
        });

        await it('serializeState puts the header first and one sorted key per line, and round-trips', () => {
            const manifest = state({
                'menu.start': [H_START, null],
                'dungeon.floor.cleared': [H_CLEARED, 'ffffffffffffffff'],
            });
            const text = serializeState(manifest);
            assert.equal(
                text,
                [
                    '{',
                    '    "version": 1,',
                    '    "source": "en",',
                    '    "locales": ["es","ja"],',
                    '    "hash": "sha256-16",',
                    '    "keys": {',
                    `        "dungeon.floor.cleared": ["${H_CLEARED}","ffffffffffffffff"],`,
                    `        "menu.start": ["${H_START}",null]`,
                    '    }',
                    '}',
                    '',
                ].join('\n'),
            );
            const parsed = parseTranslationState(text);
            assert.deepEqual(parsed, {
                ...manifest,
                keys: {
                    'dungeon.floor.cleared': manifest.keys['dungeon.floor.cleared'],
                    'menu.start': manifest.keys['menu.start'],
                },
            });
            assert.equal(serializeState(parsed), text);
            assert.equal(
                serializeState(emptyTranslationState()),
                '{\n    "version": 1,\n    "source": "en",\n    "locales": ["es","ja"],\n    "hash": "sha256-16",\n    "keys": {}\n}\n',
            );
            assert.deepEqual(
                parseTranslationState(serializeState(emptyTranslationState())),
                emptyTranslationState(),
            );
        });

        await it('parseTranslationState refuses a malformed manifest', () => {
            assert.throws(() => parseTranslationState('nope'), TranslationStateError);
            assert.throws(() => parseTranslationState('{"version":2}'), /version/);
            assert.throws(
                () => parseTranslationState(JSON.stringify(state({ 'menu.start': [H_START] }))),
                /keys\.menu\.start: expected 2 slots, got 1/,
            );
            assert.throws(
                () =>
                    parseTranslationState(
                        JSON.stringify(state({ 'menu..start': [H_START, null] })),
                    ),
                /keys/,
            );
            assert.throws(
                () => parseTranslationState(JSON.stringify(state({ 'menu.start': ['xyz', null] }))),
                /keys/,
            );
            assert.throws(
                () => parseTranslationState(JSON.stringify(state({}, ['es', 'es']))),
                /duplicate locale/,
            );
            assert.throws(
                () => parseTranslationState(JSON.stringify(state({}, ['en']))),
                /source locale/,
            );
        });
    });
}

runTests().catch((error: unknown) => {
    console.error(error);
    process.exitCode = 1;
});
