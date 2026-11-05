import type { TestApiWindow } from './test-api';
import type { Locator, Page } from 'playwright';
import { appUrl } from './app-url';
import { waitForPlayerControl } from './walk';

/**
 * The ONE boot. Every spec starts here.
 *
 * Before this file there was no `beforeEach` in the whole suite and 45 spec
 * files each carried their own copy of the same twenty lines — `goto` →
 * `waitForSelector('app-root')` → poll for `__pmdTestApi` → `completeQuiz` →
 * click Play → wait up to 90s for `HubWorldScene`. Half of them called their
 * own `waitForTestApi` a second time from inside their own `enterSquare`, so
 * the page was loaded TWICE per test; the suite performed ~120 full Phaser
 * boots for 92 tests and the average test cost 63s of which most was boot.
 *
 * The copies also drifted, which is the worse half: eight different ideas of
 * how long a hub may take to come up, three different asset-probe URLs, and
 * two files that pressed Enter at the dungeon gate in a `toPass` loop for 30s
 * where the rest waited on `hubStations().promptReady`. A bug fixed in one
 * copy stayed broken in the other forty-four.
 *
 * ── The rules this file keeps ────────────────────────────────────────────
 *
 * 1. **No `?debug`.** `appUrl()` bypasses the title sequence and nothing
 *    else. `?debug` rebinds dungeon ESC to the generator dialog, paints
 *    district collider markers and opens the fishing debug panel — the suite
 *    is supposed to play like a player (`apps/pmd-online/CLAUDE.md`). A hook
 *    the suite needs goes behind `environment.debugHooks`, which the e2e
 *    build already sets, so `__pmdTestApi` is there either way.
 * 2. **Waits are predicates on engine state, never a clock.** Every wait
 *    below names a fact the engine publishes.
 * 3. **`assetsReachable` is a WORKER-level question**, not a per-test one:
 *    the CDN does not come and go between two tests in the same file. The
 *    shared fixture (`fixtures.ts`) asks it once and hands every test the
 *    answer.
 *
 * @see fixtures.ts for the worker-scoped page these are driven against.
 */

// NOTE: page.evaluate callbacks serialize into the browser — reference the
// hook via window inside each callback, never via a Node-scope helper.

/** How long a scene may take to come up on a cold CDN, anywhere in here. */
const SCENE_TIMEOUT = 90_000;

/** How long the bundle may take to install `__pmdTestApi` after `load`. */
const API_TIMEOUT = 15_000;

/** The starter every spec that does not care gets. */
export const DEFAULT_STARTER = { nature: 'Docile', species: 'Charmander' } as const;

/**
 * The hub's own ENTRY cutscenes, which own the input while they run and eat
 * the keys a probe is pressing. Spending them up front is what every spec
 * that drives the square used to do by hand, one `markStoryBeat` at a time.
 * The tutorial rescue is a hub beat that owns input; specs about it pass their own `beats`.
 *
 * `act1.tutorial` becomes due after awakening and partner recruitment. Spend
 * it for ordinary fixtures; tutorial specs explicitly omit it via `beats`.
 *
 * `square.chat` is not a cutscene: it remembers chat's Charter row, which a
 * fresh save does not have until the guild induction. Spending it keeps the
 * chat widget, the emote wheel and `sendChat` up for every spec, as they were
 * before chat was gated; a spec about the gate itself passes its own beats.
 */
export const HUB_ENTRY_BEATS = ['square.pond', 'act1.awakening', 'act1.tutorial', 'square.chat'] as const;

export interface BootOptions {
    /** Extra query parameters; `title=0` always comes along. */
    params?: Record<string, string>;
    /**
     * Starter to stamp before Play, or `null` to leave the quiz pending (the
     * quiz specs, which are about the quiz).
     */
    starter?: { nature: string; species: string } | null;
    /** Story beats to spend before Play. Defaults to `HUB_ENTRY_BEATS`. */
    beats?: readonly string[];
    /**
     * Wait for the walker to own the arrow keys before returning. On by
     * default; off for a DOM-only spec that never presses a key, which saves
     * it the leader's sprite fetch.
     */
    control?: boolean;
}

