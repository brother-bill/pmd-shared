import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, it } from 'node:test';
import {
    LANTERN_ERRORS,
    LANTERN_ERROR_CODES,
    LANTERN_WALL,
    LANTERN_WORDS,
    LANTERN_WORD_GROUPS,
    LANTERN_WORD_IDS,
    LANTERN_WORD_ID_MAX,
    LanternWallResponseSchema,
    LanternWordIdSchema,
    LanternWordSchema,
    MyLanternResponseSchema,
    PmdProfileSchema,
    PmdStoryRecordSchema,
    PutMyLanternRequestSchema,
    StoryLanternSchema,
    gameDayKey,
    isLanternPending,
    isLanternWord,
    isWritableLanternWord,
    knownLanternWord,
    lanternWordDef,
    lanternWriteRefusal,
    parseLanternWall,
    pmdSchemas,
    writableLanternWords,
} from '../src';

/** The released vocabulary (`test/fixtures/lantern-words.json`): append-only. */
const RELEASED = (
    JSON.parse(readFileSync(resolve(__dirname, '../../test/fixtures/lantern-words.json'), 'utf8')) as {
        words: { id: string; group: string }[];
    }
).words;

const AT = '2026-12-15T07:00:00.000Z';

const wall = (words: string[]) => ({
    dayKey: '2026-12-15',
    lanterns: words.map(word => ({ word })),
    lit: 214,
    nextRollAt: '2026-12-16T07:00:00.000Z',
});

void describe('the lantern vocabulary', () => {
    void it('is append-only: it begins with every released word, in order and group, and the snapshot holds all of it', () => {
        const current = LANTERN_WORDS.map(({ id, group }) => ({ id, group }));
        assert.deepEqual(current.slice(0, RELEASED.length), RELEASED, 'a released word was removed, renamed, regrouped or reordered');
        assert.equal(
            current.length,
            RELEASED.length,
            'a word was appended: append it to test/fixtures/lantern-words.json too, so the next change is held to it',
        );
    });

    void it('is doc 92\'s forty, in six groups in the picker\'s order, with blank last', () => {
        assert.equal(LANTERN_WORDS.length, 40);
        assert.deepEqual(LANTERN_WORD_IDS, LANTERN_WORDS.map(word => word.id));
        assert.equal(new Set(LANTERN_WORD_IDS).size, LANTERN_WORD_IDS.length, 'ids are unique');
        assert.deepEqual([...LANTERN_WORD_GROUPS], ['things', 'food', 'places', 'light', 'days', 'bonds']);
        // Grouped contiguously, in the groups' order.
        const order = LANTERN_WORDS.map(word => LANTERN_WORD_GROUPS.indexOf(word.group));
        assert.deepEqual(order, [...order].sort((a, b) => a - b));
        assert.deepEqual(new Set(order).size, LANTERN_WORD_GROUPS.length);
        assert.equal(LANTERN_WORD_IDS.at(-1), 'blank');
    });

    void it('has ids the wire and the table can carry', () => {
        for (const id of LANTERN_WORD_IDS) {
            assert.ok(id.length <= LANTERN_WORD_ID_MAX, id);
            assert.equal(LanternWordIdSchema.safeParse(id).success, true, id);
        }
    });

    void it('retires nothing yet, so every listed word is writable', () => {
        assert.deepEqual(writableLanternWords().map(word => word.id), LANTERN_WORD_IDS);
        for (const id of LANTERN_WORD_IDS) {
            assert.equal(isLanternWord(id), true, id);
            assert.equal(isWritableLanternWord(id), true, id);
            assert.equal(lanternWriteRefusal(id), null, id);
            assert.equal(lanternWordDef(id)?.id, id);
        }
    });

    void it('knows no other word, and refuses one keyed lanterns.unknown-word', () => {
        for (const id of ['', 'zebra', 'OLD-SIGN', 'old_sign', 'constructor', 'toString']) {
            assert.equal(isLanternWord(id), false, id);
            assert.equal(isWritableLanternWord(id), false, id);
            assert.equal(knownLanternWord(id), null, id);
            assert.equal(lanternWordDef(id), undefined, id);
            assert.equal(lanternWriteRefusal(id), LANTERN_ERRORS.unknownWord, id);
            assert.equal(LanternWordSchema.safeParse(id).success, false, id);
        }
        for (const value of [undefined, null, 7, { id: 'acorn' }]) {
            assert.equal(isLanternWord(value), false);
            assert.equal(isWritableLanternWord(value), false);
        }
        assert.equal(knownLanternWord('acorn'), 'acorn');
        assert.equal(LanternWordSchema.parse('blank'), 'blank');
    });

    void it('has two keyed refusals', () => {
        assert.deepEqual(LANTERN_ERRORS, { unknownWord: 'lanterns.unknown-word', retiredWord: 'lanterns.word-retired' });
        assert.deepEqual(LANTERN_ERROR_CODES, ['lanterns.unknown-word', 'lanterns.word-retired']);
    });

    void it('keeps the wall\'s numbers: 16 a day from 60 days, swept after 90, so the sweep never takes a row the sample reads', () => {
        assert.deepEqual(LANTERN_WALL, { sampleSize: 16, sampleWindowDays: 60, retentionDays: 90 });
    });
});

