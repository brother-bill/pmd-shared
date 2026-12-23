import { z } from 'zod';
import { parseDayKey } from './daily-gen';
import { FRIEND_LIMITS } from './friend-limits';
import { gameDayKey } from './game-day';

/**
 * The friend boards (pmd-online doc 64 §16.6.3 to §16.6.5): a result sent
 * once, believed within a bound, and shown to the sender's friends only. No
 * rank on one pays anything.
 *
 * The one board is the Colosseum's Daily Card: one army run a game day, the
 * same card for every player. The server verifies who sent a result, that its
 * day is open and that it is the account's first for the day; the bound
 * (`colosseumDailyResultFits`) refuses what the card's rules cannot give.
 * Nothing verifies that the run was played.
 *
 * Pure, like every rule in this library: `now` is always an argument.
 */

/** A board's rules: what its keys are, and which of an account's results under one key stays. */
export interface FriendBoardRule {
    /** `day`: a key is a game day key (`2026-12-22`). */
    readonly period: 'day';
    /** `first`: the first result received stays, and a later one changes nothing. */
    readonly keep: 'first';
}

export const FRIEND_BOARD_IDS = ['colosseum-daily'] as const;
export type FriendBoardId = (typeof FRIEND_BOARD_IDS)[number];

/** Every friend board. */
export const FRIEND_BOARDS: Readonly<Record<FriendBoardId, FriendBoardRule>> = {
    'colosseum-daily': { period: 'day', keep: 'first' },
};

export const FRIEND_BOARD_LIMITS = {
    /** The caller and at most `FRIEND_LIMITS.maxFriends` friends, one row each. */
    maxRows: FRIEND_LIMITS.maxFriends + 1,
} as const;

/** Today's game day and the one before it. */
function gameDaysOpen(now: Date): readonly string[] {
    const today = gameDayKey(now);
    const date = parseDayKey(today);
    // gameDayKey only ever produces a real calendar date.
    if (!date) throw new RangeError(`gameDaysOpen: unparseable game day ${today}`);
    // The calendar date before, by date and not by 24 hours off `now`: a game
    // day that holds a clock change is 23 or 25 hours long.
    date.setUTCDate(date.getUTCDate() - 1);
    return [today, date.toISOString().slice(0, 10)];
}

const KEYS_OPEN: Readonly<Record<FriendBoardRule['period'], (now: Date) => readonly string[]>> = { day: gameDaysOpen };

/**
 * The keys a result may be sent under at `now`, the current one first: today's
 * game day and the one before, which leaves time for a run finished after
 * 02:00 New York time, or offline. A day stays open until the next one ends.
 */
export function friendBoardKeysOpen(board: FriendBoardId, now: Date): readonly string[] {
    return KEYS_OPEN[FRIEND_BOARDS[board].period](now);
}

/**
 * Keyed refusals of `PUT /pmd/friend-boards/{board}/{key}`. The code IS the
 * refusal's `message` (the seeded attempts' convention), and an i18n key. A
 * refusal writes nothing.
 */
export const FRIEND_BOARD_ERRORS = {
    /** The board's rules cannot give this result (`colosseumDailyResultFits`). */
    impossible: 'friend-board.impossible',
    /** The key is not open: not today's game day or the one before (`friendBoardKeysOpen`). */
    closed: 'friend-board.closed',
} as const;

export const FRIEND_BOARD_ERROR_CODES = Object.values(FRIEND_BOARD_ERRORS);
export type FriendBoardErrorCode = (typeof FRIEND_BOARD_ERRORS)[keyof typeof FRIEND_BOARD_ERRORS];

/** The HTTP status each keyed refusal travels under. */
export const FRIEND_BOARD_ERROR_STATUS = Object.freeze({
    [FRIEND_BOARD_ERRORS.impossible]: 400,
    [FRIEND_BOARD_ERRORS.closed]: 409,
} as const satisfies Record<FriendBoardErrorCode, 400 | 409>);

// ── the Colosseum's Daily Card ──────────────────────────────────────────────

/**
 * The Daily Card's numbers, a copy of pmd-online's `BALANCE.colosseum` under
 * the same names; a pmd-online spec holds the two equal. **Raising a prize
 * ships the server first**, or honest results are refused until it does.
 */
