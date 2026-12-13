import { z } from 'zod';
import { canonicalHash, canonicalJson, utf8 } from './canonical-json';

/**
 * The scene pack (pmd-online design doc 90 §1, §7; ticket PS-0): one
 * player-made story as data. A pack holds acts, an act holds scenes, and a
 * scene holds tagged blocks: a line, a stage direction, a branch on a
 * condition, a choice, a jump to another scene (`goto`) and an `end`.
 *
 * pmd-online's editor writes it, its player reads it, a party hands it to a
 * guest, and a future server (doc 90 §10) would store it. They all read it
 * through `readScenePack` here, so no two of them can disagree about what a
 * pack is or what it may hold.
 *
 * What this file checks, and what it leaves to the game:
 *
 * - **Shape** (here). Every object is strict, so an unknown field is refused
 *   by its path rather than dropped, and that includes `__proto__`: zod
 *   builds a fresh object, so nothing a pack carries reaches a prototype.
 *   Every limit in `SCENE_PACK_LIMITS` is enforced. Inline text is refused
 *   for control characters other than a newline, for the bidirectional
 *   overrides (U+202A to U+202E and U+2066 to U+2069) and for any `{{…}}`
 *   other than `{{player}}`, `{{partner}}` and `{{team}}`.
 * - **Meaning** (the game's, doc 90 §7 steps 5 and 6). That a species, a
 *   track, a backdrop, a prop, a sound or an animation exists in the game's
 *   registries, that a `key` is in en.json, and that every `goto`, cast
 *   member, anchor, image slot, premise and choice it names resolves. The
 *   registries are the game's, so the contract checks only that each such
 *   name is a well-formed name.
 *
 * Browser-safe: no Node API, as pmd-online and api-time both bundle it.
 */

/** What a pack says it is, so other JSON is told apart from a broken pack. */
export const SCENE_PACK_FORMAT = 'pmd-online-scene-pack';

/**
 * The pack format's version. A pack from a newer game is refused as `newer`;
 * an older one goes through `migrateScenePack` first.
 */
export const SCENE_PACK_VERSION = 1;

/**
 * What a pack may hold (doc 90 §1.2, §6). In the contract so the client, the
 * party parser and a future server refuse the same things.
 */
export const SCENE_PACK_LIMITS = {
    /** Blocks in the whole pack, counting every nested reply and branch. */
    blocks: 4000,
    /** Characters (code points) of inline text in a line, a prompt or a picture's words. */
    lineChars: 400,
    /** Characters (code points) of inline text in a title, a name or a choice's option. */
    nameChars: 64,
    /** How deep blocks nest: a scene's own blocks are depth 1, a reply inside one of their choices depth 2. */
    nesting: 8,
    /** How deep a condition nests through `all` and `not` (a bare `{ flag }` is depth 1). */
    conditionDepth: 8,
    /** Options in one choice or one premise. */
    choiceOptions: 16,
    /** Blocks played in one sitting, so a `goto` loop ends. The player enforces it; a pack cannot break it. */
    playedBlocks: 10_000,
    /** Bytes of the pack as UTF-8 text, and of its canonical JSON. 256 KiB. */
    fileBytes: 256 * 1024,
    /**
     * How deep the JSON itself may nest before the schema reads it. A guard
     * against a hostile file, well above what `nesting` and `conditionDepth`
     * allow (a pack at both limits nests 50 deep), so no valid pack meets it.
     */
    jsonDepth: 64,
    acts: 8,
    scenesPerAct: 16,
    cast: 24,
    premises: 16,
    /** Picture slots (doc 90 §6). */
    images: 24,
    /** A picture slot's size, in pixels: what the import re-encodes to fit (twice the blank stage). */
    imageWidth: 640,
    imageHeight: 360,
    /** Characters of an id the pack names itself (an act, a scene, a cast member, a choice, a flag…). */
    idChars: 64,
    /** Characters of a name from the game's registries (a species, a track, a backdrop, a sound…). */
    refChars: 128,
    /** Characters of an i18n key. */
    keyChars: 128,
    /** Characters of a language tag (BCP 47). */
    langChars: 35,
    /** Whole tiles a position may step from its anchor, either way on each axis. */
    stepTiles: 32,
    /** Milliseconds in a `pause` or a move. */
    pauseMs: 10_000,
    /** Characters of an emote's glyph ('!', '?', '…', '♪'). */
    glyphChars: 4,
    /** Hops in one `shade` direction. */
    hops: 8,
} as const;

/** The only placeholders inline text may hold, filled from the reader's save on read (doc 90 §1.3). */
export const SCENE_PACK_PLACEHOLDERS = ['player', 'partner', 'team'] as const;

/** The block kinds (doc 90 §1.2). */
export const SCENE_PACK_BLOCK_KINDS = ['line', 'direction', 'branch', 'choice', 'goto', 'end'] as const;

/**
 * The stage directions: the 23 Keeper kinds (`KEEPER_DIRECTION_KEYS` in
 * pmd-online's `keeper-scene.ts`) and `set`, which raises a pack flag. A
 * direction block names its kind in `op`.
 */
