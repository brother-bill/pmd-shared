import { z } from 'zod';
import { canonicalHash, canonicalJson, utf8 } from './canonical-json';

/**
 * The scene pack (pmd-online doc 90 §1, §7; ticket PS-0): a player's own
 * story as one versioned JSON file. A pack holds acts, an act holds scenes,
 * and a scene holds tagged blocks: lines, stage directions, branches,
 * choices, jumps and an end. The game plays it (doc 90 §2), a party receives
 * it (§9), a file carries it (§7), and a later server may store it (§10).
 * All of them read it through this file, so none can disagree with another
 * about what a pack is.
 *
 * What this file decides is SHAPE: every object is strict (an unknown field
 * is refused with its path, `__proto__` included), every limit in
 * `SCENE_PACK_LIMITS` holds, inline text carries no control character, no
 * bidirectional override and no placeholder but the three, and the version
 * is one this reader knows. What a pack MEANS (a species in the catalog, a
 * key in en.json, a `goto` that lands on a scene, ids unique where they name
 * something) is the game's validator, beside its registries (doc 90 §7,
 * steps 5 and 6; PS-4).
 *
 * Browser-safe: no Node API. The reader is `JSON.parse` and nothing else.
 */

/** What a pack says it is, so other JSON is told apart from a broken pack. */
export const SCENE_PACK_FORMAT = 'pmd-online-scene-pack';

/**
 * The pack's shape. A pack with a lower version is moved up by
 * `migrateScenePack`; a higher one is refused as `newer`.
 */
export const SCENE_PACK_VERSION = 1;

/**
 * What an exported `.pmdstory.json` file says it is (doc 90 §7): an
 * envelope around one pack. Its own `version` is the envelope's
 * (`SCENE_PACK_FILE_VERSION`), not the pack's, which the pack carries.
 */
export const SCENE_PACK_FILE_FORMAT = 'pmd-online-scene-pack-file';

/** The envelope's shape. Bumped only when the envelope itself changes. */
export const SCENE_PACK_FILE_VERSION = 1;

/**
 * Every bound a pack is held to (doc 90 §1.2, §6), in the contract so the
 * client, the party parser and a future server refuse the same things.
 * Text lengths are UTF-16 code units (`string.length`), which is what every
 * JavaScript reader of the pack measures alike.
 */
export const SCENE_PACK_LIMITS = {
    /** The pack's canonical JSON, in UTF-8 bytes (doc 90 §1.2). */
    packBytes: 256 * 1024,
    /**
     * A file or pasted text, in UTF-8 bytes, judged before it is parsed:
     * the pack's ceiling and room for the envelope around it.
     */
    fileBytes: 256 * 1024 + 1024,
    /** Blocks in a whole pack, nested ones counted. */
    blocks: 4000,
    /**
     * Blocks played in one sitting, so a `goto` loop ends. The player's
     * stepper enforces it (PS-5); nothing in a pack's shape can.
     */
    playedBlocks: 10_000,
    /** How deep blocks nest: a scene's own blocks are depth 1, a branch's or a reply's one deeper. */
    nesting: 8,
    /** How deep a condition nests (`all`, `not`), the outermost counted as 1. */
    conditionNesting: 8,
    /** Conditions inside one `all`. */
    allConditions: 16,
    /** Inline text in a line, a prompt or a picture's words. */
    lineChars: 400,
    /** Inline text in a title, a name or an option's label. */
    nameChars: 64,
    /** Options in a choice. */
    options: 16,
    /** Cast members in a pack. */
    cast: 24,
    /** Acts in a pack (at least one). */
    acts: 8,
    /** Scenes in an act (at least one). */
    scenesPerAct: 16,
    /** Image slots in a pack (doc 90 §6). */
    images: 24,
    /** Premises a pack asks before it starts (doc 90 §1.5). */
    premises: 16,
    /** Options a premise offers (at least two). */
    premiseOptions: 16,
    /** An id: a scene, act, cast member, choice, option, premise, flag or image slot. */
    idChars: 64,
    /** One of our i18n keys. */
    keyChars: 200,
    /** A BCP 47 language tag. */
    langChars: 35,
    /** A registry name: a track, sound, painting, prop, ring look, map or animation. */
    refChars: 160,
    /** An emote's glyph (an emoji with its joiners and selectors). */
    glyphChars: 16,
    /** A whole-tile step from an anchor, either way on each axis. */
    step: 32,
    /** A point on a painting, in the painting's own pixels, either way. */
    artPoint: 4096,
    /** A `{ pause }`, in milliseconds. */
    pauseMs: 15_000,
    /** A glide or a walk across a painting, in milliseconds. */
    glideMs: 60_000,
    /** How many times a shade hops. */
    hops: 8,
    /** A sprite's scale over a painting. */
    scale: 8,
    /** A picture's size after re-encoding (doc 90 §6: fit to 640×360). */
    imageWidth: 640,
    imageHeight: 360,
    /** An envelope's `exportedAt` stamp. */
    stampChars: 40,
    /**
     * How deep the parsed JSON may nest before the schema reads it, so a
     * hostile file cannot exhaust the stack. The deepest legal pack (blocks
     * and conditions both at their nesting limits, in an envelope) is about
     * 50 levels.
     */
    jsonDepth: 64,
} as const;

/** The three placeholders a line may hold, filled from the reader's save on display (doc 90 §1.3). */
export const SCENE_PACK_PLACEHOLDERS = ['{{player}}', '{{partner}}', '{{team}}'] as const;

/** The eight facings (pmd-online's `Direction8`), which no cast member may be named. */
export const SCENE_PACK_DIRECTIONS = ['down', 'down-right', 'right', 'up-right', 'up', 'up-left', 'left', 'down-left'] as const;

