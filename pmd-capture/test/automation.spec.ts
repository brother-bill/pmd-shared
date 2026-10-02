import assert from 'node:assert/strict';
import { afterEach, beforeEach, mock, test } from 'node:test';
import {
    APP_URL,
    appUrl,
    openApp,
    enterDungeon,
    waitForFloor,
    waitForHub,
    atPlayerPhase,
    waitForChatLayer,
    openGateMap,
    walkTo,
    walkRoute,
    walkIntoExit,
    leanInto,
    waitForPlayerControl,
    takeTurn,
    runCaptureAction,
    runShotActions,
} from '../src/automation';
import { CaptureActionSchema, CaptureShotSchema } from '../src';
import { pageDouble } from './page-double';

let fake: ReturnType<typeof pageDouble>;
const globals = globalThis as unknown as { window?: unknown; requestAnimationFrame?: unknown };
const oldWindow = globals.window;
const oldFrame = globals.requestAnimationFrame;
beforeEach(() => {
    fake = pageDouble();
    globals.window = { __pmdTestApi: fake.api };
    globals.requestAnimationFrame = (callback: () => void) => {
        callback();
        return 0;
    };
});
afterEach(() => {
    mock.restoreAll();
    if (oldWindow === undefined) delete globals.window;
    else globals.window = oldWindow;
    if (oldFrame === undefined) delete globals.requestAnimationFrame;
    else globals.requestAnimationFrame = oldFrame;
});

void test('relative app URLs keep the existing query behavior and bounded API boot', async () => {
    assert.equal(APP_URL, '/?title=0');
    assert.equal(appUrl({ debug: '1' }), '/?title=0&debug=1');
    assert.equal(appUrl({ title: '1' }), '/?title=1');
    await openApp(fake.page);
    assert.deepEqual(fake.state.events, ['goto:/?title=0', 'selector:app-root']);
    assert.equal(fake.state.predicates[0].timeout, 15_000);
});

void test('pins seed before launch, never through startRun; refuses a failed launch', async () => {
    await enterDungeon(fake.page, 'tiny-woods', { seed: 123 });
    assert.deepEqual(fake.state.events, ['seed:123', 'launch:tiny-woods']);
    assert.equal(fake.state.predicates[0].timeout, 90_000);
    fake.state.launched = false;
    await assert.rejects(enterDungeon(fake.page, 'nope'), /refused to launch nope/);
});

void test('floor readiness requires engine by default, distinct from outdoor control', async () => {
    fake.state.active = true;
    fake.state.prompt = false;
    await assert.rejects(waitForFloor(fake.page), /tileset load or run launch failed/);
    await waitForFloor(fake.page, false);
    fake.state.input.inputLocked = true;
    await assert.rejects(waitForPlayerControl(fake.page, 12), /walker never got its input back/);
    assert.equal(fake.state.predicates.at(-1)?.timeout, 12);
    fake.state.prompt = true;
    await waitForFloor(fake.page);
});

void test('hub, player-phase and chat-layer waits carry real timeout options', async () => {
    await waitForHub(fake.page, false);
    await atPlayerPhase(fake.page);
    fake.state.bubbleCount = null;
    await assert.rejects(waitForChatLayer(fake.page), /bubble layer/);
    assert.deepEqual(
        fake.state.predicates.map(p => p.timeout),
        [90_000, 90_000, 60_000],
    );
});

void test('gate stops pressing as soon as the map is visible', async () => {
    await openGateMap(fake.page);
    await openGateMap(fake.page);
    assert.deepEqual(fake.state.events, ['press:Enter']);
});

void test('closed-loop walking reaches waypoints and honors tolerance', async () => {
    const at = await walkRoute(fake.page, [
        { point: { x: 128, y: 0 }, label: 'bend', tolerance: 1 },
        { point: { x: 128, y: 64 }, label: 'gate', tolerance: 1 },
    ]);
    assert.deepEqual(at, { x: 128, y: 64 });
    assert.equal(fake.state.held.size, 0);
    const before = fake.state.events.length;
    await walkTo(fake.page, { x: 140, y: 64 }, 'loose waypoint', 20);
    assert.equal(fake.state.events.length, before);
});

void test('blocked walking fails with waypoint, trail, scene and input diagnostics', async () => {
    fake.state.blocked = true;
    await assert.rejects(
        walkRoute(fake.page, [{ point: { x: 100, y: 0 }, label: 'plinth' }]),
        /no closer after 8 bursts.*plinth.*trail.*scene HubWorldScene.*clock.*input/,
    );
    assert.equal(fake.state.held.size, 0);
    assert.equal(fake.state.waits.length, 7);
});

void test('scene departure fails immediately, even before the new walker exists', async () => {
    fake.state.changeScene = true;
    await assert.rejects(
        walkTo(fake.page, { x: 128, y: 0 }, 'south road'),
        /left HubWorldScene for DistrictSouthScene/,
    );
    assert.equal(fake.state.held.size, 0);
    assert.equal(fake.state.waits.length, 1);
});