export const SCENE_PACK_DIRECTION_OPS = [
    'enter', 'leave', 'black', 'pause', 'prompt', 'prop', 'cameo', 'white', 'music', 'sfx',
    'walk', 'face', 'emote', 'pan', 'shake', 'flash', 'anim', 'rings', 'fire', 'chains',
    'silhouette', 'shade', 'ascend', 'set',
] as const;

/** The eight directions (pmd-online's `Direction8`). */
export const SCENE_PACK_FACINGS = ['up', 'up-right', 'right', 'down-right', 'down', 'down-left', 'left', 'up-left'] as const;

/** A scene's light (pmd-online's `StoryLight`). */
export const SCENE_PACK_LIGHTS = ['day', 'dawn', 'dusk', 'night', 'heat'] as const;

/** How a scene's lead arrives (pmd-online's `KeeperMood`). */
export const SCENE_PACK_ARRIVALS = ['loud', 'swift', 'solemn', 'calm', 'playful', 'unseen'] as const;

// ── strings ─────────────────────────────────────────────────────────────────

/** A custom issue's own code, carried in its `params` so the reader can name it. */
interface CodedParams {
    readonly code: ScenePackIssueCode;
}

/** U+202A to U+202E and U+2066 to U+2069: text that reads differently from what it holds. */
const BIDI_OVERRIDE = /[‪-‮⁦-⁩]/u;
/** C0 and C1 controls and DEL, the newline aside. */
const CONTROL = /[\u0000-\u0009\u000B-\u001F\u007F-\u009F]/u;
/** A surrogate half with no partner: not text, and two serializers may spell it two ways. */
const LONE_SURROGATE = /[\uD800-\uDBFF](?![\uDC00-\uDFFF])|(?<![\uD800-\uDBFF])[\uDC00-\uDFFF]/;
/** An allowed placeholder, taken out before looking for any other `{{` or `}}`. */
const ALLOWED_PLACEHOLDER = new RegExp(`\\{\\{(?:${SCENE_PACK_PLACEHOLDERS.join('|')})\\}\\}`, 'g');

/** Code points, so a Japanese line and an English one are held to the same count. */
function codePoints(text: string): number {
    let count = 0;
    for (const _ of text) count++;
    return count;
}

/**
 * Inline text a player wrote: a line (`lineChars`, newlines allowed) or a
 * name (`nameChars`, one line).
 */
function inlineString(maxChars: number, multiline: boolean) {
    return z.string().superRefine((text, ctx) => {
        const refuse = (code: ScenePackIssueCode, message: string) =>
            ctx.addIssue({ code: 'custom', message, params: { code } satisfies CodedParams });
        if (codePoints(text) > maxChars) refuse('tooLong', `at most ${maxChars} characters`);
        if (text.trim() === '') refuse('invalid', 'empty text');
        if (BIDI_OVERRIDE.test(text)) refuse('bidi', 'holds a bidirectional override (U+202A to U+202E, U+2066 to U+2069)');
        if (CONTROL.test(text) || (!multiline && text.includes('\n'))) {
            refuse('control', multiline ? 'holds a control character other than a newline' : 'holds a control character');
        }
        if (LONE_SURROGATE.test(text)) refuse('control', 'holds a lone surrogate');
        const rest = text.replace(ALLOWED_PLACEHOLDER, '');
        if (rest.includes('{{') || rest.includes('}}')) {
            refuse('placeholder', `holds a placeholder other than ${SCENE_PACK_PLACEHOLDERS.map(name => `{{${name}}}`).join(', ')}`);
        }
    });
}

/** An id the pack gives something of its own: an act, a scene, a cast member, a choice, an option, a flag. */
const IdSchema = z
    .string()
    .max(SCENE_PACK_LIMITS.idChars)
    .regex(/^[A-Za-z0-9][A-Za-z0-9_-]*$/, 'letters, digits, "_" and "-", starting with a letter or digit');

/** A name in one of the game's registries: a species, a track, a backdrop, a prop, a sound, an animation, an emotion. */
const RefSchema = z
    .string()
    .max(SCENE_PACK_LIMITS.refChars)
    .regex(/^[A-Za-z0-9][A-Za-z0-9_./-]*$/, 'letters, digits, "_", ".", "/" and "-", starting with a letter or digit')
    .refine(name => !name.split('/').includes('..'), 'a ".." path segment');

/** One of our i18n keys, checked against en.json by the game. */
const I18nKeySchema = z
    .string()
    .max(SCENE_PACK_LIMITS.keyChars)
    .regex(/^[A-Za-z0-9_-]+(?:\.[A-Za-z0-9_-]+)*$/, 'an i18n key (dot-separated letters, digits, "_" and "-")');

/**
 * A well-formed BCP 47 language tag (`en`, `es`, `ja`, `pt-BR`, `zh-Hant-TW`),
 * without the grandfathered tags. Any language a player writes in, not only
 * the game's three.
 */
