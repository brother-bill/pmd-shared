import type { Page } from 'playwright';

/** Executes serialized callbacks against a controlled hook, with no browser. */
export function pageDouble() {
    const state = {
        scene: 'HubWorldScene',
        position: { x: 0, y: 0 } as { x: number; y: number } | null,
        active: false,
        phase: 'player',
        turn: 0,
        tile: { x: 0, y: 0 },
        prompt: true,
        input: { inputLocked: false, cutsceneActive: false, uiOpen: false },
        bubbleCount: 0 as number | null,
        launched: true,
        mapVisible: false,
        blocked: false,
        burstError: false,
        changeScene: false,
        dropTurns: false,
        waits: [] as number[],
        events: [] as string[],
        held: new Set<string>(),
        predicates: [] as { result: unknown; timeout: number | undefined }[],
    };
    const api = {
        currentScene: () => state.scene,
        playerPos: () => state.position,
        walkerInput: () => state.input,
        frameStats: () => ({ fps: 60 }),
        completeQuiz: (nature: string, species: string) =>
            state.events.push(`quiz:${nature}:${species}`),
        markStoryBeat: (name: string) => state.events.push(`beat:${name}`),
        chatBubbleCount: () => state.bubbleCount,
        pinNextRunSeed: (seed: number) => state.events.push(`seed:${seed}`),
        enterDungeon: (id: string) => {
            state.events.push(`launch:${id}`);
            state.active = state.launched;
            state.scene = 'DungeonScene';
            return state.launched;
        },
        playerPromptReady: () => state.prompt,
        dungeonState: () => ({
            dungeonActive: state.active,
            phase: state.phase,
            turnNumber: state.turn,
            player: { position: state.tile },
        }),
    };
    const page = {
        goto: async (url: string) => {
            state.events.push(`goto:${url}`);
        },
        waitForSelector: async (selector: string) => {
            state.events.push(`selector:${selector}`);
        },
        evaluate: async <R, A>(fn: (arg: A | undefined) => R, arg?: A) => fn(arg),
        waitForFunction: async <R, A>(
            fn: (arg: A | undefined) => R,
            arg?: A,
            options?: { timeout?: number },
        ) => {
            const result = fn(arg);
            state.predicates.push({ result, timeout: options?.timeout });
            if (!result) throw new Error('controlled predicate timeout');
        },
        waitForTimeout: async (ms: number) => {
            state.waits.push(ms);
            if (state.burstError) throw new Error('controlled burst failure');
            if (state.changeScene) {
                state.scene = 'DistrictSouthScene';
                state.position = null;
            }
            if (!state.blocked && state.position) {
                for (const key of state.held) {
                    if (key === 'ArrowRight') state.position.x += ms * 0.16;
                    if (key === 'ArrowLeft') state.position.x -= ms * 0.16;
                    if (key === 'ArrowDown') state.position.y += ms * 0.16;
                    if (key === 'ArrowUp') state.position.y -= ms * 0.16;
                }
            }
        },
        keyboard: {
            down: async (key: string) => {
                state.held.add(key);
                state.events.push(`down:${key}`);
            },
            up: async (key: string) => {
                state.held.delete(key);
                state.events.push(`up:${key}`);
            },
            press: async (key: string) => {
                state.events.push(`press:${key}`);
                if (state.active && !state.dropTurns) {
                    state.turn++;
                    if (!state.blocked) {
                        if (key === 'ArrowRight') state.tile.x++;
                        if (key === 'ArrowLeft') state.tile.x--;
                        if (key === 'ArrowDown') state.tile.y++;
                        if (key === 'ArrowUp') state.tile.y--;
                    }
                }
            },
        },
        locator: () => ({
            isVisible: async () => state.mapVisible,
            waitFor: async () => {
                state.mapVisible = true;
            },
        }),
    };
    // Readbacks return snapshots like Playwright serialization, not shared refs.
    const playerPos = api.playerPos;
    api.playerPos = () => {
        const p = playerPos();
        return p && { ...p };
    };
    return { page: page as unknown as Page, state, api };
}