/**
 * Names a cast member may not take, because a direction reads them as
 * something else: the two leads, the narrator, every chain at once, and a
 * facing (a `{ face }` or a chain's `from` names a body or a direction).
 */
export const SCENE_PACK_RESERVED_CAST_IDS: readonly string[] = ['hero', 'partner', 'narrator', 'all', ...SCENE_PACK_DIRECTIONS];

/** How a scene's Keeper-style arrival sounds (pmd-online's `KeeperMood`). */
export const SCENE_PACK_ARRIVALS = ['loud', 'swift', 'solemn', 'calm', 'playful', 'unseen'] as const;

/** A scene's light (pmd-online's `StoryLight`). */
export const SCENE_PACK_LIGHTS = ['day', 'dawn', 'dusk', 'night', 'heat'] as const;

/** The block kinds (doc 90 §1.2), each block's `kind`. */
export const SCENE_PACK_BLOCK_KINDS = ['line', 'direction', 'branch', 'choice', 'goto', 'end'] as const;

/**
 * The direction kinds, each direction block's `do`: the 23 Keeper kinds
 * (pmd-online's `KEEPER_DIRECTION_KEYS`) and `set`, which raises a pack flag.
 */
export const SCENE_PACK_DIRECTION_KINDS = [
    'enter', 'leave', 'black', 'pause', 'prompt', 'prop', 'cameo', 'white', 'music', 'sfx',
    'walk', 'face', 'emote', 'pan', 'shake', 'flash', 'anim', 'rings', 'fire', 'chains',
    'silhouette', 'shade', 'ascend', 'set',
] as const;

// ── text ───────────────────────────────────────────────────────────────────

/** The bidirectional embeddings, overrides and isolates (U+202A–U+202E, U+2066–U+2069). */
const BIDI_RE = /[\u202A-\u202E\u2066-\u2069]/;
/** A surrogate half without its partner: not text, and no two encoders agree on it. */
const LONE_SURROGATE_RE = /[\uD800-\uDBFF](?![\uDC00-\uDFFF])|(?<![\uD800-\uDBFF])[\uDC00-\uDFFF]/;
const PLACEHOLDER_RE = /\{\{player\}\}|\{\{partner\}\}|\{\{team\}\}/g;

/** Whether text holds a C0 or C1 control character other than a newline. */
function hasControl(text: string): boolean {
    for (let i = 0; i < text.length; i++) {
        const code = text.charCodeAt(i);
        if ((code < 0x20 && code !== 0x0a) || (code >= 0x7f && code <= 0x9f)) return true;
    }
    return false;
}

/** What is wrong with a piece of inline text, or null. */
function textProblem(text: string): string | null {
    if (LONE_SURROGATE_RE.test(text)) return 'holds a lone surrogate (not well-formed text)';
    if (hasControl(text)) return 'holds a control character (only a newline is allowed)';
    if (BIDI_RE.test(text)) return 'holds a bidirectional override (U+202A–U+202E, U+2066–U+2069)';
    if (text.replace(PLACEHOLDER_RE, '').includes('{{')) {
        return `holds a placeholder other than ${SCENE_PACK_PLACEHOLDERS.join(', ')}`;
    }
    return null;
}

/** Inline text of at most `max` code units, held to `textProblem`. */
function safeText(max: number): z.ZodString {
    return z
        .string()
        .min(1)
        .max(max)
        .check(ctx => {
            const problem = textProblem(ctx.value);
            if (problem) ctx.issues.push({ code: 'custom', message: problem, input: ctx.value });
        });
}

/** An id a pack names something by. Never `__proto__` or anything else with a leading underscore. */
export const ScenePackIdSchema = z
    .string()
    .max(SCENE_PACK_LIMITS.idChars)
    .regex(/^[A-Za-z0-9][A-Za-z0-9_-]*$/, { error: 'expected an id: letters, digits, "_" and "-", not starting with "_" or "-"' });

/** A cast member's id: an id that is not reserved (`SCENE_PACK_RESERVED_CAST_IDS`). */
const CastIdSchema = ScenePackIdSchema.refine(id => !SCENE_PACK_RESERVED_CAST_IDS.includes(id), {
    error: `a cast id may not be one of ${SCENE_PACK_RESERVED_CAST_IDS.join(', ')}`,
});

/** One of our i18n keys, dotted (`story.act2.zapdos.first.1`). */
export const ScenePackKeySchema = z
    .string()
    .max(SCENE_PACK_LIMITS.keyChars)
    .regex(/^[A-Za-z0-9_-]+(?:\.[A-Za-z0-9_-]+)*$/, { error: 'expected an i18n key: dotted names of letters, digits, "_" and "-"' });

/**
 * A well-formed BCP 47 language tag (`en`, `es-419`, `ja`, `zh-Hant-TW`,
 * `x-klingon`), RFC 5646's grammar without the grandfathered tags. A regex
 * rather than `Intl.getCanonicalLocales`, whose acceptance varies by engine.
 */
export const ScenePackLangSchema = z
    .string()
    .max(SCENE_PACK_LIMITS.langChars)
    .regex(
        /^(?:(?:[A-Za-z]{2,3}(?:-[A-Za-z]{3}){0,3}|[A-Za-z]{4,8})(?:-[A-Za-z]{4})?(?:-(?:[A-Za-z]{2}|[0-9]{3}))?(?:-(?:[A-Za-z0-9]{5,8}|[0-9][A-Za-z0-9]{3}))*(?:-[0-9A-WY-Za-wy-z](?:-[A-Za-z0-9]{2,8})+)*(?:-[Xx](?:-[A-Za-z0-9]{1,8})+)?|[Xx](?:-[A-Za-z0-9]{1,8})+)$/,
        { error: 'expected a BCP 47 language tag' },
    );

