import { z } from 'zod';
import { SEEDED_RUN_MAX_FLOORS } from './seeded-gen';

/**
 * Seeded runs, phase 3 (pmd-online doc 87 §5.3, ticket SR-6): the input log a
 * recorded attempt uploads with its end. One entry per command the client's
 * turn engine accepted (a step, an attack, an item use, a menu choice), so a
 * reviewer, and one day a replay (§5.4), can read what the player did.
 *
 * **The wire form is a token stream**, because a 99-floor run is thousands of
 * commands and api-time's JSON parser takes 100 kb a request:
 *
 * - `names`: every string the log names (a move, an item key, a party
 *   member's id), once each. Tokens refer to them by index.
 * - `stream`: the tokens back to back. A token is one op character and its
 *   fields; ops are letters, `#` and `~`, fields are digits and `.>^@,!-*`,
 *   so a token ends where the next op begins.
 * - `truncated`: the writer reached a bound and stopped. Everything before
 *   the stop is the log; nothing after it was kept. The end still goes up.
 *
 * | token | entry |
 * |---|---|
 * | `#12` | floor 12 begins |
 * | `r` | the attempt was resumed here (a reload), at the floor marked before it |
 * | `~` | commands are missing here (a resume found no log of them) |
 * | `s3` | a step, direction 3 (`SEEDED_LOG_DIRECTIONS`) |
 * | `a3.0` | an attack facing 3, casting `names[0]` (no `.n`: the regular attack) |
 * | `u.4>2^0` | use item `names[4]` on member `names[2]`, aimed at move `names[0]` |
 * | `t5.4@10,12!` | throw `names[4]` facing 5 at tile (10, 12), confused |
 * | `w` | wait |
 * | `S1`, `S0`, `S-` | a yes/no prompt answered yes, no, or withdrawn (`SEEDED_LOG_YES_NO_OPS`) |
 * | `L.6`, `L-` | learning a move: forget `names[6]`, or keep the old moves |
 * | `B2`, `B-` | a full bag: drop slot 2 for the item, or leave the item |
 * | `P0` | the shop's checkout: pay (`SEEDED_LOG_CHECKOUT_ANSWERS`) |
 * | `Z2.8`, `Z2-` | a Secret Bazaar stall, 2 (`SEEDED_LOG_BAZAAR_STALLS`): took offer `names[8]`, or took nothing |
 * | `T.9`, `T-` | the Trawl omen's pick as a floor begins (pmd-online doc 95 §4): kept item `names[9]`, or kept none |
 *
 * Any action or choice token may end in `*n` (2 ≤ n ≤ `maxRepeat`): the same
 * command n times in a row. A corridor walked is one token.
 *
 * Pure: no clock and no random draw, so recording never changes a run
 * (doc 87 §5.3: `combat-replay.golden.spec.ts` stays identical).
 */

export const SEEDED_INPUT_LOG_VERSION = 1 as const;

/**
 * The bounds, sized for the longest mode's run (`SEEDED_RUN_MAX_FLOORS`, the
 * 99-floor weekly) and for the end's body. The end carries no mode, so one
 * set of bounds serves both, and a 50-floor daily sits well inside them.
 *
 * - `maxStreamChars`: 80,000 is 808 a floor over `SEEDED_RUN_MAX_FLOORS`, room for
 *   400 commands a floor with no two alike in a row. A seeded floor's wind
 *   blows at 500 turns (pmd-online `BALANCE.pitFloorTurnLimit`), and repeats
 *   fold, so an honest run stays well inside it.
 * - `maxEntries`: the most entries the stream may expand to: 99 floors at
 *   the 500-turn wind, two actions a turn at full speed, and room for the
 *   prompts. A reader never builds a larger list.
 * - `maxNames`, `maxNameChars`: a run names its own moves, items and team.
 * - `maxEndBodyBytes`: api-time's global JSON parser (`express.json`'s
 *   default 100 kb). Every bound above is chosen so the largest end body
 *   the schema allows fits under it; `test/seeded-input-log.spec.ts` builds
 *   that body and measures it.
 */