export const COLOSSEUM_DAILY_RULES = {
    /** Bouts in a run; the last is the Final. */
    bouts: 6,
    /** A lost bout costs one, a draw none. The run ends at 0. */
    hearts: 2,
    /** What winning each bout before the Final adds to the purse, in Poké. */
    prizes: [50, 200, 350, 550, 800],
    /** What winning the Final pays on top of the purse. */
    finalPrize: 1_500,
    /** What the purse is multiplied by when the Final is won with the bet on it. */
    finalBetMultiple: 2,
    /** The share of the purse kept when the hearts run out, rounded down. */
    bustKeepShare: 0.5,
} as const;

/** A bout, for the army: won, lost or drawn. */
export const COLOSSEUM_DAILY_OUTCOMES = ['W', 'L', 'D'] as const;
export type ColosseumDailyOutcome = (typeof COLOSSEUM_DAILY_OUTCOMES)[number];

/**
 * How a run ended: pmd-online's `ArmyEndReason` without `calledOff`, which
 * gives the day's attempt back and is never sent.
 *
 * - `champion`: the Final won.
 * - `cashOut`: walked out with the purse between two bouts.
 * - `finalDrawn`: the Final drawn.
 * - `betLost`: the Final lost with the purse bet on it.
 * - `finalLost`: the Final lost without the bet, a heart left.
 * - `hearts`: out of hearts.
 */
export const COLOSSEUM_DAILY_ENDS = ['champion', 'cashOut', 'finalDrawn', 'betLost', 'finalLost', 'hearts'] as const;
export type ColosseumDailyEnd = (typeof COLOSSEUM_DAILY_ENDS)[number];

/**
 * A finished Daily Card, as the game sends it. The schema checks the shape
 * only; whether the rules can give it is `colosseumDailyResultFits`'s.
 */
export const ColosseumDailyResultSchema = z.object({
    /**
     * The card code: the first four characters of the bank's `simVersion`, in
     * capitals. Two builds can deal different cards on one day, so only
     * results under one code compare.
     */
    code: z.string().regex(/^[0-9A-Z]{1,4}$/),
    /** One per bout played, in order. Empty for a run cashed out before its first bout. */
    outcomes: z.array(z.enum(COLOSSEUM_DAILY_OUTCOMES)).max(COLOSSEUM_DAILY_RULES.bouts),
    end: z.enum(COLOSSEUM_DAILY_ENDS),
    /** The Poké the run paid out, its entry fee not taken off. */
    paid: z.int().min(0),
});
export type ColosseumDailyResult = z.infer<typeof ColosseumDailyResultSchema>;

const countOf = (outcomes: readonly ColosseumDailyOutcome[], outcome: ColosseumDailyOutcome): number =>
    outcomes.filter(o => o === outcome).length;

/**
 * Can the Daily Card's rules give this result (doc 64 §16.6.4's table)?
 *
 * The purse is the prizes of the bouts won before the Final. Kecleon's stall
 * can only lower it, so what a run paid has a ceiling and not one exact value:
 *
 * | End          | Outcomes                                             | Paid                                   |
 * |--------------|------------------------------------------------------|----------------------------------------|
 * | `champion`   | 6, the last a win, at most 1 loss                    | 1,500 to twice the purse plus 1,500    |
 * | `cashOut`    | 0 to 5, at most 1 loss                               | at most the purse                      |
 * | `finalDrawn` | 6, the last a draw, at most 1 loss                   | at most the purse                      |
 * | `finalLost`  | 6, the last the only loss                            | at most the purse                      |
 * | `betLost`    | 6, the last a loss, at most 2, and a win before it   | 0                                      |
 * | `hearts`     | the last bout is the 2nd loss                        | at most half the purse, rounded down   |
 *
 * True says only that a run could have gone this way: a made-up perfect run
 * passes.
 */