/** A registry's name for a thing (a track path, a sound key, a painting, a prop, a map): the game checks it exists. */
const RefSchema = z
    .string()
    .max(SCENE_PACK_LIMITS.refChars)
    .regex(/^[A-Za-z0-9][A-Za-z0-9_.:/-]*$/, { error: 'expected a registry name: letters, digits and "_", ".", ":", "/", "-"' })
    .refine(ref => !ref.includes('..') && !ref.includes('//'), { error: 'a registry name may not hold ".." or "//"' });

/** A species as the game names it (`Pecharunt`, `Deoxys-Attack`, `Nidoran♀`): the game checks the catalog. */
const SpeciesSchema = safeText(SCENE_PACK_LIMITS.nameChars);

/** A sprite animation's name (`Nod`, `Hop`, `Pose`). */
const AnimNameSchema = z
    .string()
    .max(SCENE_PACK_LIMITS.idChars)
    .regex(/^[A-Za-z][A-Za-z0-9]*$/, { error: 'expected an animation name: letters and digits' });

/** A portrait's emotion (`Happy`, `Worried`, `Teary-Eyed`). */
const EmotionSchema = z
    .string()
    .max(SCENE_PACK_LIMITS.idChars)
    .regex(/^[A-Za-z][A-Za-z0-9-]*$/, { error: 'expected an emotion name: letters, digits and "-"' });

/**
 * Text in a pack (doc 90 §1.3): one of our keys, resolved in the reader's
 * language at play time, or the player's own words with a language tag
 * (the pack's `lang` when absent), never translated.
 */
function textOf(max: number) {
    return z.union([
        z.strictObject({ key: ScenePackKeySchema }),
        z.strictObject({ text: safeText(max), lang: ScenePackLangSchema.optional() }),
    ]);
}

/** A line's text: a key, or up to `lineChars` of the player's own. */
export const ScenePackLineTextSchema = textOf(SCENE_PACK_LIMITS.lineChars);
/** A title's, a name's or a label's: a key, or up to `nameChars`. */
export const ScenePackNameTextSchema = textOf(SCENE_PACK_LIMITS.nameChars);

export type ScenePackText = z.infer<typeof ScenePackLineTextSchema>;

// ── places ─────────────────────────────────────────────────────────────────

const StepSchema = z.strictObject({
    x: z.number().int().min(-SCENE_PACK_LIMITS.step).max(SCENE_PACK_LIMITS.step),
    y: z.number().int().min(-SCENE_PACK_LIMITS.step).max(SCENE_PACK_LIMITS.step),
});

/**
 * Where a body stands (doc 90 §1.4): an anchor the stage publishes
 * (`center`, `left`, `keeper`, a map's named point) and a step from it in
 * whole tiles. Never a world pixel.
 */
export const ScenePackPlaceSchema = z.strictObject({
    at: ScenePackIdSchema,
    step: StepSchema.optional(),
});

/**
 * A point on a painting, in the painting's own pixels (pmd-online's
 * `BackdropPoint`): where a cameo, a silhouette or a prop sits on the art,
 * which the stage frame holds to the art (`clampToFrame`). Not a world
 * position: a painting is the same picture wherever it is shown.
 */
export const ScenePackArtPointSchema = z.strictObject({
    x: z.number().int().min(-SCENE_PACK_LIMITS.artPoint).max(SCENE_PACK_LIMITS.artPoint),
    y: z.number().int().min(-SCENE_PACK_LIMITS.artPoint).max(SCENE_PACK_LIMITS.artPoint),
});

const ScaleSchema = z.number().positive().max(SCENE_PACK_LIMITS.scale);
const GlideMsSchema = z.number().int().min(0).max(SCENE_PACK_LIMITS.glideMs);

/** A body a direction moves: `hero`, `partner`, or a cast member by id. */
const ActorSchema = ScenePackIdSchema;

// ── conditions ─────────────────────────────────────────────────────────────

/**
 * What a branch or a `skipWhen` asks (doc 90 §1.5). Every one is the pack's
 * own, held for one sitting: a pack reads nothing of the real save.
 */
export type ScenePackCondition =
    | { flag: string }
    | { choice: string; is: string }
    | { premise: string; is: string }
    | { seen: string }
    | { all: ScenePackCondition[] }
    | { not: ScenePackCondition };

export const ScenePackConditionSchema: z.ZodType<ScenePackCondition> = z.lazy(() =>
    z.union([
        z.strictObject({ flag: ScenePackIdSchema }),
        z.strictObject({ choice: ScenePackIdSchema, is: ScenePackIdSchema }),
        z.strictObject({ premise: ScenePackIdSchema, is: ScenePackIdSchema }),
        z.strictObject({ seen: ScenePackIdSchema }),
        z.strictObject({ all: z.array(ScenePackConditionSchema).min(1).max(SCENE_PACK_LIMITS.allConditions) }),
        z.strictObject({ not: ScenePackConditionSchema }),
    ]),
);

// ── blocks ─────────────────────────────────────────────────────────────────

/**
 * Who says a line: a lead, the narrator, a cast member (`cast:<id>`), or a
 * voice with no face (`{ voice }`, a name and no portrait).
 */
export const ScenePackSpeakerSchema = z.union([
    z.enum(['hero', 'partner', 'narrator']),
    z
        .string()
        .max(SCENE_PACK_LIMITS.idChars + 5)
        .regex(/^cast:[A-Za-z0-9][A-Za-z0-9_-]*$/, { error: 'expected hero, partner, narrator, cast:<id> or { voice }' }),
    z.strictObject({ voice: ScenePackNameTextSchema }),
]);

export type ScenePackSpeaker = z.infer<typeof ScenePackSpeakerSchema>;

