import { z } from 'zod';

/**
 * Wiki votes (owner playtest, 2026-11-15): thumbs up / thumbs down on wiki
 * comments and on patch notes.
 *
 * The shape here is the *whole* wire contract, so api-time and the client can
 * be built against it independently.
 *
 * **Routes.** Two targets, the same verbs on each:
 *
 * - `PUT    /pmd/wiki/comments/:id/vote`   body `CastWikiVoteSchema`
 * - `DELETE /pmd/wiki/comments/:id/vote`
 * - `PUT    /pmd/patch-notes/:tag/vote`    body `CastWikiVoteSchema`
 * - `DELETE /pmd/patch-notes/:tag/vote`
 *
 * `PUT` casts the viewer's vote or changes it; `DELETE` removes it. Both
 * answer the target's tally (`WikiVoteTallySchema`) as it stands after the
 * write, and both are **idempotent**: casting the vote you already have, or
 * deleting a vote you never cast, succeeds and answers the same tally. Both
 * need a session — a guest cannot vote. There is **one vote per account per
 * target**: a second `PUT` replaces the first, it never adds to it.
 *
 * **Reads.** A comment and a patch note carry their tally as an optional
 * `votes` field (`WikiCommentSchema.votes`, `PatchNoteSchema.votes`). It is
 * optional so that a server or client older than this contract still parses
 * the other's answers; a client treats an absent tally as "no votes shown",
 * not as zero.
 *
 * This file imports nothing from `wiki.ts` or `patch-notes.ts`: they import
 * the tally from here, and the reverse edge would be a cycle.
 */

// ── values ──────────────────────────────────────────────────────────────────

/** A thumb: `up` or `down`. There is no neutral vote; removing one is `DELETE`. */
export const WikiVoteValueSchema = z.enum(['up', 'down']);
export type WikiVoteValue = z.infer<typeof WikiVoteValueSchema>;

// ── refusals ────────────────────────────────────────────────────────────────

/**
 * Keyed reasons a vote write was refused, in the wiki family's shape: the
 * code IS the exception message and is spelled `snake_case`, so a client reads
 * `error.message` and turns it into a string it owns.
 */
export const WIKI_VOTE_ERRORS = {
    /** 404 — no such comment, or no mirrored patch note with that tag. */
    targetNotFound: 'vote_target_not_found',
    /** 403 — voting on a comment you wrote yourself. */
    ownComment: 'vote_own_comment',
    /** 409 — voting on a comment that has been deleted. */
    targetDeleted: 'vote_target_deleted',
} as const;

export const WIKI_VOTE_ERROR_CODES = Object.values(WIKI_VOTE_ERRORS);
export type WikiVoteErrorCode = (typeof WIKI_VOTE_ERRORS)[keyof typeof WIKI_VOTE_ERRORS];

// ── wire shapes ─────────────────────────────────────────────────────────────

/**
 * A target's votes, as every vote route answers and every read carries.
 *
 * `up` and `down` count every account's vote **including the viewer's own**,
 * so a client renders them as they are and never adds `mine` on top. `mine`
 * is the viewer's vote, `null` when they have not voted — and always `null`
 * for a guest, who has no account to have voted with.
 */
export const WikiVoteTallySchema = z.object({
    up: z.number().int().nonnegative(),
    down: z.number().int().nonnegative(),
    mine: WikiVoteValueSchema.nullable(),
});
export type WikiVoteTally = z.infer<typeof WikiVoteTallySchema>;

/** The `PUT …/vote` body: the vote to cast, replacing any the viewer had. */
export const CastWikiVoteSchema = z.object({
    value: WikiVoteValueSchema,
});
export type CastWikiVoteRequest = z.infer<typeof CastWikiVoteSchema>;
