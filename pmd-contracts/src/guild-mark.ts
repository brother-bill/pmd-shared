import { z } from 'zod';
import { filterChatText } from './chat-filter';

/**
 * A guild's mark (pmd-online doc 102 §4, idea 5): its tag and emblem, as a
 * member wears them on their player card and by their name in town.
 *
 * Its own module so the player card (`home.ts`) and the world wire
 * (`world.ts`) can read a guild's id, tag and emblem without importing
 * `guilds.ts`, which imports the card. `guilds.ts` re-exports the emblem, tag
 * and id schemas.
 *
 * Which guild a player is in, and whether they show it, is api-time's to say:
 * a client never sends a mark, its own included.
 */

/**
 * The emblem is assembled from part ids, never an image: a guild uploads
 * nothing, and the client draws every part from its own art. A shape (the
 * outline), a symbol drawn on it, and two colors from the brand palette: the
 * shape's fill (`primary`) and the symbol's (`secondary`).
 *
 * No part id may equal a market item id: @singularity/contracts' spec keeps
 * item ids out of the published document, which regenerates with the item
 * catalogue (hence `pennant`, not `banner`, and `beacon`, not `lamp`).
 */
export const GUILD_EMBLEM_SHAPES = ['shield', 'circle', 'diamond', 'hexagon', 'star', 'pennant', 'crest', 'lantern'] as const;
export const GUILD_EMBLEM_SYMBOLS = [
    'beacon',
    'flame',
    'leaf',
    'drop',
    'bolt',
    'star',
    'moon',
    'sun',
    'wing',
    'paw',
    'gem',
    'compass',
] as const;
/** The brand palette's color ids, as the client names its own swatches. */
export const GUILD_EMBLEM_COLORS = [
    'gold',
    'amber',
    'ember',
    'crimson',
    'rose',
    'violet',
    'navy',
    'sky',
    'teal',
    'meadow',
    'slate',
    'ivory',
] as const;
export const GuildEmblemShapeSchema = z.enum(GUILD_EMBLEM_SHAPES);
export const GuildEmblemSymbolSchema = z.enum(GUILD_EMBLEM_SYMBOLS);
export const GuildEmblemColorSchema = z.enum(GUILD_EMBLEM_COLORS);
export type GuildEmblemShape = z.infer<typeof GuildEmblemShapeSchema>;
export type GuildEmblemSymbol = z.infer<typeof GuildEmblemSymbolSchema>;
export type GuildEmblemColor = z.infer<typeof GuildEmblemColorSchema>;

/** A guild's emblem: part ids only. `primary` and `secondary` may be the same color. */
export const GuildEmblemSchema = z.object({
    shape: GuildEmblemShapeSchema,
    symbol: GuildEmblemSymbolSchema,
    primary: GuildEmblemColorSchema,
    secondary: GuildEmblemColorSchema,
});
export type GuildEmblem = z.infer<typeof GuildEmblemSchema>;

/** A tag's length: letters or digits only (`GuildTagSchema`). */
export const GUILD_TAG_LIMITS = { minChars: 2, maxChars: 4 } as const;

/** True when the chat filter leaves `text` as it is: no word in it is a filtered one. */
export function passesChatFilter(text: string): boolean {
    return filterChatText(text) === text;
}

/** A guild's tag: 2–4 ASCII letters or digits, shown as written, and passing the chat filter. Not unique. */
export const GuildTagSchema = z
    .string()
    .regex(new RegExp(`^[A-Za-z0-9]{${GUILD_TAG_LIMITS.minChars},${GUILD_TAG_LIMITS.maxChars}}$`))
    .refine(passesChatFilter, { error: 'not an allowed guild tag' });

/** A guild's id: api-time's ids are Postgres `int4`. */
export const GuildIdSchema = z.number().int().min(1).max(2_147_483_647);

/**
 * The guild on a player's card (`PlayerCardSchema.guild`): enough to name it,
 * draw it and open its own card. The fields are `GuildSummarySchema`'s.
 */
export const GuildMarkSchema = z.object({
    id: GuildIdSchema,
    name: z.string(),
    tag: z.string(),
    emblem: GuildEmblemSchema,
});
export type GuildMark = z.infer<typeof GuildMarkSchema>;

/** The mark by a name in town. The guild's name stays on the card: a label has no room for it. */
export const TownGuildMarkSchema = z.object({
    id: GuildIdSchema,
    tag: GuildTagSchema,
    emblem: GuildEmblemSchema,
});
export type TownGuildMark = z.infer<typeof TownGuildMarkSchema>;

/**
 * The town mark as one string, since a presence value is a scalar (`gm` in
 * `world.ts`): `<id>:<tag>:<shape>:<symbol>:<primary>:<secondary>`, or `''`
 * for none.
 *
 * It bounds the shape and names no emblem part, so a relay passes on a part
 * added after it was deployed. A client reads the parts it can draw with
 * `decodeTownGuildMark`.
 */
export const WORLD_GUILD_MARK_RE = new RegExp(
    `^(?:[1-9]\\d{0,9}:[A-Za-z0-9]{${GUILD_TAG_LIMITS.minChars},${GUILD_TAG_LIMITS.maxChars}}(?::[a-z][a-z0-9-]{0,15}){4})?$`,
);
export const WorldGuildMarkSchema = z.string().regex(WORLD_GUILD_MARK_RE);

/** A mark as `gm` carries it (`WORLD_GUILD_MARK_RE`). */
export function encodeTownGuildMark({ id, tag, emblem }: TownGuildMark): string {
    return [id, tag, emblem.shape, emblem.symbol, emblem.primary, emblem.secondary].join(':');
}

/** The mark a `gm` holds; null for none, and for one with a part this build does not know. */
export function decodeTownGuildMark(raw: string): TownGuildMark | null {
    if (raw === '' || !WORLD_GUILD_MARK_RE.test(raw)) return null;
    const [id, tag, shape, symbol, primary, secondary] = raw.split(':');
    const mark = TownGuildMarkSchema.safeParse({ id: Number(id), tag, emblem: { shape, symbol, primary, secondary } });
    return mark.success ? mark.data : null;
}