const LanguageTagSchema = z
    .string()
    .max(SCENE_PACK_LIMITS.langChars)
    .regex(
        /^[A-Za-z]{2,3}(?:-[A-Za-z]{4})?(?:-(?:[A-Za-z]{2}|\d{3}))?(?:-(?:[A-Za-z\d]{5,8}|\d[A-Za-z\d]{3}))*(?:-[A-WY-Za-wy-z\d](?:-[A-Za-z\d]{2,8})+)*(?:-[Xx](?:-[A-Za-z\d]{1,8})+)?$/,
        'a BCP 47 language tag',
    );

/** A pack's id: a lowercase UUID, minted when the pack is made and kept across edits. */
const PackIdSchema = z.string().regex(/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/, 'a lowercase UUID');

// ── text ────────────────────────────────────────────────────────────────────

function textSchema(maxChars: number, multiline: boolean) {
    return z.union([
        z.strictObject({ key: I18nKeySchema }),
        z.strictObject({ text: inlineString(maxChars, multiline), lang: LanguageTagSchema.optional() }),
    ]);
}

/** A line's words: one of our keys, resolved in the reader's language, or the player's own (doc 90 §1.3). */
const LineTextSchema = textSchema(SCENE_PACK_LIMITS.lineChars, true);
/** A title, a name or an option's label: a key, or one line of the player's own. */
const NameTextSchema = textSchema(SCENE_PACK_LIMITS.nameChars, false);

/**
 * Words: `{ key }` names a line of ours, resolved through the game's story
 * script in the reader's language; `{ text, lang }` is the player's own,
 * never translated, with its language tag (the pack's `lang` when absent).
 */
export type ScenePackText = { readonly key: string } | { readonly text: string; readonly lang?: string };

// ── stage, places, people ───────────────────────────────────────────────────

const Step = z.number().int().min(-SCENE_PACK_LIMITS.stepTiles).max(SCENE_PACK_LIMITS.stepTiles);

/**
 * A place on a stage: an anchor the stage publishes (`center`, `left`,
 * `keeper`, a map's named point) and an optional step from it in whole tiles.
 * Never a pixel (doc 90 §1.4).
 */
const PositionSchema = z.strictObject({
    at: IdSchema,
    step: z.strictObject({ x: Step, y: Step }).optional(),
});

/** Who a direction moves or points at: the hero, the Partner, or a cast member by `cast:<id>`. */
const ActorRefSchema = z
    .string()
    .max(SCENE_PACK_LIMITS.idChars + 5)
    .regex(/^(?:hero|partner|cast:[A-Za-z0-9][A-Za-z0-9_-]*)$/, '"hero", "partner" or "cast:<id>"');

/** Who speaks a line: the hero, the Partner, the narrator, a cast member, or a voice with no face. */
const SpeakerSchema = z.union([
    z
        .string()
        .max(SCENE_PACK_LIMITS.idChars + 5)
        .regex(/^(?:hero|partner|narrator|cast:[A-Za-z0-9][A-Za-z0-9_-]*)$/, '"hero", "partner", "narrator" or "cast:<id>"'),
    z.strictObject({ voice: NameTextSchema }),
]);

/** Where a scene happens (doc 90 §1.4). A map stage is solo only, and comes later (PS-6). */
const StageSchema = z.union([
    z.strictObject({ blank: z.literal(true) }),
    z.strictObject({ backdrop: RefSchema }),
    z.strictObject({ image: IdSchema }),
    z.strictObject({ map: RefSchema }),
]);

const CastMemberSchema = z.strictObject({
    id: IdSchema,
    species: RefSchema,
    name: NameTextSchema.optional(),
    shiny: z.literal(true).optional(),
    /** Where it stands when it is staged. A Keeper's `offset` is `{ at: 'keeper', step: offset }`. */
    place: PositionSchema.optional(),
    /** On stage from the scene's start. */
    present: z.literal(true).optional(),
    /** Staged as a shadow, never as itself. */
    silhouette: z.literal(true).optional(),
    /** A voice with no body on stage. */
    offstage: z.literal(true).optional(),
});

/** A player's own picture: the slot only, never the bytes, which stay on their device (doc 90 §6). */
const ImageSlotSchema = z.strictObject({
    id: IdSchema,
    /** SHA-256 of the re-encoded PNG, lowercase hex. */
    hash: z.string().regex(/^[0-9a-f]{64}$/, 'a SHA-256 digest, lowercase hex'),
    /** The picture's words: read by a screen reader, and shown wherever the picture is not. */
    alt: LineTextSchema,
    width: z.number().int().min(1).max(SCENE_PACK_LIMITS.imageWidth),
    height: z.number().int().min(1).max(SCENE_PACK_LIMITS.imageHeight),
});

/** A question the pack asks before it plays, standing in for what a save would remember (doc 90 §1.5). */
const PremiseSchema = z.strictObject({
    id: IdSchema,
    prompt: LineTextSchema,
    options: z
        .array(z.strictObject({ id: IdSchema, label: NameTextSchema }))
        .min(2)
        .max(SCENE_PACK_LIMITS.choiceOptions),
    /** The option a player who does not choose hears. */
    default: IdSchema,
});

