import { z } from 'zod';
import { SaveSlotIdSchema } from './save-slots';

/**
 * The lantern wall (pmd-online doc 92): the Lantern Festival made
 * multiplayer. Each account keeps one lantern, one word from a closed list,
 * and the wall in the square shows a daily sample of other players' lanterns
 * with no name on any of them.
 *
 * - `GET /pmd/lanterns` (public) answers the game day's sample: up to
 *   `LANTERN_WALL.sampleSize` other players' lanterns from the last
 *   `sampleWindowDays`, the same for every caller that day, minus a
 *   signed-in caller's own.
 * - `PUT /pmd/lanterns/mine` (signed in) keeps the account's one lantern,
 *   upserted; the later `writtenAt` of the stored and the sent one wins.
 *
 * **The vocabulary is closed and keyed, never free text** (doc 92 §3). The
 * server stores and answers ids and never sees a string; the text is the
 * client's, `story.lanterns.word.<id>` in each pack.
 *
 * **On the wire and in the save a word is a bounded id string, not an enum**
 * (`LanternWordIdSchema`). The list is append-only and the client and the
 * server pin this library separately, so either may know a word the other
 * does not yet: a save or a wall carrying it must still parse. The list is
 * enforced where a word is chosen and where it is stored, by
 * `isWritableLanternWord` (the picker, and api-time's write, which refuses
 * with a `LANTERN_ERRORS` code), and a reader drops an id it does not know
 * (`parseLanternWall`, `knownLanternWord`). An id in a schema would also
 * stale the published document at every append (the wares stock's rule).
 */

/** The picker's six headings, in its order (doc 92 §3). */
export const LANTERN_WORD_GROUPS = ['things', 'food', 'places', 'light', 'days', 'bonds'] as const;
export type LanternWordGroup = (typeof LANTERN_WORD_GROUPS)[number];

/** One word of the vocabulary. */
export interface LanternWordDef {
    /** The stable key: `story.lanterns.word.<id>`, and what the server stores. */
    readonly id: string;
    readonly group: LanternWordGroup;
    /**
     * Stops being written: the picker drops it and the server refuses it
     * (`lanterns.word-retired`), but a lantern already holding it still reads.
     * A word is retired, never removed.
     */
    readonly retired?: true;
}

/**
 * The closed vocabulary, in the picker's order (doc 92 §3): "names of
 * forgotten things", drawn from the game's own nouns. **Append-only**: a word
 * is never removed, renamed or reordered (`test/lanterns.spec.ts` holds it to
 * `test/fixtures/lantern-words.json`); one that should stop being written
 * gains `retired: true`. `blank` is Jirachi's lantern, with nothing on it.
 */
export const LANTERN_WORDS = [
    { id: 'old-sign', group: 'things' },
    { id: 'acorn', group: 'things' },
    { id: 'old-map', group: 'things' },
    { id: 'unsent-letter', group: 'things' },
    { id: 'lost-scarf', group: 'things' },
    { id: 'feather', group: 'things' },
    { id: 'shell', group: 'things' },
    { id: 'team-badge', group: 'things' },
    { id: 'treasure-box', group: 'things' },
    { id: 'last-rice-ball', group: 'food' },
    { id: 'oran-berry', group: 'food' },
    { id: 'apple', group: 'food' },
    { id: 'warm-bread', group: 'food' },
    { id: 'good-street', group: 'places' },
    { id: 'blue-step', group: 'places' },
    { id: 'bakery', group: 'places' },
    { id: 'old-well', group: 'places' },
    { id: 'home-door', group: 'places' },
    { id: 'warm-kitchen', group: 'places' },
    { id: 'hometown', group: 'places' },
    { id: 'lighthouse', group: 'places' },
    { id: 'the-sea', group: 'light' },
    { id: 'evening-song', group: 'light' },
    { id: 'lullaby', group: 'light' },
    { id: 'bell', group: 'light' },
    { id: 'lamp-left-lit', group: 'light' },
    { id: 'campfire', group: 'light' },
    { id: 'dusk', group: 'light' },
    { id: 'rainy-afternoon', group: 'days' },
    { id: 'first-snow', group: 'days' },
    { id: 'birthday', group: 'days' },
    { id: 'good-day', group: 'days' },
    { id: 'dream', group: 'days' },
    { id: 'wish', group: 'days' },
    { id: 'one-name', group: 'bonds' },
    { id: 'first-friend', group: 'bonds' },
    { id: 'promise', group: 'bonds' },
    { id: 'someone-kind', group: 'bonds' },
    { id: 'old-team', group: 'bonds' },
    { id: 'blank', group: 'bonds' },
] as const satisfies readonly LanternWordDef[];