void describe('GET /pmd/lanterns: the wall', () => {
    void it('round-trips, and names nobody: an entry is its word alone', () => {
        const body = wall(['acorn', 'blank']);
        assert.deepEqual(LanternWallResponseSchema.parse(body), body);
        const stripped = LanternWallResponseSchema.parse({
            ...body,
            lanterns: [{ word: 'acorn', userId: 7, id: 3, writtenAt: AT, alias: 'Brave Charizard' }],
        });
        assert.deepEqual(stripped.lanterns, [{ word: 'acorn' }]);
    });

    void it('holds at most sampleSize lanterns, a day key, a count and an instant', () => {
        const full = Array.from({ length: LANTERN_WALL.sampleSize }, () => 'dusk');
        assert.equal(LanternWallResponseSchema.safeParse(wall(full)).success, true);
        assert.equal(LanternWallResponseSchema.safeParse(wall([...full, 'dusk'])).success, false);
        assert.equal(LanternWallResponseSchema.safeParse({ ...wall([]), dayKey: AT }).success, false);
        assert.equal(LanternWallResponseSchema.safeParse({ ...wall([]), lit: -1 }).success, false);
        assert.equal(LanternWallResponseSchema.safeParse({ ...wall([]), lit: 1.5 }).success, false);
        assert.equal(LanternWallResponseSchema.safeParse({ ...wall([]), nextRollAt: 'tomorrow' }).success, false);
        assert.equal(LanternWallResponseSchema.safeParse(wall(['Free text, never'])).success, false);
    });

    void it('is parsed leniently: a word this client does not know is dropped, not an error', () => {
        const parsed = parseLanternWall(wall(['acorn', 'a-word-from-next-year', 'blank']));
        assert.deepEqual(parsed, { ...wall(['acorn', 'blank']), lit: 214 });
        assert.deepEqual(parseLanternWall(wall([])), wall([]));
    });

    void it('answers null for a body that is not the wall', () => {
        for (const body of [null, 'wall', {}, { ...wall([]), lanterns: 'acorn' }, wall(['Not An Id'])]) {
            assert.equal(parseLanternWall(body), null, JSON.stringify(body));
        }
    });

    void it('keys the sample by the game day', () => {
        const body = { ...wall([]), dayKey: gameDayKey(new Date(AT)) };
        assert.equal(LanternWallResponseSchema.safeParse(body).success, true);
    });
});