// ── conditions ──────────────────────────────────────────────────────────────

/**
 * What a branch or a choice's `skipWhen` asks. Every one is the pack's own,
 * held for one sitting: a pack reads nothing of the real save (doc 90 §1.5).
 */
export type ScenePackCondition =
    | { readonly flag: string }
    | { readonly choice: string; readonly is: string }
    | { readonly premise: string; readonly is: string }
    | { readonly seen: string }
    | { readonly all: readonly ScenePackCondition[] }
    | { readonly not: ScenePackCondition };

const ConditionSchema: z.ZodType<ScenePackCondition> = z.union([
    z.strictObject({ flag: IdSchema }),
    z.strictObject({ choice: IdSchema, is: IdSchema }),
    z.strictObject({ premise: IdSchema, is: IdSchema }),
    z.strictObject({ seen: IdSchema }),
    z.strictObject({ all: z.array(z.lazy(() => ConditionSchema)).min(1).max(SCENE_PACK_LIMITS.choiceOptions) }),
    z.strictObject({ not: z.lazy(() => ConditionSchema) }),
]);

// ── directions ──────────────────────────────────────────────────────────────

const Ms = z.number().int().min(0).max(SCENE_PACK_LIMITS.pauseMs);
const Scale = z.number().min(0.25).max(8);
const Glyph = z
    .string()
    .min(1)
    .refine(glyph => codePoints(glyph) <= SCENE_PACK_LIMITS.glyphChars, `at most ${SCENE_PACK_LIMITS.glyphChars} characters`)
    .refine(glyph => !CONTROL.test(glyph) && !BIDI_OVERRIDE.test(glyph) && !LONE_SURROGATE.test(glyph) && !/\s/u.test(glyph), 'a glyph, not a space or a control');
const Facing = z.enum(SCENE_PACK_FACINGS);

function direction<Op extends (typeof SCENE_PACK_DIRECTION_OPS)[number], Shape extends z.ZodRawShape>(op: Op, shape: Shape) {
    return z.strictObject({ kind: z.literal('direction'), op: z.literal(op), ...shape });
}

/**
 * A stage direction (doc 90 §1.2). Each Keeper direction kind is one `op`,
 * its places anchors rather than tiles from the Keeper or painting pixels.
 * The game skips what its stage cannot draw; the lines play on.
 */
const DirectionBlockSchema = z.discriminatedUnion('op', [
    /** A cast member (or the hero, or the Partner) arrives, at its own `place` unless `at` says. */
    direction('enter', { who: ActorRefSchema, at: PositionSchema.optional() }),
    direction('leave', { who: ActorRefSchema }),
    /** Cut to black (`on: true`), with a painting or a picture on it, or as a blank stage for remembered shapes; `on: false` brings the scene back. */
    direction('black', {
        on: z.boolean(),
        backdrop: RefSchema.optional(),
        image: IdSchema.optional(),
        memory: z.literal(true).optional(),
    }),
    direction('pause', { ms: Ms }),
    /** A one-option prompt ("Show me."): answered, never recorded. */
    direction('prompt', { prompt: LineTextSchema, label: NameTextSchema }),
    /** A staged object laid down for the rest of the block. */
    direction('prop', { prop: RefSchema, at: PositionSchema.optional(), angle: z.number().min(-360).max(360).optional() }),
    /** A species' sprite pinned over a painting, gliding to `to` over `ms` when given. */
    direction('cameo', { species: RefSchema, at: PositionSchema, to: PositionSchema.optional(), ms: Ms.optional(), scale: Scale.optional() }),
    direction('white', { on: z.boolean() }),
    /** Crossfade to a track; `null` fades the music out. */
    direction('music', { track: RefSchema.nullable() }),
    direction('sfx', { sound: RefSchema }),
    direction('walk', { who: ActorRefSchema, to: PositionSchema }),
    /** Turn to a direction, or toward someone. */
    direction('face', { who: ActorRefSchema, to: z.union([Facing, ActorRefSchema]) }),
    direction('emote', { who: ActorRefSchema, glyph: Glyph }),
    /** Ease the camera onto someone, until the block ends. */
    direction('pan', { who: ActorRefSchema }),
    direction('shake', { strength: z.enum(['light', 'heavy']) }),
    /** Once or twice, never more (WCAG 2.3.1). */
    direction('flash', { times: z.union([z.literal(1), z.literal(2)]) }),
    /** One animation once, `fallback` when the species' sprite lacks it. */
    direction('anim', { who: ActorRefSchema, name: RefSchema, fallback: RefSchema.optional() }),
    /** A legendary's ring effect on someone. */
    direction('rings', { look: RefSchema, on: ActorRefSchema.optional() }),
    direction('fire', { state: z.enum(['lit', 'out']), at: PositionSchema.optional() }),
    /** Chains of light bound to someone, from another body or from out of sight; `who: 'all'` moves every chain. */
    direction('chains', {
        who: z.union([ActorRefSchema, z.literal('all')]),
        state: z.enum(['slack', 'taut', 'loosened', 'release']).optional(),
        from: z.union([ActorRefSchema, Facing]).optional(),
        joint: z.enum(['hands', 'neck']).optional(),
        reach: z.literal(false).optional(),
    }),
    /** A remembered shape on a held black, borrowing the hero's or the Partner's sprite. */
    direction('silhouette', {
        id: IdSchema,
        shape: z.enum(['hero', 'partner']),
        at: PositionSchema,
        scale: Scale.optional(),
        facing: Facing.optional(),
        light: z.enum(['lamp', 'moon']).optional(),
    }),
    /** Move, hop or fade a standing silhouette. */
    direction('shade', {
        id: IdSchema,
        hop: z.number().int().min(1).max(SCENE_PACK_LIMITS.hops).optional(),
        to: PositionSchema.optional(),
        ms: Ms.optional(),
        out: z.literal(true).optional(),
    }),
    direction('ascend', { who: z.literal('hero') }),
    /** Raise a pack flag for the rest of the sitting. */
    direction('set', { flag: IdSchema }),
]);