/**
 * Load the app and wait for the test hook — the bare page, no quiz, no Play.
 *
 * `waitUntil: 'load'`, never `'networkidle'`: Trystero holds P2P sockets open
 * for the life of the page, so `networkidle` never resolves here.
 */
export async function openApp(page: Page, params: Record<string, string> = {}): Promise<void> {
    await page.goto(appUrl(params), { waitUntil: 'load' });
    await page.waitForSelector('app-root');
    await page.waitForFunction(
        () => !!(window as unknown as TestApiWindow).__pmdTestApi,
        undefined,
        { timeout: API_TIMEOUT },
    );
}

/**
 * The square's own sheet — nothing in this suite gets anywhere without it,
 * so it is what the shared fixture probes once per worker.
 */
export const HUB_ASSET = 'feature/hub-world/5327.png';

/**
 * …and the Tiny Woods floor. A box can reach the hub png and still 404 the
 * dungeon atlas, which is a different skip with a different cause — both the
 * dungeon-walking specs say so in their own headers.
 */
export const DUNGEON_ASSETS = [
    HUB_ASSET,
    'tilesets/TinyWoods/dungeon-atlas.png',
    'tilesets/TinyWoods/dungeon-atlas.json',
] as const;

/**
 * Is the asset CDN answering for everything this spec needs?
 *
 * Takes the paths rather than assuming one, because the forty-five copies
 * this replaces did not agree: eight of them probed the hub png while
 * asserting on a district map, a flower sheet or a status icon, so they
 * passed the pre-flight and then failed on a 404 in the middle of the test.
 * A spec names what it actually loads.
 */
export async function assetsReachable(
    page: Page,
    paths: readonly string[] = [HUB_ASSET],
): Promise<boolean> {
    return page.evaluate(
        async (wanted: string[]) => {
            try {
                const api = (window as unknown as TestApiWindow).__pmdTestApi;
                const res = await Promise.all(
                    wanted.map((path: string) => fetch(api.assetUrl(path), { method: 'HEAD' })),
                );
                return res.every((r: Response) => r.ok);
            } catch {
                return false;
            }
        },
        [...paths],
    );
}

/**
 * Main menu → the square, with the quiz spent and the entry cutscenes spent.
 *
 * The scene key is not the finish line. `currentScene()` flips in `init()`,
 * a frame before `create()` has read the map, and a probe that starts
 * pressing there presses into a black screen — so this waits for the walker
 * to own its input as well (`waitForPlayerControl`), which is the last fact
 * the square publishes. `control: false` opts a DOM-only spec out of that
 * second wait.
 */
export async function bootToHub(page: Page, opts: BootOptions = {}): Promise<void> {
    await openApp(page, opts.params ?? {});
    await playFromMenu(page, opts);
}

/**
 * `bootToHub` without the page load: a page already standing on the main
 * menu stamps the starter, spends the beats and presses Play — for a cold-boot
 * spec that measured the menu first (`ui-scale-probe`'s phone).
 */
export async function playFromMenu(page: Page, opts: BootOptions = {}): Promise<void> {
    const { starter = DEFAULT_STARTER, beats = HUB_ENTRY_BEATS, control = true } = opts;

    if (starter) {
        await page.evaluate(
            ([nature, species]: [string, string]) =>
                (window as unknown as TestApiWindow).__pmdTestApi.completeQuiz(nature, species),
            [starter.nature, starter.species] as [string, string],
        );
    }
    for (const beat of beats) {
        await page.evaluate(
            (name: string) => (window as unknown as TestApiWindow).__pmdTestApi.markStoryBeat(name),
            beat,
        );
    }

    await page.getByRole('option', { name: /^play$/i }).click();
    await waitForHub(page, control);
}

/**
 * The second half of `bootToHub`, on a page that is already at the menu —
 * what `resetGame()` uses to put a shared page back on the square.
 */
export async function waitForHub(page: Page, control = true): Promise<void> {
    await page.waitForFunction(
        () => (window as unknown as TestApiWindow).__pmdTestApi.currentScene() === 'HubWorldScene',
        undefined,
        { timeout: SCENE_TIMEOUT },
    );
    if (control) await waitForPlayerControl(page, SCENE_TIMEOUT);
}

