import { z } from 'zod';

/** Resource limits shared by recipe authors and consumers. */
export const CAPTURE_LIMITS = {
    viewport: 8192,
    shots: 100,
    actions: 1000,
    steps: 1000,
    presses: 1000,
    seconds: 600,
    ghosts: 50,
} as const;

const text = z.string().trim().min(1).max(200);
const finite = z.number().finite();
const seed = finite.int();
const seconds = finite.min(0).max(CAPTURE_LIMITS.seconds);
const point = z.strictObject({ x: finite, y: finite }).readonly();
const waypoint = z
    .strictObject({
        point,
        label: text,
        tolerance: finite.positive().optional(),
    })
    .readonly();
const arrowKey = z.enum(['ArrowUp', 'ArrowDown', 'ArrowLeft', 'ArrowRight']);
// Discrete input only: no modifier chords or executable input payloads.
const key = z
    .string()
    .regex(
        /^(?:ArrowUp|ArrowDown|ArrowLeft|ArrowRight|Enter|Escape|Tab|Space|Backspace|Delete|Home|End|PageUp|PageDown|[a-zA-Z0-9]| )$/,
        'use a single letter, digit, arrow, or named navigation key',
    );

/** World peers are staged data, never additional network clients. */
export const CaptureGhostSchema = z
    .strictObject({
        peerId: text,
        name: text,
        species: text,
        x: finite,
        y: finite,
        dir: z.enum([
            'down',
            'down-right',
            'right',
            'up-right',
            'up',
            'up-left',
            'left',
            'down-left',
        ]),
        // Dungeon presence uses tiles, not the world pixels this contract carries.
        location: z.enum(['hub', 'plot', 'north', 'south', 'club', 'restaurant']),
        pt: z
            .string()
            .regex(/^[0-9a-f]{3}$/, 'party tag must be three lowercase hex digits')
            .optional(),
    })
    .readonly();

export const CaptureSetupSchema = z.union([
    z
        .strictObject({
            seed,
            hub: z.literal(true),
            ghosts: z.array(CaptureGhostSchema).max(CAPTURE_LIMITS.ghosts).readonly().optional(),
        })
        .readonly(),
    z.strictObject({ seed, dungeon: text, floor: finite.int().positive() }).readonly(),
    z.strictObject({ seed, cutscene: z.literal('bidoof-boss') }).readonly(),
]);

/** Each delta expands to abs(dx) + abs(dy) settled, cardinal tile turns. */
const delta = z
    .tuple([
        finite.int().min(-CAPTURE_LIMITS.steps).max(CAPTURE_LIMITS.steps),
        finite.int().min(-CAPTURE_LIMITS.steps).max(CAPTURE_LIMITS.steps),
    ])
    .refine(([dx, dy]) => (dx === 0) !== (dy === 0), {
        message: 'dungeon step must be nonzero and cardinal: exactly one of dx and dy is zero',
    })
    .readonly();
const dungeonWalk = z
    .array(delta)
    .min(1)
    .max(CAPTURE_LIMITS.steps)
    .refine(
        steps =>
            steps.reduce((sum, [dx, dy]) => sum + Math.abs(dx) + Math.abs(dy), 0) <=
            CAPTURE_LIMITS.steps,
        { message: `dungeon walk must total at most ${CAPTURE_LIMITS.steps} tile steps` },
    )
    .readonly();

export const CaptureActionSchema = z.union([
    z.strictObject({ walk: z.union([waypoint, dungeonWalk]) }).readonly(),
    z
        .strictObject({ route: z.array(waypoint).min(1).max(CAPTURE_LIMITS.steps).readonly() })
        .readonly(),
    z
        .strictObject({ exit: z.strictObject({ key: arrowKey, sceneKey: text }).readonly() })
        .readonly(),
    z.strictObject({ wait: z.strictObject({ seconds }).readonly() }).readonly(),
    z
        .strictObject({
            press: z
                .strictObject({
                    key,
                    times: finite.int().min(1).max(CAPTURE_LIMITS.presses).default(1),
                })
                .readonly(),
        })
        .readonly(),
]);

export const CaptureSchema = z.union([
    z.strictObject({ kind: z.literal('video'), seconds: seconds.positive() }).readonly(),
    z.strictObject({ kind: z.literal('still'), seconds: z.literal(0).optional() }).readonly(),
]);