void describe('PUT /pmd/lanterns/mine', () => {
    const request = { word: 'blue-step', writtenAt: AT, saveSlot: 2 };

    void it('takes the whole lantern: a word id, when it was written and the slot', () => {
        assert.deepEqual(PutMyLanternRequestSchema.parse(request), request);
        assert.deepEqual(Object.keys(PutMyLanternRequestSchema.shape).sort(), ['saveSlot', 'word', 'writtenAt']);
        for (const bad of [
            { ...request, saveSlot: 3 },
            { ...request, writtenAt: 'yesterday' },
            { ...request, word: '' },
            { ...request, word: 'x'.repeat(LANTERN_WORD_ID_MAX + 1) },
            { ...request, word: 'the blue step' },
            { word: 'blue-step', saveSlot: 1 },
        ]) {
            assert.equal(PutMyLanternRequestSchema.safeParse(bad).success, false, JSON.stringify(bad));
        }
    });

    void it('carries an unknown word to the server, which refuses it by its key', () => {
        const unknown = { ...request, word: 'a-word-from-next-year' };
        assert.equal(PutMyLanternRequestSchema.safeParse(unknown).success, true);
        assert.equal(lanternWriteRefusal(unknown.word), LANTERN_ERRORS.unknownWord);
    });

    void it('answers the row as stored', () => {
        const body = { lantern: request };
        assert.deepEqual(MyLanternResponseSchema.parse(body), body);
        assert.deepEqual(MyLanternResponseSchema.parse({ lantern: { ...request, userId: 7, id: 1 } }), body);
    });
});

void describe('the save\'s own lantern (story.lantern)', () => {
    const lantern = { word: 'old-well', writtenAt: AT, dayKey: '2026-12-15' };

    void it('is optional on the story record and round-trips through it', () => {
        const record = { beats: { 'act2.jirachi-day-4': true }, choices: {}, witnessed: {} };
        assert.deepEqual(PmdStoryRecordSchema.parse(record), record);
        assert.deepEqual(PmdStoryRecordSchema.parse({ ...record, lantern }), { ...record, lantern });
        const sent = { ...lantern, sentAt: '2026-12-15T07:05:00.000Z' };
        assert.deepEqual(PmdStoryRecordSchema.parse({ ...record, lantern: sent }).lantern, sent);
    });

    void it('keeps a word a newer client knows, so the save is never refused for it', () => {
        const newer = { ...lantern, word: 'a-word-from-next-year' };
        assert.deepEqual(StoryLanternSchema.parse(newer), newer);
    });

    void it('refuses a lantern that is not one', () => {
        for (const bad of [
            { ...lantern, word: 'Free text' },
            { ...lantern, dayKey: AT },
            { word: 'acorn', writtenAt: AT },
            'acorn',
        ]) {
            assert.equal(PmdStoryRecordSchema.safeParse({ beats: {}, lantern: bad }).success, false, JSON.stringify(bad));
        }
    });

    void it('rides the profile', () => {
        const shape = PmdProfileSchema.shape.story;
        assert.equal(shape.safeParse({ beats: {}, choices: {}, witnessed: {}, lantern }).success, true);
    });

    void it('is pending until sent, and again once rewritten', () => {
        assert.equal(isLanternPending(lantern), true);
        assert.equal(isLanternPending({ ...lantern, sentAt: '2026-12-15T07:05:00.000Z' }), false);
        assert.equal(isLanternPending({ ...lantern, sentAt: AT }), false, 'sent at the very instant it was written');
        assert.equal(isLanternPending({ ...lantern, sentAt: '2026-12-15T06:00:00.000Z' }), true, 'rewritten since the last send');
        assert.equal(isLanternPending({ ...lantern, sentAt: 'garbled' }), true);
    });
});

void describe('the lantern components', () => {
    void it('are pmdSchemas\' own', () => {
        assert.equal(pmdSchemas.PmdLanternWallResponse, LanternWallResponseSchema);
        assert.equal(pmdSchemas.PmdPutMyLanternRequest, PutMyLanternRequestSchema);
        assert.equal(pmdSchemas.PmdMyLanternResponse, MyLanternResponseSchema);
        assert.equal(pmdSchemas.PmdLanternWordId, LanternWordIdSchema);
        assert.equal(pmdSchemas.PmdStoryLantern, StoryLanternSchema);
    });
});