/** A listed word's id, retired or not. */
export type LanternWord = (typeof LANTERN_WORDS)[number]['id'];

/** Every listed id, in the picker's order. */
export const LANTERN_WORD_IDS: readonly LanternWord[] = LANTERN_WORDS.map(word => word.id);

/** The longest id a lantern may carry: api-time's `pmd_lantern.word` is `varchar(32)`. */
export const LANTERN_WORD_ID_MAX = 32;

const BY_ID: ReadonlyMap<string, LanternWordDef> = new Map(LANTERN_WORDS.map(word => [word.id, word]));

/** The word's definition, or `undefined` for an id this build does not list. */
export function lanternWordDef(id: string): LanternWordDef | undefined {
    return BY_ID.get(id);
}

/** Listed in this build, retired or not: a lantern holding it reads. */
export function isLanternWord(id: unknown): id is LanternWord {
    return typeof id === 'string' && BY_ID.has(id);
}

/** Listed and not retired: what the picker offers and the server accepts. */
export function isWritableLanternWord(id: unknown): id is LanternWord {
    if (typeof id !== 'string') return false;
    const def = BY_ID.get(id);
    return def !== undefined && def.retired !== true;
}

/** The writable words, in the picker's order. */
export function writableLanternWords(): LanternWordDef[] {
    return LANTERN_WORDS.filter(word => isWritableLanternWord(word.id));
}

/** `word` when this build lists it, else null: how a reader drops a word it does not know. */
export function knownLanternWord(word: string): LanternWord | null {
    return isLanternWord(word) ? word : null;
}

/** A listed word, retired or not, as a closed schema: for a reader that holds only known words. */
export const LanternWordSchema: z.ZodType<LanternWord> = z.enum(LANTERN_WORD_IDS as [LanternWord, ...LanternWord[]]);

/**
 * A word's id as it travels and is saved: kebab-case, at most
 * `LANTERN_WORD_ID_MAX` characters. Not the closed list (see the file's
 * comment): `isWritableLanternWord` decides whether it may be written.
 */
export const LanternWordIdSchema = z
    .string()
    .min(1)
    .max(LANTERN_WORD_ID_MAX)
    .regex(/^[a-z0-9]+(?:-[a-z0-9]+)*$/)
    .meta({ description: 'A lantern word\'s id, from pmd-contracts\' `LANTERN_WORDS` (the client holds its text).' });

/** The wall's numbers (doc 92 §5). */
export const LANTERN_WALL = {
    /** Other players' lanterns `GET /pmd/lanterns` answers at most. */
    sampleSize: 16,
    /** The sample draws from lanterns written in the last this many days. */
    sampleWindowDays: 60,
    /** api-time's sweep deletes a lantern this many days after it was last written. */
    retentionDays: 90,
} as const;

/**
 * Keyed refusals of `PUT /pmd/lanterns/mine`, both 400. The code is the
 * refusal's `message` (the seeded routes' convention) and an i18n key a
 * client may turn into its own string. A refusal writes nothing.
 */
export const LANTERN_ERRORS = {
    /** `word` is not in the server's `LANTERN_WORDS`. */
    unknownWord: 'lanterns.unknown-word',
    /** `word` is listed but retired. */
    retiredWord: 'lanterns.word-retired',
} as const;

export const LANTERN_ERROR_CODES = Object.values(LANTERN_ERRORS);
export type LanternErrorCode = (typeof LANTERN_ERRORS)[keyof typeof LANTERN_ERRORS];

/** Why `word` may not be written (the server's refusal, the client's check), or null when it may. */
export function lanternWriteRefusal(word: string): LanternErrorCode | null {
    const def = BY_ID.get(word);
    if (def === undefined) return LANTERN_ERRORS.unknownWord;
    return def.retired === true ? LANTERN_ERRORS.retiredWord : null;
}

// ── wire shapes ─────────────────────────────────────────────────────────────

const InstantSchema = z.iso.datetime();

/** A game day key (`gameDayKey`): `YYYY-MM-DD`. */
const LanternDayKeySchema = z.string().regex(/^\d{4}-\d{2}-\d{2}$/);

/** One lantern on the wall: its word, and nothing about whose it is. */
export const LanternWallEntrySchema = z.object({
    word: LanternWordIdSchema,
});
export type LanternWallEntry = z.infer<typeof LanternWallEntrySchema>;

/**
 * `GET /pmd/lanterns`: the game day's sample. The same for every caller on a
 * game day, minus a signed-in caller's own lantern; no row id, account or
 * write time on any entry. Read it with `parseLanternWall`, which drops a
 * word this client does not know.
 */
