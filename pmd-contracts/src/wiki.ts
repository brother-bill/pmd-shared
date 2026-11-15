import { z } from 'zod';
import { PageQuerySchema, pageOf } from './paging';
import { GameVersionSchema, PATCH_NOTE_ERRORS, PatchNoteTagSchema } from './patch-notes';
import { WikiVoteTallySchema } from './wiki-votes';

/**
 * Wiki comments (owner, 2026-09-21: "I want players who are logged into their
 * Google account to be able to leave comments at the bottom of the wiki …
 * limit comments to 100 per user total. Players should be able to reply to
 * comments (and to themselves)").
 *
 * The shape here is deliberately the *whole* contract: the client half is a
 * separate ticket and has nothing else to build against. Two things are worth
 * reading before using it.
 *
 * **Threading is two-level on the wire, arbitrary-depth in the data.** A
 * comment is either top-level (`rootId === null`) or a reply, and a reply
 * names both its `parentId` — whoever it answers, which may itself be a reply
 * — and its `rootId`, the top-level ancestor the whole thread hangs off. That
 * is what makes a thread one indexed range scan instead of a recursive walk:
 * `GET /pmd/wiki/comments` pages the roots and `…/:rootId/replies` pages one
 * thread flat, oldest-first, the way a conversation reads. A client that wants
 * to nest visually has `parentId` to do it with; a client that does not can
 * render the flat list and lose nothing.
 *
 * **A player never sees that a deleted comment existed** (owner, 2026-09-24,
 * from player feedback). The public reads leave deleted rows out, and every
 * `replyCount` they carry counts live rows only. The filter is in the QUERY,
 * so pages stay full and `hasMore` stays honest — a page thinned after the
 * fetch would come back short with a `hasMore` that no longer described it.
 * A deleted reply simply goes; its answers are already on the root's flat
 * thread and read as answers to the thread. A deleted root goes with its
 * thread when nothing live is left under it; when something is, the thread's
 * OLDEST live reply is listed in its place (its `rootId` still names the
 * thread, which is the id `…/:rootId/replies` takes) and is left off that
 * thread's own list.
 *
 * Deletion is still soft. A deleted comment is a TOMBSTONE — `deleted: true`,
 * empty `body` and `authorName` — in exactly two places: the moderation reads
 * under `/admin/pmd/wiki` (`pmd:moderate`), which list every row with its
 * place kept, and the answer to a `DELETE`, which tells the client which row
 * to take off its page.
 */

// ── tuning ──────────────────────────────────────────────────────────────────

export const WIKI_COMMENT_LIMITS = {
    /**
     * Characters per comment, after trimming. Long enough for a walkthrough
     * paragraph, short enough that a page of fifty is a small response.
     */
    bodyMax: 2000,

    /**
     * **Lifetime** comments per account, ever (the owner's "100 per user
     * total"). Counted over every row the user has posted *including the ones
     * they deleted* — a cap that only counted live rows would be undone by
     * delete-and-repost, which is exactly the loop a spammer runs.
     */
    perUserLifetime: 100,

    /**
     * Ceiling on a page of comments — lower than the register's
     * `PAGE_LIMIT_MAX`, because a page here carries bodies. Fifty comments of
     * 2,000 characters is already a 100 KB response.
     */
    pageMax: 50,

    /** What a client gets when it does not ask for a size. */
    pageDefault: 25,

    /** `topicId` is a client-authored slug; this bounds it, nothing more. */
    topicIdMax: 64,
} as const;

// ── refusals ────────────────────────────────────────────────────────────────

/**
 * Keyed reasons a comment write was refused, in the shape the market
 * established (`MARKET_ERROR_CODES`): the code IS the exception message, so a
 * client reads `error.message` and turns it into a string it owns. Prose is
 * never matched on, here or anywhere else in this epic.
 *
 * `comment_cap_reached` is the one the owner's ticket named, and the one with
 * a UI consequence — it is the only refusal a player can hit by being an
 * enthusiastic wiki contributor rather than by doing something odd, so it is
 * worth its own copy ("you have used all 100 of your comments") rather than a
 * generic failure toast.
 *
 * Spelled `snake_case` rather than the market's `kebab-case` because the
 * ticket spelled `comment_cap_reached` that way and the client is being built
 * against it; a family that disagrees with itself is worse than a family that
 * disagrees with its neighbour.
 */