const shotId = z
    .string()
    .min(1)
    .max(100)
    .regex(
        /^[a-zA-Z0-9][a-zA-Z0-9_-]*$/,
        'use only letters, digits, hyphens and underscores, starting with a letter or digit',
    )
    .refine(
        id => !/^(?:con|prn|aux|nul|com[0-9]|lpt[0-9])$/i.test(id),
        'shot ID must not be a reserved filesystem name',
    );

export const CaptureShotSchema = z
    .strictObject({
        id: shotId,
        setup: CaptureSetupSchema,
        // Travel and staging happen before the take and have no take-time budget.
        prepare: z.array(CaptureActionSchema).max(CAPTURE_LIMITS.actions).readonly().optional(),
        actions: z.array(CaptureActionSchema).max(CAPTURE_LIMITS.actions).default([]).readonly(),
        capture: CaptureSchema,
    })
    .superRefine((shot, ctx) => {
        // Reject a provably impossible take without opening a browser. Actual walk
        // and keypress timings are checked by runShotActions while executing.
        if (shot.capture.kind === 'video') {
            const holds = shot.actions.reduce(
                (sum, action) => sum + ('wait' in action ? action.wait.seconds : 0),
                0,
            );
            if (holds > shot.capture.seconds)
                ctx.addIssue({
                    code: 'custom',
                    path: ['actions'],
                    message: `intentional holds total ${holds}s, exceeding the ${shot.capture.seconds}s video take`,
                });
        }
    })
    .readonly();

export const CaptureRecipeSchema = z
    .strictObject({
        name: text,
        baseUrl: z.url({ protocol: /^https?$/ }),
        viewport: z
            .strictObject({
                width: finite.int().positive().max(CAPTURE_LIMITS.viewport),
                height: finite.int().positive().max(CAPTURE_LIMITS.viewport),
            })
            .readonly(),
        shots: z.array(CaptureShotSchema).min(1).max(CAPTURE_LIMITS.shots).readonly(),
    })
    .superRefine((recipe, ctx) => {
        const ids = new Set<string>();
        recipe.shots.forEach((shot, index) => {
            // Case-insensitive so recipes also work on Windows capture hosts.
            const id = shot.id.toLowerCase();
            if (ids.has(id))
                ctx.addIssue({
                    code: 'custom',
                    path: ['shots', index, 'id'],
                    message: `duplicate shot ID "${shot.id}"`,
                });
            ids.add(id);
        });
    })
    .readonly();

export type CaptureGhost = z.infer<typeof CaptureGhostSchema>;
export type CaptureSetup = z.infer<typeof CaptureSetupSchema>;
export type CaptureAction = z.infer<typeof CaptureActionSchema>;
export type Capture = z.infer<typeof CaptureSchema>;
export type CaptureShot = z.infer<typeof CaptureShotSchema>;
export type CaptureRecipe = z.infer<typeof CaptureRecipeSchema>;

/** Include union branch details so errors name the malformed action payload. */
function issueMessages(
    issues: readonly z.core.$ZodIssue[],
    prefix: readonly PropertyKey[] = [],
): string[] {
    return issues.flatMap(issue => {
        const path = [...prefix, ...issue.path];
        if (issue.code === 'invalid_union') {
            return issue.errors.flatMap(branch => issueMessages(branch, path));
        }
        const label = path
            .map((part, index) =>
                typeof part === 'number' ? `[${part}]` : `${index ? '.' : ''}${String(part)}`,
            )
            .join('');
        return [`${label || 'recipe'}: ${issue.message}`];
    });
}

export class CaptureRecipeError extends Error {
    constructor(readonly validationError: z.ZodError) {
        super(
            `Invalid capture recipe:\n${[...new Set(issueMessages(validationError.issues))].join(
                '\n',
            )}`,
            { cause: validationError },
        );
        this.name = 'CaptureRecipeError';
    }
}

/** Parse untrusted JSON data. No coercion and no unknown executable fields. */
export function parseCaptureRecipe(value: unknown): CaptureRecipe {
    const result = CaptureRecipeSchema.safeParse(value);
    if (!result.success) throw new CaptureRecipeError(result.error);
    return result.data;
}
