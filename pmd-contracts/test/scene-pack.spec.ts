import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, it } from 'node:test';
import { z } from 'zod';
import {
    SCENE_PACK_BLOCK_KINDS,
    SCENE_PACK_DIRECTION_KINDS,
    SCENE_PACK_FILE_FORMAT,
    SCENE_PACK_FORMAT,
    SCENE_PACK_LIMITS,
    SCENE_PACK_RESERVED_CAST_IDS,
    SCENE_PACK_VERSION,
    ScenePackSchema,
    canonicalHash,
    canonicalJson,
    checkScenePack,
    migrateScenePack,
    pmdSchemas,
    readScenePack,
    scenePackBytes,
    scenePackHash,
} from '../src';
import type { ScenePackRead } from '../src';

/**
 * PS-0 (pmd-online doc 90 §1.2–§1.5, §7): the scene-pack contract. Every
 * hostile shape the doc names is refused with a reason and a path, every
 * limit holds at its edge and fails one past it, and the committed v1 file
 * reads with today's reader, as a migration's fixture will.
 */

const FIXTURE_PATH = resolve(__dirname, '../../test/fixtures/scene-pack-v1.pmdstory.json');

type Json = Record<string, unknown>;

/** A code point as a string, so no invisible character sits in this file. */
const cp = (code: number): string => String.fromCodePoint(code);

const line = (text: string, extra: Json = {}): Json => ({ kind: 'line', who: 'narrator', say: { text }, ...extra });

/** The smallest valid pack, with one scene holding `blocks`. */
function pack(blocks: unknown[] = [line('Hello.')], extra: Json = {}): Json {
    return {
        format: SCENE_PACK_FORMAT,
        version: SCENE_PACK_VERSION,
        id: '3f2b8c1e-9a4d-4e6b-8c2f-1d7a5e9b0c34',
        title: { text: 'A pack' },
        lang: 'en',
        cast: [],
        premises: [],
        images: [],
        acts: [{ id: 'a', title: { text: 'Act' }, scenes: [{ id: 's', title: { text: 'Scene' }, stage: { blank: true }, blocks }] }],
        start: { act: 'a', scene: 's' },
        ...extra,
    };
}

async function read(value: unknown): Promise<ScenePackRead> {
    return readScenePack(typeof value === 'string' ? value : JSON.stringify(value));
}

/** The refusal, asserted: its reason, and an issue matching each pattern. */
async function refused(value: unknown, reason: string, ...patterns: RegExp[]): Promise<string[]> {
    const result = await read(value);
    assert.equal(result.ok, false, `expected a refusal, read ${JSON.stringify(result).slice(0, 200)}`);
    if (result.ok) return [];
    assert.equal(result.reason, reason, result.issues.join('\n'));
    for (const pattern of patterns) {
        assert.ok(result.issues.some(issue => pattern.test(issue)), `no issue matches ${pattern}:\n${result.issues.join('\n')}`);
    }
    return result.issues;
}

async function accepted(value: unknown): Promise<void> {
    const result = await read(value);
    assert.ok(result.ok, result.ok ? '' : `${result.reason}: ${result.issues.join('\n')}`);
}

async function fileOf(inner: Json, extra: Json = {}): Promise<Json> {
    return { format: SCENE_PACK_FILE_FORMAT, version: 1, exportedAt: '2026-12-13T12:00:00.000Z', hash: await canonicalHash(inner), pack: inner, ...extra };
}

/** Blocks nested `depth` deep: a branch inside a branch, `depth` blocks in all. */
function nested(depth: number): Json {
    let block: Json = line('Deep.');
    for (let d = 1; d < depth; d++) block = { kind: 'branch', when: { flag: 'f' }, then: [block] };
    return block;
}

function notNested(depth: number): Json {
    let condition: Json = { flag: 'f' };
    for (let d = 1; d < depth; d++) condition = { not: condition };
    return condition;
}