// ── blocks ──────────────────────────────────────────────────────────────────

/** A line, a direction, a branch, a choice, a jump or the end (doc 90 §1.2). */
export type ScenePackBlock =
    | ScenePackLineBlock
    | ScenePackDirectionBlock
    | ScenePackBranchBlock
    | ScenePackChoiceBlock
    | ScenePackGotoBlock
    | ScenePackEndBlock;

export type ScenePackSpeaker = string | { readonly voice: ScenePackText };
export type ScenePackPosition = z.infer<typeof PositionSchema>;
export type ScenePackDirectionBlock = z.infer<typeof DirectionBlockSchema>;
export type ScenePackDirectionOp = (typeof SCENE_PACK_DIRECTION_OPS)[number];

export interface ScenePackLineBlock {
    readonly kind: 'line';
    /** `hero`, `partner`, `narrator`, `cast:<id>`, or `{ voice }`. */
    readonly who: ScenePackSpeaker;
    readonly say: ScenePackText;
    /** A portrait emotion ('Sad', 'Thinking'), checked by the game. */
    readonly emotion?: string;
    /** Thought, not said. */
    readonly thought?: true;
    /** Said by someone not on stage. */
    readonly offstage?: true;
}

export interface ScenePackBranchBlock {
    readonly kind: 'branch';
    readonly when: ScenePackCondition;
    readonly then: readonly ScenePackBlock[];
    readonly otherwise?: readonly ScenePackBlock[];
}

export interface ScenePackChoiceOption {
    readonly id: string;
    readonly label: ScenePackText;
    readonly replies: readonly ScenePackBlock[];
}

export interface ScenePackChoiceBlock {
    readonly kind: 'choice';
    readonly id: string;
    readonly prompt: ScenePackText;
    /** Who asks; the narrator's box when absent. */
    readonly asker?: ScenePackSpeaker;
    readonly options: readonly ScenePackChoiceOption[];
    /** Not asked at all when this holds. */
    readonly skipWhen?: ScenePackCondition;
    /** Asked on each client alone, never put to a party vote. */
    readonly local?: true;
}

/** The sequencer: play another scene of this pack from its start. */
export interface ScenePackGotoBlock {
    readonly kind: 'goto';
    readonly act: string;
    readonly scene: string;
}

/** The pack ends here. */
export interface ScenePackEndBlock {
    readonly kind: 'end';
}

const BlocksSchema = z.array(z.lazy(() => BlockSchema)).max(SCENE_PACK_LIMITS.blocks);

const BlockSchema: z.ZodType<ScenePackBlock> = z.discriminatedUnion('kind', [
    z.strictObject({
        kind: z.literal('line'),
        who: SpeakerSchema,
        say: LineTextSchema,
        emotion: RefSchema.optional(),
        thought: z.literal(true).optional(),
        offstage: z.literal(true).optional(),
    }),
    DirectionBlockSchema,
    z.strictObject({
        kind: z.literal('branch'),
        when: ConditionSchema,
        then: BlocksSchema,
        otherwise: BlocksSchema.optional(),
    }),
    z.strictObject({
        kind: z.literal('choice'),
        id: IdSchema,
        prompt: LineTextSchema,
        asker: SpeakerSchema.optional(),
        options: z
            .array(z.strictObject({ id: IdSchema, label: NameTextSchema, replies: BlocksSchema }))
            .min(1)
            .max(SCENE_PACK_LIMITS.choiceOptions),
        skipWhen: ConditionSchema.optional(),
        local: z.literal(true).optional(),
    }),
    z.strictObject({ kind: z.literal('goto'), act: IdSchema, scene: IdSchema }),
    z.strictObject({ kind: z.literal('end') }),
]);

// ── the pack ────────────────────────────────────────────────────────────────

const SceneSchema = z.strictObject({
    id: IdSchema,
    title: NameTextSchema,
    stage: StageSchema,
    light: z.enum(SCENE_PACK_LIGHTS).optional(),
    /** The scene's track; `null` is silence; absent leaves what is playing. */
    music: RefSchema.nullable().optional(),
    /** How the scene's lead arrives, with its entrance cues. */
    arrival: z.enum(SCENE_PACK_ARRIVALS).optional(),
    /** A gray tint over a painted stage (the Lugia treatment on a map). */
    wash: z.literal('graypatch').optional(),
    blocks: BlocksSchema,
});

