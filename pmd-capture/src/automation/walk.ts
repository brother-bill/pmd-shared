import type { Page } from 'playwright';

/**
 * Walking a map, for probes that must not call `openHubStation` (fleet/job-608).
 *
 * The reachability probes press arrow keys and watch `playerPos()` move,
 * because that is the bug class — a station whose dialog works perfectly and
 * which no route reaches. Both Landing specs grew their own copy of the walk;
 * this is the one copy, and the CI failure that forced it is in the rules
 * below.
 *
 * `singularity` run 34937103082 shard 3: both Landing specs red, the other
 * three shards green, and the shard took 24.5 minutes for 19 tests. The walk
 * itself was fine — the GAME was in slow motion (Phaser clamps its delta to
 * one 60fps frame while the window is unfocused, so a software renderer at
 * 7fps moved the walker 3px per 220ms burst instead of 35; fixed in
 * `shared/lib/time/game-clock.ts`). What made it cost twelve minutes rather
 * than one was here: an open-loop hold covers whatever it covers, and a walk
 * that is merely SLOW looks exactly like a walk that is working, so every leg
 * spent its full allowance and the test only died at a 240s timeout, twice
 * more on retry.
 *
 * So the rules a walk helper obeys:
 *
 * 1. Closed loop. Press, re-read the real position, aim the next burst at
 *    what is left — never "hold left for 750ms and hope".
 * 2. Bounded by PROGRESS, not by seconds and not by presses (changed
 *    2026-09-22 — read this before adding a deadline back).
 * 3. Fail FAST and fail LOUD: the trail, the clock, and who owns the input,
 *    in the error. "Stopped at (293,245)" alone cost this ticket a day.
 * 4. Confirmed waypoints only. `walkRoute` takes points a collider fixture
 *    has already proved standable (`district-station-reach.spec.ts` /
 *    `src/testing/station-reach.ts`) and asserts each one is REACHED before
 *    starting the next leg, so a failure names the leg that broke.
 *
 * ── Rule 2, and why the wall clock had to go ────────────────────────────
 *
 * This helper used to give a leg 20 seconds and 40 bursts, on the reasoning
 * that 20s is five times the worst honest case. It is not, because the worst
 * honest case is not a property of the walk — it is a property of the host.
 * A GitHub runner measured `fps: 4, simSecondsPerSecond: 0.19` on 2026-09-22
 * (the ticket this note belongs to): the simulation is told a fifth of a
 * second has passed per second that really has, so the walker covers ~30px/s
 * against the 160px/s it is told to. On that box a 320px leg needs ~11s of
 * *commanded* walking, and 40 bursts capped at 220ms each could only ever
 * command 8.8s of it — so `landing-round-trip` reported "out of time walking
 * to the mouth of the south road" on a route that was never blocked, and
 * "the walk is slow" and "the walk is broken" were reported as the same
 * thing. Same lesson, same shape, as `turn-pacing-probe`'s: a stopwatch on a
 * shared machine measures the machine.
 *
 * What replaces it is the thing the bound was always trying to be a proxy
 * for: is the walker getting CLOSER? A leg gives up after `NO_PROGRESS_BURSTS`
 * bursts that fail to close the gap by even a pixel — which a wall gives you
 * in about two seconds, faster than the old deadline, and which slow motion
 * never gives you at all. A burst is also capped by DISTANCE rather than by
 * time (`MAX_BURST_PX`), so a slow clock buys longer holds instead of more
 * round trips; `BURST_CEILING` is left as a runaway guard, not a budget.
 */

// NOTE: page.evaluate callbacks serialize into the browser — reference the
// hook via window inside each callback, never via Node-scope helpers.

export interface Point {
    x: number;
    y: number;
}

/**
 * Bursts that may pass without the walker getting any closer before the
 * route is called blocked.
 *
 * The bound that replaced the wall clock (see the header). Eight because a
 * burst near a wall is a short one — the loop aims at the remaining distance
 * and the remaining distance never shrinks — so this fires in a second or
 * two against a collider, while a walker that is merely in slow motion clears
 * it on every burst and is never touched by it.
 */
const NO_PROGRESS_BURSTS = 8;

/** A burst that closes the gap by less than this has made no progress. */
const PROGRESS_EPSILON_PX = 1;

/**
 * Runaway guard, NOT a budget. The longest leg any route walks is ~450px and
 * a burst covers up to `MAX_BURST_PX`, so an honest leg is under ten bursts
 * on any host; this only exists so a bug in the loop above cannot press keys
 * forever. It is deliberately far above anything a slow box needs — the
 * progress bound is what actually ends a broken walk.
 */
