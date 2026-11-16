/**
 * Patch notes and their votes (api-time `PmdPatchNotesController` and
 * `PmdPatchNoteVotesController`, both under `pmd/patch-notes`): the public
 * mirror of pmd-online's GitHub Releases, and the thumbs on a note.
 */
import { defineRoute, doc, intParam } from '@singularity/http-contract';
import { CastWikiVoteSchema, PATCH_NOTE_LIMITS, PatchNotePageSchema, PatchNoteSchema, WikiVoteTallySchema } from '@singularity/pmd-contracts';
import { z } from 'zod';
import { PmdErrorResponse, optionalSession, pageQuery, session, signedIn, throttled } from '../pmd-common/schemas';

/**
 * `:tag`, as the routes take it: any string, no pipe. A tag longer than
 * `PATCH_NOTE_LIMITS.tagMax` is never stored, so it names no note (404, not
 * 400).
 */
const tagParams = () => z.object({
    tag: z.string().min(1).meta({ description: doc`
        The note's release tag, as \`tag\` on the list. A tag no mirrored note
        has, including any over ${PATCH_NOTE_LIMITS.tagMax} characters, is a 404.
    ` }),
});

export const pmdListPatchNotes = defineRoute({
    operationId: 'pmdListPatchNotes',
    method: 'get',
    path: '/pmd/patch-notes',
    tags: ['PmdPatchNotes'],
    security: optionalSession,
    summary: 'Patch notes, newest first',
    description: doc`
        Published, non-prerelease GitHub Releases of pmd-online, mirrored.
        Public. Keyset-paged by \`publishedAt\`, \`limit\` at most
        ${PATCH_NOTE_LIMITS.pageMax}. \`body\` is markdown, verbatim and
        unsanitised: rendering it safely is the client's job. Each note
        carries \`votes\`; \`mine\` is the caller's own vote, null for a guest.

        A guest's copy is the same for every guest, so it may be cached for a
        minute (\`Cache-Control: public, max-age=60\`, with \`Vary\` adding
        \`Authorization, Cookie\` so a browser that signs in stops reusing it).
        A signed-in reader's copy carries their own vote and is never cached
        (\`no-store\`).
    `,
    query: z.object({
        cursor: pageQuery().cursor,
        limit: intParam(z.int().min(1).max(PATCH_NOTE_LIMITS.pageMax)).default(PATCH_NOTE_LIMITS.pageDefault).meta({
            description: `Notes per page, at most ${PATCH_NOTE_LIMITS.pageMax}; absent is ${PATCH_NOTE_LIMITS.pageDefault}.`,
        }),
    }),
    responses: {
        200: {
            description: 'One page of notes, each with its tally',
            body: PatchNotePageSchema,
            headers: z.object({
                'Cache-Control': z.string().meta({ description: doc`
                    \`public, max-age=60\` for a guest; for a signed-in reader the
                    app's default, \`no-store, no-cache, must-revalidate,
                    proxy-revalidate\`.
                ` }),
                Vary: z.string().optional().meta({ description: 'On a guest\'s copy, includes `Authorization, Cookie`.' }),
            }),
        },
        400: { description: '`limit` is out of bounds, or `cursor` is not one this list issued', body: PmdErrorResponse },
        ...throttled('wiki-read'),
    },
});

export const pmdGetPatchNote = defineRoute({
    operationId: 'pmdGetPatchNote',
    method: 'get',
    path: '/pmd/patch-notes/{tag}',
    tags: ['PmdPatchNotes'],
    security: [],
    summary: 'One patch note, by its release tag',
    description: doc`
        Public, and the same for every reader, so it may be cached for a
        minute. Carries no \`votes\`: the board lists notes, and a note opened
        from the list already has its tally. A tag no mirrored note has is
        refused 404 with \`message\` \`patch_not_found\`.
    `,
    params: tagParams(),
    responses: {
        200: {
            description: 'The note',
            body: PatchNoteSchema,
            headers: z.object({
                'Cache-Control': z.string().meta({ description: 'Always `public, max-age=60`.' }),
            }),
        },
        404: { description: 'No note has that tag: `message` is `patch_not_found`', body: PmdErrorResponse },
        ...throttled('wiki-read'),
    },
});

export const pmdVoteOnPatchNote = defineRoute({
    operationId: 'pmdVoteOnPatchNote',
    method: 'put',
    path: '/pmd/patch-notes/{tag}/vote',
    tags: ['PmdPatchNotes'],
    security: session,
    summary: 'Cast your vote on a patch note, or change it',
    description: doc`
        One vote per account per note: a second \`PUT\` replaces the first.
        Casting the vote you already have changes nothing. Answers the note's
        tally after the write, your own vote included in \`up\`/\`down\`.

        A tag the mirror does not hold is 404 with \`message\`
        \`vote_target_not_found\`. Votes are keyed by tag and outlive the note:
        one taken out of the mirror keeps its votes, and shows them again if
        its tag comes back.
    `,
    params: tagParams(),
    body: CastWikiVoteSchema,
    responses: {
        200: { description: 'The note\'s tally after the vote', body: WikiVoteTallySchema },
        400: { description: '`value` is not `up` or `down`', body: PmdErrorResponse },
        ...signedIn,
        404: { description: 'No mirrored patch note has that tag: `message` is `vote_target_not_found`', body: PmdErrorResponse },
        ...throttled('wiki-vote'),
    },
});

export const pmdRemovePatchNoteVote = defineRoute({
    operationId: 'pmdRemovePatchNoteVote',
    method: 'delete',
    path: '/pmd/patch-notes/{tag}/vote',
    tags: ['PmdPatchNotes'],
    security: session,
    summary: 'Remove your vote from a patch note',
    description: doc`
        Idempotent: removing a vote you never cast succeeds. Answers the
        note's tally after the removal. A tag the mirror does not hold is 404
        with \`message\` \`vote_target_not_found\`.
    `,
    params: tagParams(),
    responses: {
        200: { description: 'The note\'s tally after the removal', body: WikiVoteTallySchema },
        ...signedIn,
        404: { description: 'No mirrored patch note has that tag: `message` is `vote_target_not_found`', body: PmdErrorResponse },
        ...throttled('wiki-vote'),
    },
});

export const pmdPatchNotesRoutes = [pmdListPatchNotes, pmdGetPatchNote, pmdVoteOnPatchNote, pmdRemovePatchNoteVote] as const;