const ActSchema = z.strictObject({
    id: IdSchema,
    title: NameTextSchema,
    scenes: z.array(SceneSchema).min(1).max(SCENE_PACK_LIMITS.scenesPerAct),
});

const PackShapeSchema = z.strictObject({
    format: z.literal(SCENE_PACK_FORMAT),
    version: z.literal(SCENE_PACK_VERSION),
    id: PackIdSchema,
    title: NameTextSchema,
    /** The language of the pack's inline text where a `text` names none. */
    lang: LanguageTagSchema,
    cast: z.array(CastMemberSchema).max(SCENE_PACK_LIMITS.cast),
    premises: z.array(PremiseSchema).max(SCENE_PACK_LIMITS.premises),
    images: z.array(ImageSlotSchema).max(SCENE_PACK_LIMITS.images),
    acts: z.array(ActSchema).min(1).max(SCENE_PACK_LIMITS.acts),
    /** Where the pack starts playing. */
    start: z.strictObject({ act: IdSchema, scene: IdSchema }),
});

/**
 * A scene pack, held to every shape rule and every limit in
 * `SCENE_PACK_LIMITS`. Only a value already within `jsonDepth` may be handed
 * to it; `readScenePack` checks that first, and is the way in for anything
 * read from outside.
 */
export const ScenePackSchema = PackShapeSchema.superRefine((pack, ctx) => {
    for (const issue of limitIssues(pack)) {
        ctx.addIssue({ code: 'custom', message: issue.message, path: issue.path, params: { code: issue.code } satisfies CodedParams });
    }
});

export type ScenePack = z.infer<typeof PackShapeSchema>;
export type ScenePackScene = ScenePack['acts'][number]['scenes'][number];
export type ScenePackCastMember = ScenePack['cast'][number];
export type ScenePackPremise = ScenePack['premises'][number];
export type ScenePackImageSlot = ScenePack['images'][number];

interface LimitIssue {
    readonly path: PropertyKey[];
    readonly code: ScenePackIssueCode;
    readonly message: string;
}

/** The limits no one object's schema can see: total blocks, nesting, condition depth and the canonical size. */
function limitIssues(pack: ScenePack): LimitIssue[] {
    const issues: LimitIssue[] = [];
    let blocks = 0;

    const condition = (when: ScenePackCondition, depth: number, path: PropertyKey[]): void => {
        if (depth > SCENE_PACK_LIMITS.conditionDepth) {
            issues.push({ path, code: 'tooDeep', message: `a condition nested more than ${SCENE_PACK_LIMITS.conditionDepth} deep` });
            return;
        }
        if ('all' in when) when.all.forEach((inner, i) => condition(inner, depth + 1, [...path, 'all', i]));
        if ('not' in when) condition(when.not, depth + 1, [...path, 'not']);
    };

    const walk = (list: readonly ScenePackBlock[], depth: number, path: PropertyKey[]): void => {
        list.forEach((block, i) => {
            const at = [...path, i];
            blocks++;
            if (depth > SCENE_PACK_LIMITS.nesting) {
                issues.push({ path: at, code: 'tooDeep', message: `a block nested more than ${SCENE_PACK_LIMITS.nesting} deep` });
                return;
            }
            if (block.kind === 'branch') {
                condition(block.when, 1, [...at, 'when']);
                walk(block.then, depth + 1, [...at, 'then']);
                if (block.otherwise) walk(block.otherwise, depth + 1, [...at, 'otherwise']);
            } else if (block.kind === 'choice') {
                if (block.skipWhen) condition(block.skipWhen, 1, [...at, 'skipWhen']);
                block.options.forEach((option, o) => walk(option.replies, depth + 1, [...at, 'options', o, 'replies']));
            }
        });
    };

    pack.acts.forEach((act, a) => act.scenes.forEach((scene, s) => walk(scene.blocks, 1, ['acts', a, 'scenes', s, 'blocks'])));
    if (blocks > SCENE_PACK_LIMITS.blocks) {
        issues.push({ path: ['acts'], code: 'tooMany', message: `${blocks} blocks, over the ${SCENE_PACK_LIMITS.blocks} a pack may hold` });
    }
    const bytes = scenePackBytes(pack);
    if (bytes > SCENE_PACK_LIMITS.fileBytes) {
        issues.push({ path: [], code: 'tooLarge', message: `${bytes} bytes of canonical JSON, over the ${SCENE_PACK_LIMITS.fileBytes} a pack may be` });
    }
    return issues;
}

/** Bytes of a pack's canonical JSON, the form it is hashed, exported and sent in. */
export function scenePackBytes(pack: ScenePack): number {
    return utf8(canonicalJson(pack)).length;
}