const BURST_CEILING = 120;

/**
 * The shortest burst worth commanding. Not the shortest STEP — see
 * `INPUT_STEP_PX`.
 */
const MIN_BURST_MS = 20;

/**
 * How far one burst may commit to walking blind, and the absolute ceiling on
 * how long that is allowed to take.
 *
 * The cap used to be 220ms flat, which is 35px on a healthy clock and 6px on
 * a runner at `simSecondsPerSecond: 0.19` — so the closed loop degenerated
 * into a CDP round trip per six pixels and the leg ran out of presses long
 * before it ran out of beach. Capping the DISTANCE keeps the loop just as
 * closed (the position is re-read at least every two tiles) and lets a slow
 * clock buy a longer hold instead of more round trips. Two tiles rather than
 * more, because a leg aims at a waypoint and overshooting one costs a
 * correcting burst: the plinth detour's shortest leg is 60px.
 *
 * `MAX_BURST_MS` is the guard on the arithmetic, not on the walk — a
 * measured rate near zero would otherwise ask for a hold of minutes.
 */
const MAX_BURST_PX = 64;
const MAX_BURST_MS = 2_500;

/**
 * How precisely a real key press can place the walker: about 32px, and NO
 * CALLER MAY ASSERT TIGHTER (job-608).
 *
 * A burst is `keyboard.down`, a wait, `keyboard.up` — and the key stays down
 * across the CDP round trip of that last call, which is latency no burst
 * length can undercut. On a 2-core runner that round trip is ~150ms, and
 * 150ms at the walker's 160px/s is 24px; measured 25–30px per minimal burst
 * on two pinned cores, against 4–8px on a 24-core box.
 *
 * So a leg asked to land within 10px of a point cannot converge on a slow
 * box: every burst overshoots and the walk oscillates across its own target
 * until the budget runs out. That is not a slow walk, it is an impossible
 * one, and the guild-grounds spec's ±10px alignment assert was failing two
 * runs in three on two cores for exactly this reason while passing on 24.
 *
 * `walkTo` therefore treats "within one measured step" as arrived, and specs
 * that need a tight position assert something the GEOMETRY guarantees — that
 * the walker threaded a 32px gap, say — rather than a number the input layer
 * cannot deliver.
 */
export const INPUT_STEP_PX = 32;

/** `HubWorldPlayer.WALK_SPEED` — what a burst's length converts to px. */
const WALK_SPEED_PX_PER_S = 160;

/**
 * How close counts as arrived.
 *
 * 20px, not 8: a burst cannot be shorter than the CDP `keyboard.up` round
 * trip, so on a loaded box the walker's smallest possible step is ~25px and a
 * tighter band is a target it steps over in both directions forever. Callers
 * assert on the 56px walk-up radius, and approach points sit 30px out — so
 * 30 + 20 still clears it.
 */
const ARRIVED_PX = 20;

/**
 * Where the walker is, or null while it does not exist yet — the leader's
 * sheet is a CDN fetch, so a scene's key flips before its player does.
 */
export function playerPos(page: Page): Promise<Point | null> {
    return page.evaluate(() => (window as unknown as TestApiWindow).__pmdTestApi.playerPos());
}

/**
 * …and the same, for a walk (or an assertion) that needs one to exist —
 * WAITING for it rather than reading once and giving up.
 *
 * `playerPos()` is null whenever the active scene has no walker on it, and
 * that is a state every scene passes through rather than an outcome: a
 * district's `onCreate` reads the map, awaits the leader's sheet off the CDN
 * and only then builds `this.player`, and Phaser flips `getCurrentScene()` at
 * the incoming scene's `init` — before any of that. A single read taken
 * inside that window says "no walker" about a walk that is about to work,
 * which is how `landing-round-trip` failed with `no walker to walk to the
 * mouth of the south road` on a runner and passed on every developer box.
 *
 * Bounded, and loud on the way out: if there is genuinely no walker coming,
 * this still names the scene, the clock and who owns the input.
 */
export async function requirePlayerPos(
    page: Page,
    label: string,
    timeout = 15_000,
): Promise<Point> {
    const deadline = Date.now() + timeout;
    for (;;) {
        const at = await playerPos(page);
        if (at) return at;
        if (Date.now() > deadline) {
            throw new Error(
                `no walker to walk to ${label} with after ${timeout}ms — ` +
                    `${await diagnostics(page)}`,
            );
        }
        // Re-read on the next rendered FRAME, not on a timer: a walker
        // appears when the scene's async `onCreate` gets far enough to build
        // it, and frames are what carry that forward. On a host in slow
        // motion a 100ms timer spins uselessly; a frame wait costs exactly
        // one frame however long the frame is.
        await nextFrame(page);
    }
}