export const LanternWallResponseSchema = z.object({
    /** The game day the sample is for (`gameDayKey`, on the server's clock). */
    dayKey: LanternDayKeySchema,
    /** At most `LANTERN_WALL.sampleSize`, in the day's order; never a retired word. */
    lanterns: z.array(LanternWallEntrySchema).max(LANTERN_WALL.sampleSize),
    /** Lanterns written in the last `sampleWindowDays`, every account's, retired words left out. */
    lit: z.int().nonnegative(),
    /** The next game day's start (02:00 New York time), when the sample rolls. */
    nextRollAt: InstantSchema,
});
export type LanternWallResponse = z.infer<typeof LanternWallResponseSchema>;

/** The wall as a client holds it: every word one it knows. */
export interface LanternWall {
    dayKey: string;
    lanterns: { word: LanternWord }[];
    lit: number;
    nextRollAt: string;
}

/**
 * Reads a `GET /pmd/lanterns` body: null when it is not the wall's shape, and
 * a lantern whose word this client does not know (a newer server's) dropped,
 * not an error. A retired word still reads.
 */
export function parseLanternWall(body: unknown): LanternWall | null {
    const parsed = LanternWallResponseSchema.safeParse(body);
    if (!parsed.success) return null;
    const lanterns = parsed.data.lanterns.flatMap(entry => {
        const word = knownLanternWord(entry.word);
        return word === null ? [] : [{ word }];
    });
    return { dayKey: parsed.data.dayKey, lanterns, lit: parsed.data.lit, nextRollAt: parsed.data.nextRollAt };
}

/**
 * `PUT /pmd/lanterns/mine`: the account's one lantern, whole, so a retry is
 * the same request with the same result (no `Idempotency-Key`). api-time
 * refuses a word `lanternWriteRefusal` names with that code.
 */
export const PutMyLanternRequestSchema = z.object({
    /** In `LANTERN_WORDS` and not retired. */
    word: LanternWordIdSchema,
    /**
     * When the player wrote it, on the client's clock: a lantern queued
     * offline keeps the time it was written. The server clamps it to no
     * later than its own now, and keeps the later of this and the stored one.
     */
    writtenAt: InstantSchema,
    /** The save slot it was written from (a slot reset deletes its lantern). */
    saveSlot: SaveSlotIdSchema,
});
export type PutMyLanternRequest = z.infer<typeof PutMyLanternRequestSchema>;

/** The account's lantern as stored. */
export const MyLanternSchema = z.object({
    word: LanternWordIdSchema,
    /** The stored `writtenAt`, clamped: the later of the two writes. */
    writtenAt: InstantSchema,
    saveSlot: SaveSlotIdSchema,
});
export type MyLantern = z.infer<typeof MyLanternSchema>;

/**
 * `PUT /pmd/lanterns/mine`'s 200: the row as stored, which is a newer lantern
 * written elsewhere when the sent one was older.
 */
export const MyLanternResponseSchema = z.object({
    lantern: MyLanternSchema,
});
export type MyLanternResponse = z.infer<typeof MyLanternResponseSchema>;

// ── the save's own lantern ──────────────────────────────────────────────────

/** Bounds of the save's lantern record: a stamp, as the save's other stamps. */
const LANTERN_STAMP_MAX = 64;

/**
 * The player's own lantern, `profile.story.lantern` in each save slot
 * (doc 92 §6). Written on the device, offline too, and sent by the queue
 * after a landed save PUT. Optional on a loose record, so it needs no
 * save-schema version bump.
 */
export const StoryLanternSchema = z.object({
    word: LanternWordIdSchema,
    /** When the player wrote it: the `writtenAt` the queue sends. */
    writtenAt: z.string().max(LANTERN_STAMP_MAX),
    /** The game day it was written (`gameDayKey`): "once a game day" reads it. */
    dayKey: LanternDayKeySchema,
    /** The last 200's time; the lantern is pending while this is absent or older than `writtenAt`. */
    sentAt: z.string().max(LANTERN_STAMP_MAX).optional(),
});
export type StoryLantern = z.infer<typeof StoryLanternSchema>;

/** The save's lantern is waiting to be sent: never sent, or rewritten since. */
export function isLanternPending(lantern: StoryLantern): boolean {
    if (lantern.sentAt === undefined) return true;
    const sent = Date.parse(lantern.sentAt);
    const written = Date.parse(lantern.writtenAt);
    if (Number.isNaN(sent) || Number.isNaN(written)) return true;
    return sent < written;
}