export const SEEDED_INPUT_LOG_LIMITS = {
    maxStreamChars: 80_000,
    maxEntries: 120_000,
    maxNames: 128,
    maxNameChars: 48,
    maxRepeat: 999,
    maxEndBodyBytes: 100 * 1024,
} as const;

/** The eight directions, by the digit a token carries. The same names as the client's `Direction8`. */
export const SEEDED_LOG_DIRECTIONS = ['down', 'down-right', 'right', 'up-right', 'up', 'up-left', 'left', 'down-left'] as const;
export type SeededLogDirection = (typeof SEEDED_LOG_DIRECTIONS)[number];

/** The leader's actions, by the client's `EntityActionType`, and each one's op. */
export const SEEDED_LOG_ACTION_OPS = {
    move: 's',
    attack: 'a',
    useItem: 'u',
    throwItem: 't',
    giveItem: 'g',
    takeItem: 'k',
    sellItem: 'l',
    wait: 'w',
    megaEvolve: 'e',
    useMove: 'v',
    breakWall: 'b',
} as const;
export type SeededLogActionType = keyof typeof SEEDED_LOG_ACTION_OPS;

/**
 * The prompts answered yes or no, and each one's op. A null answer is a
 * prompt withdrawn unanswered (the floor moved on while it stood open).
 */
export const SEEDED_LOG_YES_NO_OPS = {
    /** The floor's own staircase: Proceed or Cancel. */
    stairs: 'S',
    /** A hidden staircase's detour. */
    'hidden-stairs': 'H',
    /** A sealed staircase: spend a Key on its chamber. */
    'sealed-stairs': 'X',
    /** Leave a floor with a job on it still open. */
    'leave-mission': 'M',
    /** Hand a deliver job's item over. */
    delivery: 'D',
    /** Spend a Reviver Seed on a fainted ally. */
    'ally-revive': 'A',
    /** Sell an item laid on a Kecleon shop's carpet. */
    'shop-sell': 'Y',
} as const;
export type SeededLogYesNoPrompt = keyof typeof SEEDED_LOG_YES_NO_OPS;

/** The shop's checkout answers, by the digit a `P` token carries. */
export const SEEDED_LOG_CHECKOUT_ANSWERS = ['pay', 'put-back', 'steal'] as const;
export type SeededLogCheckoutAnswer = (typeof SEEDED_LOG_CHECKOUT_ANSWERS)[number];

/**
 * A Secret Bazaar's five stalls, by the digit a `Z` token carries (doc 87
 * §5.3.2). The same keys as pmd-online's `BAZAAR_STALLS`, west to east; a
 * stall added there is added here, at the end, so no digit changes meaning.
 */
export const SEEDED_LOG_BAZAAR_STALLS = ['heal', 'belly', 'wares', 'trade', 'escape'] as const;
export type SeededLogBazaarStall = (typeof SEEDED_LOG_BAZAAR_STALLS)[number];

/** One action the turn engine accepted from the leader. */
export interface SeededLogAction {
    readonly kind: 'action';
    readonly type: SeededLogActionType;
    readonly direction?: SeededLogDirection;
    /** The move cast (`attack`, `useMove`) or the item (`useItem`, `throwItem`, `giveItem`, `takeItem`, `sellItem`). */
    readonly name?: string;
    /** The party member it lands on: the client's `targetId`. */
    readonly target?: string;
    /** An item's chosen move (a single-move PP item): the client's `targetMove`. */
    readonly targetMove?: string;
    /** The tile it aims at (a throw, a broken wall). Never kept for a step: its direction says it. */
    readonly at?: { readonly x: number; readonly y: number };
    /** Confusion turned it: the direction is the one it went, not the one chosen. */
    readonly confused?: boolean;
}

