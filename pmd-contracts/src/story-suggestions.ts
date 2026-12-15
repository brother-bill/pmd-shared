import { z } from 'zod';
import { pageOf } from './paging';
import { TRANSLATION_KEY_RE } from './translation-state';

/**
 * Story-script suggestions (#5818, owner 2026-12-06): a player proposes a
 * better wording for one line of the game's text, in one locale, and the
 * suggestion waits in an admin queue. An approved one is opened as a pull
 * request on pmd-online's i18n packs (the translation editor's changeset),
 * so nothing a player writes reaches the game without the owner merging it.
 *
 * A line is a translation key (`story.act1.intro.0`) and a locale (`en`,
 * `es`, `ja`), the same pair the packs and the admin translation editor use.
 * The page a player suggests from shows each line as pmd-online's `main`
 * holds it; the suggestion carries that text back as `current`, so the
 * server can tell a suggestion against today's line from one against a line
 * that has since changed (409 `story_line_changed`), and the reviewer's pull
 * request can say exactly what it replaces.
 *
 * Signed-in only: a suggestion is a player's, rate-limited per account and
 * capped per account while it waits (`openPerUser`). Sending a second
 * suggestion for a line you already have one waiting on REPLACES the waiting
 * one, so the queue holds at most one per player per line.
 */

// ── tuning ──────────────────────────────────────────────────────────────────

export const STORY_SUGGESTION_LIMITS = {
    /** A translation key's length, as the admin translation editor bounds it. */
    keyMax: 200,
    /**
     * Characters in a suggested line: the translation editor's per-value
     * ceiling, since an approved suggestion becomes one of its edits.
     */
    textMax: 4000,
    /** The line as the page showed it; the editor's `expected` ceiling. */
    currentMax: 20000,
    /** The optional note to the reviewer ("Alakazam speaks in haiku"). */
    noteMax: 500,
    /**
     * Suggestions one account may have waiting at once. A proofreader going
     * through an act line by line stays well inside it; a loop does not.
     * Approved and rejected ones stop counting.
     */
    openPerUser: 200,
} as const;

/** The locales a line can be suggested in: the source and its translations. */
export const STORY_SUGGESTION_LOCALES = ['en', 'es', 'ja'] as const;
export type StorySuggestionLocale = (typeof STORY_SUGGESTION_LOCALES)[number];

/** Where a suggestion is in the queue. */
export const STORY_SUGGESTION_STATUSES = ['pending', 'approved', 'rejected'] as const;
export type StorySuggestionStatus = (typeof STORY_SUGGESTION_STATUSES)[number];

/**
 * Why a waiting suggestion no longer fits the game's text (pmd-online doc 90
 * §13, PS-13), as the author's own list reports it:
 * - `line_changed`: the locale's string on pmd-online's `main` is no longer
 *   the suggestion's `current`. That includes a translation that was missing
 *   when the suggestion was sent (`current: null`) and exists now.
 * - `line_removed`: the game's English no longer has the key.
 */
export const STORY_SUGGESTION_OUTDATED_REASONS = ['line_changed', 'line_removed'] as const;
export type StorySuggestionOutdatedReason = (typeof STORY_SUGGESTION_OUTDATED_REASONS)[number];

// ── refusals ────────────────────────────────────────────────────────────────

/**
 * Keyed reasons a suggestion was refused, in the wiki's `snake_case` family.
 * All but `unchanged`, `empty` and `markup` arrive as the refusal's
 * `message`; those three are issue messages of the shared body schema, so
 * the client can show them before it sends anything.
 */
export const STORY_SUGGESTION_ERRORS = {
    /** 404 — the key is not a line of the game's English text. */
    lineNotFound: 'story_line_not_found',
    /** 409 — the line is no longer what `current` says; reload it and suggest again. */
    lineChanged: 'story_line_changed',
    /** 403 — `openPerUser` suggestions already waiting. */
    capReached: 'story_suggestion_cap_reached',
    /** 503 — the game's text cannot be read right now, so the line cannot be checked. */
    textUnavailable: 'story_text_unavailable',
    /** 400 — the suggestion is the line as it already reads. */
    unchanged: 'story_suggestion_unchanged',
    /** 400 — the suggestion is only whitespace. */
    empty: 'story_suggestion_empty',
    /** 400 — the suggestion carries an HTML tag the line does not already have. */
    markup: 'story_suggestion_markup',
    /**
     * 404 — withdraw: no suggestion has this id, or it is another player's.
     * The two answer alike, so a suggestion's id cannot be probed.
     */
    notFound: 'story_suggestion_not_found',
    /** 409 — withdraw: the suggestion has been reviewed (approved or rejected), so it stays. */
    notPending: 'story_suggestion_not_pending',
} as const;

export const STORY_SUGGESTION_ERROR_CODES = Object.values(STORY_SUGGESTION_ERRORS);
export type StorySuggestionErrorCode = (typeof STORY_SUGGESTION_ERRORS)[keyof typeof STORY_SUGGESTION_ERRORS];

// ── the body ────────────────────────────────────────────────────────────────

/** An HTML tag, as the wiki defines one: `<b>`, `</i>`, not `<3` or `a < b`. */
const HTML_TAG = /<\/?[a-zA-Z][^>]*>/g;

/**
 * The tags in `text` that `current` does not carry. A line that already has
 * markup (`<b>`) may keep it in a suggestion; a suggestion may not add any.
 * Whatever the packs hold is the game's text, rendered by the game, so the
 * only markup that may reach it is markup the line had before.
 */