/**
 * A pack's identity for a party offer, a picture binding or a report:
 * SHA-256 of its canonical JSON, lowercase hex. Two packs that differ by key
 * order hash the same; any change to what a pack holds changes it. Hash the
 * pack `readScenePack` answered, never one built by hand with an `undefined`
 * field (canonical JSON refuses those).
 */
export function scenePackHash(pack: ScenePack): Promise<string> {
    return canonicalHash(pack);
}

// ── migration ───────────────────────────────────────────────────────────────

/** One step from a version to the next, over the raw JSON before the strict schema reads it. */
export type ScenePackStep = (pack: Record<string, unknown>) => Record<string, unknown>;

/**
 * The migration chain, keyed by the version a step reads (`1` would take a
 * v1 pack to v2). Empty at v1. A step is pure, and each has a committed
 * fixture from the version before it (`test/fixtures/scene-pack-v<n>.json`)
 * that today's reader must accept.
 */
export const SCENE_PACK_MIGRATIONS: Readonly<Partial<Record<number, ScenePackStep>>> = {};

export type ScenePackMigration =
    | { readonly ok: true; readonly pack: Record<string, unknown>; readonly from: number }
    | { readonly ok: false; readonly refusal: 'newer' | 'invalid'; readonly issue: ScenePackIssue };

/**
 * Bring a pack (parsed JSON, its `format` already checked) up to
 * `SCENE_PACK_VERSION`, one step at a time. A newer pack is `newer`; a
 * version that is not a whole number from 1, or one with a missing step, is
 * `invalid`. The result still has to pass `ScenePackSchema`.
 */
export function migrateScenePack(raw: Record<string, unknown>): ScenePackMigration {
    const version = raw['version'];
    if (typeof version !== 'number' || !Number.isInteger(version) || version < 1) {
        return {
            ok: false,
            refusal: 'invalid',
            issue: { path: 'version', code: 'invalid', message: `expected a whole number from 1 to ${SCENE_PACK_VERSION}, got ${JSON.stringify(version) ?? 'nothing'}` },
        };
    }
    if (version > SCENE_PACK_VERSION) {
        return {
            ok: false,
            refusal: 'newer',
            issue: { path: 'version', code: 'newer', message: `${version} is a newer pack than this game reads (up to ${SCENE_PACK_VERSION})` },
        };
    }
    let pack = raw;
    for (let from = version; from < SCENE_PACK_VERSION; from++) {
        const step = SCENE_PACK_MIGRATIONS[from];
        if (!step) {
            return {
                ok: false,
                refusal: 'invalid',
                issue: { path: 'version', code: 'invalid', message: `no migration from version ${from}` },
            };
        }
        pack = step(pack);
    }
    return { ok: true, pack, from: version };
}

// ── the reader ──────────────────────────────────────────────────────────────

/** Why a pack was refused, as a whole (doc 90 §7). */
export const SCENE_PACK_REFUSALS = ['tooLarge', 'notJson', 'notAPack', 'newer', 'invalid'] as const;
export type ScenePackRefusal = (typeof SCENE_PACK_REFUSALS)[number];

/** What one issue is about, for the game to put in words. */
export const SCENE_PACK_ISSUE_CODES = [
    'tooLarge',
    'notJson',
    'notAPack',
    'newer',
    'unknownField',
    'tooLong',
    'tooMany',
    'tooFew',
    'tooDeep',
    'outOfRange',
    'bidi',
    'control',
    'placeholder',
    'invalid',
] as const;
export type ScenePackIssueCode = (typeof SCENE_PACK_ISSUE_CODES)[number];

/** One reason, at the place it is about (`acts[0].scenes[2].blocks[5].say.text`; `''` for the whole pack). */
export interface ScenePackIssue {
    readonly path: string;
    readonly code: ScenePackIssueCode;
    readonly message: string;
}

export type ScenePackRead =
    | {
          readonly ok: true;
          readonly pack: ScenePack;
          /** The version the pack was written at, when it was older and migrated. */
          readonly migratedFrom?: number;
      }
    | { readonly ok: false; readonly refusal: ScenePackRefusal; readonly issues: readonly ScenePackIssue[] };

/**
 * Read a scene pack from outside: a file's text, a pasted text, or a party
 * offer already parsed from JSON. Never throws, never evaluates anything, and
 * never half-reads a pack: it answers the pack, or every reason it cannot.
 *
 * In order (doc 90 §7):
 * 1. A string is measured before it is parsed: over `fileBytes` is
 *    `tooLarge`. It is read with `JSON.parse` and nothing else (`notJson`).
 * 2. A value that is not an object saying `format: "pmd-online-scene-pack"`
 *    is `notAPack`.
 * 3. A version newer than `SCENE_PACK_VERSION` is `newer`; an older one is
 *    migrated (`migrateScenePack`).
 * 4. JSON nested past `jsonDepth` is `invalid` before the schema sees it.
 * 5. `ScenePackSchema`: every shape rule and limit, each issue with its path.
 */