void describe('scene pack: the committed v1 file', () => {
    const text = readFileSync(FIXTURE_PATH, 'utf8');
    const file = JSON.parse(text) as Json;

    void it('reads with today\'s reader, its hash checked', async () => {
        const result = await readScenePack(text);
        assert.ok(result.ok, result.ok ? '' : result.issues.join('\n'));
        assert.equal(result.source, 'file');
        assert.equal(result.writtenVersion, 1);
        assert.equal(result.exportedAt, file['exportedAt']);
        assert.equal(result.hash, file['hash']);
        assert.equal(await scenePackHash(result.pack), file['hash']);
        assert.deepEqual(result.pack, file['pack']);
    });

    void it('holds every block kind and every direction kind, so it stays a fixture worth reading', () => {
        const kinds = new Set<string>();
        const directions = new Set<string>();
        const walk = (node: unknown): void => {
            if (Array.isArray(node)) return node.forEach(walk);
            if (typeof node !== 'object' || node === null) return;
            const record = node as Json;
            if (typeof record['kind'] === 'string') kinds.add(record['kind']);
            if (record['kind'] === 'direction') directions.add(record['do'] as string);
            Object.values(record).forEach(walk);
        };
        walk(file['pack']);
        assert.deepEqual([...kinds].sort(), [...SCENE_PACK_BLOCK_KINDS].sort());
        assert.deepEqual([...directions].sort(), [...SCENE_PACK_DIRECTION_KINDS].sort());
    });

    void it('reads the same pack bare, as its canonical JSON (a party offer, a pasted pack)', async () => {
        const result = await readScenePack(canonicalJson(file['pack']));
        assert.ok(result.ok);
        assert.equal(result.source, 'pack');
        assert.equal(result.hash, file['hash']);
        assert.equal(result.exportedAt, undefined);
    });
});

