import type { TestApiWindow } from './test-api';
import type { Page } from 'playwright';

/**
 * Spending a TURN in a dungeon, for probes that drive the leader by keypress.
 *
 * `walk.ts` is the overworld's closed-loop walk — pixels, bursts and a wall
 * clock. A dungeon floor is turn-based, so none of that applies: a press
 * either buys a turn or it does not, and the only honest bound is turns
 * taken. `ally-tactics` grew this first (it is a unit spec now), and
 * `secondary-terrain` and `dungeon-run` need the same thing; this is the one
 * copy.
 */

// NOTE: page.evaluate callbacks serialize into the browser — reference the
// hook via window inside each callback, never via Node-scope helpers.

export interface Tile {
    x: number;
    y: number;
}

/**
 * Presses allowed per turn. A tap that lands mid-round is dropped BY DESIGN
 * (turn-pacing-probe's header) — so a step the floor has already agreed to
 * is retried rather than failed, and callers stay bounded by turns taken.
 */
const PRESS_ATTEMPTS = 6;

/**
 * ONE budget for reaching the player prompt, for the whole call.
 *
 * It used to be per attempt, and six attempts of 15s plus six landing waits
 * of 3s meant a single `takeTurn` could legitimately spend 108 SECONDS —
 * against a suite whose entire per-test budget is 90 (`playwright.config.ts`).
 * A spec that walked ten tiles was carrying an eighteen-minute worst case
 * nobody had ever priced, and the timeout it actually died on was the test's,
 * which named the spec rather than the turn.
 *
 * The budget is not a stopwatch on the GAME, which is the thing this repo's
 * rule is about (`apps/pmd-online/CLAUDE.md`: no e2e spec asserts wall-clock).
 * Nothing here is asserted; these are the bounds on a retry loop, and what
 * the caller counts is what the engine counts — `turnNumber`.
 */
const PROMPT_TIMEOUT = 15_000;

/**
 * …and how long a press gets to move the turn counter before it is re-pressed.
 * Short on purpose: a press that was going to land has landed by the time the
 * round resolves, and one that was dropped is cheaper to repeat than to wait
 * on.
 */
const LANDED_TIMEOUT = 3_000;

/**
 * Re-checking the prompt between attempts is nearly free once it has been
 * reached once — the phase flips back within a round — so later attempts get
 * a short check rather than a share of the opening budget.
 */
const REPROMPT_TIMEOUT = 5_000;

/**
 * How long the turn loop may sit at one stage, short of the player's own
 * prompt, before the prompt wait stops waiting and reports instead.
 *
 * A build with `__pmdTestApi.turnDiagnostics()` says where its round loop
 * is (`engine.stage`) and how long it has been there. Every stage a round
 * passes through is bounded by animation awaits of 2s or a few Phaser-timed
 * flashes, so ten seconds at one stage is a loop that has stopped, not a
 * slow one. Giving up then, rather than at the end of the opening budget,
 * is what puts the report inside the test's own 90s: a stall that began
 * mid-test used to run the test out first, and the dump was lost with the
 * page (tutorial-skip, 2026-10-17).
 */
const STALL_MS = 10_000;

/**
 * Everything a stalled prompt wait can say about why, read in ONE evaluate:
 * the game's own account (`turnDiagnostics`, absent on older builds), the
 * store's phase and turn, and what is open on the page over the canvas.
 */
async function stalledTurnReport(page: Page) {
    return page.evaluate(() => {
        const api = (window as unknown as TestApiWindow).__pmdTestApi;
        const s = api.dungeonState();
        const label = (el: Element) =>
            [el.getAttribute('role'), el.getAttribute('aria-label'), el.textContent.trim().slice(0, 80)]
                .filter(Boolean)
                .join(' | ');
        const doc = typeof document === 'undefined' ? null : document;
        const focused = doc?.activeElement ?? null;
        return {
            active: s.dungeonActive,
            phase: s.phase,
            turnNumber: s.turnNumber,
            promptReady: api.playerPromptReady(),
            promptOpen: api.playerPromptOpen?.() ?? null,
            game: (() => {
                try {
                    return api.turnDiagnostics?.() ?? null;
                } catch (error) {
                    return { unreadable: String(error) };
                }
            })(),
            overlays: doc ? Array.from(doc.querySelectorAll('.cdk-overlay-pane'), label) : [],
            storyBox: !!doc?.querySelector('app-story-text-dialog'),
            focused: focused ? label(focused) || focused.tagName : null,
        };
    });
}

function turnNumber(page: Page): Promise<number> {
    return page.evaluate(
        () => (window as unknown as TestApiWindow).__pmdTestApi.dungeonState().turnNumber,
    );
}