export function readScenePack(input: unknown): ScenePackRead {
    let value = input;
    if (typeof input === 'string') {
        const bytes = utf8(input).length;
        if (bytes > SCENE_PACK_LIMITS.fileBytes) {
            return refuse('tooLarge', '', 'tooLarge', `${bytes} bytes, over the ${SCENE_PACK_LIMITS.fileBytes} a pack may be`);
        }
        try {
            value = JSON.parse(input) as unknown;
        } catch {
            return refuse('notJson', '', 'notJson', 'not JSON');
        }
    }
    if (!isRecord(value)) return refuse('notAPack', '', 'notAPack', `expected a ${SCENE_PACK_FORMAT} (a JSON object), got ${kindOf(value)}`);
    if (value['format'] !== SCENE_PACK_FORMAT) {
        return refuse(
            'notAPack',
            'format',
            'notAPack',
            value['format'] === undefined
                ? `missing; a scene pack says "${SCENE_PACK_FORMAT}"`
                : `expected "${SCENE_PACK_FORMAT}", got ${describeValue(value['format'])}`,
        );
    }
    const migrated = migrateScenePack(value);
    if (!migrated.ok) return { ok: false, refusal: migrated.refusal, issues: [migrated.issue] };

    const deep = tooDeepAt(migrated.pack);
    if (deep !== null) {
        return refuse('invalid', deep, 'tooDeep', `JSON nested more than ${SCENE_PACK_LIMITS.jsonDepth} deep`);
    }

    let parsed: ReturnType<typeof ScenePackSchema.safeParse>;
    try {
        parsed = ScenePackSchema.safeParse(migrated.pack);
    } catch (error) {
        // Nothing in the schema throws on JSON; this is the promise kept for a value handed over that is not JSON.
        return refuse('invalid', '', 'invalid', error instanceof Error ? error.message : 'unreadable');
    }
    if (!parsed.success) return { ok: false, refusal: 'invalid', issues: parsed.error.issues.flatMap(describe) };
    return migrated.from === SCENE_PACK_VERSION
        ? { ok: true, pack: parsed.data }
        : { ok: true, pack: parsed.data, migratedFrom: migrated.from };
}

/**
 * The path of the first container nested past `jsonDepth`, or null. Walked
 * with a stack, not recursion, so a hostile file cannot exhaust the call
 * stack here or in the schema after it.
 */
function tooDeepAt(root: unknown): string | null {
    const stack: { value: unknown; depth: number; path: PropertyKey[] }[] = [{ value: root, depth: 1, path: [] }];
    while (stack.length > 0) {
        const { value, depth, path } = stack.pop()!;
        if (typeof value !== 'object' || value === null) continue;
        if (depth > SCENE_PACK_LIMITS.jsonDepth) return issuePath(path);
        if (Array.isArray(value)) {
            value.forEach((entry, i) => stack.push({ value: entry, depth: depth + 1, path: [...path, i] }));
        } else {
            for (const key of Object.keys(value)) {
                stack.push({ value: (value as Record<string, unknown>)[key], depth: depth + 1, path: [...path, key] });
            }
        }
    }
    return null;
}

/** One zod issue as one issue each (an unknown field each its own). */
function describe(issue: z.core.$ZodIssue): ScenePackIssue[] {
    const path = issuePath(issue.path);
    switch (issue.code) {
        case 'unrecognized_keys':
            return issue.keys.map(key => ({ path: issuePath([...issue.path, key]), code: 'unknownField', message: `unknown field "${key}"` }));
        case 'too_big':
            return [{ path, code: issue.origin === 'array' ? 'tooMany' : issue.origin === 'string' ? 'tooLong' : 'outOfRange', message: issue.message }];
        case 'too_small':
            return [{ path, code: issue.origin === 'array' ? 'tooFew' : issue.origin === 'string' ? 'invalid' : 'outOfRange', message: issue.message }];
        case 'custom': {
            const code = (issue.params as Partial<CodedParams> | undefined)?.code;
            return [{ path, code: code ?? 'invalid', message: issue.message }];
        }
        default:
            return [{ path, code: 'invalid', message: issue.message }];
    }
}

/** `['acts', 0, 'scenes', 2, 'say']` as `acts[0].scenes[2].say`. */
function issuePath(path: readonly PropertyKey[]): string {
    let text = '';
    for (const segment of path) {
        if (typeof segment === 'number') text += `[${segment}]`;
        else text += text ? `.${String(segment)}` : String(segment);
    }
    return text;
}

function refuse(refusal: ScenePackRefusal, path: string, code: ScenePackIssueCode, message: string): ScenePackRead {
    return { ok: false, refusal, issues: [{ path, code, message }] };
}

function isRecord(value: unknown): value is Record<string, unknown> {
    return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function kindOf(value: unknown): string {
    if (value === null) return 'null';
    if (Array.isArray(value)) return 'an array';
    return `a ${typeof value}`;
}

/** A short spelling of a value for a message, never the whole of a large one. */
function describeValue(value: unknown): string {
    if (typeof value === 'string') return JSON.stringify(value.length > 40 ? `${value.slice(0, 40)}…` : value);
    if (typeof value === 'number' || typeof value === 'boolean' || value === null) return String(value);
    return kindOf(value);
}