void describe('scene pack: the strict schema', () => {
    void it('accepts the smallest pack', async () => {
        await accepted(pack());
    });

    void it('refuses an unknown field anywhere, naming it and its path', async () => {
        await refused({ ...pack(), extra: 1 }, 'invalid', /^\(top level\): unknown field "extra"$/);
        const scene = pack();
        ((scene['acts'] as Json[])[0]!['scenes'] as Json[])[0]!['camera'] = 'free';
        await refused(scene, 'invalid', /^acts\[0\]\.scenes\[0\]: unknown field "camera"$/);
        await refused(pack([line('Hi.', { color: 'red' })]), 'invalid', /^acts\[0\]\.scenes\[0\]\.blocks\[0\]: unknown field "color"$/);
        await refused(pack([{ kind: 'line', who: 'hero', say: { text: 'Hi.', html: '<b>' } }]), 'invalid', /blocks\[0\]\.say: unknown field "html"/);
        await refused(pack([{ kind: 'direction', do: 'pause', ms: 10, then: 'x' }]), 'invalid', /blocks\[0\]: unknown field "then"/);
        await refused(pack([{ kind: 'branch', when: { flag: 'f', save: 'cleared' }, then: [] }]), 'invalid', /blocks\[0\]\.when: unknown field "save"/);
    });

    void it('refuses a block or a direction it does not know', async () => {
        await refused(pack([{ kind: 'script', code: 'alert(1)' }]), 'invalid', /blocks\[0\]/);
        await refused(pack([{ kind: 'direction', do: 'eval', code: 'x' }]), 'invalid', /blocks\[0\]/);
        // A Keeper beat as written by hand, untagged, is not a block.
        await refused(pack([{ enter: 'raikou' }]), 'invalid', /blocks\[0\]/);
    });

    void it('refuses a prototype key, and leaves every prototype alone', async () => {
        const proto = '{"__proto__":{"polluted":true}}';
        const base = JSON.stringify(pack());
        await refused(`${base.slice(0, -1)},"__proto__":{"polluted":true}}`, 'invalid', /^\(top level\): unknown field "__proto__"$/);
        await refused(base.replace('"say":{"text":"Hello."}', `"say":{"text":"Hello.","__proto__":{"polluted":true}}`), 'invalid', /say: unknown field "__proto__"/);
        await refused(base.replace('"kind":"line"', `"kind":"line","__proto__":${proto}`), 'invalid', /blocks\[0\]: unknown field "__proto__"/);
        await refused({ ...pack(), constructor: { prototype: { polluted: true } } }, 'invalid', /unknown field "constructor"/);
        await refused(pack([line('Hi.')], { start: { act: '__proto__', scene: 's' } }), 'invalid', /^start\.act: expected an id/);
        assert.equal(({} as Json)['polluted'], undefined);
        assert.equal(Object.prototype.hasOwnProperty.call(Object.prototype, 'polluted'), false);
    });

    void it('takes text as a key or as the player\'s own words with a language tag', async () => {
        await accepted(pack([{ kind: 'line', who: 'hero', say: { key: 'story.act1.beach.wake.1' } }]));
        await accepted(pack([{ kind: 'line', who: 'hero', say: { text: 'Hola.', lang: 'es-419' } }]));
        for (const lang of ['en', 'ja', 'fr', 'zh-Hant-TW', 'sr-Latn', 'x-klingon', 'de-CH-1996']) {
            await accepted(pack([{ kind: 'line', who: 'hero', say: { text: 'Hi.', lang } }]));
        }
        for (const lang of ['', 'e', 'e1', 'en_US', 'en-', '12', 'en--US', 'toolongname']) {
            await refused(pack([{ kind: 'line', who: 'hero', say: { text: 'Hi.', lang } }]), 'invalid', /say\.lang: expected a BCP 47 language tag/);
        }
        await refused(pack([{ kind: 'line', who: 'hero', say: { key: 'story..x' } }]), 'invalid', /say\.key: expected an i18n key/);
        await refused(pack([{ kind: 'line', who: 'hero', say: { key: 'a.b', text: 'both' } }]), 'invalid', /say/);
        await refused(pack([{ kind: 'line', who: 'hero', say: { text: '' } }]), 'invalid', /say\.text/);
    });

    void it('names speakers as a lead, the narrator, a cast member or a voice', async () => {
        for (const who of ['hero', 'partner', 'narrator', 'cast:nib', { voice: { text: 'A voice' } }]) {
            await accepted(pack([{ kind: 'line', who, say: { text: 'Hi.' } }]));
        }
        for (const who of ['keeper', 'cast:', 'cast:_x', 'voice:A', { voice: { text: 'A' }, face: 'x' }]) {
            await refused(pack([{ kind: 'line', who, say: { text: 'Hi.' } }]), 'invalid', /blocks\[0\]\.who/);
        }
    });

    void it('refuses a cast member named like a lead, the narrator, all, or a facing', async () => {
        for (const id of SCENE_PACK_RESERVED_CAST_IDS) {
            await refused(pack([line('Hi.')], { cast: [{ id, species: 'Pichu' }] }), 'invalid', /^cast\[0\]\.id: a cast id may not be/);
        }
        await accepted(pack([line('Hi.')], { cast: [{ id: 'keeper', species: 'Ho-Oh', place: { at: 'keeper', step: { x: 1, y: -1 } } }] }));
    });

    void it('places bodies by anchor and whole-tile step, never by pixel', async () => {
        const walk = (to: unknown): Json[] => [{ kind: 'direction', do: 'walk', who: 'hero', to }];
        await accepted(pack(walk({ at: 'well', step: { x: -2, y: 0 } })));
        await refused(pack(walk({ x: 120, y: 80 })), 'invalid', /blocks\[0\]\.to/);
        await refused(pack(walk({ at: 'well', step: { x: 0.5, y: 0 } })), 'invalid', /to\.step\.x/);
    });

    void it('produces a JSON Schema, as every exported schema becomes an API component', () => {
        assert.equal(pmdSchemas.PmdScenePack, ScenePackSchema);
        const text = JSON.stringify(z.toJSONSchema(ScenePackSchema));
        assert.ok(text.includes(SCENE_PACK_FORMAT));
    });
});