export function colosseumDailyResultFits(result: Pick<ColosseumDailyResult, 'outcomes' | 'end' | 'paid'>): boolean {
    const { bouts, hearts, prizes, finalPrize, finalBetMultiple, bustKeepShare } = COLOSSEUM_DAILY_RULES;
    const { outcomes, end, paid } = result;
    if (outcomes.length > bouts) return false;
    const last = outcomes[outcomes.length - 1];
    const losses = countOf(outcomes, 'L');
    const finalPlayed = outcomes.length === bouts;
    const heartLeft = losses < hearts;
    // The Final has no entry in `prizes`: it pays `finalPrize` outside the purse.
    const purse = prizes.reduce<number>((sum, prize, bout) => (outcomes[bout] === 'W' ? sum + prize : sum), 0);
    const paidWithin = (least: number, most: number): boolean => paid >= least && paid <= most;

    switch (end) {
        case 'champion':
            return finalPlayed && last === 'W' && heartLeft && paidWithin(finalPrize, purse * finalBetMultiple + finalPrize);
        case 'cashOut':
            return !finalPlayed && heartLeft && paidWithin(0, purse);
        case 'finalDrawn':
            return finalPlayed && last === 'D' && heartLeft && paidWithin(0, purse);
        case 'finalLost':
            return finalPlayed && last === 'L' && heartLeft && paidWithin(0, purse);
        case 'betLost':
            // The bet is the whole purse, offered only on a purse above 0.
            return finalPlayed && last === 'L' && losses <= hearts && purse > 0 && paid === 0;
        case 'hearts':
            return last === 'L' && losses === hearts && paidWithin(0, Math.floor(purse * bustKeepShare));
    }
}

/** What a result ranks by. */
export interface FriendBoardScore {
    readonly score: number;
    /** Between equal scores, the higher one ranks first. */
    readonly tiebreak: number;
}

/** The Daily Card's rank: more bouts won, then more Poké paid. The server works it out, never the client. */
export function colosseumDailyScore(result: Pick<ColosseumDailyResult, 'outcomes' | 'paid'>): FriendBoardScore {
    return { score: countOf(result.outcomes, 'W'), tiebreak: result.paid };
}

// ── the wire ────────────────────────────────────────────────────────────────

/** `GET /pmd/friend-boards/{board}`: which of the board's periods. `key` must name a real game day. */
export const FriendBoardQuerySchema = z.object({
    key: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).meta({
        description: 'The game day key (`2026-12-22`); a real day.',
    }),
});
export type FriendBoardQuery = z.infer<typeof FriendBoardQuerySchema>;

/** `PUT /pmd/friend-boards/{board}/{key}`: the caller's result as stored. */
export const FriendBoardResultResponseSchema = z.object({
    /**
     * True when `result` is the one this request sent, a repeat of it
     * included. False when the account's first result for the key was another
     * one (another save slot or device), which stays.
     */
    counted: z.boolean(),
    /** The stored result: the first one received for the account and key. */
    result: ColosseumDailyResultSchema,
});
export type FriendBoardResultResponse = z.infer<typeof FriendBoardResultResponseSchema>;

/** One player's place on a friend board. */
export const FriendBoardRowSchema = z.object({
    /** 1 for the best under its `code`; rows tied on bouts won and `paid` share one, and the next skips (1, 1, 3). */
    rank: z.int().min(1),
    /** The account, as a friends list or player card names it. */
    userId: z.int(),
    /** True on the caller's own row. */
    you: z.boolean(),
    /** The player's chosen name, else their pseudonym. Never the Google account name. */
    alias: z.string(),
    /** The pseudonym's portrait species, as on a player card. */
    aliasAvatar: z.string(),
    ...ColosseumDailyResultSchema.shape,
});
export type FriendBoardRow = z.infer<typeof FriendBoardRowSchema>;

/** `GET /pmd/friend-boards/{board}`: the caller's and their friends' results under one key. */
export const FriendBoardResponseSchema = z.object({
    board: z.enum(FRIEND_BOARD_IDS),
    key: z.string(),
    /** Best first within each `code`. Empty when nobody on it has sent a result. */
    rows: z.array(FriendBoardRowSchema).max(FRIEND_BOARD_LIMITS.maxRows),
    /** How many friends the caller has, whether or not they have a row: an empty board is not an empty friends list. */
    friends: z.int().min(0),
});
export type FriendBoardResponse = z.infer<typeof FriendBoardResponseSchema>;