/** One answer to a prompt the run put to the player. */
export type SeededLogChoice =
    | { readonly kind: 'choice'; readonly prompt: SeededLogYesNoPrompt; readonly answer: boolean | null }
    /** A move to learn with four known: the one forgotten, or null to keep them. */
    | { readonly kind: 'choice'; readonly prompt: 'learn-move'; readonly forget: string | null }
    /** An item stepped on with the bag full: the bag slot dropped for it, or null to leave it. */
    | { readonly kind: 'choice'; readonly prompt: 'full-bag'; readonly drop: number | null }
    | { readonly kind: 'choice'; readonly prompt: 'checkout'; readonly answer: SeededLogCheckoutAnswer }
    /**
     * A Secret Bazaar keeper's sheet closed: the offer taken there (its id, as
     * the client names it, e.g. `buy:oran_berry`), or null when nothing was.
     */
    | { readonly kind: 'choice'; readonly prompt: 'bazaar'; readonly stall: SeededLogBazaarStall; readonly offer: string | null }
    /**
     * The Trawl omen's pick (pmd-online doc 95 §4): every item lying on the
     * floor came to the leader as it began, and this is the key of the one
     * kept, or null when none was.
     */
    | { readonly kind: 'choice'; readonly prompt: 'trawl'; readonly keep: string | null };

/** One entry of the log. */
export type SeededLogEntry =
    | { readonly kind: 'floor'; readonly floor: number }
    | { readonly kind: 'resumed' }
    | { readonly kind: 'gap' }
    | SeededLogAction
    | SeededLogChoice;

/** The log as it travels (`EndSeededAttemptRequest.log`) and as a client keeps it. */
export interface SeededInputLog {
    readonly v: typeof SEEDED_INPUT_LOG_VERSION;
    readonly names: readonly string[];
    readonly stream: string;
    readonly truncated: boolean;
}

const L = SEEDED_INPUT_LOG_LIMITS;
/** Tile coordinates a token may carry; far past any floor's size. */
const MAX_COORD = 999;
/**
 * No control characters (they would escape to six bytes), no quote or
 * backslash (two): printable text only, so a name costs at most three bytes
 * a UTF-16 unit on the wire. Control characters and lone surrogates (which
 * JSON escapes to six bytes too) are matched by class (`\p{Cc}`, `\p{Cs}`)
 * rather than by a range, which `no-control-regex` refuses.
 */
