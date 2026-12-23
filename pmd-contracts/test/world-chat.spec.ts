import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import {
    CHAT_FILTERED_WORDS,
    CHAT_FILTER_GLYPHS,
    WORLD_CHAT_KINDS_DEFAULT,
    WORLD_CHAT_TEXT_MAX_CHARS,
    WorldClientFrameSchema,
    filterChatText,
    parseWorldClientFrame,
} from '../src';

/**
 * Audit WORLD-03: the word filter both pmd-online and the world relay run on
 * free text, and the `report` frame. The filter cases are pmd-online's own
 * `chat-filter.spec.ts`, so the shared copy is held to what the client did.
 */
async function runTests(): Promise<void> {
    await describe('filterChatText: the client’s cases', async () => {
        await it('replaces filtered words with glyphs, case-insensitively', () => {
            assert.equal(filterChatText('what the fuck'), 'what the ♪♪♪');
            assert.equal(filterChatText('SHIT happens'), '♪♪♪ happens');
        });

        await it('catches digit/symbol substitutions and repeats', () => {
            assert.equal(filterChatText('sh1t'), '♪♪♪');
            assert.equal(filterChatText('fuuuck'), '♪♪♪');
            assert.equal(filterChatText('b1tch'), '♪♪♪');
        });

        await it('leaves clean text alone (Scunthorpe-safe word boundaries)', () => {
            for (const text of ['Let’s pass through Scunthorpe quickly', 'grass-type assault class'])
                assert.equal(filterChatText(text), text);
        });

        await it('filters every occurrence, attached symbols with the word', () => {
            assert.equal(filterChatText('shit! shit!'), '♪♪♪ ♪♪♪');
            assert.equal(filterChatText('total shit, honestly'), 'total ♪♪♪, honestly');
        });
    });

    await describe('filterChatText: what the relay relies on', async () => {
        await it('is idempotent, so filtering on send, at the relay and on receive agree', () => {
            const once = filterChatText('you are a b1tch, sh1t!');
            assert.equal(filterChatText(once), once);
            assert.equal(filterChatText(CHAT_FILTER_GLYPHS), CHAT_FILTER_GLYPHS);
        });

        await it('never lengthens a line, so a filtered line stays within the chat cap', () => {
            for (const word of CHAT_FILTERED_WORDS) {
                assert.ok(word.length >= CHAT_FILTER_GLYPHS.length, word);
                assert.equal(filterChatText(word), CHAT_FILTER_GLYPHS, word);
            }
            const longest = `${'fuck '.repeat(28)}`.slice(0, WORLD_CHAT_TEXT_MAX_CHARS);
            assert.ok(filterChatText(longest).length <= WORLD_CHAT_TEXT_MAX_CHARS);
        });
    });

    await describe('the report frame', async () => {
        await it('parses a report of one peer’s line', () => {
            const frame = parseWorldClientFrame(JSON.stringify({ t: 'report', peer: 'abc_123', line: 'hi' }));
            assert.deepEqual(frame, { t: 'report', peer: 'abc_123', line: 'hi' });
        });

        await it('parses a report of a friend’s direct message, by their account id', () => {
            const frame = parseWorldClientFrame(JSON.stringify({ t: 'report', from: '8', line: 'hi' }));
            assert.deepEqual(frame, { t: 'report', from: '8', line: 'hi' });
        });

        await it('refuses a report naming no sender or both, a bad peer id, or a line empty or past the chat cap', () => {
            for (const frame of [
                { t: 'report', line: 'hi' },
                { t: 'report', peer: 'abc', from: '8', line: 'hi' },
                { t: 'report', peer: 'not a peer id!', line: 'hi' },
                { t: 'report', peer: 'abc', line: '' },
                { t: 'report', peer: 'abc', line: 'x'.repeat(WORLD_CHAT_TEXT_MAX_CHARS + 1) },
                { t: 'report', peer: 'abc' },
            ])
                assert.equal(WorldClientFrameSchema.safeParse(frame).success, false, JSON.stringify(frame));
        });
    });

    await describe('the free-text kill switch', async () => {
        await it('relays free text by default; WORLD_CHAT_KINDS=q,e is what turns it off', () => {
            const kinds: readonly string[] = WORLD_CHAT_KINDS_DEFAULT;
            assert.deepEqual([...kinds].sort(), ['e', 'q', 't']);
        });
    });
}

runTests().catch((error: unknown) => {
    console.error(error);
    process.exitCode = 1;
});
