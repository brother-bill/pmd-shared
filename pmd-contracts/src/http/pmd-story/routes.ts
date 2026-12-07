/**
 * Story-script suggestions (api-time `PmdStorySuggestionsController`, under
 * `pmd/story`): a signed-in player's proposed wording for one line of the
 * game's text. The admin queue that reviews them is api-time's own
 * (`/admin/pmd/story/*`, in @singularity/contracts).
 */
import { defineRoute, doc } from '@singularity/http-contract';
import { STORY_SUGGESTION_LIMITS, StorySuggestionSchema, SubmitStorySuggestionSchema } from '../../core';
import { PmdErrorResponse, session, signedIn, throttled } from '../pmd-common/schemas';

export const pmdSubmitStorySuggestion = defineRoute({
    operationId: 'pmdSubmitStorySuggestion',
    method: 'post',
    path: '/pmd/story/suggestions',
    tags: ['PmdStory'],
    security: session,
    summary: 'Suggest a better wording for one line of the game\'s text',
    description: doc`
        A line is a translation \`key\` in one \`locale\`. \`current\` is the
        line as the page showed it (null for a translation the locale does
        not have yet); \`text\` is the suggested line, 1 to
        ${STORY_SUGGESTION_LIMITS.textMax} characters, verbatim, not only
        whitespace, not the line as it already reads, and with no HTML tag
        the line does not already carry. \`note\` is an optional word to the
        reviewer, up to ${STORY_SUGGESTION_LIMITS.noteMax} characters.

        The suggestion waits for the owner's review; an approved one becomes
        part of a pull request on the game's text. A second suggestion for a
        line you already have one waiting on replaces the waiting one (same
        \`id\`). At most ${STORY_SUGGESTION_LIMITS.openPerUser} may wait per
        account: past that, 403 with \`message\`
        \`story_suggestion_cap_reached\`.

        The line is checked against the game's text on pmd-online's \`main\`
        (cached for a minute): a key its English does not have is 404
        \`story_line_not_found\`; a \`current\` that is no longer the line is 409
        \`story_line_changed\`, and the page should reload the line. When the
        text cannot be read at all, 503 \`story_text_unavailable\`.
    `,
    body: SubmitStorySuggestionSchema,
    responses: {
        201: { description: 'The suggestion, waiting for review', body: StorySuggestionSchema },
        400: { description: doc`
            Not a valid suggestion: a malformed key, an unknown locale, an
            empty or over-long line, or a note over the limit. Three arrive as
            issue messages: \`story_suggestion_unchanged\` (the line as it
            already reads), \`story_suggestion_empty\` (only whitespace) and
            \`story_suggestion_markup\` (an HTML tag the line does not have)
        `, body: PmdErrorResponse },
        ...signedIn,
        403: { description: `${STORY_SUGGESTION_LIMITS.openPerUser} suggestions already wait for review: \`message\` is \`story_suggestion_cap_reached\``, body: PmdErrorResponse },
        404: { description: 'The key is not a line of the game\'s English text: `message` is `story_line_not_found`', body: PmdErrorResponse },
        409: { description: 'The line no longer reads as `current`: `message` is `story_line_changed`', body: PmdErrorResponse },
        ...throttled('story-suggest'),
        503: { description: 'The game\'s text cannot be read right now: `message` is `story_text_unavailable`', body: PmdErrorResponse },
    },
});

export const pmdStoryRoutes = [pmdSubmitStorySuggestion] as const;