const LineBlockSchema = z.strictObject({
    kind: z.literal('line'),
    who: ScenePackSpeakerSchema,
    say: ScenePackLineTextSchema,
    emotion: EmotionSchema.optional(),
    /** Thought, not said: nobody on stage hears it. */
    thought: z.literal(true).optional(),
    /** Said by someone with no body on stage. */
    offstage: z.literal(true).optional(),
});

/** A painting in the black: one of ours, or a player's picture by slot. */
const PaintingSchema = z.union([
    z.strictObject({ backdrop: RefSchema }),
    z.strictObject({ image: ScenePackIdSchema }),
]);

/** A direction block: `kind: 'direction'` and its `do`, one shape per kind. */
function direction<D extends (typeof SCENE_PACK_DIRECTION_KINDS)[number], S extends z.core.$ZodLooseShape>(kind: D, shape: S) {
    return z.strictObject({ kind: z.literal('direction'), do: z.literal(kind), ...shape });
}

/**
 * The stage directions (doc 90 §1.2): Keeper's 23 kinds with positions as
 * anchors or painting points, plus `set`. Tagged by `do` rather than read
 * by which key is present, as Keeper's hand-written beats are.
 */
const DirectionBlockSchema = z.discriminatedUnion('do', [
    /** A cast member steps onto the stage at its place. */
    direction('enter', { who: CastIdSchema }),
    /** A body leaves the stage. */
    direction('leave', { who: ActorSchema }),
    /** Cut to black (`on`) or back; a black may hold a painting, or the blank memory stage. */
    direction('black', { on: z.boolean(), painting: PaintingSchema.optional(), memory: z.literal(true).optional() }),
    /** A silence with no box. */
    direction('pause', { ms: z.number().int().min(0).max(SCENE_PACK_LIMITS.pauseMs) }),
    /** A one-option prompt the reader answers; nothing is recorded. */
    direction('prompt', { say: ScenePackLineTextSchema, answer: ScenePackNameTextSchema }),
    /** A staged object, on a painting point or by a body, until the block ends. */
    direction('prop', {
        prop: RefSchema,
        at: z.union([ActorSchema, ScenePackArtPointSchema]).optional(),
        angle: z.number().min(-360).max(360).optional(),
    }),
    /** A species' sprite pinned over the painting, gliding to `to` over `ms`. */
    direction('cameo', {
        species: SpeciesSchema,
        at: ScenePackArtPointSchema,
        to: ScenePackArtPointSchema.optional(),
        ms: GlideMsSchema.optional(),
        scale: ScaleSchema.optional(),
    }),
    /** Fade to white (`on`) or back. */
    direction('white', { on: z.boolean() }),
    /** Crossfade to a track, or fade the music out (`null`). */
    direction('music', { track: RefSchema.nullable() }),
    /** One sound. */
    direction('sfx', { sound: RefSchema }),
    /** A body walks to a place. */
    direction('walk', { who: ActorSchema, to: ScenePackPlaceSchema }),
    /** A body turns to a facing, or toward another body. */
    direction('face', { who: ActorSchema, to: ScenePackIdSchema }),
    /** A glyph pops over a body ('!', '?', '…', '♪'). */
    direction('emote', { who: ActorSchema, glyph: safeText(SCENE_PACK_LIMITS.glyphChars) }),
    /** The camera eases onto a body. */
    direction('pan', { who: ActorSchema }),
    /** The camera rumbles. */
    direction('shake', { strength: z.enum(['light', 'heavy']) }),
    /** The screen flashes white once or twice (never more: WCAG 2.3.1). */
    direction('flash', { times: z.union([z.literal(1), z.literal(2)]) }),
    /** A body plays one animation once, or `fallback` when its sprite lacks it. */
    direction('anim', { who: ActorSchema, name: AnimNameSchema, fallback: AnimNameSchema.optional() }),
    /** A legendary's ring effect on a body (`sea`, `magma`, `storm`). */
    direction('rings', { look: RefSchema, on: ActorSchema.optional() }),
    /** A fire lit at a place, or let die down. */
    direction('fire', { state: z.enum(['lit', 'out']), at: ScenePackPlaceSchema.optional() }),
    /** Chains of light bound to a body, or eased; `all` moves every chain. */
    direction('chains', {
        who: z.union([ActorSchema, z.literal('all')]),
        state: z.enum(['slack', 'taut', 'loosened', 'release']).optional(),
        from: ScenePackIdSchema.optional(),
        joint: z.enum(['hands', 'neck']).optional(),
        reach: z.literal(false).optional(),
    }),
    /** A remembered shape on the blank memory stage. */
    direction('silhouette', {
        id: ScenePackIdSchema,
        shape: z.enum(['hero', 'partner']),
        at: ScenePackArtPointSchema,
        scale: ScaleSchema.optional(),
        facing: z.enum(SCENE_PACK_DIRECTIONS).optional(),
        light: z.enum(['lamp', 'moon']).optional(),
    }),
    /** A silhouette hops, walks to a point, or fades away. */
    direction('shade', {
        id: ScenePackIdSchema,
        hop: z.number().int().min(1).max(SCENE_PACK_LIMITS.hops).optional(),
        to: ScenePackArtPointSchema.optional(),
        ms: GlideMsSchema.optional(),
        out: z.literal(true).optional(),
    }),
    /** The hero goes up into the sky as a light. */
    direction('ascend', { who: z.literal('hero') }),
    /** Raise a pack flag for the rest of the sitting. */
    direction('set', { flag: ScenePackIdSchema }),
]);

export type ScenePackDirection = z.infer<typeof DirectionBlockSchema>;

/** A choice's option: its label and what is said when it is picked. */
export interface ScenePackOption {
    id: string;
    label: ScenePackText;
    replies: ScenePackBlock[];
}