/** Where the leader is standing, in tiles. */
export async function leaderTile(page: Page): Promise<Tile> {
    return page.evaluate(() => {
        const p = (window as unknown as TestApiWindow).__pmdTestApi.dungeonState().player;
        if (!p) throw new Error('the dungeon has no leader');
        return { x: p.position.x, y: p.position.y };
    });
}

/**
 * Spend ONE turn on `act`, and say whether it landed.
 *
 * Two things are going on, and neither is a stopwatch.
 *
 * The phase wait is not politeness: the engine only takes input in `player`
 * (`DungeonTurnStore.isPlayerTurn`). And even then a tap that arrives while
 * the round is still resolving is dropped — that is the documented input
 * behaviour, not a bug (turn-pacing-probe's header), so an action the floor
 * has already agreed to is REPRESSED rather than failed. The per-attempt
 * bound is a retry budget; what the caller counts is turns taken.
 */
export async function takeTurn(page: Page, act: () => Promise<void>): Promise<boolean> {
    const state = await page.evaluate(() => {
        const s = (window as unknown as TestApiWindow).__pmdTestApi.dungeonState();
        return { turn: s.turnNumber, active: s.dungeonActive };
    });
    // Asked BEFORE the prompt wait, not after it times out. A caller walking
    // a fixed number of steps — `confusion` took twenty — keeps calling this
    // after the leader has been finished off by something wild, and paying
    // the re-prompt budget for each of the remaining steps put a 90-second
    // test over its budget on a run that had ended at step four.
    if (!state.active) return false;
    const before = state.turn;
    for (let attempt = 0; attempt < PRESS_ATTEMPTS; attempt++) {
        // The first attempt may be waiting for the floor to finish opening;
        // every later one is waiting for a round to resolve, which is orders
        // of magnitude less. Spending the opening budget six times is what
        // made this call's worst case longer than the test that contains it.
        //
        // The prompt is the leader's OPEN prompt, not the phase: `phase`
        // reads 'player' for the whole of the leader's own action, so a
        // re-press used to go in while that action was still resolving.
        // A hook without `playerPromptOpen` (an older build) keeps the
        // phase alone.
        //
        // And a retry first asks whether the LAST press landed after all. A
        // round that outlives LANDED_TIMEOUT (a fight's animations on a
        // loaded box) still spends its turn, and pressing again then spent a
        // second turn nobody asked for (tutorial-skip, 2026-10-17: the extra
        // turn walked the leader into the stairs room, the coach's Journal
        // tip took the prompt, and the spec waited on a floor that never
        // came).
        const prompted = await page
            .waitForFunction(
                ({ t, retry, stallMs }: { t: number; retry: boolean; stallMs: number }) => {
                    const api = (window as unknown as TestApiWindow).__pmdTestApi;
                    const s = api.dungeonState();
                    if (retry && s.turnNumber > t) return 'prompt';
                    if (s.phase === 'player' && (api.playerPromptOpen?.() ?? true)) return 'prompt';
                    // A diagnostics read that throws must never fail the wait.
                    let stage: { label: string; ms: number } | undefined;
                    try {
                        stage = api.turnDiagnostics?.()?.engine?.stage;
                    } catch {
                        stage = undefined;
                    }
                    return stage && stage.label !== 'player-prompt' && stage.ms > stallMs ? 'stalled' : false;
                },
                { t: before, retry: attempt > 0, stallMs: STALL_MS },
                { timeout: attempt === 0 ? PROMPT_TIMEOUT : REPROMPT_TIMEOUT },
            )
            .then(async handle => (await handle.jsonValue()) === 'prompt')
            .catch(() => false);
        if (!prompted) {
            // The prompt not coming back means one of two very different
            // things, and the caller can only handle them apart if this says
            // which. A run that ENDED under the last press — a wild Wingull
            // finishing the leader mid-walk — is an ordinary outcome that
            // `secondary-terrain`'s walk absorbs, so it answers
            // false. A live floor that stopped taking actions is the bug this
            // helper exists to surface, so it throws and names itself.
            const report = await stalledTurnReport(page);
            if (!report.active) return false;
            throw new Error(
                'the floor is live but never returned to the player prompt — ' +
                    'the engine is not taking actions\n' +
                    JSON.stringify(report, null, 1),
            );
        }
        if (attempt > 0 && (await turnNumber(page)) > before) return true;
        await act();
        const landed = await page
            .waitForFunction(
                (t: number) =>
                    (window as unknown as TestApiWindow).__pmdTestApi.dungeonState().turnNumber > t,
                before,
                { timeout: LANDED_TIMEOUT },
            )
            .then(() => true)
            .catch(() => false);
        if (landed) return true;
    }
    return false;
}