/**
 * The square with its CHAT layer standing.
 *
 * The bubble manager is built near the END of the square's long async setup
 * and the scene's `CHAT_BUBBLE` handler drops anything sent before it exists,
 * so an emote or a chat probe that starts at `HubWorldScene` is racing the
 * machine rather than testing the emote. `chatBubbleCount()` is null until
 * the layer is there, which is the fact to wait on.
 */
export async function enterSquare(page: Page, opts: BootOptions = {}): Promise<void> {
    await bootToHub(page, opts);
    await waitForChatLayer(page);
}

/** …and the same wait on a page already standing in the square. */
export async function waitForChatLayer(page: Page): Promise<void> {
    try {
        await page.waitForFunction(
            () => (window as unknown as TestApiWindow).__pmdTestApi.chatBubbleCount() !== null,
            undefined,
            { timeout: 60_000 },
        );
    } catch (cause) {
        throw new Error('the square never built its bubble layer', { cause });
    }
}

/**
 * Take one of the square's roads without walking it (doc 32 §4).
 *
 * `openRoad` fires the hub's own transition, so the district comes up exactly
 * as it does in play. `landing-round-trip` deliberately WALKS instead — the
 * walk is its subject — and the routes the other round trips used to walk
 * are proved standable by `src/testing/station-reach.ts`.
 */
export async function enterRoad(page: Page, road: string, sceneKey: string): Promise<void> {
    await page.evaluate(
        (name: string) => (window as unknown as TestApiWindow).__pmdTestApi.openRoad(name),
        road,
    );
    await page.waitForFunction(
        (key: string) => (window as unknown as TestApiWindow).__pmdTestApi.currentScene() === key,
        sceneKey,
        { timeout: SCENE_TIMEOUT },
    );
}

/** The west road: your own plot. */
export const enterPlot = (page: Page) => enterRoad(page, 'plot', 'PlotScene');
/** The north road: the Guild Grounds. */
export const enterNorth = (page: Page) => enterRoad(page, 'north', 'DistrictNorthScene');
/** The south road: the Landing. */
export const enterSouth = (page: Page) => enterRoad(page, 'south', 'DistrictSouthScene');

export interface DungeonOptions {
    /**
     * Pin the run seed, so the floor is the one a fixture measured rather
     * than a fresh `Math.random()` one (`src/testing/e2e-floor-seeds.ts`).
     */
    seed?: number;
    /**
     * Wait for the turn ENGINE to be registered, not just the store's flags.
     * On by default — `startDungeon()` sets phase `player` the moment the run
     * starts, well before the scene has built an engine, and presses before
     * that land on nothing (turn-pacing-probe's header).
     */
    engine?: boolean;
}

/**
 * The square → a dungeon floor, through the game's own run launch.
 *
 * Twenty-three specs used to get here by clicking Play, then pressing Enter
 * in a 30-second `toPass` loop until the gate dialog answered, then clicking
 * "Tiny Woods", then clicking "Enter!" — four DOM round trips whose only
 * purpose was to arrive on a floor. `dungeon-run.spec.ts` is the spec that is
 * ABOUT that path and still drives every click of it; everybody else asks for
 * the floor.
 *
 * `enterDungeon` is the scene's own `launchRun` (`__pmdTestApi.enterDungeon`)
 * — the SOS check, the parked-expedition resume, the rescue seed and the
 * party broadcast all still happen, because it is the same method the gate
 * calls. What it skips is the dialog.
 *
 * NOTE the seed goes through `pinNextRunSeed`, not through `startRun`'s own
 * seed argument: `launchRun` starts the run itself and a seed handed to
 * `startRun` beforehand is overwritten a moment later
 * (`DungeonRunService.pinNextRunSeed`).
 */
export async function enterDungeon(
    page: Page,
    dungeonId = 'tiny-woods',
    opts: DungeonOptions = {},
): Promise<void> {
    const { seed, engine = true } = opts;
    if (seed !== undefined) {
        await page.evaluate(
            (value: number) =>
                (window as unknown as TestApiWindow).__pmdTestApi.pinNextRunSeed(value),
            seed,
        );
    }
    const launched = await page.evaluate(
        (id: string) => (window as unknown as TestApiWindow).__pmdTestApi.enterDungeon(id),
        dungeonId,
    );
    if (launched !== true) throw new Error(`the square refused to launch ${dungeonId}`);
    await waitForFloor(page, engine);
}

