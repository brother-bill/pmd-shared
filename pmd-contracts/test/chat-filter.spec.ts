import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { CHAT_FILTER_GLYPHS, CHAT_FILTERED_WORDS, filterChatText } from '../src';

/**
 * #chat 2026-12-05, two players: "filtered every second message". Owner,
 * 2026-12-06: whole words only. A token is filtered when, read as a whole
 * word, it IS a listed word; never because it contains one, and never
 * because rewriting letters it really has turns it into one.
 *
 * The relay logs how many lines it filtered, never the lines, so there were
 * no blocked lines to replay: these are the readings the filter used to get
 * wrong (a double letter collapsed into a listed word), and the everyday
 * chat around the list that must stay as typed.
 */
async function runTests(): Promise<void> {
    await describe('filterChatText: whole words only', async () => {
        await it('leaves a double letter alone: it is how words are spelt, not a stretch', () => {
            // Each of these used to collapse into a listed word ("kys", "anal", "cum", "fag", "tits").
            for (const line of [
                'kyss',
                'Kyss og klem!',
                'the annals say annal',
                'cumm',
                'faag',
                'tiits',
            ])
                assert.equal(filterChatText(line), line);
        });

        await it('leaves a word containing a listed word alone', () => {
            for (const line of [
                'documents, a cucumber and circumstances accumulate',
                'canal analysis',
                'Pakistan has spicy spices',
                'a cocktail with Hancock, read Dickens',
                'my therapist likes grapes',
                'the Titanic title',
                'bitcoin, assassin, classic, Scunthorpe',
                'peacock and shuttlecock',
            ])
                assert.equal(filterChatText(line), line);
        });

        await it('leaves everyday chat alone: shorthand, numbers, symbols, emphasis', () => {
            for (const line of [
                'gg ez',
                'lol brb, afk 5 min',
                'ty! np',
                '1v1 me',
                'gr8 m8 :3 <3 xD',
                'lvl 35, 100% done, +1, $5',
                'hi!!! nooooo sooo good',
                'heyyy whaaat',
                'can we go to the canal?',
            ])
                assert.equal(filterChatText(line), line);
        });

        await it('still reads a stretch of three or more as the word', () => {
            assert.equal(filterChatText('fuuuck'), CHAT_FILTER_GLYPHS);
            assert.equal(filterChatText('shiiiiit'), CHAT_FILTER_GLYPHS);
            assert.equal(filterChatText('fuuuck!'), CHAT_FILTER_GLYPHS);
            // Stretched past a real double: one reading keeps it two.
            assert.equal(filterChatText('booob'), CHAT_FILTER_GLYPHS);
            assert.equal(filterChatText('PIIIISS off'), `${CHAT_FILTER_GLYPHS} off`);
        });

        await it('still folds case, digits and symbols', () => {
            for (const word of ['sh1t', '$hit', 'sh!t', 'b1tch', 'SHIT', 'shit!', 'b00bs', 'a$$hole'])
                assert.equal(filterChatText(word), CHAT_FILTER_GLYPHS, word);
        });

        await it('catches every listed word as typed, stretched or not', () => {
            for (const word of CHAT_FILTERED_WORDS) {
                assert.equal(filterChatText(word), CHAT_FILTER_GLYPHS, word);
                const stretched = word.replace(/[aeiou]/u, vowel => vowel.repeat(4));
                assert.equal(filterChatText(stretched), CHAT_FILTER_GLYPHS, stretched);
            }
        });

        await it('stays idempotent on a stretched line', () => {
            const once = filterChatText('fuuuck this, sh1t');
            assert.equal(once, `${CHAT_FILTER_GLYPHS} this, ${CHAT_FILTER_GLYPHS}`);
            assert.equal(filterChatText(once), once);
        });
    });
}

runTests().catch((error: unknown) => {
    console.error(error);
    process.exitCode = 1;
});