void describe('scene pack: limits', () => {
    void it('holds the blocks in a pack to SCENE_PACK_LIMITS.blocks, nested ones counted', async () => {
        const blocks = (n: number) => Array.from({ length: n }, () => ({ kind: 'end' }));
        await accepted(pack(blocks(SCENE_PACK_LIMITS.blocks)));
        await refused(pack(blocks(SCENE_PACK_LIMITS.blocks + 1)), 'invalid', /^\(pack\): 4001 blocks, over the limit of 4000/);
        const branch = { kind: 'branch', when: { flag: 'f' }, then: blocks(SCENE_PACK_LIMITS.blocks - 1) };
        await accepted(pack([branch]));
        await refused(pack([branch, { kind: 'end' }]), 'invalid', /over the limit of 4000/);
    });

    void it('holds block nesting to SCENE_PACK_LIMITS.nesting, through branches and replies', async () => {
        await accepted(pack([nested(SCENE_PACK_LIMITS.nesting)]));
        await refused(pack([nested(SCENE_PACK_LIMITS.nesting + 1)]), 'invalid', /blocks nested 9 deep, over the limit of 8/);
        const reply = (inner: Json): Json => ({ kind: 'choice', id: 'c', prompt: { text: '?' }, options: [{ id: 'o', label: { text: 'O' }, replies: [inner] }] });
        await refused(pack([reply(nested(SCENE_PACK_LIMITS.nesting))]), 'invalid', /options\[0\]\.replies.*nested 9 deep/);
    });

    void it('holds condition nesting and an all\'s length', async () => {
        const branch = (when: Json) => [{ kind: 'branch', when, then: [] }];
        await accepted(pack(branch(notNested(SCENE_PACK_LIMITS.conditionNesting))));
        await refused(pack(branch(notNested(SCENE_PACK_LIMITS.conditionNesting + 1))), 'invalid', /when: a condition nested 9 deep/);
        const all = (n: number) => ({ all: Array.from({ length: n }, (_, i) => ({ flag: `f${i}` })) });
        await accepted(pack(branch(all(SCENE_PACK_LIMITS.allConditions))));
        await refused(pack(branch(all(SCENE_PACK_LIMITS.allConditions + 1))), 'invalid', /when\.all/);
        await refused(pack(branch(all(0))), 'invalid', /when\.all/);
    });

    void it('holds inline text to lineChars in a line and nameChars in a title, a name or a label', async () => {
        await accepted(pack([line('x'.repeat(SCENE_PACK_LIMITS.lineChars))]));
        await refused(pack([line('x'.repeat(SCENE_PACK_LIMITS.lineChars + 1))]), 'invalid', /blocks\[0\]\.say\.text/);
        await accepted(pack([line('Hi.')], { title: { text: 'x'.repeat(SCENE_PACK_LIMITS.nameChars) } }));
        await refused(pack([line('Hi.')], { title: { text: 'x'.repeat(SCENE_PACK_LIMITS.nameChars + 1) } }), 'invalid', /^title\.text/);
        await refused(pack([line('Hi.')], { cast: [{ id: 'n', species: 'Pichu', name: { text: 'x'.repeat(65) } }] }), 'invalid', /cast\[0\]\.name\.text/);
        await refused(pack([{ kind: 'line', who: { voice: { text: 'x'.repeat(65) } }, say: { text: 'Hi.' } }]), 'invalid', /who\.voice\.text/);
        const choice = (label: string) => ({ kind: 'choice', id: 'c', prompt: { text: '?' }, options: [{ id: 'o', label: { text: label }, replies: [] }] });
        await refused(pack([choice('x'.repeat(65))]), 'invalid', /options\[0\]\.label\.text/);
    });

    void it('holds a choice to SCENE_PACK_LIMITS.options options, and at least one', async () => {
        const choice = (n: number) => ({
            kind: 'choice',
            id: 'c',
            prompt: { text: '?' },
            options: Array.from({ length: n }, (_, i) => ({ id: `o${i}`, label: { text: `${i}` }, replies: [] })),
        });
        await accepted(pack([choice(SCENE_PACK_LIMITS.options)]));
        await refused(pack([choice(SCENE_PACK_LIMITS.options + 1)]), 'invalid', /blocks\[0\]\.options/);
        await refused(pack([choice(0)]), 'invalid', /blocks\[0\]\.options/);
    });

    void it('holds the cast, acts, scenes, premises and pictures to their counts', async () => {
        const member = (i: number) => ({ id: `m${i}`, species: 'Pichu' });
        await accepted(pack([line('Hi.')], { cast: Array.from({ length: SCENE_PACK_LIMITS.cast }, (_, i) => member(i)) }));
        await refused(pack([line('Hi.')], { cast: Array.from({ length: SCENE_PACK_LIMITS.cast + 1 }, (_, i) => member(i)) }), 'invalid', /^cast:/);

        const scene = (i: number) => ({ id: `s${i}`, title: { text: 'S' }, stage: { blank: true }, blocks: [] });
        const act = (i: number, scenes: number) => ({ id: `a${i}`, title: { text: 'A' }, scenes: Array.from({ length: scenes }, (_, s) => scene(s)) });
        await accepted(pack([], { acts: Array.from({ length: SCENE_PACK_LIMITS.acts }, (_, i) => act(i, 1)) }));
        await refused(pack([], { acts: Array.from({ length: SCENE_PACK_LIMITS.acts + 1 }, (_, i) => act(i, 1)) }), 'invalid', /^acts:/);
        await refused(pack([], { acts: [] }), 'invalid', /^acts:/);
        await accepted(pack([], { acts: [act(0, SCENE_PACK_LIMITS.scenesPerAct)] }));
        await refused(pack([], { acts: [act(0, SCENE_PACK_LIMITS.scenesPerAct + 1)] }), 'invalid', /^acts\[0\]\.scenes:/);
        await refused(pack([], { acts: [act(0, 0)] }), 'invalid', /^acts\[0\]\.scenes:/);

        const premise = (i: number, options = 2) => ({
            id: `p${i}`,
            prompt: { text: '?' },
            options: Array.from({ length: options }, (_, o) => ({ id: `o${o}`, label: { text: `${o}` } })),
            default: 'o0',
        });
        await accepted(pack([], { premises: Array.from({ length: SCENE_PACK_LIMITS.premises }, (_, i) => premise(i)) }));
        await refused(pack([], { premises: Array.from({ length: SCENE_PACK_LIMITS.premises + 1 }, (_, i) => premise(i)) }), 'invalid', /^premises:/);
        await accepted(pack([], { premises: [premise(0, SCENE_PACK_LIMITS.premiseOptions)] }));
        await refused(pack([], { premises: [premise(0, SCENE_PACK_LIMITS.premiseOptions + 1)] }), 'invalid', /^premises\[0\]\.options/);
        await refused(pack([], { premises: [premise(0, 1)] }), 'invalid', /^premises\[0\]\.options/);

        const slot = (i: number, width = 640, height = 360) => ({ id: `i${i}`, hash: '0'.repeat(64), alt: { text: 'A picture.' }, width, height });
        await accepted(pack([], { images: Array.from({ length: SCENE_PACK_LIMITS.images }, (_, i) => slot(i)) }));
        await refused(pack([], { images: Array.from({ length: SCENE_PACK_LIMITS.images + 1 }, (_, i) => slot(i)) }), 'invalid', /^images:/);
        await refused(pack([], { images: [slot(0, SCENE_PACK_LIMITS.imageWidth + 1)] }), 'invalid', /^images\[0\]\.width/);
        await refused(pack([], { images: [slot(0, 640, SCENE_PACK_LIMITS.imageHeight + 1)] }), 'invalid', /^images\[0\]\.height/);
        await refused(pack([], { images: [{ ...slot(0), hash: 'A'.repeat(64) }] }), 'invalid', /^images\[0\]\.hash/);
    });

    void it('holds ids, keys and the bounded numbers a direction carries', async () => {
        await refused(pack([line('Hi.')], { start: { act: 'a'.repeat(SCENE_PACK_LIMITS.idChars + 1), scene: 's' } }), 'invalid', /^start\.act/);
        await refused(pack([{ kind: 'line', who: 'hero', say: { key: `a.${'b'.repeat(SCENE_PACK_LIMITS.keyChars)}` } }]), 'invalid', /say\.key/);
        const direction = (body: Json) => pack([{ kind: 'direction', ...body }]);
        await accepted(direction({ do: 'pause', ms: SCENE_PACK_LIMITS.pauseMs }));
        await refused(direction({ do: 'pause', ms: SCENE_PACK_LIMITS.pauseMs + 1 }), 'invalid', /blocks\[0\]\.ms/);
        await refused(direction({ do: 'flash', times: 3 }), 'invalid', /blocks\[0\]\.times/);
        await refused(direction({ do: 'walk', who: 'hero', to: { at: 'c', step: { x: SCENE_PACK_LIMITS.step + 1, y: 0 } } }), 'invalid', /to\.step\.x/);
        await refused(direction({ do: 'emote', who: 'hero', glyph: '!'.repeat(SCENE_PACK_LIMITS.glyphChars + 1) }), 'invalid', /blocks\[0\]\.glyph/);
        await refused(direction({ do: 'shade', id: 'x', hop: SCENE_PACK_LIMITS.hops + 1 }), 'invalid', /blocks\[0\]\.hop/);
        await refused(direction({ do: 'cameo', species: 'Lugia', at: { x: 0, y: 0 }, scale: SCENE_PACK_LIMITS.scale + 1 }), 'invalid', /blocks\[0\]\.scale/);
        await refused(direction({ do: 'music', track: '../../etc/passwd' }), 'invalid', /blocks\[0\]\.track/);
        await refused(direction({ do: 'sfx', sound: 'https://evil.example/x.mp3' }), 'invalid', /blocks\[0\]\.sound/);
    });

    void it('refuses a file over fileBytes before it parses, and a pack over packBytes after', async () => {
        const huge = `{"x":"${'a'.repeat(SCENE_PACK_LIMITS.fileBytes)}"}`;
        await refused(huge, 'tooLarge', /^\(file\): over the 263168-byte limit/);
        // Three bytes a character in UTF-8, one code unit: judged in bytes.
        await refused(`"${'…'.repeat(Math.ceil(SCENE_PACK_LIMITS.fileBytes / 3) + 1)}"`, 'tooLarge');

        const lines = Math.ceil(SCENE_PACK_LIMITS.packBytes / 400) + 1;
        const big = pack(Array.from({ length: lines }, () => line('x'.repeat(380))));
        assert.ok(scenePackBytes(big) > SCENE_PACK_LIMITS.packBytes);
        const checked = checkScenePack(big);
        assert.equal(checked.ok, false);
        if (!checked.ok) {
            assert.equal(checked.reason, 'tooLarge');
            assert.match(checked.issues[0]!, /bytes of canonical JSON, over the 262144-byte limit/);
        }
    });

    void it('refuses JSON nested past SCENE_PACK_LIMITS.jsonDepth without overflowing the stack', async () => {
        const depth = 100_000;
        await refused(`${'['.repeat(depth)}${']'.repeat(depth)}`, 'invalid', /nested more than 64/);
        let deep: unknown = 'x';
        for (let i = 0; i < depth; i++) deep = { kind: 'branch', when: { flag: 'f' }, then: [deep] };
        const checked = checkScenePack(pack([deep]));
        assert.equal(checked.ok, false);
        if (!checked.ok) assert.match(checked.issues[0]!, /nested more than 64/);
    });
});

