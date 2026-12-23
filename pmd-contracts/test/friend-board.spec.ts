import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import {
    COLOSSEUM_DAILY_ENDS,
    COLOSSEUM_DAILY_OUTCOMES,
    COLOSSEUM_DAILY_RULES,
    ColosseumDailyResultSchema,
    FRIEND_BOARDS,
    FRIEND_BOARD_ERRORS,
    FRIEND_BOARD_ERROR_CODES,
    FRIEND_BOARD_ERROR_STATUS,
    FRIEND_BOARD_IDS,
    FRIEND_BOARD_LIMITS,
    FRIEND_LIMITS,
    FriendBoardQuerySchema,
    FriendBoardResponseSchema,
    FriendBoardResultResponseSchema,
    FriendBoardRowSchema,
    colosseumDailyResultFits,
    colosseumDailyScore,
    friendBoardKeysOpen,
    gameDayStart,
    type ColosseumDailyEnd,
    type ColosseumDailyOutcome,
    type ColosseumDailyResult,
} from '../src';

const outcomesOf = (letters: string) => [...letters] as ColosseumDailyOutcome[];
const fits = (end: ColosseumDailyEnd, letters: string, paid: number) => colosseumDailyResultFits({ outcomes: outcomesOf(letters), end, paid });

/** Asserts that `end` after `letters` may pay exactly `least` to `most`: each edge, and one Poké past it. */
function assertPays(end: ColosseumDailyEnd, letters: string, least: number, most: number): void {
    const name = `${end} ${letters || '(no bouts)'}`;
    assert.equal(fits(end, letters, least), true, `${name} pays ${least}`);
    assert.equal(fits(end, letters, most), true, `${name} pays ${most}`);
    assert.equal(fits(end, letters, most + 1), false, `${name} never pays ${most + 1}`);
    assert.equal(fits(end, letters, least - 1), false, `${name} never pays ${least - 1}`);
}

/** Asserts that `end` cannot follow `letters`, whatever it paid. */
function assertNever(end: ColosseumDailyEnd, ...sequences: string[]): void {
    for (const letters of sequences) {
        for (const paid of [0, 25, 50, 1_500, 1_600, 5_400]) assert.equal(fits(end, letters, paid), false, `${end} ${letters || '(no bouts)'} ${paid}`);
    }
}

const PERFECT: ColosseumDailyResult = { code: 'C661', outcomes: outcomesOf('WWWWWW'), end: 'champion', paid: 5_400 };

void describe('FRIEND_BOARDS (doc 64 §16.6.5)', () => {
    void it('is the Daily Card alone: a game day key, the first result kept', () => {
        assert.deepEqual([...FRIEND_BOARD_IDS], ['colosseum-daily']);
        assert.deepEqual(FRIEND_BOARDS, { 'colosseum-daily': { period: 'day', keep: 'first' } });
    });

    void it('refuses an impossible result 400 and a closed key 409', () => {
        assert.deepEqual(FRIEND_BOARD_ERRORS, { impossible: 'friend-board.impossible', closed: 'friend-board.closed' });
        assert.deepEqual(FRIEND_BOARD_ERROR_STATUS, { 'friend-board.impossible': 400, 'friend-board.closed': 409 });
        assert.deepEqual(Object.keys(FRIEND_BOARD_ERROR_STATUS), FRIEND_BOARD_ERROR_CODES);
    });
});