export const WIKI_COMMENT_ERRORS = {
    /** 403 — the 100-comment lifetime cap, deleted comments included. */
    capReached: 'comment_cap_reached',
    /** 404 — no such comment (or no such parent). */
    notFound: 'comment_not_found',
    /** 403 — editing or deleting someone else's comment. */
    notYours: 'comment_not_yours',
    /** 409 — replying to a comment that has been deleted. */
    parentDeleted: 'comment_parent_deleted',
    /** 409 — editing a comment that has been deleted. */
    deleted: 'comment_deleted',
    /** 400 — `…/:rootId/replies` was given a reply's id, not a thread's. */
    notRoot: 'comment_not_root',
    /** 404 — `?patch=` named a tag with no mirrored patch note. */
    patchNotFound: PATCH_NOTE_ERRORS.notFound,
    /**
     * 400 — the body carries an HTML tag. Unlike the rest of this table this
     * one arrives as a Zod issue message (the body is refused by the shared
     * schema, before any handler runs), not as the exception message.
     */
    html: 'comment_html',
} as const;

export const WIKI_COMMENT_ERROR_CODES = Object.values(WIKI_COMMENT_ERRORS);
export type WikiCommentErrorCode = (typeof WIKI_COMMENT_ERRORS)[keyof typeof WIKI_COMMENT_ERRORS];

// ── the body ────────────────────────────────────────────────────────────────

/**
 * An HTML tag — `<b>`, `</div>`, `<img src=…>` — and deliberately not every
 * angle bracket. Players write `<3`, `a < b` and `-->` in comments about a
 * game, and a rule that ate those would be a bug the player experiences as
 * "the site lost my comment".
 */
const HTML_TAG = /<\/?[a-zA-Z][^>]*>/;

/**
 * A comment body: trimmed, non-empty, bounded, and plain text.
 *
 * **The tag check is a content rule, not the XSS defence.** The defence is
 * that this string is rendered as *text* — Angular interpolation escapes it —
 * and that has to stay true whatever this schema says, because the same rows
 * are read by anything else that ever touches the table. What the check buys
 * is a wiki whose comments are prose rather than markup, and a player told
 * "no HTML" at the point of writing instead of seeing their `<b>` rendered
 * literally afterwards.
 *
 * Trim happens before every length check, so a body of 2,000 characters
 * surrounded by whitespace is accepted and stored at 2,000 — and a body of
 * nothing but whitespace is refused rather than stored as an empty comment.
 */
export const WikiCommentBodySchema = z
    .string()
    .trim()
    .min(1)
    .max(WIKI_COMMENT_LIMITS.bodyMax)
    .refine(body => !HTML_TAG.test(body), { error: WIKI_COMMENT_ERRORS.html });

/**
 * Which wiki page a thread belongs to.
 *
 * The wiki is one page today and every comment posted against it carries
 * `null`. The field exists anyway because adding it later would mean
 * backfilling a column that decides which comments a page shows, and because
 * `null` is a perfectly good name for "the wiki" until there are two of them.
 * A reply never carries its own: it inherits its thread's, so a thread cannot
 * be split across topics by a client that asks for it.
 */
export const WikiTopicIdSchema = z.string().min(1).max(WIKI_COMMENT_LIMITS.topicIdMax);

// ── wire shapes ─────────────────────────────────────────────────────────────

/**
 * A comment as the API returns it.
 *
 * `authorName` is the author's **pseudonym** — `Brave Charizard #4821`,
 * derived from their user id and a server secret (`pseudonym.ts`) — and is
 * the *only* identity on this surface. It was the Google account's display
 * name until the owner read a byline carrying somebody's real first and last
 * name (2026-09-22); it must never be that again. There is no `userId` and no
 * email either: a wiki comment needs a name on it, and everything past that
 * would be a new profile surface the ticket explicitly does not want.
 *
 * `authorAvatar` is the species portrait that goes with the pseudonym — the
 * same word the name carries, so the picture and the label are one identity.
 * `null` on a tombstone, alongside the empty name.
 *
 * `isMine` is what the client renders edit/delete affordances from, so it is
 * computed per-viewer and is false for a guest. It is also false on a
 * tombstone, alongside the empty `authorName`: a deleted comment names nobody,
 * including its author, and a field that varied by viewer there would be a way
 * to ask "was this one mine" of a row that no longer says.
 */
