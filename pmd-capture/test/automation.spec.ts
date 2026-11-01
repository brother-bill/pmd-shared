import assert from 'node:assert/strict';
import { afterEach, beforeEach, mock, test } from 'node:test';
import {
    APP_URL,
    appUrl,
    openApp,
    bootToHub,
    playFromMenu,
    HUB_ENTRY_BEATS,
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

void test('ordinary hub boot spends the tutorial plea before Play', async () => {
    Object.assign(fake.page, { getByRole: (role: string, options: { name: RegExp }) => {
        assert.equal(role, 'option');
        assert.ok(options.name.test('Play'));
        return { click: async () => {
            assert.ok(fake.state.events.includes('beat:act1.tutorial'));
            fake.state.events.push('play');
        } };
    } });
    await bootToHub(fake.page);
    assert.equal(fake.state.events.filter(event => event === 'beat:act1.tutorial').length, 1);
    assert.ok(fake.state.events.indexOf('beat:act1.awakening') < fake.state.events.indexOf('beat:act1.tutorial'));
    assert.ok(fake.state.events.indexOf('beat:act1.tutorial') < fake.state.events.indexOf('play'));
    assert.ok(fake.state.events.includes('beat:square.chat'));
});

void test('tutorial opt-in menu replay preserves the unspent plea and explicit beat list', async () => {
    Object.assign(fake.page, { getByRole: () => ({ click: async () => {
        assert.ok(!fake.state.events.includes('beat:act1.tutorial'));
        fake.state.events.push('play');
    } }) });
    // Same explicit opt-in as tutorial-rescue; menu replay also serves reset.
    const beats = [...HUB_ENTRY_BEATS.filter(beat => String(beat) !== 'act1.tutorial'), 'home.arrival'];
    await playFromMenu(fake.page, { beats });
    assert.deepEqual(fake.state.events.filter(event => event.startsWith('beat:')), [
        'beat:square.pond', 'beat:act1.awakening', 'beat:square.chat', 'beat:home.arrival',
    ]);
    assert.equal(fake.state.events.at(-1), 'play');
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

void test('gate opens through the square\'s own station handler, once, and never by a key', async () => {
    await openGateMap(fake.page);
    await openGateMap(fake.page);
    // The square's handler, not a keypress: Enter is chat's in the square
    // (owner 2026-11-01), so a press would open the composer, not the gate.
    assert.deepEqual(fake.state.events, ['station:gate']);
    assert.equal(fake.state.predicates.at(-1)?.timeout, 90_000);
});

void test('gate waits for the square to be staged before asking', async () => {
    fake.state.prompt = false;
    await assert.rejects(openGateMap(fake.page), /controlled predicate timeout/);
    assert.deepEqual(fake.state.events, []);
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

void test('a tighter arrival band still commands correction inside the usual axis dead zone', async () => {
    const at = await walkTo(fake.page, { x: 2.5, y: 0 }, 'precise waypoint', 1);
    assert.ok(Math.hypot(at.x - 2.5, at.y) <= 1);
    assert.equal(fake.state.waits.length, 1);
    assert.equal(fake.state.held.size, 0);
});

void test('key-up latency cannot widen arrival tolerance on a feasible corrective approach', async () => {
    fake.state.keyUpLatencyMs = 250;
    fake.state.serverKeyUpLatencyMs = 250;
    const at = await walkTo(fake.page, { x: 74, y: 0 }, 'contended entrance');
    assert.ok(Math.hypot(at.x - 74, at.y) <= 20);
    // The fourth burst teaches a minimal step above 20px, but stops 23px away.
    // Arrival needs the fifth, correcting burst rather than a widened band.
    assert.equal(fake.state.waits.length, 5);
    assert.ok(fake.state.waits[3] <= 25);
    assert.equal(fake.state.events.at(-2), 'press:ArrowRight');
    assert.equal(fake.state.events.at(-1), 'up:ArrowRight');
    assert.equal(fake.state.held.size, 0);
});

void test('an impossible latency-limited approach fails within the existing progress bound', async () => {
    fake.state.keyUpLatencyMs = 250;
    fake.state.serverKeyUpLatencyMs = 250;
    await assert.rejects(
        walkTo(fake.page, { x: 65, y: 0 }, 'unreachable alignment'),
        /no closer after 8 bursts.*unreachable alignment.*trail.*scene HubWorldScene.*clock.*input/,
    );
    assert.ok(Math.abs(fake.state.position!.x - 65) > 20);
    assert.equal(fake.state.waits.length, 12);
    assert.equal(fake.state.held.size, 0);
    assert.equal(fake.state.events.filter(e => e.startsWith('press:')).length, 12);
    assert.equal(fake.state.events.filter(e => e.startsWith('up:')).length, 12);
});

void test('the fixture moves both held axes before the first release and only the remaining axis afterwards', async () => {
    fake.state.keyDownLatencyMs = 150;
    fake.state.keyUpLatencyMs = 150;
    await fake.page.keyboard.down('ArrowLeft');
    await fake.page.keyboard.down('ArrowUp');
    assert.deepEqual(fake.state.position, { x: -24, y: 0 });
    await fake.page.waitForTimeout(20);
    await fake.page.keyboard.up('ArrowLeft');
    assert.deepEqual(fake.state.position, { x: -51.2, y: -27.2 });
    await fake.page.keyboard.up('ArrowUp');
    assert.deepEqual(fake.state.position, { x: -51.2, y: -51.2 });
    assert.equal(fake.state.held.size, 0);
});

void test('contended diagonal correction reaches the path with a single server chord', async () => {
    fake.state.scene = 'DistrictSouthScene';
    fake.state.position = { x: 314, y: 373 };
    fake.state.keyDownLatencyMs = 150;
    fake.state.keyUpLatencyMs = 100;
    const at = await walkTo(fake.page, { x: 252, y: 360 }, 'back onto the path');
    assert.ok(Math.hypot(at.x - 252, at.y - 360) <= 20);
    assert.equal(at.y, 360);
    assert.equal(fake.state.events[0], 'press:ArrowLeft+ArrowUp');
    assert.equal(fake.state.held.size, 0);
});

void test('contended correction aligns both axes with a trusted server chord', async () => {
    fake.state.keyDownLatencyMs = 150;
    fake.state.keyUpLatencyMs = 150;
    const at = await walkTo(fake.page, { x: 74, y: 74 }, 'diagonal approach');
    assert.ok(Math.hypot(at.x - 74, at.y - 74) <= 20);
    assert.equal(fake.state.held.size, 0);
    assert.equal(fake.state.events[0], 'press:ArrowRight+ArrowDown');
    assert.equal(fake.state.waits.length, 1);
});

void test('a server chord excludes separate client round trips from its held duration', async () => {
    fake.state.keyDownLatencyMs = 150;
    fake.state.keyUpLatencyMs = 150;
    await fake.page.keyboard.press('ArrowLeft+ArrowUp', { delay: 20 });
    assert.deepEqual(fake.state.position, { x: -3.2, y: -3.2 });
    assert.deepEqual(fake.state.events, ['press:ArrowLeft+ArrowUp']);
    assert.equal(fake.state.held.size, 0);
});

void test('minor-axis steering opens a narrow corridor while the major axis is still far away', async () => {
    fake.state.position = { x: 513, y: 300 };
    fake.state.corridor = true;
    fake.state.keyDownLatencyMs = 150;
    fake.state.keyUpLatencyMs = 100;
    const at = await walkRoute(fake.page, [
        { point: { x: 524, y: 300 }, label: 'align with the road' },
        { point: { x: 524, y: 620 }, label: 'mouth of the road' },
    ]);
    assert.ok(Math.hypot(at.x - 524, at.y - 620) <= 20);
    assert.equal(at.x, 524);
    assert.equal(fake.state.events[0], 'press:ArrowRight+ArrowDown');
    assert.equal(fake.state.held.size, 0);
});

void test('collision fixture ignores held non-directional keys when moving the body', async () => {
    await fake.page.keyboard.down('KeyE');
    await fake.page.keyboard.press('ArrowRight', { delay: 100 });
    assert.deepEqual(fake.state.position, { x: 16, y: 0 });
    await fake.page.keyboard.up('KeyE');
    assert.equal(fake.state.held.size, 0);
});

void test('rectangle collision uses the 16px feet box and permits motion along a touching edge', async () => {
    fake.state.position = { x: 736, y: 286 };
    fake.state.obstacles = [{ x: 744, y: 272, width: 56, height: 16 }];
    await fake.page.keyboard.press('ArrowRight', { delay: 100 });
    assert.deepEqual(fake.state.position, { x: 736, y: 286 });
    await fake.page.keyboard.press('ArrowDown', { delay: 12.5 });
    assert.deepEqual(fake.state.position, { x: 736, y: 288 });
    await fake.page.keyboard.press('ArrowRight', { delay: 100 });
    assert.deepEqual(fake.state.position, { x: 752, y: 288 });
    // Sweep a long hold into the rectangle rather than tunnelling through it.
    fake.state.position = { x: 700, y: 286 };
    await fake.page.keyboard.press('ArrowRight', { delay: 1000 });
    assert.deepEqual(fake.state.position, { x: 736, y: 286 });
    assert.equal(fake.state.held.size, 0);
});

void test('a blocked counter approach corrects its nonzero dead-zone y offset before moving east', async () => {
    fake.state.position = { x: 736, y: 286 };
    fake.state.obstacles = [{ x: 744, y: 272, width: 56, height: 16 }];
    const at = await walkTo(fake.page, { x: 773, y: 288 }, 'counter front', 24);
    assert.ok(Math.hypot(at.x - 773, at.y - 288) <= 24);
    assert.ok(at.y >= 288);
    assert.deepEqual(fake.state.events.slice(0, 4), [
        'press:ArrowRight', 'up:ArrowRight', 'press:ArrowDown', 'up:ArrowDown',
    ]);
    assert.equal(fake.state.waits.length, 3);
    assert.equal(fake.state.held.size, 0);
});

void test('a mirrored blocked approach corrects its dead-zone y offset before moving west', async () => {
    fake.state.position = { x: 808, y: 286 };
    fake.state.obstacles = [{ x: 744, y: 272, width: 56, height: 16 }];
    const at = await walkTo(fake.page, { x: 771, y: 288 }, 'mirrored counter front', 24);
    assert.ok(Math.hypot(at.x - 771, at.y - 288) <= 24);
    assert.ok(at.y >= 288);
    assert.deepEqual(fake.state.events.slice(0, 4), [
        'press:ArrowLeft', 'up:ArrowLeft', 'press:ArrowDown', 'up:ArrowDown',
    ]);
    assert.equal(fake.state.held.size, 0);
});

void test('a blocked vertical approach corrects its nonzero dead-zone x offset', async () => {
    fake.state.position = { x: 284, y: 736 };
    fake.state.obstacles = [{ x: 262, y: 752, width: 16, height: 56 }];
    const at = await walkTo(fake.page, { x: 286, y: 773 }, 'vertical edge', 24);
    assert.ok(Math.hypot(at.x - 286, at.y - 773) <= 24);
    assert.ok(at.x >= 286);
    assert.deepEqual(fake.state.events.slice(0, 4), [
        'press:ArrowDown', 'up:ArrowDown', 'press:ArrowRight', 'up:ArrowRight',
    ]);
    assert.equal(fake.state.held.size, 0);
});

void test('dead-zone correction cannot turn an impossible rectangle approach into arrival', async () => {
    fake.state.position = { x: 736, y: 286 };
    fake.state.obstacles = [{ x: 744, y: 272, width: 56, height: 100 }];
    await assert.rejects(
        walkTo(fake.page, { x: 773, y: 288 }, 'solid wall', 24),
        /no closer after 8 bursts.*solid wall.*trail.*scene HubWorldScene.*clock.*input/,
    );
    assert.ok(Math.hypot(fake.state.position!.x - 773, fake.state.position!.y - 288) > 24);
    assert.equal(fake.state.waits.length, 7);
    assert.equal(fake.state.held.size, 0);
});

void test('slow-host walking keeps progressing with longer commanded holds', async () => {
    fake.state.walkPxPerMs = 0.03;
    const at = await walkTo(fake.page, { x: 450, y: 0 }, 'slow road');
    assert.ok(Math.hypot(at.x - 450, at.y) <= 20);
    assert.ok(fake.state.waits.some(ms => ms > 2000));
    assert.ok(fake.state.waits.every(ms => ms <= 2500));
    assert.equal(fake.state.held.size, 0);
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
        'press:ArrowRight+ArrowDown',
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

void test('a press that lands after its window is not pressed again', async () => {
    fake.state.active = true;
    fake.state.lateTurns = true;
    assert.equal(await takeTurn(fake.page, () => fake.page.keyboard.press('ArrowRight')), true);
    assert.equal(fake.state.events.filter(e => e === 'press:ArrowRight').length, 1);
    assert.equal(fake.state.turn, 1);
});

void test('a turn loop stuck short of the prompt is reported with the game diagnostics', async () => {
    fake.state.active = true;
    fake.state.phase = 'enemy';
    fake.state.stage = { label: 'enemy-attack:wild-2', ms: 12_000 };
    await assert.rejects(
        takeTurn(fake.page, async () => {
            assert.fail('a stalled floor must not receive input');
        }),
        (error: Error) =>
            /engine is not taking actions/.test(error.message) &&
            error.message.includes('enemy-attack:wild-2') &&
            error.message.includes('"phase": "enemy"'),
    );
    // A long wait AT the player's prompt is the player's, not a stall.
    fake.state.phase = 'player';
    fake.state.stage = { label: 'player-prompt', ms: 60_000 };
    assert.equal(await takeTurn(fake.page, () => fake.page.keyboard.press('ArrowUp')), true);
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