void describe('scene pack: text', () => {
    const OVERRIDES = [0x202a, 0x202b, 0x202c, 0x202d, 0x202e, 0x2066, 0x2067, 0x2068, 0x2069];

    void it('refuses every bidirectional override and isolate, wherever text is', async () => {
        for (const code of OVERRIDES) {
            const evil = `abc${cp(code)}def`;
            await refused(pack([line(evil)]), 'invalid', /say\.text: holds a bidirectional override/);
            await refused(pack([line('Hi.')], { title: { text: evil } }), 'invalid', /^title\.text: holds a bidirectional override/);
        }
        const evil = `Gengar${cp(0x202e)}`;
        await refused(pack([line('Hi.')], { cast: [{ id: 'g', species: evil }] }), 'invalid', /cast\[0\]\.species: holds a bidirectional override/);
        await refused(pack([{ kind: 'direction', do: 'emote', who: 'hero', glyph: `!${cp(0x2067)}` }]), 'invalid', /glyph: holds a bidirectional override/);
        await refused(pack([{ kind: 'line', who: { voice: { text: evil } }, say: { text: 'Hi.' } }]), 'invalid', /who\.voice\.text: holds a bidirectional override/);
    });

    void it('refuses control characters but a newline, and a lone surrogate', async () => {
        await accepted(pack([line('Two\nlines.')]));
        for (const code of [0x00, 0x07, 0x09, 0x0d, 0x1b, 0x7f, 0x85, 0x9f]) {
            await refused(pack([line(`a${cp(code)}b`)]), 'invalid', /say\.text: holds a control character/);
        }
        await refused(pack([line('a\ud800b')]), 'invalid', /say\.text: holds a lone surrogate/);
        await accepted(pack([line(`emoji ${cp(0x1f600)} and ${cp(0x1f62e)}${cp(0x200d)}${cp(0x1f4a8)}`)]));
    });

    void it('allows {{player}}, {{partner}} and {{team}}, and no other placeholder', async () => {
        await accepted(pack([line('{{player}} and {{partner}} of {{team}}, {{player}} again.')]));
        // A brace before a placeholder is a brace: nothing but `{{player}}` is filled.
        await accepted(pack([line('{{{player}}')]));
        for (const text of ['{{money}}', '{{ player }}', '{{Player}}', 'Hi {{', '{{constructor}}', '{{__proto__}}', '{{player}{{team}}', '{{{{player}}}}']) {
            await refused(pack([line(text)]), 'invalid', /say\.text: holds a placeholder other than \{\{player\}\}, \{\{partner\}\}, \{\{team\}\}/);
        }
        await refused(pack([line('Hi.')], { title: { text: 'The {{item}}' } }), 'invalid', /^title\.text: holds a placeholder/);
    });
});