/**
 * Where the walker came to REST — the public face of `walkerSettled`, for the
 * specs that drive their own bursts instead of going through `walkTo`.
 *
 * Null when there is no walker at all (a scene that has none, or one still
 * building its leader), which is exactly what `playerPos` answers and what
 * those call sites already handle.
 */
export async function walkerRested(page: Page): Promise<Point | null> {
    if (!(await playerPos(page))) return null;
    return walkerSettled(page, 'a resting walker');
}

/** One rendered frame of the real game loop — the suite's unit of "later". */
export async function nextFrame(page: Page): Promise<void> {
    await page.evaluate(() => new Promise<void>(resolve => requestAnimationFrame(() => resolve())));
}

/**
 * Wait for the walker to STOP, and say where it stopped.
 *
 * This replaced `waitForTimeout(50)` after a burst's `keyboard.up`. That sleep
 * was a guess at how long the body takes to come to rest, and it is the wrong
 * shape twice over: on a healthy box it is longer than the walker needs, and
 * in the slow motion a software renderer puts the clock into (`frameStats`'s
 * `simSecondsPerSecond: 0.19`) it is far too short — so the loop read a
 * position the walker was still moving away from, rated the burst off it, and
 * learned a speed that was never true.
 *
 * Two equal reads A FRAME APART is the predicate: `playerPos` rounds to whole
 * pixels, so a body still carrying velocity cannot produce them — but only if
 * a frame has actually been drawn between the two. Without the frame wait
 * this is a race the walker usually loses: a CDP round trip is a couple of
 * milliseconds and a frame on a software renderer measured 166ms here, so two
 * reads land inside one frame, agree because nothing has moved YET, and the
 * caller rates the burst off a position the walker is still travelling away
 * from.
 *
 * The bound is a runaway guard, not a budget — a walker that never settles
 * (a conveyor, a scripted push) returns its last reading rather than throwing,
 * because the caller's own no-progress bound is the honest place to give up.
 */
async function walkerSettled(page: Page, label: string, bound = 40): Promise<Point> {
    let last = await requirePlayerPos(page, label);
    for (let read = 0; read < bound; read++) {
        await nextFrame(page);
        const now = await requirePlayerPos(page, label);
        if (now.x === last.x && now.y === last.y) return now;
        last = now;
    }
    return last;
}

/** The active scene's key — a walk's own map, and what a leg is pinned to. */
function currentScene(page: Page): Promise<string | null> {
    return page.evaluate(() => (window as unknown as TestApiWindow).__pmdTestApi.currentScene());
}

/** Who owns the arrow keys — `__pmdTestApi.walkerInput()`. */
interface WalkerInput {
    inputLocked: boolean;
    cutsceneActive: boolean;
    dialogBusy: boolean;
    departing: boolean;
    uiOpen: boolean;
}

interface TestApiWindow {
    __pmdTestApi: {
        playerPos(): Point | null;
        currentScene(): string | null;
        frameStats(): Record<string, unknown> | null;
        walkerInput(): WalkerInput | null;
        districtStations(): {
            stations: { key: string; x: number; y: number }[];
            prompt: string | null;
            promptReady: boolean;
        } | null;
    };
}

/**
 * The state a stuck walk needs to name its own cause: the clock (slow motion
 * moves the walker without blocking it), and who owns the arrow keys (a
 * cutscene freezes it while looking identical to a wall).
 */
async function diagnostics(page: Page): Promise<string> {
    const [clock, input, scene] = await Promise.all([
        page.evaluate(() => (window as unknown as TestApiWindow).__pmdTestApi.frameStats()),
        page.evaluate(() => (window as unknown as TestApiWindow).__pmdTestApi.walkerInput()),
        page.evaluate(() => (window as unknown as TestApiWindow).__pmdTestApi.currentScene()),
    ]);
    return `scene ${scene} · clock ${JSON.stringify(clock)} · input ${JSON.stringify(input)}`;
}

