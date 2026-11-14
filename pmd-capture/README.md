# PMD capture

`@singularity/pmd-capture` validates capture recipe data. Its root entry point
exports only the Zod schemas, inferred readonly types and `parseCaptureRecipe`;
it does not load browser automation or Playwright. Compiled CommonJS and
TypeScript declarations live in `dist/`.

```ts
import { parseCaptureRecipe } from '@singularity/pmd-capture';
import { bootToHub, enterDungeon, runShotActions } from '@singularity/pmd-capture/automation';

const recipe = parseCaptureRecipe(JSON.parse(recipeText));
// Create a Playwright browser context using recipe.baseUrl as baseURL and
// recipe.viewport as viewport. Helpers deliberately navigate to relative URLs.
await bootToHub(page);
await enterDungeon(page, 'tiny-woods', { seed: 1337 });
```

The automation entry point preserves every exported helper signature from
pmd-online's `e2e/helpers/{app-url,boot,walk,dungeon-turn}.ts`, extracted from
`origin/main` at `4e0bb2d282aac76e3c56bc9474db430df27ecc6d`. It imports only
Playwright **types**, and uses engine predicates rather than Playwright Test
assertions. So `playwright` is an **optional peer** (and a devDependency, for
this package's own typecheck), never a dependency: a consumer that calls the
automation helpers declares its own `playwright` (mediabot does), and one that
only parses recipes installs none on this library's account (audit LIB-38;
`test/manifest.spec.ts` fails a hard dependency or a value import). pmd-online's
`e2e/helpers/{app-url,walk,dungeon-turn}.ts` re-export these helpers;
its `boot.ts` still keeps its own `openGateMap`. It requires the game's
existing `window.__pmdTestApi` hook, without importing any app, Phaser or Angular.
`appUrl` preserves the original query merging behavior, including `title=0`
by default. The caller owns the context's baseURL.

## Recipe data

```json
{
  "name": "dungeon-basics",
  "baseUrl": "http://localhost:4201",
  "viewport": { "width": 1280, "height": 720 },
  "shots": [{
    "id": "tileset-reveal",
    "setup": { "seed": 1337, "dungeon": "MagmaCavern2", "floor": 3 },
    "actions": [{ "walk": [[4, 0], [0, 6]] }],
    "capture": { "kind": "video", "seconds": 8 }
  }]
}
```

Every setup requires a finite integer seed and exactly one of:

- `hub: true`, optionally with `ghosts`.
- `dungeon: string` and `floor: positive integer`.
- `cutscene: "bidoof-boss"`.

Ghosts match `stageWorldPeer` data: required `peerId`, `name`, `species`, `x`,
`y`, `dir`, `location`, and optional `pt` (three lowercase hex digits). Positions
are world pixels. Directions are the game's eight names (`down`, `down-right`,
etc.); locations are `hub`, `plot`, `north`, `south`, `club`, `restaurant`.
These describe staged peers, not connected clients.

Actions are strict objects with exactly one operation:

| Operation | Payload | Meaning |
| --- | --- | --- |
| `walk` | `{point: {x,y}, label, tolerance?}` | Closed-loop outdoor movement |
| `walk` | `[[dx,dy], ...]` | Relative cardinal dungeon movement; `[4,0]` spends four settled turns |
| `route` | `[{point, label, tolerance?}, ...]` | Outdoor waypoints, checked in order |
| `exit` | `{key, sceneKey}` | Hold an arrow through a scene transition, then wait for outdoor control |
| `wait` | `{seconds}` | Intentional hold |
| `press` | `{key, times?}` | Discrete keypresses, default count 1 |

Dungeon movement rejects blocked or displaced steps. Walking in the wrong mode
fails. Keypresses accept single letters/digits, arrows, space and named navigation
keys; they do not accept modifier chords. Unknown fields are errors, so recipes
cannot carry arbitrary page-evaluation bodies, JavaScript or shell commands.
Errors name paths such as `shots[0].actions[1].walk.point.x`.

Behaviour (decided): viewport dimensions are integers from 1 through 8192;
recipes have 1–100 shots, at most 1000 actions per shot and 50 ghosts per setup.
Each walk has at most 1000 total tile steps, each route at most 1000 waypoints,
and each press at most 1000 repetitions. Holds and video takes are bounded to
600 seconds. IDs are 1–100 letters/digits/hyphens/underscores, start with a
letter/digit, exclude reserved filesystem names, and are unique ignoring case
for Windows hosts. Exported `CAPTURE_LIMITS` records the numeric limits.

## Consumer timing contract

The consumer performs setup before recording. Dungeon setup must call
`pinNextRunSeed` before the game's `enterDungeon`; the exported `enterDungeon`
helper does this when given a seed. Do not pass the seed through a preliminary
`startRun`, which the real launch overwrites. Floor selection, cutscene staging,
ghost staging, recorder lifecycle and artifact paths belong to the consumer.

For video, start the take immediately before calling `runShotActions(page, shot)`.
Actions happen inside the requested duration, and any remainder becomes an
intentional hold. An action sequence exceeding that duration throws with its
shot ID and action index; the consumer must discard that take. Actions finish
and release their keys before the error propagates, so no timed-out background
input leaks into the next shot. The schema rejects holds whose total alone
already exceeds the take; actual execution checks movement/input time as well.
This is a recording duration contract, not a frame-rate guarantee.

For `capture: {kind: "still"}`, call `runShotActions` and take the screenshot
after it resolves. Still duration is omitted or zero. Video duration is required
and positive. Actions default to an empty array.

## Checks

From this directory run `pnpm run lint`, `pnpm run typecheck`, `pnpm run test`
and `pnpm run build`. Tests use Node's unit runner and controlled page doubles;
one plain Node subprocess resolves both compiled package exports while refusing
all Playwright runtime imports. No browser suite is run here. Real-game recipe
verification is a separate deliverable.