void describe('friendBoardKeysOpen', () => {
    const open = (iso: string) => friendBoardKeysOpen('colosseum-daily', new Date(iso));

    void it('is today\'s game day and the one before, turning at 02:00 New York time', () => {
        // 02:00 EST is 07:00Z.
        assert.deepEqual(open('2026-12-22T06:59:59.999Z'), ['2026-12-21', '2026-12-20']);
        assert.deepEqual(open('2026-12-22T07:00:00.000Z'), ['2026-12-22', '2026-12-21']);
        // 02:00 EDT is 06:00Z.
        assert.deepEqual(open('2026-07-15T05:59:59.999Z'), ['2026-07-14', '2026-07-13']);
        assert.deepEqual(open('2026-07-15T06:00:00.000Z'), ['2026-07-15', '2026-07-14']);
        // 23:30 in New York on the 15th, the 16th in UTC.
        assert.deepEqual(open('2026-07-16T03:30:00.000Z'), ['2026-07-15', '2026-07-14']);
    });

    void it('spring forward 2026-03-08: turns at 07:00Z that Sunday, and 23 hours later at 06:00Z', () => {
        assert.deepEqual(open('2026-03-08T06:59:59.999Z'), ['2026-03-07', '2026-03-06']);
        assert.deepEqual(open('2026-03-08T07:00:00.000Z'), ['2026-03-08', '2026-03-07']);
        assert.deepEqual(open('2026-03-09T05:59:59.999Z'), ['2026-03-08', '2026-03-07']);
        // Within 24 hours of the 7th's end: the day before is still the 8th.
        assert.deepEqual(open('2026-03-09T06:00:00.000Z'), ['2026-03-09', '2026-03-08']);
    });

    void it('fall back 2026-11-01: both 01:30s are the Saturday\'s, and its last hour skips no day', () => {
        assert.deepEqual(open('2026-10-31T06:00:00.000Z'), ['2026-10-31', '2026-10-30']);
        assert.deepEqual(open('2026-11-01T05:30:00.000Z'), ['2026-10-31', '2026-10-30']); // 01:30 EDT
        assert.deepEqual(open('2026-11-01T06:30:00.000Z'), ['2026-10-31', '2026-10-30']); // 01:30 EST, the day's 25th hour
        assert.deepEqual(open('2026-11-01T07:00:00.000Z'), ['2026-11-01', '2026-10-31']);
    });

    void it('crosses a month, a leap day and a year', () => {
        assert.deepEqual(open('2027-01-01T12:00:00.000Z'), ['2027-01-01', '2026-12-31']);
        assert.deepEqual(open('2028-03-01T12:00:00.000Z'), ['2028-03-01', '2028-02-29']);
    });

    void it('keeps every day of a year open until exactly the end of the next', () => {
        const DAY = 86_400_000;
        const keyAt = (day: number) => new Date(Date.UTC(2026, 0, 1) + day * DAY).toISOString().slice(0, 10);
        for (let day = 0; day < 365; day++) {
            const key = keyAt(day);
            const opens = gameDayStart(key);
            const closes = gameDayStart(keyAt(day + 2));
            assert.ok(opens && closes, key);
            const openAt = (ms: number) => friendBoardKeysOpen('colosseum-daily', new Date(ms)).includes(key);
            assert.deepEqual(
                [openAt(opens.getTime() - 1), openAt(opens.getTime()), openAt(closes.getTime() - 1), openAt(closes.getTime())],
                [false, true, true, false],
                key,
            );
        }
    });
});

void describe('ColosseumDailyResultSchema', () => {
    const accepts = (change: Record<string, unknown>) => ColosseumDailyResultSchema.safeParse({ ...PERFECT, ...change }).success;

    void it('takes the code, the bouts, the end and the Poké, and strips anything else', () => {
        assert.deepEqual(ColosseumDailyResultSchema.parse({ ...PERFECT, score: 6, userId: 7 }), PERFECT);
    });

    void it('bounds the code to 1 to 4 of 0-9A-Z', () => {
        for (const code of ['0', 'C661', 'ZZZZ']) assert.equal(accepts({ code }), true, code);
        for (const code of ['', 'C6615', 'c661', 'C-61', 'C661\n', 661]) assert.equal(accepts({ code }), false, JSON.stringify(code));
    });

    void it('takes at most 6 bouts, each W, L or D', () => {
        assert.equal(accepts({ outcomes: [] }), true);
        assert.equal(accepts({ outcomes: outcomesOf('WLDWLD') }), true);
        assert.equal(accepts({ outcomes: outcomesOf('WWWWWWW') }), false);
        assert.equal(accepts({ outcomes: ['w'] }), false);
        assert.equal(accepts({ outcomes: 'WWWWWW' }), false);
    });

    void it('takes every end but a card called off', () => {
        assert.deepEqual([...COLOSSEUM_DAILY_ENDS], ['champion', 'cashOut', 'finalDrawn', 'betLost', 'finalLost', 'hearts']);
        for (const end of COLOSSEUM_DAILY_ENDS) assert.equal(accepts({ end }), true, end);
        assert.equal(accepts({ end: 'calledOff' }), false);
    });

    void it('takes a whole Poké of 0 or more, and leaves the ceiling to the bound', () => {
        for (const paid of [0, 5_401]) assert.equal(accepts({ paid }), true, String(paid));
        for (const paid of [-1, 0.5, NaN, Infinity, '50', null]) assert.equal(accepts({ paid }), false, String(paid));
    });
});