/**
 * Open the dungeon gate and wait for its world map (doc 41) to be up.
 *
 * Through the square's own station handler — `openDistrictStation('gate')`
 * is `HubWorldScene.openStation('gate')`, gates and all, the same call the
 * step-in latch makes when a player walks onto the gate. Only the walk is
 * skipped, the way every other station probe skips it (`openHubStation`).
 * Until 2026-11-01 this pressed Enter, which the square bound to the gate
 * from anywhere; the owner gave Enter back to chat, so no key opens the
 * gate now and a press here would open the composer instead.
 *
 * Waits for the square to be STAGED first (`hubStations().promptReady`: the
 * `[E]` text object is the last thing `onCreate` publishes before
 * `onDistrictReady`, where the gate's step-in is installed), then asks until
 * the map answers. The handler refuses while a cutscene, a dialog or the
 * fade-in still owns the screen, and asking again while the map is already
 * on its way up is a no-op (`selectOpen`), so a retry is harmless.
 *
 * Since doc 69 (decided 2026-11-03) the door opens Set Out Exploring, and
 * the world map is that dialog's Map view: its header's List / Map toggle
 * (`[data-set-out-view="map"]`), not a separate overlay. This opens the
 * gate, switches it to the Map view, and returns the embedded map
 * (`app-gate-map`): its region nodes are `button.node[data-node=<id>]`, and
 * choosing one scopes the gate's list to that region.
 */
export async function openGateMap(page: Page): Promise<Locator> {
    const gate = page.locator('app-set-out-dialog');
    const map = page.locator('app-set-out-dialog app-gate-map');
    await page.waitForFunction(
        () =>
            (window as unknown as TestApiWindow).__pmdTestApi.hubStations()?.promptReady === true,
        undefined,
        { timeout: SCENE_TIMEOUT },
    );
    const deadline = Date.now() + 30_000;
    while (!(await gate.isVisible())) {
        const remaining = deadline - Date.now();
        if (remaining <= 0) throw new Error('the dungeon gate never opened');
        await page.evaluate(() =>
            (window as unknown as TestApiWindow).__pmdTestApi.openDistrictStation('gate'),
        );
        try {
            await gate.waitFor({ state: 'visible', timeout: Math.min(1000, remaining) });
        } catch (cause) {
            if (Date.now() >= deadline) throw new Error('the dungeon gate never opened', { cause });
        }
    }
    if (!(await map.isVisible())) {
        await page.locator('app-set-out-dialog [data-set-out-view="map"]').click();
        await map.waitFor({ state: 'visible', timeout: SCENE_TIMEOUT });
    }
    return map;
}

/**
 * Wait for a dungeon floor to be playable.
 *
 * Named rather than a bare `waitForFunction`, because the failure this most
 * often catches is not a slow floor: when the CDN drops the tileset mid-load
 * (`net::ERR_ABORTED` on `tilesets/TinyWoods/dungeon-atlas.*`, which the
 * pre-flight HEAD does not predict) the run never starts at all, and a
 * generic timeout here sends the next reader hunting through the turn engine.
 */
export async function waitForFloor(page: Page, engine = true): Promise<void> {
    try {
        await page.waitForFunction(
            (needEngine: boolean) => {
                const api = (window as unknown as TestApiWindow).__pmdTestApi;
                const state = api.dungeonState();
                return (
                    state.dungeonActive &&
                    !!state.player &&
                    (!needEngine || api.playerPromptReady())
                );
            },
            engine,
            { timeout: SCENE_TIMEOUT },
        );
    } catch (cause) {
        throw new Error('the floor never went live — tileset load or run launch failed', { cause });
    }
}

/** The engine only takes an action at the player prompt. */
export async function atPlayerPhase(page: Page): Promise<void> {
    await page.waitForFunction(
        () => (window as unknown as TestApiWindow).__pmdTestApi.dungeonState().phase === 'player',
        undefined,
        { timeout: SCENE_TIMEOUT },
    );
}