void describe('scene pack: versions and migration', () => {
    void it('refuses a newer pack as newer, bare or in a file', async () => {
        await refused(pack([line('Hi.')], { version: SCENE_PACK_VERSION + 1, future: true }), 'newer', /^version: 2 was made by a newer version of the game/);
        const inner = pack([line('Hi.')], { version: SCENE_PACK_VERSION + 1 });
        await refused(await fileOf(inner), 'newer', /^pack\.version: 2 was made by a newer version/);
        await refused(await fileOf(pack(), { version: 2 }), 'newer', /^version: 2 is a pack file from a newer version/);
    });

    void it('refuses a version that is missing or not a whole number', async () => {
        for (const version of [undefined, 0, -1, 1.5, '1', null]) {
            const value = pack();
            if (version === undefined) delete value['version'];
            else value['version'] = version;
            await refused(value, 'invalid', /^version: expected a whole number from 1/);
        }
    });

    void it('moves a current pack through unchanged, saying the version it was written at', () => {
        const value = pack();
        const migrated = migrateScenePack(value);
        assert.ok(migrated.ok);
        assert.equal(migrated.from, SCENE_PACK_VERSION);
        assert.deepEqual(migrated.pack, value);
        assert.deepEqual(migrateScenePack([]), { ok: false, reason: 'invalid', issue: '(pack): expected an object, got an array' });
    });
});