void describe('colosseumDailyResultFits (doc 64 §16.6.4)', () => {
    void it('reads the card\'s numbers: 6 bouts, 2 hearts, the prizes, the bet and the bust share', () => {
        assert.deepEqual(COLOSSEUM_DAILY_RULES, {
            bouts: 6,
            hearts: 2,
            prizes: [50, 200, 350, 550, 800],
            finalPrize: 1_500,
            finalBetMultiple: 2,
            bustKeepShare: 0.5,
        });
        assert.equal(COLOSSEUM_DAILY_RULES.prizes.length, COLOSSEUM_DAILY_RULES.bouts - 1, 'one prize for each bout before the Final');
    });

    void it('champion: 6 bouts, the last won, at most 1 loss, from 1,500 to twice the purse plus 1,500', () => {
        assertPays('champion', 'WWWWWW', 1_500, 5_400);
        assertPays('champion', 'WWLWWW', 1_500, 4_700);
        assertPays('champion', 'LWWWWW', 1_500, 5_300);
        // Nothing in the purse: the Final's prize, exactly.
        assertPays('champion', 'DDDDDW', 1_500, 1_500);
        assertPays('champion', 'LDDDDW', 1_500, 1_500);
        assertNever('champion', 'LLWWWW', 'WWWLLW', 'WWWWWL', 'WWWWWD', 'WWWWW', 'W', '');
    });

    void it('cashOut: 0 to 5 bouts, at most 1 loss, at most the purse', () => {
        assertPays('cashOut', '', 0, 0);
        assertPays('cashOut', 'W', 0, 50);
        assertPays('cashOut', 'L', 0, 0);
        assertPays('cashOut', 'WDLW', 0, 600);
        assertPays('cashOut', 'WWWWW', 0, 1_950);
        assertNever('cashOut', 'LL', 'WLWWL', 'WWWWWW', 'WWWWWD');
    });

    void it('finalDrawn: 6 bouts, the last drawn, at most 1 loss, at most the purse', () => {
        assertPays('finalDrawn', 'WWWWWD', 0, 1_950);
        assertPays('finalDrawn', 'WWWWLD', 0, 1_150);
        assertPays('finalDrawn', 'DDDDDD', 0, 0);
        assertNever('finalDrawn', 'WWWLLD', 'WWWWWW', 'WWWWWL', 'WWWWD', '');
    });

    void it('finalLost: 6 bouts, the last the only loss, at most the purse', () => {
        assertPays('finalLost', 'WWWWWL', 0, 1_950);
        assertPays('finalLost', 'DWWWWL', 0, 1_900);
        assertPays('finalLost', 'DDDDDL', 0, 0);
        assertNever('finalLost', 'LWWWWL', 'WWWWWW', 'WWWWWD', 'WWWWL', 'L', '');
    });

    void it('betLost: 6 bouts, the last lost, at most 2 losses, a win before it, and nothing paid', () => {
        assertPays('betLost', 'WWWWWL', 0, 0);
        assertPays('betLost', 'WWLWWL', 0, 0);
        assertPays('betLost', 'DDDDWL', 0, 0);
        // No win, so no purse to bet.
        assertNever('betLost', 'DDDDDL', 'LDDDDL');
        assertNever('betLost', 'WLLWWL', 'WWWWWW', 'WWWWWD', 'WWWWL', '');
    });

    void it('hearts: the last bout is the 2nd loss, at most half the purse, rounded down', () => {
        assertPays('hearts', 'LL', 0, 0);
        assertPays('hearts', 'WLL', 0, 25);
        assertPays('hearts', 'WWWLL', 0, 300);
        assertPays('hearts', 'LWWWWL', 0, 950);
        assertPays('hearts', 'WWWWLL', 0, 575);
        assertNever('hearts', 'L', 'WWWWWL', 'LLL', 'LLW', 'WLLD', 'LWWLWW', '');
    });

    void it('has the run\'s ceiling, 5,400, on a perfect run with the bet and nowhere else', () => {
        for (const letters of everySequence()) {
            for (const end of COLOSSEUM_DAILY_ENDS) {
                assert.equal(fits(end, letters, 5_401), false, `${end} ${letters}`);
                assert.equal(fits(end, letters, 5_400), end === 'champion' && letters === 'WWWWWW', `${end} ${letters}`);
            }
        }
    });

    void it('refuses more than 6 bouts, should an unparsed result reach it', () => {
        assertNever('champion', 'WWWWWWW');
        assertNever('cashOut', 'WWWWWWW');
        assertNever('hearts', 'WWWWWLL');
    });

    void it('takes exactly the ends the rules reach, with every bout sequence played out, bet and unbet', () => {
        // Independent of the bound: the run rules of doc 64 §1.4 played forward,
        // with the stall never used, so each run pays its ceiling.
        const reached = new Map<string, number>();
        const reach = (end: ColosseumDailyEnd, letters: string, paid: number) =>
            reached.set(`${end} ${letters}`, Math.max(paid, reached.get(`${end} ${letters}`) ?? 0));
        const play = (letters: string, purse: number, hearts: number): void => {
            const bout = letters.length;
            reach('cashOut', letters, purse);
            if (bout < 5) {
                play(`${letters}W`, purse + ([50, 200, 350, 550, 800][bout] ?? 0), hearts);
                play(`${letters}D`, purse, hearts);
                if (hearts === 1) reach('hearts', `${letters}L`, Math.floor(purse / 2));
                else play(`${letters}L`, purse, hearts - 1);
                return;
            }
            reach('champion', `${letters}W`, purse * 2 + 1_500);
            reach('finalDrawn', `${letters}D`, purse);
            if (purse > 0) reach('betLost', `${letters}L`, 0);
            reach(hearts === 1 ? 'hearts' : 'finalLost', `${letters}L`, hearts === 1 ? Math.floor(purse / 2) : purse);
        };
        play('', 0, 2);
        for (const letters of everySequence()) {
            for (const end of COLOSSEUM_DAILY_ENDS) {
                const most = reached.get(`${end} ${letters}`);
                if (most === undefined) assertNever(end, letters);
                else assertPays(end, letters, end === 'champion' ? 1_500 : 0, most);
            }
        }
    });
});

