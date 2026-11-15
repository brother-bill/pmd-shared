import { z } from 'zod';
import { PageQuerySchema, pageOf } from './paging';
import { WikiVoteTallySchema } from './wiki-votes';

/**
 * Patch notes (owner, 2026-09-23).
 *
 * **GitHub Releases on brother-bill/pmd-online are the source of truth.** The
 * owner writes a release in GitHub's UI; api-time mirrors it (a `release`
 * webhook, plus a daily reconcile that heals any delivery it missed) and
 * serves the mirror publicly. The mirror exists because the repository is
 * private: players cannot read a release there, so a release's text only
 * reaches them through this surface.
 *
 * That is also why there is **no `url`** on a note. A link to the release
 * would 404 for everyone but the owner, and a link that works only for the
 * person who least needs it is worse than no link.
 *
 * Drafts and prereleases are never mirrored — a draft is unpublished by
 * definition, and a prerelease is the owner trying something out. That is what
 * `isPrerelease: false` records: not a flag a client branches on, but the
 * mirror's promise, stated in the shape.
 *
 * `body` is the release description exactly as written — **markdown, not
 * HTML, and not sanitised.** Rendering it safely is the client's job, the same
 * way escaping a wiki comment is.
 */

// ── tuning ──────────────────────────────────────────────────────────────────

export const PATCH_NOTE_LIMITS = {
    /**
     * Characters of release body the mirror keeps. GitHub allows far more
     * (125,000); a patch note longer than twenty thousand characters is a
     * changelog dump, not something a player reads, and a page of them has to
     * stay a sane response. A longer body is cut here at mirror time, not
     * refused — refusing would leave a published release with no note at all.
     */
    bodyMax: 20_000,

    /** A release name longer than this is cut; an absent one falls back to the tag. */
    titleMax: 200,

    /**
     * A git tag, as the note's public key. A tag longer than this is not
     * mirrored at all (a key cannot be truncated without colliding).
     */
    tagMax: 100,

    /** Ceiling on a page of notes — they carry whole bodies, like wiki comments. */
    pageMax: 20,

    /** What a client gets when it does not ask for a size. */
    pageDefault: 10,
} as const;

/**
 * Keyed refusals, in the wiki's shape: the code IS the exception message.
 * `notFound` is also what the wiki's `?patch=` filter answers for a tag with
 * no note (`WIKI_COMMENT_ERRORS.patchNotFound` is this same string).
 */
export const PATCH_NOTE_ERRORS = {
    /** 404 — no mirrored note has that tag. */
    notFound: 'patch_not_found',
    /** 503 — the reconcile could not read the full release list from GitHub. */
    githubUnavailable: 'patch_notes_github_unavailable',
} as const;

/**
 * The reserved `patch` filter value meaning "before the first release" — see
 * `WikiCommentListQuerySchema`. A release tagged literally `none` would be
 * shadowed by it; the owner's tags are versions, so that is not a real case.
 */
export const PATCH_NONE = 'none';

// ── the game version ────────────────────────────────────────────────────────

/**
 * A deploy's version string, as the game client knows it.
 *
 * `YYYY.MM.DD+<short sha>` for a deployed build (`2026.09.23+a1b2c3d`), or the
 * literal `dev` for a local one. Hex is accepted in either case because the
 * client is the one spelling it and git's lowercase is a convention, not a
 * rule this schema should reject a comment over.
 *
 * **Display and grouping only.** It is whatever the client says it is running
 * — stored verbatim, trusted for nothing. It says which build a player was
 * looking at when they wrote something; it proves nothing about it.
 */
export const GameVersionSchema = z
    .string()
    .max(32)
    .regex(/^(?:\d{4}\.\d{2}\.\d{2}\+[0-9a-fA-F]{7}|dev)$/, {
        error: 'game_version_invalid',
    });

// ── wire shapes ─────────────────────────────────────────────────────────────

/** A release's git tag — the public key of a note (`GET /pmd/patch-notes/:tag`). */
export const PatchNoteTagSchema = z.string().min(1).max(PATCH_NOTE_LIMITS.tagMax);

/** One patch note, as `GET /pmd/patch-notes` returns it. */
export const PatchNoteSchema = z.object({
    /** The release's git tag; the note's id in every URL. */
    tag: PatchNoteTagSchema,
    /** The release's name, or its tag when it has none. */
    title: z.string().max(PATCH_NOTE_LIMITS.titleMax),
    /** The release description: markdown, verbatim, unsanitised. */
    body: z.string().max(PATCH_NOTE_LIMITS.bodyMax),
    /** When the release was published (ISO-8601) — the note's place in time. */
    publishedAt: z.string(),
    /** Always false: prereleases are never mirrored. See the file header. */
    isPrerelease: z.literal(false),
    /**
     * Thumbs up/down on this note, per viewer (`mine`) — see `wiki-votes.ts`.
     * Optional so a server or client older than votes still parses; absent
     * means "no tally to show", not zero.
     */
    votes: WikiVoteTallySchema.optional(),
});
export type PatchNote = z.infer<typeof PatchNoteSchema>;

/** `GET /pmd/patch-notes?cursor&limit` — newest first, keyset paged. */
export const PatchNotePageQuerySchema = PageQuerySchema.extend({
    limit: z.coerce
        .number()
        .int()
        .min(1)
        .max(PATCH_NOTE_LIMITS.pageMax)
        .default(PATCH_NOTE_LIMITS.pageDefault),
});
export type PatchNotePageQuery = z.infer<typeof PatchNotePageQuerySchema>;

/** One page of notes, in the same `{ items, nextCursor, hasMore }` shape as the wiki. */
export const PatchNotePageSchema = pageOf(PatchNoteSchema);
export type PatchNotePage = z.infer<typeof PatchNotePageSchema>;

/** `POST /admin/pmd/patch-notes/sync` — what the reconcile changed. */
export const PatchNoteSyncResultSchema = z.object({
    inserted: z.number().int().nonnegative(),
    updated: z.number().int().nonnegative(),
    removed: z.number().int().nonnegative(),
    unchanged: z.number().int().nonnegative(),
});
export type PatchNoteSyncResult = z.infer<typeof PatchNoteSyncResultSchema>;
