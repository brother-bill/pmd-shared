/**
 * The chat word filter (pmd-online doc 23, binding: doc 19 §6), shared by
 * the client and the world relay (audit WORLD-03).
 *
 * pmd-online applies it on send and on receive. The receive pass is the one
 * that matters for safety: a modified client can skip its own send filter,
 * not ours. The world relay applies it to every free-text (`k: 't'`) line
 * before fanning it out, so in a world a modified client is filtered on send
 * too, and a line reaches strangers as an honest client would have sent it.
 *
 * Local wordlist, no network. A token matches only when, read as a whole
 * word, it IS a listed word: case, the common digit/symbol substitutions
 * ("sh1t", "$hit") and a stretch of three or more of a letter ("fuuuck")
 * are folded, and nothing else is.
 * Matches are replaced with music-note glyphs (PMD Pokémon "speech"). It is
 * idempotent (`♪` is not a word character), and never makes a line longer:
 * every listed word is at least as long as the glyphs.
 *
 * Moved here from pmd-online's `chat-filter.ts` so the two ends cannot drift;
 * a change to the list is a contract change, and reaches the relay with its
 * next deploy.
 */

/** Replacement for a filtered word — length-independent so nothing leaks. */
export const CHAT_FILTER_GLYPHS = '♪♪♪';

/**
 * Base wordlist (lowercase, post-normalisation). Deliberately the clear,
 * unambiguous tier — this is a kids-adjacent game, but over-matching
 * ("Scunthorpe") is its own failure, so matching is word-boundary based.
 */
export const CHAT_FILTERED_WORDS: readonly string[] = [
    'anal',
    'arsehole',
    'asshole',
    'bastard',
    'bitch',
    'blowjob',
    'bollocks',
    'boner',
    'boob',
    'boobs',
    'bullshit',
    'chink',
    'clit',
    'cock',
    'coon',
    'cum',
    'cunt',
    'dick',
    'dildo',
    'dyke',
    'faggot',
    'fag',
    'fuck',
    'fucker',
    'fucking',
    'handjob',
    'jerkoff',
    'jizz',
    'kike',
    'kys',
    'milf',
    'motherfucker',
    'nigga',
    'nigger',
    'paki',
    'penis',
    'piss',
    'porn',
    'porno',
    'pussy',
    'rape',
    'rapist',
    'retard',
    'retarded',
    'shit',
    'shitty',
    'slut',
    'spastic',
    'spic',
    'tits',
    'titties',
    'tranny',
    'twat',
    'vagina',
    'wank',
    'wanker',
    'whore',
];

const FILTERED_SET = new Set(CHAT_FILTERED_WORDS);

/** Common evasion substitutions folded back before matching. */
const SUBSTITUTIONS: Record<string, string> = {
    '0': 'o',
    '1': 'i',
    '3': 'e',
    '4': 'a',
    '5': 's',
    '7': 't',
    '8': 'b',
    '@': 'a',
    $: 's',
    '!': 'i',
    '+': 't',
};

/** Each character's evasion reading ("sh1t" → "shit"); letters stay. */
function substitute(word: string): string {
    let out = '';
    for (const ch of word) out += SUBSTITUTIONS[ch] ?? ch;
    return out;
}

/**
 * A run of three or more of one character, which is a stretch ("fuuuck",
 * "shiiit"), never a spelling.
 */
const STRETCH = /(.)\1{2,}/gu;

/**
 * The readings of a stretched word: each stretch as one character
 * ("fuuuck" → "fuck") and as two ("booob" → "boob"). A DOUBLE letter is left
 * alone (#chat 2026-12-05: whole words only). Collapsing doubles read real
 * words as listed ones ("kyss", Scandinavian for kiss, as "kys"; "annal" as
 * "anal"), and a double is how most words are spelt, where three of a
 * letter is only ever emphasis.
 */
function unstretched(word: string): string[] {
    if (!/(.)\1{2,}/u.test(word)) return [];
    return [word.replace(STRETCH, '$1'), word.replace(STRETCH, '$1$1')];
}

/**
 * Is this token, read as a whole word, a listed one? Never a part of it
 * (Scunthorpe, "cocktail", "therapist"), and never a word the token only
 * becomes by rewriting letters it really has.
 */
function isFiltered(word: string): boolean {
    const lower = word.toLowerCase();
    // Symbols can be decoration ("word!") or substitution ("w!rd"): try
    // both readings, stripped entirely and substituted for letters
    const stripped = lower.replace(/[^\p{L}\p{N}]/gu, '');
    const substituted = substitute(lower);
    const readings = [lower, stripped, substituted, ...unstretched(stripped), ...unstretched(substituted)];
    return readings.some(reading => FILTERED_SET.has(reading));
}

/**
 * Replace filtered words with glyphs. Word-boundary tokenisation: runs of
 * letters/digits/substitution symbols are candidate words, everything else
 * passes through untouched.
 */
export function filterChatText(text: string): string {
    return text.replace(/[\p{L}\p{N}@$!+]+/gu, word =>
        isFiltered(word) ? CHAT_FILTER_GLYPHS : word,
    );
}