const NAME_PATTERN = /^[^\p{Cc}\p{Cs}"\\]+$/u;

/** The ops by prompt or type, read as maps a caller's unchecked value may miss. */
const OP_OF_YES_NO: Readonly<Partial<Record<string, string>>> = SEEDED_LOG_YES_NO_OPS;
const OP_OF_ACTION: Readonly<Partial<Record<string, string>>> = SEEDED_LOG_ACTION_OPS;
const YES_NO_OF_OP: Readonly<Partial<Record<string, SeededLogYesNoPrompt>>> = Object.fromEntries(
    Object.entries(SEEDED_LOG_YES_NO_OPS).map(([prompt, op]) => [op, prompt as SeededLogYesNoPrompt]),
);
/** The stalls by digit, a digit past the list read as none. */
const STALL_OF_DIGIT: readonly (SeededLogBazaarStall | undefined)[] = SEEDED_LOG_BAZAAR_STALLS;
const ACTION_OF_OP: Readonly<Partial<Record<string, SeededLogActionType>>> = Object.fromEntries(
    Object.entries(SEEDED_LOG_ACTION_OPS).map(([type, op]) => [op, type as SeededLogActionType]),
);

const ACTION_TOKEN = /^([a-z])([0-7])?(?:\.(\d{1,3}))?(?:>(\d{1,3}))?(?:\^(\d{1,3}))?(?:@(\d{1,3}),(\d{1,3}))?(!)?(?:\*(\d{1,3}))?$/;
const YES_NO_TOKEN = /^([A-Z])([01-])(?:\*(\d{1,3}))?$/;
const LEARN_TOKEN = /^L(?:\.(\d{1,3})|-)(?:\*(\d{1,3}))?$/;
const BAG_TOKEN = /^B(?:(\d{1,3})|-)(?:\*(\d{1,3}))?$/;
const CHECKOUT_TOKEN = /^P([0-2])(?:\*(\d{1,3}))?$/;
const BAZAAR_TOKEN = /^Z(\d)(?:\.(\d{1,3})|-)(?:\*(\d{1,3}))?$/;
const TRAWL_TOKEN = /^T(?:\.(\d{1,3})|-)(?:\*(\d{1,3}))?$/;
const FLOOR_TOKEN = /^#(\d{1,2})$/;
const OP_CHAR = /[A-Za-z#~]/;
/** Markers, not commands: a floor, a resume and a gap never fold into `*n`. */
const UNREPEATED = new Set(['#', 'r', '~']);

/** A match's groups, an optional group that did not take part read as undefined. */
function groupsOf(match: RegExpExecArray): readonly (string | undefined)[] {
    return match;
}

function isName(value: string): boolean {
    return value.length >= 1 && value.length <= L.maxNameChars && NAME_PATTERN.test(value);
}

function isCoord(value: number): boolean {
    return Number.isInteger(value) && value >= 0 && value <= MAX_COORD;
}

/**
 * Builds a log one entry at a time, under the bounds. Repeats fold as they
 * come, names are interned, and the first entry that would pass a bound sets
 * `truncated` and is the last one considered: every later `append` is a
 * no-op that answers false.
 *
 * `from` reopens a kept log (a reload's resume) so new entries carry on
 * after it. A log that does not read back (`readSeededInputLog`) is not
 * reopened: the writer starts empty.
 */
export class SeededInputLogWriter {
    private readonly names: string[] = [];
    private readonly nameIndex = new Map<string, number>();
    /** Tokens written out, their repeats folded in. */
    private flushed = '';
    /** The last token, still collecting repeats, and how many. */
    private pending: string | null = null;
    private repeat = 0;
    private entries = 0;
    private stopped = false;
    private floorMarked: number | null = null;
    /** Whether anything but the floor marker came after the last one. */
    private sinceFloor = false;

    constructor(from?: SeededInputLog | null) {
        if (!from) return;
        const read = readSeededInputLog(from);
        if (!read.ok) return;
        from.names.forEach((name, index) => {
            this.names.push(name);
            this.nameIndex.set(name, index);
        });
        this.flushed = from.stream;
        this.entries = read.entries.length;
        this.stopped = from.truncated;
        for (const entry of read.entries) this.note(entry);
    }

    /** True once a bound was reached; nothing more is kept. */
    get truncated(): boolean {
        return this.stopped;
    }

    /** Entries kept, repeats counted one by one. */
    get count(): number {
        return this.entries;
    }

    /** The floor last marked, and whether any entry followed the mark. */
    lastFloor(): { readonly floor: number; readonly since: boolean } | null {
        return this.floorMarked === null ? null : { floor: this.floorMarked, since: this.sinceFloor };
    }

    /** Add one entry. False when it was not kept (a bound, or an entry no token can say). */
    append(entry: SeededLogEntry): boolean {
        if (this.stopped) return false;
        const added: string[] = [];
        const token = this.tokenOf(entry, added);
        if (token === null) return false;
        if (this.entries + 1 > L.maxEntries || this.names.length + added.length > L.maxNames) return this.stop();
        const folds = token === this.pending && this.repeat < L.maxRepeat && !UNREPEATED.has(token.charAt(0));
        const length = folds
            ? this.flushed.length + rendered(token, this.repeat + 1).length
            : this.flushed.length + rendered(this.pending, this.repeat).length + token.length;
        if (length > L.maxStreamChars) return this.stop();
        for (const name of added) {
            this.nameIndex.set(name, this.names.length);
            this.names.push(name);
        }
        if (folds) {
            this.repeat += 1;
        } else {
            this.flushed += rendered(this.pending, this.repeat);
            this.pending = token;
            this.repeat = 1;
        }
        this.entries += 1;
        this.note(entry);
        return true;
    }

    /** The log as it stands. The writer keeps writing after it. */
    toLog(): SeededInputLog {
        return {
            v: SEEDED_INPUT_LOG_VERSION,
            names: [...this.names],
            stream: this.flushed + rendered(this.pending, this.repeat),
            truncated: this.stopped,
        };
    }

    private stop(): false {
        this.stopped = true;
        return false;
    }

    private note(entry: SeededLogEntry): void {
        if (entry.kind === 'floor') {
            this.floorMarked = entry.floor;
            this.sinceFloor = false;
        } else {
            this.sinceFloor = true;
        }
    }

    /** The name's index, interning it into `added` when it is new; null for a name the log cannot hold. */
    private ref(name: string, added: string[]): number | null {
        if (!isName(name)) return null;
        const known = this.nameIndex.get(name);
        if (known !== undefined) return known;
        const queued = added.indexOf(name);
        if (queued >= 0) return this.names.length + queued;
        added.push(name);
        return this.names.length + added.length - 1;
    }

    private tokenOf(entry: SeededLogEntry, added: string[]): string | null {
        switch (entry.kind) {
            case 'floor':
                return Number.isInteger(entry.floor) && entry.floor >= 1 && entry.floor <= SEEDED_RUN_MAX_FLOORS ? `#${entry.floor}` : null;
            case 'resumed':
                return 'r';
            case 'gap':
                return '~';
            case 'action':
                return this.actionToken(entry, added);
            case 'choice':
                return this.choiceToken(entry, added);
        }
    }

    private actionToken(action: SeededLogAction, added: string[]): string | null {
        const op = OP_OF_ACTION[action.type];
        if (!op) return null;
        let token = op;
        if (action.direction !== undefined) {
            const digit = SEEDED_LOG_DIRECTIONS.indexOf(action.direction);
            if (digit < 0) return null;
            token += String(digit);
        }
        for (const [mark, name] of [['.', action.name], ['>', action.target], ['^', action.targetMove]] as const) {
            if (name === undefined) continue;
            const index = this.ref(name, added);
            if (index === null) return null;
            token += `${mark}${index}`;
        }
        if (action.at) {
            if (!isCoord(action.at.x) || !isCoord(action.at.y)) return null;
            token += `@${action.at.x},${action.at.y}`;
        }
        if (action.confused) token += '!';
        return token;
    }

    private choiceToken(choice: SeededLogChoice, added: string[]): string | null {
        switch (choice.prompt) {
            case 'learn-move': {
                if (choice.forget === null) return 'L-';
                const index = this.ref(choice.forget, added);
                return index === null ? null : `L.${index}`;
            }
            case 'full-bag':
                if (choice.drop === null) return 'B-';
                return Number.isInteger(choice.drop) && choice.drop >= 0 && choice.drop <= MAX_COORD ? `B${choice.drop}` : null;
            case 'checkout': {
                const digit = SEEDED_LOG_CHECKOUT_ANSWERS.indexOf(choice.answer);
                return digit < 0 ? null : `P${digit}`;
            }
            case 'bazaar': {
                const digit = SEEDED_LOG_BAZAAR_STALLS.indexOf(choice.stall);
                if (digit < 0) return null;
                if (choice.offer === null) return `Z${digit}-`;
                const index = this.ref(choice.offer, added);
                return index === null ? null : `Z${digit}.${index}`;
            }
            case 'trawl': {
                if (choice.keep === null) return 'T-';
                const index = this.ref(choice.keep, added);
                return index === null ? null : `T.${index}`;
            }
            default: {
                const op = OP_OF_YES_NO[choice.prompt];
                if (!op) return null;
                return `${op}${choice.answer === null ? '-' : choice.answer ? '1' : '0'}`;
            }
        }
    }
}

function rendered(token: string | null, repeat: number): string {
    if (token === null) return '';
    return repeat > 1 ? `${token}*${repeat}` : token;
}

/** A log read back: its entries in order, repeats expanded, or why it does not read. */
export type SeededInputLogRead =
    | { readonly ok: true; readonly entries: readonly SeededLogEntry[]; readonly truncated: boolean }
    | { readonly ok: false; readonly error: string };

/**
 * Read a log back into its entries. Checks everything the schema's shape
 * cannot: each token's grammar, each name reference, each direction and
 * floor, and the expanded count against `maxEntries`.
 */
export function readSeededInputLog(log: SeededInputLog): SeededInputLogRead {
    /** Typed as the one version, but read off the wire. */
    const version: number = log.v;
    if (version !== SEEDED_INPUT_LOG_VERSION) return { ok: false, error: `unknown version ${String(version)}` };
    if (log.stream.length > L.maxStreamChars) return { ok: false, error: 'stream too long' };
    if (log.names.length > L.maxNames) return { ok: false, error: 'too many names' };
    const badName = log.names.findIndex(name => !isName(name));
    if (badName >= 0) return { ok: false, error: `names[${badName}] is not a name` };
    if (new Set(log.names).size !== log.names.length) return { ok: false, error: 'a name is listed twice' };
    const entries: SeededLogEntry[] = [];
    const stream = log.stream;
    let at = 0;
    while (at < stream.length) {
        if (!OP_CHAR.test(stream[at] ?? '')) return { ok: false, error: `no token starts at ${at}` };
        let end = at + 1;
        while (end < stream.length && !OP_CHAR.test(stream[end] ?? '')) end += 1;
        const token = stream.slice(at, end);
        const read = readToken(token, log.names);
        if (typeof read === 'string') return { ok: false, error: `token ${at} (${token}): ${read}` };
        if (entries.length + read.repeat > L.maxEntries) return { ok: false, error: 'too many entries' };
        for (let i = 0; i < read.repeat; i += 1) entries.push(read.entry);
        at = end;
    }
    return { ok: true, entries, truncated: log.truncated };
}

function readRepeat(digits: string | undefined): number | string {
    if (digits === undefined) return 1;
    const n = Number(digits);
    return n >= 2 && n <= L.maxRepeat ? n : 'repeat out of range';
}

function readName(digits: string | undefined, names: readonly string[]): string | undefined | null {
    if (digits === undefined) return undefined;
    return names[Number(digits)] ?? null;
}

function readToken(token: string, names: readonly string[]): { entry: SeededLogEntry; repeat: number } | string {
    const op = token[0];
    if (op === '#') {
        const match = FLOOR_TOKEN.exec(token);
        const floor = match ? Number(match[1]) : 0;
        return floor >= 1 && floor <= SEEDED_RUN_MAX_FLOORS ? { entry: { kind: 'floor', floor }, repeat: 1 } : 'not a floor';
    }
    if (token === 'r') return { entry: { kind: 'resumed' }, repeat: 1 };
    if (token === '~') return { entry: { kind: 'gap' }, repeat: 1 };
    if (op === 'L') {
        const match = LEARN_TOKEN.exec(token);
        if (!match) return 'not a learn-move answer';
        const [, forgetRef, repeatDigits] = groupsOf(match);
        const forget = forgetRef === undefined ? null : readName(forgetRef, names);
        if (forget === undefined || (forgetRef !== undefined && forget === null)) return 'no such name';
        const repeat = readRepeat(repeatDigits);
        return typeof repeat === 'string' ? repeat : { entry: { kind: 'choice', prompt: 'learn-move', forget }, repeat };
    }
    if (op === 'B') {
        const match = BAG_TOKEN.exec(token);
        if (!match) return 'not a full-bag answer';
        const [, slot, repeatDigits] = groupsOf(match);
        const repeat = readRepeat(repeatDigits);
        const drop = slot === undefined ? null : Number(slot);
        return typeof repeat === 'string' ? repeat : { entry: { kind: 'choice', prompt: 'full-bag', drop }, repeat };
    }
    if (op === 'P') {
        const match = CHECKOUT_TOKEN.exec(token);
        const answer = match ? SEEDED_LOG_CHECKOUT_ANSWERS[Number(match[1])] : undefined;
        if (!match || !answer) return 'not a checkout answer';
        const repeat = readRepeat(groupsOf(match)[2]);
        return typeof repeat === 'string' ? repeat : { entry: { kind: 'choice', prompt: 'checkout', answer }, repeat };
    }
    if (op === 'Z') {
        const match = BAZAAR_TOKEN.exec(token);
        if (!match) return 'not a bazaar answer';
        const [, stallDigit, offerRef, repeatDigits] = groupsOf(match);
        const stall = STALL_OF_DIGIT[Number(stallDigit)];
        if (!stall) return 'unknown stall';
        const offer = offerRef === undefined ? null : readName(offerRef, names);
        if (offer === undefined || (offerRef !== undefined && offer === null)) return 'no such name';
        const repeat = readRepeat(repeatDigits);
        return typeof repeat === 'string' ? repeat : { entry: { kind: 'choice', prompt: 'bazaar', stall, offer }, repeat };
    }
    if (op === 'T') {
        const match = TRAWL_TOKEN.exec(token);
        if (!match) return 'not a trawl answer';
        const [, keepRef, repeatDigits] = groupsOf(match);
        const keep = keepRef === undefined ? null : readName(keepRef, names);
        if (keep === undefined || (keepRef !== undefined && keep === null)) return 'no such name';
        const repeat = readRepeat(repeatDigits);
        return typeof repeat === 'string' ? repeat : { entry: { kind: 'choice', prompt: 'trawl', keep }, repeat };
    }
    const yesNo = YES_NO_TOKEN.exec(token);
    if (yesNo) {
        const [, promptOp, answerChar, repeatDigits] = groupsOf(yesNo);
        const prompt = YES_NO_OF_OP[promptOp ?? ''];
        if (!prompt) return 'unknown prompt';
        const answer = answerChar === '-' ? null : answerChar === '1';
        const repeat = readRepeat(repeatDigits);
        return typeof repeat === 'string' ? repeat : { entry: { kind: 'choice', prompt, answer }, repeat };
    }
    const action = ACTION_TOKEN.exec(token);
    if (!action) return 'not a token';
    const [, opChar, dir, nameRef, targetRef, moveRef, x, y, confused, repeatDigits] = groupsOf(action);
    const type = ACTION_OF_OP[opChar ?? ''];
    if (!type) return 'unknown action';
    const name = readName(nameRef, names);
    const target = readName(targetRef, names);
    const targetMove = readName(moveRef, names);
    if (name === null || target === null || targetMove === null) return 'no such name';
    const repeat = readRepeat(repeatDigits);
    if (typeof repeat === 'string') return repeat;
    const entry: SeededLogAction = {
        kind: 'action',
        type,
        ...(dir !== undefined ? { direction: SEEDED_LOG_DIRECTIONS[Number(dir)] } : {}),
        ...(name !== undefined ? { name } : {}),
        ...(target !== undefined ? { target } : {}),
        ...(targetMove !== undefined ? { targetMove } : {}),
        ...(x !== undefined && y !== undefined ? { at: { x: Number(x), y: Number(y) } } : {}),
        ...(confused ? { confused: true } : {}),
    };
    return { entry, repeat };
}

/**
 * The log on the wire (`EndSeededAttemptRequest.log`). The shape is checked
 * here, and the stream is read back whole (`readSeededInputLog`), so a log
 * the schema passes is one a reviewer's tools can read.
 */
export const SeededInputLogSchema = z
    .object({
        v: z.literal(SEEDED_INPUT_LOG_VERSION),
        names: z.array(z.string().min(1).max(L.maxNameChars).regex(NAME_PATTERN)).max(L.maxNames),
        stream: z.string().max(L.maxStreamChars),
        truncated: z.boolean(),
    })
    .superRefine((log, ctx) => {
        const read = readSeededInputLog(log);
        if (!read.ok) ctx.addIssue({ code: 'custom', path: ['stream'], message: read.error });
    })
    .meta({
        description:
            'The input log of a recorded seeded attempt (pmd-online doc 87 §5.3): every command the client accepted, as a token stream over a table of names. Read it with `readSeededInputLog`.',
    });