/** One block (doc 90 §1.2), tagged by `kind`. */
export type ScenePackBlock =
    | z.infer<typeof LineBlockSchema>
    | ScenePackDirection
    | { kind: 'branch'; when: ScenePackCondition; then: ScenePackBlock[]; otherwise?: ScenePackBlock[] }
    | {
          kind: 'choice';
          id: string;
          prompt: ScenePackText;
          asker?: ScenePackSpeaker;
          options: ScenePackOption[];
          skipWhen?: ScenePackCondition;
          local?: true;
      }
    | { kind: 'goto'; act: string; scene: string }
    | { kind: 'end' };

export const ScenePackBlockSchema: z.ZodType<ScenePackBlock> = z.lazy(() =>
    z.discriminatedUnion('kind', [
        LineBlockSchema,
        DirectionBlockSchema,
        z.strictObject({
            kind: z.literal('branch'),
            when: ScenePackConditionSchema,
            then: z.array(ScenePackBlockSchema),
            otherwise: z.array(ScenePackBlockSchema).optional(),
        }),
        z.strictObject({
            kind: z.literal('choice'),
            id: ScenePackIdSchema,
            prompt: ScenePackLineTextSchema,
            asker: ScenePackSpeakerSchema.optional(),
            options: z
                .array(
                    z.strictObject({
                        id: ScenePackIdSchema,
                        label: ScenePackNameTextSchema,
                        replies: z.array(ScenePackBlockSchema),
                    }),
                )
                .min(1)
                .max(SCENE_PACK_LIMITS.options),
            skipWhen: ScenePackConditionSchema.optional(),
            /** Asked on each client alone, never put to a party vote. */
            local: z.literal(true).optional(),
        }),
        z.strictObject({ kind: z.literal('goto'), act: ScenePackIdSchema, scene: ScenePackIdSchema }),
        z.strictObject({ kind: z.literal('end') }),
    ]),
);

// ── the pack ───────────────────────────────────────────────────────────────

/**
 * Where a scene is played (doc 90 §1.4): the blank stage, one of our
 * paintings, a player's picture by slot, or a map the map preview can
 * stand up (solo only, §9; the game plays it from PS-6).
 */
export const ScenePackStageSchema = z.union([
    z.strictObject({ blank: z.literal(true) }),
    z.strictObject({ backdrop: RefSchema }),
    z.strictObject({ image: ScenePackIdSchema }),
    z.strictObject({ map: RefSchema }),
]);

export const ScenePackSceneSchema = z.strictObject({
    id: ScenePackIdSchema,
    title: ScenePackNameTextSchema,
    stage: ScenePackStageSchema,
    light: z.enum(SCENE_PACK_LIGHTS).optional(),
    /** A track for the scene, or silence (`null`); absent leaves the music as it is. */
    music: RefSchema.nullable().optional(),
    /** How the scene arrives, as a Keeper's mood does. */
    arrival: z.enum(SCENE_PACK_ARRIVALS).optional(),
    /** A gray tint over the stage (Keeper's `wash`). */
    wash: z.literal('graypatch').optional(),
    blocks: z.array(ScenePackBlockSchema),
});

export const ScenePackActSchema = z.strictObject({
    id: ScenePackIdSchema,
    title: ScenePackNameTextSchema,
    scenes: z.array(ScenePackSceneSchema).min(1).max(SCENE_PACK_LIMITS.scenesPerAct),
});

export const ScenePackCastMemberSchema = z.strictObject({
    id: CastIdSchema,
    species: SpeciesSchema,
    /** A name other than the species' ('Nib'). */
    name: ScenePackNameTextSchema.optional(),
    shiny: z.literal(true).optional(),
    /** Where it stands when it is on stage. */
    place: ScenePackPlaceSchema.optional(),
    /** On stage from the scene's start. */
    present: z.literal(true).optional(),
    /** Staged as a shadow, never as itself. */
    silhouette: z.literal(true).optional(),
    /** A voice with no body on stage. */
    offstage: z.literal(true).optional(),
});

/**
 * A question the pack asks before it starts (doc 90 §1.5: "whose side did
 * you take at Mt. Blaze?"), with the answer it plays when nobody picks.
 */
export const ScenePackPremiseSchema = z.strictObject({
    id: ScenePackIdSchema,
    prompt: ScenePackLineTextSchema,
    options: z
        .array(z.strictObject({ id: ScenePackIdSchema, label: ScenePackNameTextSchema }))
        .min(2)
        .max(SCENE_PACK_LIMITS.premiseOptions),
    default: ScenePackIdSchema,
});

/**
 * A player's own picture (doc 90 §6), by slot: never the bytes. `hash` is
 * the SHA-256 of the re-encoded PNG on the maker's device, and `alt` is the
 * picture's words, shown wherever the picture is not.
 */
export const ScenePackImageSlotSchema = z.strictObject({
    id: ScenePackIdSchema,
    hash: z.string().regex(/^[0-9a-f]{64}$/, { error: 'expected a SHA-256 as 64 lowercase hex digits' }),
    alt: ScenePackLineTextSchema,
    width: z.number().int().min(1).max(SCENE_PACK_LIMITS.imageWidth),
    height: z.number().int().min(1).max(SCENE_PACK_LIMITS.imageHeight),
});

export const ScenePackSchema = z.strictObject({
    format: z.literal(SCENE_PACK_FORMAT),
    version: z.literal(SCENE_PACK_VERSION),
    /** Minted when the pack is made, kept across every edit. */
    id: z.uuid(),
    title: ScenePackNameTextSchema,
    /** The language of the pack's own text when a line does not say. */
    lang: ScenePackLangSchema,
    cast: z.array(ScenePackCastMemberSchema).max(SCENE_PACK_LIMITS.cast),
    premises: z.array(ScenePackPremiseSchema).max(SCENE_PACK_LIMITS.premises),
    images: z.array(ScenePackImageSlotSchema).max(SCENE_PACK_LIMITS.images),
    acts: z.array(ScenePackActSchema).min(1).max(SCENE_PACK_LIMITS.acts),
    start: z.strictObject({ act: ScenePackIdSchema, scene: ScenePackIdSchema }),
});