export const WikiCommentSchema = z.object({
    id: z.string(),
    /** The wiki page this thread belongs to; `null` is today's single page. */
    topicId: z.string().nullable(),
    /** Whoever this answers — `null` for a top-level comment. */
    parentId: z.string().nullable(),
    /** The top-level ancestor — `null` when this *is* the top-level comment. */
    rootId: z.string().nullable(),
    /** Pseudonym, or `''` on a tombstone. Never an account's real name. */
    authorName: z.string(),
    /** Species for the byline portrait, or `null` on a tombstone. */
    authorAvatar: z.string().nullable(),
    /** True when the viewer wrote this and it is not deleted. */
    isMine: z.boolean(),
    /** The comment, or `''` on a tombstone. */
    body: z.string(),
    /**
     * A tombstone. Never true on a public read — only in the moderation view
     * and in a `DELETE`'s answer (see the header).
     */
    deleted: z.boolean(),
    /**
     * For a top-level comment, the size of its whole thread (every descendant,
     * which is exactly what `…/:rootId/replies` will return). For a reply, its
     * direct answers. Both are "what opens if you pull on this", which is the
     * only question a count here is asked. Live rows only on a public read;
     * the moderation view counts tombstones too.
     */
    replyCount: z.number().int().nonnegative(),
    createdAt: z.string(),
    /** When the author last edited it; `null` if never, and on a tombstone. */
    editedAt: z.string().nullable(),
    /**
     * The game build the author was running when they posted — see
     * `GameVersionSchema`. `null` when the client did not say (every comment
     * from before the field existed). Kept on a tombstone: it names neither
     * the author nor what they said, and a patch's thread keeps its shape.
     *
     * A plain bounded string here rather than `GameVersionSchema`, because
     * this is the OUTPUT: a stored value that a later, stricter pattern no
     * longer matched would otherwise fail the serializer for the whole page.
     * The pattern is enforced once, on the way in.
     */
    gameVersion: z.string().max(32).nullable().optional(),
    /**
     * Thumbs up/down on this comment, per viewer (`mine`) — see
     * `wiki-votes.ts`. Optional so a server or client older than votes still
     * parses; absent means "no tally to show", not zero.
     */
    votes: WikiVoteTallySchema.optional(),
});
export type WikiComment = z.infer<typeof WikiCommentSchema>;

/**
 * `?cursor&limit` for both comment lists.
 *
 * The shared `PageQuerySchema` with a smaller ceiling — see `pageMax`. The
 * cursor is the shared opaque one and is only ever echoed back from a
 * previous page's `nextCursor`.
 */
export const WikiCommentPageQuerySchema = PageQuerySchema.extend({
    limit: z.coerce
        .number()
        .int()
        .min(1)
        .max(WIKI_COMMENT_LIMITS.pageMax)
        .default(WIKI_COMMENT_LIMITS.pageDefault),
});
export type WikiCommentPageQuery = z.infer<typeof WikiCommentPageQuerySchema>;

/**
 * `GET /pmd/wiki/comments?topicId&patch&cursor&limit` — top-level, newest
 * first.
 *
 * `patch` narrows the roots to one patch's **window**: created at or after
 * that release's `publishedAt`, and before the next newer release's (open
 * ended for the newest). The window is by *when the comment was posted*, not
 * by its `gameVersion` — a player on a stale tab still posted during the
 * patch that was live. An unknown tag is `patch_not_found` (404).
 *
 * `patch=none` (`PATCH_NONE`) is the comments from before the first release,
 * which fall in no release's window — every comment, while no release exists.
 */
export const WikiCommentListQuerySchema = WikiCommentPageQuerySchema.extend({
    topicId: WikiTopicIdSchema.optional(),
    patch: PatchNoteTagSchema.optional(),
});

/** One page of comments — roots, or one thread's replies. */
export const WikiCommentPageSchema = pageOf(WikiCommentSchema);
export type WikiCommentPage = z.infer<typeof WikiCommentPageSchema>;

/**
 * `POST /pmd/wiki/comments`.
 *
 * `parentId` present makes it a reply — to anyone's comment including your
 * own, and including a comment that is itself a reply. When it is present
 * `topicId` is ignored and the parent's is inherited, because a reply that
 * could name its own topic could put half a thread on another page.
 */
export const PostWikiCommentSchema = z.object({
    topicId: WikiTopicIdSchema.optional(),
    parentId: z.uuid().optional(),
    body: WikiCommentBodySchema,
    /**
     * The build the player is running — validated, stored verbatim, used for
     * display and grouping only. A reply carries its own rather than
     * inheriting its thread's: the answer may be written on a later patch.
     */
    gameVersion: GameVersionSchema.optional(),
});
export type PostWikiCommentRequest = z.infer<typeof PostWikiCommentSchema>;

/** `PATCH /pmd/wiki/comments/:id` — your own, and only the body. */
export const EditWikiCommentSchema = z.object({
    body: WikiCommentBodySchema,
});
export type EditWikiCommentRequest = z.infer<typeof EditWikiCommentSchema>;