/** Every sequence of 0 to 6 bouts. */
function everySequence(): string[] {
    const all = [''];
    // The loop reaches what it pushes: each sequence is followed by its three longer ones.
    for (const letters of all) {
        if (letters.length < 6) all.push(...COLOSSEUM_DAILY_OUTCOMES.map(o => letters + o));
    }
    assert.equal(all.length, 1_093); // 3^0 + … + 3^6
    return all;
}

void describe('colosseumDailyScore', () => {
    void it('is the bouts won, then the Poké paid', () => {
        assert.deepEqual(colosseumDailyScore(PERFECT), { score: 6, tiebreak: 5_400 });
        assert.deepEqual(colosseumDailyScore({ outcomes: outcomesOf('WDLW'), paid: 600 }), { score: 2, tiebreak: 600 });
        assert.deepEqual(colosseumDailyScore({ outcomes: [], paid: 0 }), { score: 0, tiebreak: 0 });
    });
});

void describe('the friend board\'s wire', () => {
    const row = { rank: 1, userId: 7, you: true, alias: 'Brave Charizard #4821', aliasAvatar: 'charizard', ...PERFECT };

    void it('answers a send with the stored result and whether it counted', () => {
        const answer = { counted: false, result: PERFECT };
        assert.deepEqual(FriendBoardResultResponseSchema.parse(answer), answer);
        assert.equal(FriendBoardResultResponseSchema.safeParse({ result: PERFECT }).success, false);
    });

    void it('answers the caller and at most 100 friends, and how many friends there are', () => {
        assert.equal(FRIEND_BOARD_LIMITS.maxRows, FRIEND_LIMITS.maxFriends + 1);
        const board = { board: 'colosseum-daily', key: '2026-12-22', friends: 3 };
        const rowsOf = (length: number) => Array.from({ length }, () => row);
        assert.equal(FriendBoardResponseSchema.safeParse({ ...board, rows: rowsOf(101) }).success, true);
        assert.equal(FriendBoardResponseSchema.safeParse({ ...board, rows: rowsOf(102) }).success, false);
        assert.deepEqual(FriendBoardResponseSchema.parse({ ...board, friends: 0, rows: [] }), { ...board, friends: 0, rows: [] });
        assert.equal(FriendBoardResponseSchema.safeParse({ board: board.board, key: board.key, rows: [] }).success, false, 'friends is required');
    });

    void it('a row names its player and result, and strips anything else', () => {
        assert.deepEqual(FriendBoardRowSchema.parse({ ...row, email: 'a@example.com', receivedAt: '2026-12-22T12:00:00.000Z' }), row);
        assert.deepEqual(
            Object.keys(FriendBoardRowSchema.shape).sort(),
            ['alias', 'aliasAvatar', 'code', 'end', 'outcomes', 'paid', 'rank', 'userId', 'you'],
        );
    });

    void it('is read by a game day key', () => {
        assert.equal(FriendBoardQuerySchema.safeParse({ key: '2026-12-22' }).success, true);
        for (const key of ['2026-W51', '2026-12', '2026-12-22T00:00:00Z', '', undefined]) {
            assert.equal(FriendBoardQuerySchema.safeParse({ key }).success, false, String(key));
        }
    });
});