export type ScenePack = z.infer<typeof ScenePackSchema>;
export type ScenePackScene = z.infer<typeof ScenePackSceneSchema>;
export type ScenePackAct = z.infer<typeof ScenePackActSchema>;
export type ScenePackCastMember = z.infer<typeof ScenePackCastMemberSchema>;
export type ScenePackPremise = z.infer<typeof ScenePackPremiseSchema>;
export type ScenePackImageSlot = z.infer<typeof ScenePackImageSlotSchema>;

/**
 * The exported file (doc 90 §7): the pack in an envelope that says what the
 * file is, when it was written, and the pack's hash (`scenePackHash`), which
 * the reader checks. The pack inside is held to the schema separately, after
 * migration, so the envelope takes any object here.
 */
export const ScenePackFileSchema = z.strictObject({
    format: z.literal(SCENE_PACK_FILE_FORMAT),
    version: z.number().int().min(1),
    exportedAt: z.string().max(SCENE_PACK_LIMITS.stampChars),
    hash: z.string().regex(/^[0-9a-f]{64}$/, { error: 'expected a SHA-256 as 64 lowercase hex digits' }),
    pack: z.record(z.string(), z.unknown()),
});

export type ScenePackFile = z.infer<typeof ScenePackFileSchema>;

// ── hash ───────────────────────────────────────────────────────────────────

/**
 * A pack's identity for a party offer, a store key and an export's check:
 * the SHA-256 of its canonical JSON (`canonical-json.ts`), so the same pack
 * hashes the same on every client and server.
 */
export function scenePackHash(pack: ScenePack): Promise<string> {
    return canonicalHash(pack);
}

/** The pack's canonical JSON size in UTF-8 bytes, which `SCENE_PACK_LIMITS.packBytes` bounds. */
export function scenePackBytes(pack: unknown): number {
    return utf8(canonicalJson(pack)).length;
}

// ── migration ──────────────────────────────────────────────────────────────

/**
 * The steps from each version to the next, keyed by the version a step
 * reads: `[1]` takes a version 1 pack to version 2. Pure, data in and data
 * out, each with a committed fixture of the version before it read by
 * today's reader (doc 90 §7 step 3). Version 1 is the first, so there are
 * none yet. Partial, so a missing step types as undefined.
 */
const SCENE_PACK_MIGRATIONS: Readonly<Partial<Record<number, (pack: Record<string, unknown>) => Record<string, unknown>>>> = {};

/** A pack moved up to `SCENE_PACK_VERSION`, still unchecked, or why it cannot be. */
export type ScenePackMigration =
    | { readonly ok: true; readonly pack: Record<string, unknown>; readonly from: number }
    | { readonly ok: false; readonly reason: 'newer' | 'invalid'; readonly issue: string };

/**
 * Move a parsed pack of any version this reader knows up to
 * `SCENE_PACK_VERSION`, through the chain of steps. It does not validate:
 * the schema reads the result. A version above the reader's is `newer`; a
 * missing or broken one, or one no step leads from, is `invalid`.
 */
export function migrateScenePack(value: unknown): ScenePackMigration {
    if (!isRecord(value)) return { ok: false, reason: 'invalid', issue: `(pack): expected an object, got ${kindOf(value)}` };
    const version = value['version'];
    if (typeof version !== 'number' || !Number.isInteger(version) || version < 1) {
        return { ok: false, reason: 'invalid', issue: `version: expected a whole number from 1, got ${describeValue(version)}` };
    }
    if (version > SCENE_PACK_VERSION) {
        return {
            ok: false,
            reason: 'newer',
            issue: `version: ${version} was made by a newer version of the game (this one reads up to ${SCENE_PACK_VERSION})`,
        };
    }
    let pack = value;
    for (let from = version; from < SCENE_PACK_VERSION; from++) {
        const step = SCENE_PACK_MIGRATIONS[from];
        if (!step) return { ok: false, reason: 'invalid', issue: `version: no step moves a version ${from} pack forward` };
        pack = { ...step(pack), version: from + 1 };
    }
    return { ok: true, pack, from: version };
}

// ── reading ────────────────────────────────────────────────────────────────

/**
 * Why a pack was refused, each its own words for the player (doc 90 §7):
 *
 * - `tooLarge`: the file or the pack is over its byte ceiling;
 * - `notJson`: the text does not parse as JSON;
 * - `notAPack`: it parses, but is not a scene pack or a pack file;
 * - `newer`: made by a newer version of the game;
 * - `invalid`: the shape is wrong or a limit is broken, each issue with its path;
 * - `hashMismatch`: a file whose pack is not the one its hash names.
 */
export const SCENE_PACK_REFUSALS = ['tooLarge', 'notJson', 'notAPack', 'newer', 'invalid', 'hashMismatch'] as const;
export type ScenePackRefusal = (typeof SCENE_PACK_REFUSALS)[number];

/** A pack checked against the schema and the limits, or every issue, each led by its path. */
export type ScenePackCheck =
    | { readonly ok: true; readonly pack: ScenePack }
    | { readonly ok: false; readonly reason: 'tooLarge' | 'invalid'; readonly issues: string[] };

/** A pack read, at today's version, with its hash; or why not. Never half a pack. */
export type ScenePackRead =
    | {
          readonly ok: true;
          readonly pack: ScenePack;
          /** `scenePackHash(pack)`: of the pack as returned, at today's version. */
          readonly hash: string;
          /** A bare pack, or a pack file's envelope. */
          readonly source: 'pack' | 'file';
          /** The version it was written at; below `SCENE_PACK_VERSION` when it was migrated. */
          readonly writtenVersion: number;
          /** A file's `exportedAt`; absent for a bare pack. */
          readonly exportedAt?: string;
      }
    | { readonly ok: false; readonly reason: ScenePackRefusal; readonly issues: string[] };