/**
 * Wait until the arrow keys are the player's — no cutscene, no dialog, no
 * fade-out mid-departure.
 *
 * The pond's own unlock scene plays on ARRIVAL at the Landing now, and Act 1's
 * plays on hub entry; both own the input while they run, and a probe that
 * presses into one stands still for as long as the lines take. Specs should
 * ALSO spend the beats they do not want (`markStoryBeat`) — this is the guard
 * for the ones they cannot know about, and it is what the pit spec (#606) had
 * to learn the hard way.
 */
export async function waitForPlayerControl(page: Page, timeout = 60_000): Promise<void> {
    try {
        await page.waitForFunction(
            () => {
                const input = (window as unknown as TestApiWindow).__pmdTestApi.walkerInput();
                return !!input && !input.inputLocked && !input.cutsceneActive && !input.uiOpen;
            },
            undefined,
            { timeout },
        );
    } catch (cause) {
        throw new Error('the walker never got its input back (cutscene or dialog)', { cause });
    }
}

/**
 * Walk to a point, in closed-loop bursts, and return where it got to.
 *
 * Throws with the trail, the clock and the input owner the moment the walk
 * stops getting closer — never silently returns short, because "it returned
 * somewhere" is what turns a broken route into a 60s scene wait.
 */
export async function walkTo(
    page: Page,
    target: Point,
    label: string,
    tolerance = ARRIVED_PX,
): Promise<Point> {
    const trail: string[] = [];
    const start = await requirePlayerPos(page, label);
    /**
     * The map this leg is walking on.
     *
     * A leg that walks its target into an exit rect hands the next burst a
     * DIFFERENT map, at that map's arrival spawn, and every number the loop
     * is steering on becomes nonsense: measured here, a leg aiming at
     * (524,620) overshot into the square's south road and went on pressing
     * toward (524,620) on the Landing, from (252,12). Nothing downstream can
     * tell that apart from a blocked route — and the old helper could not
     * even get that far, because `playerPos()` is null while the new scene
     * stages and it called that "no walker". So the leg holds the scene it
     * started on and says so.
     */
    const onMap = await currentScene(page);
    /**
     * The closest this leg has ever been, and how many bursts have failed to
     * improve on it. This pair IS the bound — see the header.
     */
    let best = Math.hypot(target.x - start.x, target.y - start.y);
    let idle = 0;
    /** Measured px per commanded ms — starts at the walker's nominal speed. */
    let pxPerMs = WALK_SPEED_PX_PER_S / 1000;
    /**
     * …and how far the SHORTEST possible burst actually moved, measured on
     * this box rather than assumed (see `INPUT_STEP_PX`). A leg cannot land
     * closer to its target than this, so it is the floor under `tolerance`.
     */
    let stepPx = 0;

    const give = async (why: string, at: Point) => {
        throw new Error(
            `${why} walking to ${label} (${target.x},${target.y}); at (${at.x},${at.y}) — ` +
                `trail ${trail.slice(-12).join(' → ')} — ${await diagnostics(page)}`,
        );
    };

    for (let step = 0; step < BURST_CEILING; step++) {
        const at = await requirePlayerPos(page, label);
        trail.push(`(${at.x},${at.y})`);
        const here = await currentScene(page);
        if (here !== onMap) await give(`the walk left ${onMap} for ${here}`, at);
        const dx = target.x - at.x;
        const dy = target.y - at.y;
        const away = Math.hypot(dx, dy);
        // Arrived, or as close as one key press can put us — asking for
        // better than the input layer's own granularity is asking the walk to
        // oscillate until it gives up.
        if (away <= Math.max(tolerance, stepPx)) return at;

        // The bound. A burst that closed the gap resets it; one that did not
        // — a collider, a cutscene holding the keys, a target the input layer
        // cannot land on — spends it. Slow motion closes the gap by less each
        // burst but it does close it, so this never fires on a slow host.
        if (best - away > PROGRESS_EPSILON_PX) {
            best = away;
            idle = 0;
        } else if (++idle >= NO_PROGRESS_BURSTS) {
            await give(`no closer after ${idle} bursts (best ${Math.round(best)}px)`, at);
        }

        // Per-axis dead zone well under the radial tolerance: at 4px each axis
        // can still be inside its own dead zone while the diagonal is outside
        // `tolerance`, and then no key gets pressed and the walk "stalls" on
        // open ground.
        const keys: string[] = [];
        if (Math.abs(dx) > 3) keys.push(dx > 0 ? 'ArrowRight' : 'ArrowLeft');
        if (Math.abs(dy) > 3) keys.push(dy > 0 ? 'ArrowDown' : 'ArrowUp');

        // Aim the burst at the remaining distance — but at the rate the walker
        // MEASURABLY moves at, not at its nominal 160px/s. A burst is
        // `keyboard.down`, a wait, `keyboard.up`, and the key stays down across
        // the CDP round trip on that last call: on a loaded box that is another
        // ~200ms of walking, so a burst commanded for 30px travels 60 and the
        // walk oscillates across its own target instead of converging.
        // Dividing by what the last burst actually achieved folds the latency
        // in and the steps shrink as they should.
        //
        // …and cap it by DISTANCE (`MAX_BURST_PX`), not by a flat number of
        // milliseconds: the cap is there to keep the loop closed, and "two
        // tiles" is that, where "220ms" is two tiles on a healthy clock and
        // six pixels on a runner in slow motion.
        //
        // The distance it is aimed at is the NEAREST AXIS's, not the radial
        // one, and that is the whole difference between a walk that converges
        // and a walk that thrashes. Both keys are held for the whole burst,
        // so a burst aimed at a 320px diagonal walks the axis that only had
        // 10px left 300px past its target — measured on this box, a leg that
        // wanted (524,620) from (534,300) arrived at (440,392) in ONE burst
        // and wedged in the hedge row, and another oscillated 504↔542 across
        // its own x until it ran out of bursts. Committing only as far as the
        // first axis to be satisfied keeps every burst inside the geometry
        // the loop has actually looked at.
        const toFirstAxis = Math.min(
            Math.abs(dx) > 3 ? Math.abs(dx) : Infinity,
            Math.abs(dy) > 3 ? Math.abs(dy) : Infinity,
        );
        const burst = Math.min(
            MAX_BURST_MS,
            Math.max(MIN_BURST_MS, Math.min(toFirstAxis, MAX_BURST_PX) / pxPerMs),
        );
        const from = at;
        try {
            for (const key of keys) await page.keyboard.down(key);
            // The ONE duration in this file, and it is a COMMAND rather than
            // a wait: "hold this key for `burst` ms" is what a burst is, and
            // the length was computed above from the rate the walker was
            // measured moving at. Nothing is being waited ON here — the
            // reading that follows is `walkerSettled`.
            await page.waitForTimeout(burst);
        } finally {
            // A leg that throws must not leave a key held into the next one.
            for (const key of keys) await page.keyboard.up(key);
        }
        // …and let the body come to rest before reading it. A fixed pause
        // here measured the machine; `walkerSettled` measures the walker.
        const afterBurst = await currentScene(page);
        if (afterBurst !== onMap) await give(`the walk left ${onMap} for ${afterBurst}`, from);
        const to = await walkerSettled(page, label);
        // Per AXIS (chebyshev), not radial: the walker's body takes a
        // velocity on each axis, so a diagonal burst covers `moved` on BOTH
        // of them and its hypotenuse is √2 times what either key achieved.
        // Rating the walker off the hypotenuse tells the next burst it is
        // 40% faster than it is, which is the other half of the overshoot.
        const moved = Math.max(Math.abs(to.x - from.x), Math.abs(to.y - from.y));
        // Only learn from a burst that actually moved: a burst spent against a
        // collider would teach the walk that it is infinitely slow.
        if (moved > 4) pxPerMs = moved / burst;
        // The floor is learned only from bursts commanded AT the floor: those
        // are the ones whose distance is all latency, which is the quantity
        // `tolerance` cannot go under. A burst cut short by a collider is not
        // evidence about latency, and letting it in here would teach the walk
        // that it can place the player within 2px of anything.
        if (burst <= MIN_BURST_MS + 5 && moved > 1) {
            stepPx = stepPx ? Math.min(stepPx, moved) : moved;
        }
    }
    await give('never arrived', await requirePlayerPos(page, label));
    throw new Error('unreachable'); // `give` always throws; this is for TS
}

