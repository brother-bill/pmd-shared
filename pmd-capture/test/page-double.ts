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
        walkPxPerMs: 0.16,
        keyDownLatencyMs: 0,
        keyUpLatencyMs: 0,
        // Dispatch latency within the server command, distinct from client
        // round trips. A nonzero value can still impose a minimum real step.
        serverKeyUpLatencyMs: 0,
        corridor: false,
        // Axis-separated swept rectangle collision: sprite x is body centre,
        // sprite y is body top. Empty obstacles preserve the free-space model.
        bodySize: 16,
        obstacles: [] as { x: number; y: number; width: number; height: number }[],
        burstError: false,
        changeScene: false,
        dropTurns: false,
        // A press whose round outlives the landed window: its turn shows up
        // only after that window has timed out.
        lateTurns: false,
        lateTurn: false,
        // The game's own account of its turn loop (`turnDiagnostics`).
        stage: null as { label: string; ms: number } | null,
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
        hubStations: () => (state.scene === 'HubWorldScene' ? { promptReady: state.prompt } : null),
        openDistrictStation: async (station: string) => {
            state.events.push(`station:${station}`);
            return true;
        },
        pinNextRunSeed: (seed: number) => state.events.push(`seed:${seed}`),
        enterDungeon: (id: string) => {
            state.events.push(`launch:${id}`);
            state.active = state.launched;
            state.scene = 'DungeonScene';
            return state.launched;
        },
        playerPromptReady: () => state.prompt,
        playerPromptOpen: () => state.prompt,
        turnDiagnostics: () =>
            state.stage ? { engine: { stage: { ...state.stage } } } : null,
        dungeonState: () => ({
            dungeonActive: state.active,
            phase: state.phase,
            turnNumber: state.turn,
            player: { position: state.tile },
        }),
    };
    const moveHeld = (ms: number) => {
        if (state.blocked || !state.position) return;
        const position = state.position;
        const half = state.bodySize / 2;
        for (const key of state.held) {
            if (!['ArrowRight', 'ArrowLeft', 'ArrowDown', 'ArrowUp'].includes(key)) continue;
            const horizontal = key === 'ArrowRight' || key === 'ArrowLeft';
            const forward = key === 'ArrowRight' || key === 'ArrowDown';
            let next = (horizontal ? position.x : position.y) +
                (forward ? 1 : -1) * ms * state.walkPxPerMs;
            for (const wall of state.obstacles) {
                if (horizontal) {
                    if (position.y >= wall.y + wall.height ||
                        position.y + state.bodySize <= wall.y) continue;
                    if (forward && position.x + half <= wall.x) {
                        next = Math.min(next, wall.x - half);
                    } else if (!forward && position.x - half >= wall.x + wall.width) {
                        next = Math.max(next, wall.x + wall.width + half);
                    }
                } else {
                    if (position.x - half >= wall.x + wall.width ||
                        position.x + half <= wall.x) continue;
                    if (forward && position.y + state.bodySize <= wall.y) {
                        next = Math.min(next, wall.y - state.bodySize);
                    } else if (!forward && position.y >= wall.y + wall.height) {
                        next = Math.max(next, wall.y + wall.height);
                    }
                }
            }
            if (horizontal) position.x = next;
            else {
                // Road boundary: below y408 only the clear x520..528 lane
                // permits vertical motion. Horizontal steering stays free.
                position.y = key === 'ArrowDown' && state.corridor &&
                    (position.x < 520 || position.x > 528)
                    ? Math.min(next, 408) : next;
            }
        }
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
            if (!result) {
                if (state.lateTurn) {
                    state.lateTurn = false;
                    state.turn++;
                }
                throw new Error('controlled predicate timeout');
            }
            // Playwright resolves with a handle on the truthy value.
            return { jsonValue: async () => result };
        },
        waitForTimeout: async (ms: number) => {
            state.waits.push(ms);
            if (state.burstError) throw new Error('controlled burst failure');
            if (state.changeScene) {
                state.scene = 'DistrictSouthScene';
                state.position = null;
            }
            moveHeld(ms);
        },
        keyboard: {
            down: async (key: string) => {
                // Earlier keys remain held during the next CDP down round trip.
                moveHeld(state.keyDownLatencyMs);
                state.held.add(key);
                state.events.push(`down:${key}`);
            },
            up: async (key: string) => {
                // The held keys keep moving until the release reaches the game.
                moveHeld(state.keyUpLatencyMs);
                state.held.delete(key);
                state.events.push(`up:${key}`);
            },
            press: async (key: string, options?: { delay?: number }) => {
                state.events.push(`press:${key}`);
                if (options?.delay !== undefined) {
                    // One keyboardPress command: no client round trip between
                    // the chord's downs, delay and reverse-order releases.
                    const keys = key.split('+');
                    for (const token of keys) state.held.add(token);
                    state.waits.push(options.delay);
                    if (state.burstError) throw new Error('controlled burst failure');
                    if (state.changeScene) {
                        state.scene = 'DistrictSouthScene';
                        state.position = null;
                    }
                    moveHeld(options.delay);
                    for (const token of [...keys].reverse()) {
                        moveHeld(state.serverKeyUpLatencyMs);
                        state.held.delete(token);
                    }
                }
                if (state.active && state.lateTurns) {
                    state.lateTurn = true;
                } else if (state.active && !state.dropTurns) {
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