/**
 * Check a parsed, current-version pack (the editor's own, or the reader's
 * after migration): the strict schema, then the limits no schema node sees
 * alone (blocks in the pack, block and condition nesting, canonical size).
 * Never throws, however deep or large the value.
 */
export function checkScenePack(value: unknown): ScenePackCheck {
    const depth = jsonDepthOver(value, SCENE_PACK_LIMITS.jsonDepth);
    if (depth) return { ok: false, reason: 'invalid', issues: [depth] };
    const parsed = ScenePackSchema.safeParse(value);
    if (!parsed.success) return { ok: false, reason: 'invalid', issues: parsed.error.issues.map(describe) };
    const pack = parsed.data;
    const issues = structureIssues(pack);
    if (issues.length > 0) return { ok: false, reason: 'invalid', issues };
    const bytes = scenePackBytes(pack);
    if (bytes > SCENE_PACK_LIMITS.packBytes) {
        return {
            ok: false,
            reason: 'tooLarge',
            issues: [`(pack): ${bytes} bytes of canonical JSON, over the ${SCENE_PACK_LIMITS.packBytes}-byte limit (SCENE_PACK_LIMITS.packBytes)`],
        };
    }
    return { ok: true, pack };
}

/**
 * The one reader (doc 90 §7) for a picked file, a pasted text or a party
 * offer: the text's size before anything, `JSON.parse` and nothing else,
 * then a bare pack or a pack file's envelope, the version (newer refused,
 * older migrated), the strict schema and its limits, and a file's hash.
 * Never throws. Issue paths are relative to what was handed over
 * (`pack.acts[0].scenes[2].blocks[5].say` in a file, `acts[0]…` in a pack).
 *
 * What the pack means (registries, references, our keys) is the game's to
 * check after this, before anything plays.
 */
export async function readScenePack(text: string): Promise<ScenePackRead> {
    // UTF-8 never takes fewer bytes than UTF-16 code units, so an over-long
    // string is refused before it is encoded.
    if (text.length > SCENE_PACK_LIMITS.fileBytes || utf8(text).length > SCENE_PACK_LIMITS.fileBytes) {
        return refuse('tooLarge', `(file): over the ${SCENE_PACK_LIMITS.fileBytes}-byte limit a pack file may be (SCENE_PACK_LIMITS.fileBytes)`);
    }
    let value: unknown;
    try {
        value = JSON.parse(text) as unknown;
    } catch (error) {
        return refuse('notJson', `(file): not JSON (${error instanceof Error ? error.message : String(error)})`);
    }
    const depth = jsonDepthOver(value, SCENE_PACK_LIMITS.jsonDepth);
    if (depth) return refuse('invalid', depth);
    if (!isRecord(value)) return refuse('notAPack', `(top level): expected a scene pack or a pack file (a JSON object), got ${kindOf(value)}`);
    return 'pack' in value ? readFile(value) : readPack(value, '', 'pack');
}

async function readFile(file: Record<string, unknown>): Promise<ScenePackRead> {
    if (file['format'] !== SCENE_PACK_FILE_FORMAT) {
        return refuse('notAPack', `format: expected "${SCENE_PACK_FILE_FORMAT}", got ${describeValue(file['format'])}`);
    }
    const version = file['version'];
    if (typeof version === 'number' && Number.isInteger(version) && version > SCENE_PACK_FILE_VERSION) {
        return refuse('newer', `version: ${version} is a pack file from a newer version of the game (this one reads up to ${SCENE_PACK_FILE_VERSION})`);
    }
    const envelope = ScenePackFileSchema.safeParse(file);
    if (!envelope.success) {
        // A newer or broken pack inside says more than its envelope does.
        const inner = isRecord(file['pack']) ? migrateScenePack(file['pack']) : null;
        if (inner && !inner.ok && inner.reason === 'newer') return refuse('newer', within('pack', inner.issue));
        return { ok: false, reason: 'invalid', issues: envelope.error.issues.map(describe) };
    }
    const read = await readPack(envelope.data.pack, 'pack', 'file', envelope.data.exportedAt);
    if (!read.ok) return read;
    // The hash names the pack as it was written, before any migration.
    const written = await canonicalHash(envelope.data.pack);
    if (written !== envelope.data.hash) {
        return refuse('hashMismatch', `hash: the file names ${envelope.data.hash}, but its pack hashes to ${written}`);
    }
    return read;
}

async function readPack(value: Record<string, unknown>, at: string, source: 'pack' | 'file', exportedAt?: string): Promise<ScenePackRead> {
    if (value['format'] !== SCENE_PACK_FORMAT) {
        return refuse('notAPack', `${prefix(at)}format: expected "${SCENE_PACK_FORMAT}", got ${describeValue(value['format'])}`);
    }
    const migrated = migrateScenePack(value);
    if (!migrated.ok) return refuse(migrated.reason, within(at, migrated.issue));
    const checked = checkScenePack(migrated.pack);
    if (!checked.ok) return { ok: false, reason: checked.reason, issues: checked.issues.map(issue => within(at, issue)) };
    return {
        ok: true,
        pack: checked.pack,
        hash: await scenePackHash(checked.pack),
        source,
        writtenVersion: migrated.from,
        ...(exportedAt !== undefined && { exportedAt }),
    };
}