export function storySuggestionNewMarkup(current: string | null, text: string): string[] {
    const allowed = new Set((current ?? '').match(HTML_TAG) ?? []);
    return [...new Set(text.match(HTML_TAG) ?? [])].filter(tag => !allowed.has(tag));
}

export const StorySuggestionLocaleSchema = z.enum(STORY_SUGGESTION_LOCALES);
export const StorySuggestionStatusSchema = z.enum(STORY_SUGGESTION_STATUSES);
export const StorySuggestionOutdatedReasonSchema = z.enum(STORY_SUGGESTION_OUTDATED_REASONS);

/** A line's key: the packs' dotted key, bounded. */
export const StorySuggestionKeySchema = z.string().max(STORY_SUGGESTION_LIMITS.keyMax).regex(TRANSLATION_KEY_RE);

/**
 * The suggested line, verbatim. Not trimmed: a pack value's edges can be
 * deliberate, and the reviewer approves the exact string. Only a line of
 * nothing but whitespace is refused.
 */
export const StorySuggestionTextSchema = z
    .string()
    .min(1)
    .max(STORY_SUGGESTION_LIMITS.textMax)
    .refine(text => text.trim().length > 0, { error: STORY_SUGGESTION_ERRORS.empty });

/** A note to the reviewer, trimmed; empty is the same as none. */
export const StorySuggestionNoteSchema = z.string().trim().max(STORY_SUGGESTION_LIMITS.noteMax);

/**
 * `POST /pmd/story/suggestions`.
 *
 * `current` is the line as the page showed it: the locale's string, or null
 * when the locale has none yet (suggesting a missing translation). It must
 * still be what pmd-online's `main` holds, or the suggestion is refused 409
 * `story_line_changed`.
 */
export const SubmitStorySuggestionSchema = z
    .object({
        key: StorySuggestionKeySchema,
        locale: StorySuggestionLocaleSchema,
        current: z.string().max(STORY_SUGGESTION_LIMITS.currentMax).nullable(),
        text: StorySuggestionTextSchema,
        note: StorySuggestionNoteSchema.optional(),
    })
    .superRefine((body, ctx) => {
        if (body.text === body.current) {
            ctx.addIssue({ code: 'custom', path: ['text'], message: STORY_SUGGESTION_ERRORS.unchanged });
        }
        if (storySuggestionNewMarkup(body.current, body.text).length > 0) {
            ctx.addIssue({ code: 'custom', path: ['text'], message: STORY_SUGGESTION_ERRORS.markup });
        }
    });
export type SubmitStorySuggestionRequest = z.infer<typeof SubmitStorySuggestionSchema>;

// ── wire shapes ─────────────────────────────────────────────────────────────

/**
 * A suggestion as its author sees it. No author field: the only reader of
 * this shape is the author, and the admin queue has its own.
 */
export const StorySuggestionSchema = z.object({
    id: z.string(),
    key: z.string(),
    locale: StorySuggestionLocaleSchema,
    /** The line as it read when the suggestion was sent; null for a missing translation. */
    current: z.string().nullable(),
    text: z.string(),
    /** The note to the reviewer, or null. */
    note: z.string().nullable(),
    status: StorySuggestionStatusSchema,
    createdAt: z.string(),
});
export type StorySuggestion = z.infer<typeof StorySuggestionSchema>;

/**
 * A suggestion in its author's own list (`GET /pmd/story/suggestions/mine`):
 * the suggestion, when it last changed, and whether it still fits the game's
 * text.
 *
 * - `updatedAt`: when the row last changed: sent, replaced by a second
 *   suggestion for the same line, or reviewed.
 * - `outdated`: for a `pending` suggestion, whether the line it was written
 *   against has changed on pmd-online's `main` since (`outdatedReason` says
 *   how), or `null` when the game's text cannot be read right now (the list
 *   still answers). An approved or rejected suggestion is never outdated:
 *   it is `false`, whatever the line reads today.
 * - `outdatedReason`: set exactly when `outdated` is `true`.
 *
 * Statuses stay the wire's `pending`, `approved` and `rejected` (the game's
 * list labels them waiting, accepted and rejected). The shape carries nothing
 * from the admin's review: no review note (never shown to the player), no
 * reviewer, no approved text and no pull request. Keys outside it are
 * stripped on parse.
 */
export const OwnStorySuggestionSchema = StorySuggestionSchema.extend({
    updatedAt: z.string(),
    outdated: z.boolean().nullable(),
    outdatedReason: StorySuggestionOutdatedReasonSchema.nullable(),
}).superRefine((row, ctx) => {
    if (row.status !== 'pending' && row.outdated !== false) {
        ctx.addIssue({ code: 'custom', path: ['outdated'], message: 'only a pending suggestion can be outdated; a reviewed one is always false' });
    }
    if ((row.outdated === true) !== (row.outdatedReason !== null)) {
        ctx.addIssue({ code: 'custom', path: ['outdatedReason'], message: 'outdatedReason is set exactly when outdated is true' });
    }
});
export type OwnStorySuggestion = z.infer<typeof OwnStorySuggestionSchema>;

/** A page of the author's own suggestions, newest first (`createdAt`, then `id`). */
export const OwnStorySuggestionPageSchema = pageOf(OwnStorySuggestionSchema);
export type OwnStorySuggestionPage = z.infer<typeof OwnStorySuggestionPageSchema>;
