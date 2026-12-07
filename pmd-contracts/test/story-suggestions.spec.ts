import assert from 'node:assert/strict';
import { it } from 'node:test';
import {
    STORY_SUGGESTION_ERRORS,
    STORY_SUGGESTION_ERROR_CODES,
    STORY_SUGGESTION_LIMITS,
    StorySuggestionSchema,
    SubmitStorySuggestionSchema,
    pmdRoutes,
    pmdSchemas,
    pmdStory,
    storySuggestionNewMarkup,
} from '../src';

const body = {
    key: 'story.act1.alakazam.0',
    locale: 'en' as const,
    current: 'The stars align. You came.',
    text: 'Stars align tonight / the one foretold has arrived / sit, the tea is warm',
};

/** The issue messages a refused body carries. */
function issues(value: unknown): string[] {
    const result = SubmitStorySuggestionSchema.safeParse(value);
    if (result.success) assert.fail('expected a refusal');
    return result.error.issues.map(issue => issue.message);
}

async function runTests(): Promise<void> {
    await it('accepts a suggestion for a line, with or without a note, and for a missing translation', () => {
        assert.deepEqual(SubmitStorySuggestionSchema.parse(body), body);
        assert.equal(SubmitStorySuggestionSchema.parse({ ...body, note: '  Alakazam speaks in haiku  ' }).note, 'Alakazam speaks in haiku');
        assert.equal(SubmitStorySuggestionSchema.parse({ ...body, locale: 'ja', current: null, text: '星が揃う' }).current, null);
    });

    await it('keeps the suggested line verbatim, edges included', () => {
        assert.equal(SubmitStorySuggestionSchema.parse({ ...body, text: ' …and then. ' }).text, ' …and then. ');
    });

    await it('refuses a line that is unchanged, only whitespace, or over the limit', () => {
        assert.deepEqual(issues({ ...body, text: body.current }), [STORY_SUGGESTION_ERRORS.unchanged]);
        assert.ok(issues({ ...body, text: '   ' }).includes(STORY_SUGGESTION_ERRORS.empty));
        issues({ ...body, text: '' });
        issues({ ...body, text: 'x'.repeat(STORY_SUGGESTION_LIMITS.textMax + 1) });
        SubmitStorySuggestionSchema.parse({ ...body, text: 'x'.repeat(STORY_SUGGESTION_LIMITS.textMax) });
        issues({ ...body, note: 'n'.repeat(STORY_SUGGESTION_LIMITS.noteMax + 1) });
    });

    await it('refuses a malformed key, an unknown locale, and a missing current', () => {
        issues({ ...body, key: 'story..act1' });
        issues({ ...body, key: 'story act1' });
        issues({ ...body, key: `story.${'k'.repeat(STORY_SUGGESTION_LIMITS.keyMax)}` });
        issues({ ...body, locale: 'fr' });
        const { current: _omitted, ...blind } = body;
        issues(blind);
    });

    await it('refuses an HTML tag the line does not already carry, and keeps one it does', () => {
        assert.deepEqual(issues({ ...body, text: 'The <b>stars</b> align.' }), [STORY_SUGGESTION_ERRORS.markup]);
        assert.deepEqual(issues({ ...body, text: 'Look <img src=x onerror=alert(1)>' }), [STORY_SUGGESTION_ERRORS.markup]);
        const bold = { ...body, current: 'The <b>stars</b> align.', text: 'The <b>stars</b> align at last.' };
        assert.equal(SubmitStorySuggestionSchema.parse(bold).text, bold.text);
        // Not tags: a heart and a comparison are prose.
        SubmitStorySuggestionSchema.parse({ ...body, text: 'You came <3 and 2 < 3' });
        assert.deepEqual(storySuggestionNewMarkup('<i>a</i>', '<i>a</i> <b>b</b>'), ['<b>', '</b>']);
        assert.deepEqual(storySuggestionNewMarkup(null, 'plain'), []);
    });

    await it('parses a suggestion as its author sees it', () => {
        const suggestion = {
            id: '6f9619ff-8b86-4d11-b42d-00c04fc964ff',
            key: body.key,
            locale: 'en',
            current: body.current,
            text: body.text,
            note: null,
            status: 'pending',
            createdAt: '2026-12-07T12:00:00.000Z',
        };
        assert.deepEqual(StorySuggestionSchema.parse(suggestion), suggestion);
        assert.equal(StorySuggestionSchema.safeParse({ ...suggestion, status: 'merged' }).success, false);
    });

    await it('publishes one signed-in route and its schemas as components', () => {
        assert.ok(pmdRoutes.includes(pmdStory.pmdSubmitStorySuggestion));
        assert.equal(pmdStory.pmdSubmitStorySuggestion.path, '/pmd/story/suggestions');
        assert.equal(pmdSchemas.PmdSubmitStorySuggestion, SubmitStorySuggestionSchema);
        assert.equal(pmdSchemas.PmdStorySuggestion, StorySuggestionSchema);
    });

    await it('exports unique snake_case error codes', () => {
        assert.equal(new Set(STORY_SUGGESTION_ERROR_CODES).size, STORY_SUGGESTION_ERROR_CODES.length);
        for (const code of STORY_SUGGESTION_ERROR_CODES) assert.match(code, /^[a-z]+(_[a-z]+)*$/);
    });
}

runTests().catch((error: unknown) => {
    console.error(error);
    process.exitCode = 1;
});
