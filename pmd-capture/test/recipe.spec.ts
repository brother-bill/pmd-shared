import assert from 'node:assert/strict';
import { test } from 'node:test';
import { CaptureActionSchema, CaptureRecipeError, parseCaptureRecipe } from '../src';

const shot = (setup: unknown = { seed: 42, hub: true }) => ({
    id: 'hub-square',
    setup,
    capture: { kind: 'still' },
});
const recipe = (shots: unknown[] = [shot()]) => ({
    name: 'capture',
    baseUrl: 'http://localhost:4201/path',
    viewport: { width: 1280, height: 720 },
    shots,
});

void test('defaults actions and produces deeply readonly data', () => {
    const parsed = parseCaptureRecipe(recipe());
    assert.deepEqual(parsed.shots[0].actions, []);
    for (const value of [
        parsed,
        parsed.viewport,
        parsed.shots,
        parsed.shots[0],
        parsed.shots[0].setup,
        parsed.shots[0].actions,
    ]) {
        assert.ok(Object.isFrozen(value));
    }
});

void test('accepts all exclusive setups and explicit staged world peers', () => {
    for (const setup of [
        {
            seed: -1,
            hub: true,
            ghosts: [
                {
                    peerId: 'staged-Eve',
                    name: 'Eve',
                    species: 'Eevee',
                    x: 900,
                    y: 700,
                    dir: 'down-right',
                    location: 'hub',
                    pt: '3a7',
                },
            ],
        },
        { seed: 1337, dungeon: 'MagmaCavern2', floor: 3 },
        { seed: 42, cutscene: 'bidoof-boss' },
    ])
        assert.doesNotThrow(() => parseCaptureRecipe(recipe([shot(setup)])));
});

void test('rejects missing, mixed, unknown and malformed setups', () => {
    for (const setup of [
        {},
        { hub: true },
        { seed: Infinity, hub: true },
        { seed: 1.5, hub: true },
        { seed: 1, hub: false },
        { seed: 1, dungeon: 'woods' },
        { seed: 1, dungeon: 'woods', floor: 0 },
        { seed: 1, dungeon: 'woods', floor: 1, hub: true },
        { seed: 1, cutscene: 'bidoof-boss', hub: true },
        { seed: 1, dungeon: 'woods', floor: 1, ghosts: [] },
        { seed: 1, cutscene: 'unknown' },
        { seed: 1, hub: true, ghosts: [{ name: 'missing explicit fields' }] },
    ])
        assert.throws(() => parseCaptureRecipe(recipe([shot(setup)])), /shots\[0\]\.setup/);
});

void test('rejects traversal, reserved names, duplicate and case-colliding IDs', () => {
    for (const id of [
        '',
        '.',
        '..',
        '../take',
        'a/b',
        'a\\b',
        '/tmp',
        'a.jpg',
        'NUL',
        'con',
        'LPT1',
        'with space',
    ]) {
        assert.throws(() => parseCaptureRecipe(recipe([{ ...shot(), id }])), /shots\[0\]\.id/);
    }
    for (const id of ['hub-square', 'HUB-SQUARE']) {
        assert.throws(
            () => parseCaptureRecipe(recipe([shot(), { ...shot(), id }])),
            /shots\[1\]\.id: duplicate/,
        );
    }
});

void test('validates URLs, bounded integer viewports, nonempty shots and data-only fields', () => {
    for (const baseUrl of [
        '/',
        'file:///tmp/a',
        'javascript:alert(1)',
        'ftp://localhost',
        'not a URL',
    ]) {
        assert.throws(() => parseCaptureRecipe({ ...recipe(), baseUrl }), /baseUrl/);
    }
    for (const width of [0, -1, 1.5, 8193, NaN, Infinity]) {
        assert.throws(
            () => parseCaptureRecipe({ ...recipe(), viewport: { width, height: 720 } }),
            /viewport.width/,
        );
    }
    assert.throws(() => parseCaptureRecipe(recipe([])), /shots/);
    assert.throws(
        () => parseCaptureRecipe({ ...recipe(), evaluate: 'alert(1)' }),
        CaptureRecipeError,
    );
    assert.throws(() => parseCaptureRecipe(null), CaptureRecipeError);
});

void test('accepts both walk forms, labeled routes and bounded input actions', () => {
    for (const action of [
        { walk: { point: { x: 123, y: -5 }, label: 'gate', tolerance: 24 } },
        {
            walk: [
                [4, 0],
                [0, 6],
                [-2, 0],
                [0, -1],
            ],
        },
        { route: [{ point: { x: 1, y: 2 }, label: 'bend' }] },
        { exit: { key: 'ArrowDown', sceneKey: 'DistrictSouthScene' } },
        { wait: { seconds: 0.25 } },
        { press: { key: 'Enter', times: 3 } },
    ])
        assert.ok(CaptureActionSchema.safeParse(action).success, JSON.stringify(action));
    assert.deepEqual(CaptureActionSchema.parse({ press: { key: 'Enter' } }), {
        press: { key: 'Enter', times: 1 },
    });
});

void test('rejects malformed actions with actionable shot/action paths', () => {
    for (const action of [
        { walk: [[1, 1]] },
        { walk: [[0, 0]] },
        { walk: [[0.5, 0]] },
        { walk: [[1001, 0]] },
        {
            walk: [
                [600, 0],
                [0, 600],
            ],
        },
        { walk: [] },
        { walk: { point: { x: Infinity, y: 0 }, label: 'gate' } },
        { walk: { point: { x: 0, y: 0 }, label: '' } },
        { walk: { point: { x: 0, y: 0 }, label: 'gate', tolerance: -1 } },
        { route: [] },
        { exit: { key: 'Enter', sceneKey: 'HubWorldScene' } },
        { wait: { seconds: -1 } },
        { wait: { seconds: 601 } },
        { press: { key: 'Enter', times: 0 } },
        { press: { key: 'Enter', times: 1001 } },
        { press: { key: 'Enter', times: 1.5 } },
        { press: { key: 'Control+R' } },
        { wait: { seconds: 1 }, press: { key: 'Enter' } },
        { evaluate: 'window.foo()' },
    ])
        assert.throws(
            () => parseCaptureRecipe(recipe([{ ...shot(), actions: [action] }])),
            /shots\[0\]\.actions\[0\]/,
        );
});

void test('video needs positive bounded seconds; stills allow only omitted or zero', () => {
    for (const capture of [
        { kind: 'video', seconds: 8 },
        { kind: 'still' },
        { kind: 'still', seconds: 0 },
    ]) {
        assert.doesNotThrow(() => parseCaptureRecipe(recipe([{ ...shot(), capture }])));
    }
    for (const capture of [
        { kind: 'video' },
        { kind: 'video', seconds: 0 },
        { kind: 'video', seconds: -1 },
        { kind: 'video', seconds: 601 },
        { kind: 'video', seconds: Infinity },
        { kind: 'still', seconds: 1 },
        { kind: 'gif', seconds: 1 },
    ])
        assert.throws(
            () => parseCaptureRecipe(recipe([{ ...shot(), capture }])),
            /shots\[0\]\.capture/,
        );
    assert.throws(
        () =>
            parseCaptureRecipe(
                recipe([
                    {
                        ...shot(),
                        actions: [{ wait: { seconds: 3 } }, { wait: { seconds: 3 } }],
                        capture: { kind: 'video', seconds: 5 },
                    },
                ]),
            ),
        /shots\[0\]\.actions: intentional holds total 6s/,
    );
});
