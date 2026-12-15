import assert from 'node:assert/strict';
import { it } from 'node:test';
import {
    OwnStorySuggestionPageSchema,
    OwnStorySuggestionSchema,
    STORY_SUGGESTION_ERRORS,
    STORY_SUGGESTION_ERROR_CODES,
    STORY_SUGGESTION_LIMITS,
    STORY_SUGGESTION_OUTDATED_REASONS,
    StorySuggestionOutdatedReasonSchema,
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

    const own = {
        id: '6f9619ff-8b86-4d11-b42d-00c04fc964ff',
        key: body.key,
        locale: 'en',
        current: body.current,
        text: body.text,
        note: null,
        status: 'pending',
        createdAt: '2026-12-07T12:00:00.000Z',
        updatedAt: '2026-12-08T09:30:00.000Z',
        outdated: false,
        outdatedReason: null,
    };

    await it('parses a suggestion in its author\'s own list', () => {
        assert.deepEqual(OwnStorySuggestionSchema.parse(own), own);
        assert.deepEqual(STORY_SUGGESTION_OUTDATED_REASONS, ['line_changed', 'line_removed']);
        assert.equal(StorySuggestionOutdatedReasonSchema.safeParse('edited').success, false);
        for (const missing of ['updatedAt', 'outdated', 'outdatedReason']) {
            const { [missing]: _omitted, ...partial } = own as Record<string, unknown>;
            assert.equal(OwnStorySuggestionSchema.safeParse(partial).success, false, missing);
        }
    });

    await it('strips the admin\'s review from the author\'s row', () => {
        const admin = {
            ...own,
            status: 'rejected',
            reviewNote: 'Too long for the box',
            reviewedBy: 1,
            reviewer: 'owner',
            reviewedAt: '2026-12-08T09:30:00.000Z',
            approvedText: 'Stars align.',
            pullRequestUrl: 'https://github.com/example/pull/1',
            pullRequestNumber: 1,
            userId: 42,
        };
        const parsed = OwnStorySuggestionSchema.parse(admin);
        assert.deepEqual(Object.keys(parsed).sort(), Object.keys(own).sort());
    });

    await it('reports outdated only on a pending row, with a reason exactly when it is', () => {
        const accepts = (row: Record<string, unknown>): boolean => OwnStorySuggestionSchema.safeParse({ ...own, ...row }).success;
        // Pending: fits, outdated for either reason, or unknown while the text cannot be read.
        assert.ok(accepts({ status: 'pending', outdated: false, outdatedReason: null }));
        for (const reason of STORY_SUGGESTION_OUTDATED_REASONS) assert.ok(accepts({ status: 'pending', outdated: true, outdatedReason: reason }), reason);
        assert.ok(accepts({ status: 'pending', current: null, outdated: true, outdatedReason: 'line_changed' }));
        assert.ok(accepts({ status: 'pending', outdated: null, outdatedReason: null }));
        // A reason needs outdated: true, and outdated: true needs a reason.
        assert.equal(accepts({ status: 'pending', outdated: true, outdatedReason: null }), false);
        assert.equal(accepts({ status: 'pending', outdated: false, outdatedReason: 'line_changed' }), false);
        assert.equal(accepts({ status: 'pending', outdated: null, outdatedReason: 'line_removed' }), false);
        assert.equal(accepts({ status: 'pending', outdated: true, outdatedReason: 'edited' }), false);
        // Reviewed: always outdated false, never unknown, never a reason.
        for (const status of ['approved', 'rejected']) {
            assert.ok(accepts({ status, outdated: false, outdatedReason: null }), status);
            assert.equal(accepts({ status, outdated: true, outdatedReason: 'line_changed' }), false, status);
            assert.equal(accepts({ status, outdated: null, outdatedReason: null }), false, status);
        }
    });

    await it('pages the author\'s list', () => {
        const page = { items: [own, { ...own, id: '7f9619ff-8b86-4d11-b42d-00c04fc964ff', status: 'approved' }], nextCursor: 'abc', hasMore: true };
        assert.deepEqual(OwnStorySuggestionPageSchema.parse(page), page);
        assert.equal(OwnStorySuggestionPageSchema.safeParse({ ...page, items: [{ ...own, status: 'approved', outdated: null }] }).success, false);
    });

    await it('publishes the list of my suggestions: GET /mine, signed in, paged, on the global throttle', () => {
        const route = pmdStory.pmdListMyStorySuggestions;
        assert.ok(pmdRoutes.includes(route));
        assert.equal(route.method, 'get');
        assert.equal(route.path, '/pmd/story/suggestions/mine');
        assert.deepEqual(route.tags, ['PmdStory']);
        assert.deepEqual(route.security, [{ cookieAuth: [] }]);
        assert.deepEqual(Object.keys(route.responses).sort(), ['200', '400', '401']);
        assert.equal(route.responses[200].body, OwnStorySuggestionPageSchema);
        assert.deepEqual(Object.keys(route.query.shape).sort(), ['cursor', 'limit']);
        assert.match(route.description, /own/);
    });

    await it('publishes withdraw: DELETE /{id}, author-only, 404 for another player\'s, 409 once reviewed', () => {
        const route = pmdStory.pmdWithdrawStorySuggestion;
        assert.ok(pmdRoutes.includes(route));
        assert.equal(route.method, 'delete');
        assert.equal(route.path, '/pmd/story/suggestions/{id}');
        assert.deepEqual(route.security, [{ cookieAuth: [] }]);
        assert.deepEqual(Object.keys(route.params.shape), ['id']);
        assert.equal(route.params.safeParse({ id: own.id }).success, true);
        assert.equal(route.params.safeParse({ id: '42' }).success, false);
        assert.deepEqual(Object.keys(route.responses).sort(), ['204', '400', '401', '404', '409', '429']);
        assert.equal('403' in route.responses, false);
        assert.match(route.responses[404].description, new RegExp(STORY_SUGGESTION_ERRORS.notFound));
        assert.match(route.responses[409].description, new RegExp(STORY_SUGGESTION_ERRORS.notPending));
        assert.match(route.responses[429].description, /story-suggest/);
        assert.deepEqual(pmdStory.pmdStoryRoutes, [pmdStory.pmdSubmitStorySuggestion, pmdStory.pmdListMyStorySuggestions, route]);
    });

    await it('publishes the submit route and the schemas as components', () => {
        assert.ok(pmdRoutes.includes(pmdStory.pmdSubmitStorySuggestion));
        assert.equal(pmdStory.pmdSubmitStorySuggestion.path, '/pmd/story/suggestions');
        assert.equal(pmdSchemas.PmdSubmitStorySuggestion, SubmitStorySuggestionSchema);
        assert.equal(pmdSchemas.PmdStorySuggestion, StorySuggestionSchema);
        assert.equal(pmdSchemas.PmdOwnStorySuggestion, OwnStorySuggestionSchema);
        assert.equal(pmdSchemas.PmdOwnStorySuggestionPage, OwnStorySuggestionPageSchema);
        assert.equal(pmdSchemas.PmdStorySuggestionOutdatedReason, StorySuggestionOutdatedReasonSchema);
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