void describe('scene pack: the reader', () => {
    void it('names what is not JSON, and what is JSON but not a pack', async () => {
        await refused('{"format":', 'notJson', /^\(file\): not JSON/);
        await refused('[1,2]', 'notAPack', /^\(top level\): expected a scene pack or a pack file \(a JSON object\), got an array/);
        await refused({ format: 'pmd-online-save' }, 'notAPack', /^format: expected "pmd-online-scene-pack", got "pmd-online-save"/);
        await refused({ format: 'zip', pack: pack() }, 'notAPack', /^format: expected "pmd-online-scene-pack-file"/);
        await refused(await fileOf({ ...pack(), format: 'other' }), 'notAPack', /^pack\.format: expected "pmd-online-scene-pack"/);
    });

    void it('checks a file\'s hash against its pack', async () => {
        const inner = pack();
        await accepted(await fileOf(inner));
        const file = await fileOf(inner);
        (file['pack'] as Json)['title'] = { text: 'Tampered' };
        await refused(file, 'hashMismatch', /^hash: the file names [0-9a-f]{64}, but its pack hashes to [0-9a-f]{64}$/);
        await refused(await fileOf(inner, { hash: 'nope' }), 'invalid', /^hash: expected a SHA-256/);
        await refused(await fileOf(inner, { signed: true }), 'invalid', /^\(top level\): unknown field "signed"$/);
    });

    void it('paths a file\'s pack issues under pack', async () => {
        const issues = await refused(await fileOf(pack([line('Hi.', { color: 'red' })])), 'invalid');
        assert.deepEqual(issues, ['pack.acts[0].scenes[0].blocks[0]: unknown field "color"']);
    });

    void it('hashes a pack by its canonical JSON, whatever its key order', async () => {
        const value = pack();
        const reordered = Object.fromEntries(Object.entries(value).reverse());
        const a = await read(value);
        const b = await read(reordered);
        assert.ok(a.ok && b.ok);
        assert.equal(a.hash, b.hash);
        assert.equal(a.hash, await canonicalHash(value));
    });

    void it('never half-reads: a refusal carries no pack', async () => {
        const result = await read(pack([line('Fine.'), line('a{{money}}')]));
        assert.equal(result.ok, false);
        assert.equal('pack' in result, false);
    });
});
