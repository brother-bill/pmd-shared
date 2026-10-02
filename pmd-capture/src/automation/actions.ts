import type { Page } from 'playwright';
import type { CaptureAction, CaptureShot } from '../recipe';
import { leaderTile, takeTurn } from './dungeon-turn';
import { walkIntoExit, walkRoute, walkTo, waitForPlayerControl } from './walk';
import type { TestApiWindow } from './test-api';

async function requireMode(page: Page, dungeon: boolean): Promise<void> {
    const state = await page.evaluate(() => {
        const api = (window as unknown as TestApiWindow).__pmdTestApi;
        return { scene: api.currentScene(), active: api.dungeonState().dungeonActive };
    });
    if (
        dungeon
            ? !state.active || state.scene !== 'DungeonScene'
            : state.active || state.scene === 'DungeonScene'
    ) {
        throw new Error(
            `${dungeon ? 'dungeon tile' : 'outdoor pixel'} walking is unavailable in scene ${
                state.scene
            }`,
        );
    }
    if (!dungeon) await waitForPlayerControl(page);
}

async function waitForDungeonPrompt(page: Page): Promise<void> {
    try {
        await page.waitForFunction(
            () => {
                const api = (window as unknown as TestApiWindow).__pmdTestApi;
                return (
                    api.currentScene() === 'DungeonScene' &&
                    api.dungeonState().dungeonActive &&
                    api.playerPromptReady()
                );
            },
            undefined,
            { timeout: 15_000 },
        );
    } catch (cause) {
        throw new Error('dungeon walk never reached a settled player prompt', { cause });
    }
}

/** Run one validated data action. Callers never supply browser-evaluation code. */
export async function runCaptureAction(page: Page, action: CaptureAction): Promise<void> {
    if ('walk' in action) {
        if ('point' in action.walk) {
            await requireMode(page, false);
            await walkTo(page, action.walk.point, action.walk.label, action.walk.tolerance);
        } else {
            await requireMode(page, true);
            for (const [dx, dy] of action.walk) {
                const key =
                    dx > 0 ? 'ArrowRight' : dx < 0 ? 'ArrowLeft' : dy > 0 ? 'ArrowDown' : 'ArrowUp';
                for (let step = 0; step < Math.abs(dx) + Math.abs(dy); step++) {
                    await requireMode(page, true);
                    await waitForDungeonPrompt(page);
                    const before = await leaderTile(page);
                    const landed = await takeTurn(page, () => page.keyboard.press(key));
                    if (!landed) throw new Error(`dungeon walk ${key} did not spend a turn`);
                    // The turn counter can advance before animations/round resolution.
                    await waitForDungeonPrompt(page);
                    const after = await leaderTile(page);
                    if (
                        after.x !== before.x + Math.sign(dx) ||
                        after.y !== before.y + Math.sign(dy)
                    ) {
                        throw new Error(
                            `dungeon walk ${key} was blocked or displaced: (${before.x},${before.y}) → (${after.x},${after.y})`,
                        );
                    }
                }
            }
        }
    } else if ('route' in action) {
        await requireMode(page, false);
        await walkRoute(page, action.route);
    } else if ('exit' in action) {
        await requireMode(page, false);
        await walkIntoExit(page, action.exit.key, action.exit.sceneKey);
        await waitForPlayerControl(page);
    } else if ('wait' in action) {
        await page.waitForTimeout(action.wait.seconds * 1000);
    } else {
        for (let n = 0; n < action.press.times; n++) await page.keyboard.press(action.press.key);
    }
}

/**
 * Call after setup, immediately when the video take starts. For stills, take
 * the screenshot AFTER this resolves. A video fills its remaining time with
 * an intentional hold. An overrun fails the take; the recorder must discard
 * it. Await actions (and their key-release finally blocks), never race them
 * against a timer that leaves input running in the background.
 */
export async function runShotActions(page: Page, shot: CaptureShot): Promise<void> {
    const started = performance.now();
    const budget = shot.capture.kind === 'video' ? shot.capture.seconds * 1000 : undefined;
    const checkBudget = (path: string) => {
        if (budget !== undefined && performance.now() - started > budget) {
            throw new Error(
                `shot "${shot.id}" ${path}: action sequence exceeded the requested ${
                    budget / 1000
                }s video take`,
            );
        }
    };
    for (let index = 0; index < shot.actions.length; index++) {
        const path = `actions[${index}]`;
        checkBudget(path);
        try {
            await runCaptureAction(page, shot.actions[index]);
        } catch (cause) {
            throw new Error(
                `shot "${shot.id}" ${path}: ${
                    cause instanceof Error ? cause.message : String(cause)
                }`,
                { cause },
            );
        }
        checkBudget(path);
    }
    if (budget !== undefined) {
        checkBudget('actions');
        const remaining = budget - (performance.now() - started);
        if (remaining > 0) await page.waitForTimeout(remaining);
    }
}