/**
 * Bursts `leanInto` commands before it believes a walker at rest, and the
 * most it will command at all.
 *
 * `MIN_BURSTS` had to be learned (`kecleon-brothers`' first CI-profile run):
 * a burst issued in the frame a dialog finishes closing can land before the
 * scene is taking presses, and a walker that has not set off yet is
 * indistinguishable from one already against the wall. So "came to rest" is
 * only believed after the walker has been commanded far enough to have
 * crossed a stall alcove several times over.
 */
const LEAN_MIN_BURSTS = 4;
const LEAN_MAX_BURSTS = 12;

/**
 * Lean on a wall until the walker stops moving, and return where it parked.
 *
 * Deliberately NOT `walkTo`: this leg has no target point, it has a direction
 * and a collider, and `walkTo` calls a leg that stops moving "stalled" —
 * which is precisely the success condition here. An overlong hold cannot
 * overshoot a wall, so the bound is generous and the early exit is only an
 * optimisation.
 *
 * Two keys make a FUNNEL: Arcade separates the axes, so a diagonal lean
 * slides along whichever wall it meets and keeps going on the other axis —
 * which is how a walker gets into an opening narrower than one key press can
 * aim at (`stall-alcove.ts`).
 */
export async function leanInto(
    page: Page,
    keys: string | readonly string[],
    label: string,
): Promise<Point> {
    const held = typeof keys === 'string' ? [keys] : keys;
    const from = await requirePlayerPos(page, label);
    const trail: string[] = [];
    let at = from;
    for (let burst = 0; burst < LEAN_MAX_BURSTS; burst++) {
        try {
            for (const key of held) await page.keyboard.down(key);
            // The hold is a COMMAND — 220ms of walking — not a wait on state.
            await page.waitForTimeout(220);
        } finally {
            for (const key of held) await page.keyboard.up(key);
        }
        // Read the walker at REST rather than a fixed pause after the key
        // went up: in slow motion that reads a walker still moving.
        const next = (await walkerRested(page)) ?? (await requirePlayerPos(page, label));
        trail.push(`(${next.x},${next.y})`);
        const moved = Math.hypot(next.x - at.x, next.y - at.y);
        at = next;
        if (burst + 1 >= LEAN_MIN_BURSTS && moved < 1) return at;
    }
    if (Math.hypot(at.x - from.x, at.y - from.y) < 1) {
        throw new Error(
            `${label}: holding ${held.join('+')} moved the walker nowhere at all — ` +
                `trail ${trail.join(' → ')} — ${await diagnostics(page)}`,
        );
    }
    return at;
}