/** The limits the schema cannot see one node at a time: total blocks and nesting. */
function structureIssues(pack: ScenePack): string[] {
    const issues: string[] = [];
    let blocks = 0;
    let tooDeep = false;
    const visit = (list: readonly ScenePackBlock[], path: string, depth: number): void => {
        list.forEach((block, i) => {
            const at = `${path}[${i}]`;
            blocks += 1;
            if (depth > SCENE_PACK_LIMITS.nesting && !tooDeep) {
                tooDeep = true;
                issues.push(`${at}: blocks nested ${depth} deep, over the limit of ${SCENE_PACK_LIMITS.nesting} (SCENE_PACK_LIMITS.nesting)`);
            }
            if (block.kind === 'branch') {
                conditionIssue(block.when, `${at}.when`, issues);
                visit(block.then, `${at}.then`, depth + 1);
                if (block.otherwise) visit(block.otherwise, `${at}.otherwise`, depth + 1);
            } else if (block.kind === 'choice') {
                if (block.skipWhen) conditionIssue(block.skipWhen, `${at}.skipWhen`, issues);
                block.options.forEach((option, o) => visit(option.replies, `${at}.options[${o}].replies`, depth + 1));
            }
        });
    };
    pack.acts.forEach((act, a) => act.scenes.forEach((scene, s) => visit(scene.blocks, `acts[${a}].scenes[${s}].blocks`, 1)));
    if (blocks > SCENE_PACK_LIMITS.blocks) {
        issues.unshift(`(pack): ${blocks} blocks, over the limit of ${SCENE_PACK_LIMITS.blocks} (SCENE_PACK_LIMITS.blocks)`);
    }
    return issues;
}

function conditionIssue(condition: ScenePackCondition, at: string, issues: string[]): void {
    const depth = conditionDepth(condition);
    if (depth > SCENE_PACK_LIMITS.conditionNesting) {
        issues.push(`${at}: a condition nested ${depth} deep, over the limit of ${SCENE_PACK_LIMITS.conditionNesting} (SCENE_PACK_LIMITS.conditionNesting)`);
    }
}

function conditionDepth(condition: ScenePackCondition): number {
    if ('all' in condition) return 1 + Math.max(0, ...condition.all.map(conditionDepth));
    if ('not' in condition) return 1 + conditionDepth(condition.not);
    return 1;
}

/**
 * Whether a parsed value nests deeper than `max` objects and arrays, walked
 * without recursion so the check itself cannot overflow the stack.
 */
function jsonDepthOver(value: unknown, max: number): string | null {
    const stack: [unknown, number][] = [[value, 1]];
    while (stack.length > 0) {
        const [node, depth] = stack.pop()!;
        if (typeof node !== 'object' || node === null) continue;
        if (depth > max) return `(top level): nested more than ${max} objects and arrays deep (SCENE_PACK_LIMITS.jsonDepth)`;
        for (const child of Array.isArray(node) ? node : Object.values(node)) stack.push([child, depth + 1]);
    }
    return null;
}

// ── issues ─────────────────────────────────────────────────────────────────

/**
 * One zod issue as `path: message`. A union names the branch that came
 * closest, so an unknown field inside a text or a condition is named, not
 * reported as "Invalid input" (`closestBranch`).
 */
function describe(issue: z.core.$ZodIssue): string {
    if (issue.code === 'invalid_union' && issue.errors.length > 0) {
        const closest = closestBranch(issue.errors);
        if (closest.length > 0) {
            return closest.map(inner => describe({ ...inner, path: [...issue.path, ...inner.path] })).join('; ');
        }
    }
    if (issue.code === 'unrecognized_keys') {
        return `${issuePath(issue.path) || '(top level)'}: unknown field${issue.keys.length > 1 ? 's' : ''} ${issue.keys.map(key => JSON.stringify(key)).join(', ')}`;
    }
    return `${issuePath(issue.path) || '(top level)'}: ${issue.message}`;
}

/**
 * The union branch a value came closest to: of the branches whose TYPE it
 * matched (no wrong-type or wrong-value issue on the value itself), the one
 * with the fewest issues; the fewest overall when it matched none.
 */
function closestBranch(branches: readonly (readonly z.core.$ZodIssue[])[]): readonly z.core.$ZodIssue[] {
    const mismatched = (branch: readonly z.core.$ZodIssue[]) =>
        branch.some(inner => inner.path.length === 0 && (inner.code === 'invalid_type' || inner.code === 'invalid_value' || inner.code === 'invalid_format'));
    const matched = branches.filter(branch => !mismatched(branch));
    const pool = matched.length > 0 ? matched : branches;
    return pool.reduce((best, branch) => (branch.length < best.length ? branch : best));
}

/** `['acts', 0, 'scenes']` as `acts[0].scenes`. */
function issuePath(path: readonly PropertyKey[]): string {
    let text = '';
    for (const segment of path) {
        if (typeof segment === 'number') text += `[${segment}]`;
        else text += text ? `.${String(segment)}` : String(segment);
    }
    return text;
}

function prefix(at: string): string {
    return at ? `${at}.` : '';
}

/** An issue about a pack, its path put under `at` (`pack` in a file); a `(pack)` or `(top level)` issue names `at` itself. */
function within(at: string, issue: string): string {
    if (!at) return issue;
    if (issue.startsWith('(')) return `${at}${issue.slice(issue.indexOf(')') + 1)}`;
    return `${at}.${issue}`;
}

function refuse(reason: ScenePackRefusal, issue: string): ScenePackRead {
    return { ok: false, reason, issues: [issue] };
}

function describeValue(value: unknown): string {
    if (value === undefined) return 'nothing';
    if (typeof value === 'string') return JSON.stringify(value.slice(0, 80));
    if (typeof value === 'number' || typeof value === 'boolean') return String(value);
    return kindOf(value);
}

function kindOf(value: unknown): string {
    if (value === null) return 'null';
    if (Array.isArray(value)) return 'an array';
    return `a ${typeof value}`;
}

function isRecord(value: unknown): value is Record<string, unknown> {
    return typeof value === 'object' && value !== null && !Array.isArray(value);
}