void test('walking and leaning release every pressed key on burst failure', async () => {
    fake.state.burstError = true;
    await assert.rejects(walkTo(fake.page, { x: 100, y: 100 }, 'corner'), /burst failure/);
    assert.equal(fake.state.held.size, 0);
    assert.deepEqual(fake.state.events, [
        'down:ArrowRight',
        'down:ArrowDown',
        'up:ArrowRight',
        'up:ArrowDown',
    ]);
    await assert.rejects(leanInto(fake.page, ['ArrowLeft', 'ArrowUp'], 'wall'), /burst failure/);
    assert.equal(fake.state.held.size, 0);
});

void test('exit releases its key and diagnoses a failed transition', async () => {
    await assert.rejects(
        walkIntoExit(fake.page, 'ArrowDown', 'DistrictSouthScene', 25),
        /never reached DistrictSouthScene.*scene HubWorldScene/,
    );
    assert.equal(fake.state.held.size, 0);
    assert.equal(fake.state.predicates[0].timeout, 25);
});

void test('turn retries are bounded, ended runs return false, live stalled engines fail', async () => {
    assert.equal(
        await takeTurn(fake.page, async () => {
            assert.fail('inactive or unready floors must not receive input');
        }),
        false,
    );
    fake.state.active = true;
    fake.state.phase = 'enemy';
    await assert.rejects(
        takeTurn(fake.page, async () => {
            assert.fail('inactive or unready floors must not receive input');
        }),
        /engine is not taking actions/,
    );
    fake.state.phase = 'player';
    fake.state.dropTurns = true;
    assert.equal(await takeTurn(fake.page, () => fake.page.keyboard.press('ArrowRight')), false);
    assert.equal(fake.state.events.filter(e => e === 'press:ArrowRight').length, 6);
});

void test('dungeon deltas expand to one settled turn per tile', async () => {
    fake.state.active = true;
    fake.state.scene = 'DungeonScene';
    await runCaptureAction(
        fake.page,
        CaptureActionSchema.parse({
            walk: [
                [4, 0],
                [0, -2],
            ],
        }),
    );
    assert.deepEqual(fake.state.tile, { x: 4, y: -2 });
    assert.equal(fake.state.turn, 6);
    assert.equal(fake.state.predicates.filter(p => p.timeout === 15_000).length, 18);
    fake.state.blocked = true;
    await assert.rejects(
        runCaptureAction(fake.page, CaptureActionSchema.parse({ walk: [[1, 0]] })),
        /blocked or displaced/,
    );
});

void test('walking modes fail clearly in the wrong scene', async () => {
    await assert.rejects(
        runCaptureAction(fake.page, CaptureActionSchema.parse({ walk: [[1, 0]] })),
        /dungeon tile walking.*HubWorldScene/,
    );
    fake.state.active = true;
    fake.state.scene = 'DungeonScene';
    await assert.rejects(
        runCaptureAction(
            fake.page,
            CaptureActionSchema.parse({ walk: { point: { x: 10, y: 0 }, label: 'bad' } }),
        ),
        /outdoor pixel walking.*DungeonScene/,
    );
});

void test('exit actions wait for control after scene arrival', async () => {
    mock.method(fake.page.keyboard, 'down', async () => {
        fake.state.scene = 'DistrictSouthScene';
        fake.state.input.cutsceneActive = true;
    });
    await assert.rejects(
        runCaptureAction(
            fake.page,
            CaptureActionSchema.parse({
                exit: { key: 'ArrowDown', sceneKey: 'DistrictSouthScene' },
            }),
        ),
        /walker never got its input back/,
    );
    assert.equal(fake.state.events.at(-1), 'up:ArrowDown');
});

void test('video actions run inside the budget and fill the remaining hold; stills just finish actions', async () => {
    let elapsed = 0;
    mock.method(performance, 'now', () => elapsed);
    mock.method(fake.page, 'waitForTimeout', async (ms: number) => {
        fake.state.waits.push(ms);
        elapsed += ms;
    });
    const shot = CaptureShotSchema.parse({
        id: 'take',
        setup: { seed: 1, hub: true },
        actions: [{ wait: { seconds: 2 } }, { press: { key: 'Enter', times: 2 } }],
        capture: { kind: 'video', seconds: 5 },
    });
    await runShotActions(fake.page, shot);
    assert.deepEqual(fake.state.waits, [2000, 3000]);
    assert.deepEqual(fake.state.events, ['press:Enter', 'press:Enter']);
    await runShotActions(fake.page, { ...shot, capture: { kind: 'still' } });
    assert.deepEqual(fake.state.waits, [2000, 3000, 2000]);
});

void test('overlong actions fail with shot/action path, without running later actions', async () => {
    let elapsed = 0;
    mock.method(performance, 'now', () => elapsed);
    mock.method(fake.page.keyboard, 'press', async () => {
        elapsed += 2000;
    });
    const shot = CaptureShotSchema.parse({
        id: 'short',
        setup: { seed: 1, hub: true },
        actions: [{ press: { key: 'Enter' } }, { wait: { seconds: 0.5 } }],
        capture: { kind: 'video', seconds: 1 },
    });
    await assert.rejects(
        runShotActions(fake.page, shot),
        /shot "short" actions\[0\].*exceeded.*1s video take/,
    );
    assert.deepEqual(fake.state.waits, []);
});