/** A leg of a route: a point a collider fixture says is standable, and its name. */
export interface Leg {
    point: Point;
    label: string;
    /** Looser for a staging waypoint nothing is asserted about. */
    tolerance?: number;
}

/**
 * Walk a route of confirmed waypoints, asserting each is reached before the
 * next leg starts. Returns where the last leg ended.
 *
 * Legs rather than one call per target so a failure names the leg: "around the
 * plinth" reads very differently from "the end of the pier", and the bend in
 * the beach path exists precisely because the straight line is blocked.
 */
export async function walkRoute(page: Page, legs: readonly Leg[]): Promise<Point> {
    let at = await requirePlayerPos(page, legs[0]?.label ?? 'nowhere');
    for (const leg of legs) {
        at = await walkTo(page, leg.point, leg.label, leg.tolerance ?? ARRIVED_PX);
    }
    return at;
}

/**
 * Hold a direction until the scene changes — the walked-INTO-it road handoff.
 *
 * `maybeDepart` wants input INTENT plus a moving body, so the key has to stay
 * down across the transition; what it must NOT do is stay down for 60s while
 * nothing happens. Bounded, and it reports the clock and the last position on
 * the way out.
 *
 * One key walks one line, so the exit has to lie on that line from ANYWHERE
 * the leg before could have stopped: `walkTo` calls a leg arrived within
 * `ARRIVED_PX`, or within one measured step when that is more
 * (`INPUT_STEP_PX`, ~32px on a loaded box). The café's first spec
 * (5106df59) aimed a leg at the Diner's aisle, one 16px row, and then held
 * ArrowRight at its door. It failed 1 run in 2: the leg "arrived" at
 * (216,104), 32px above the aisle's (216,136), and the walker slid
 * along row 6 into the east wall at (360,104) for the full timeout. That walk
 * was removed in 811a0ada. So aim this at a road or a gap wider than that
 * band, or square up against walls first (`leanInto`). Never a one-tile
 * doorway reached by `walkTo` alone.
 */
export async function walkIntoExit(
    page: Page,
    key: string,
    sceneKey: string,
    timeout = 30_000,
): Promise<void> {
    try {
        await page.keyboard.down(key);
        await page.waitForFunction(
            expected =>
                (window as unknown as TestApiWindow).__pmdTestApi.currentScene() === expected,
            sceneKey,
            { timeout },
        );
    } catch {
        const at = await playerPos(page).catch(() => null);
        throw new Error(
            `holding ${key} never reached ${sceneKey}; last at ` +
                `(${at?.x},${at?.y}) — ${await diagnostics(page)}`,
        );
    } finally {
        await page.keyboard.up(key);
    }
}
