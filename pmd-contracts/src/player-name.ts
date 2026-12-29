import { z } from 'zod';
import { filterChatText } from './chat-filter';
import { MyPlayerCardSchema } from './home';

/**
 * A player-chosen display name (owner, 2026-12-06): `PUT /pmd/players/me/name`.
 *
 * Every account has its pseudonym (`pseudonym.ts`, `Brave Charizard #4821`),
 * derived from the user id and stored nowhere. A player may choose a name to
 * show instead; api-time stores it per account and puts it wherever the
 * pseudonym's byline went: `PlayerCard.alias` (so every card surface), the
 * Zosma world ticket's `alias`, and the wiki's comment bylines. `null` puts
 * the pseudonym back. The portrait (`aliasAvatar`) stays the pseudonym's
 * species either way.
 *
 * The rule is one function, `checkPlayerName`, run by the client before it
 * sends and by api-time on what it receives, so the two cannot disagree:
 *
 * 1. Trim, and fold every run of whitespace (`\s`, Unicode spaces included)
 *    to one ASCII space.
 * 2. No control character (`\p{Cc}`), no bidirectional formatting character
 *    (`BIDI_CONTROLS`: overrides, embeddings, isolates and the three marks,
 *    which can make a name read backwards or spill its direction into the
 *    text after it) and no lone surrogate (which no font draws and Postgres
 *    would store as U+FFFD).
 * 3. 1 to `PLAYER_NAME_LIMITS.maxUnits` UTF-16 code units, after 1.
 * 4. `filterChatText` leaves it unchanged: a name the chat filter would mask
 *    is refused rather than stored masked.
 *
 * api-time then holds the name to a stricter list of its own, which is not
 * published, and refuses what it catches with the same `filtered`. So a name
 * that passes here can still be refused there.
 *
 * At most 12 units, a chosen name can never equal a pseudonym, whose
 * shortest form (`Icy Muk #0000`) is 13: a player cannot pass themselves off
 * as another player's generated name.
 *
 * Changing it is limited per account, in api-time's database (owner,
 * 2026-12-19: "twice a day", in place of once a week): a player may choose a
 * new name `changesPerWindow` times in any rolling `changeWindowHours`. One
 * more inside the window is refused 429 `name-cooldown`, the body's
 * `nextChangeAt` the time the oldest of those changes leaves the window. Going
 * back to the pseudonym (`null`) is always allowed and spends nothing, and it
 * leaves the counted changes as they were, so it cannot be used to choose
 * again sooner. Sending the name already chosen changes nothing and is
 * answered 200.
 */

/** Bounds on a chosen name, enforced by api-time. */
export const PLAYER_NAME_LIMITS = {
    /** The name's length after trimming and folding, in UTF-16 code units. */
    maxUnits: 12,
    /** What the request body may carry before normalising: a bound on the work, not the rule. */
    rawMaxChars: 64,
    /** How many new names may be chosen in any rolling `changeWindowHours` (one more is 429 `name-cooldown`). */
    changesPerWindow: 2,
    /** The rolling window `changesPerWindow` counts over, in hours. */
    changeWindowHours: 24,
    /**
     * Deprecated: the old rule, one name per 7 days, replaced on 2026-12-19 by
     * `changesPerWindow` names per `changeWindowHours`, which is what api-time
     * enforces; read those. Kept only until pmd-online stops reading this, then
     * removed. Not tagged `@deprecated`: typescript-eslint's `no-deprecated`
     * would fail pmd-online's lint while it still reads it.
     */
    changeCooldownDays: 7,
} as const;

/**
 * The bidirectional formatting characters a name may not carry: ALM (U+061C),
 * LRM and RLM (U+200E, U+200F), the embeddings and overrides LRE, RLE, PDF,
 * LRO, RLO (U+202A–U+202E) and the isolates LRI, RLI, FSI, PDI (U+2066–U+2069).
 */
export const BIDI_CONTROLS = /[؜‎‏‪-‮⁦-⁩]/u;

const CONTROL = /\p{Cc}/u;
const LONE_SURROGATE = /\p{Cs}/u;

/** Why a name is refused, the 400's `reason`. */
export const PLAYER_NAME_PROBLEMS = ['empty', 'too-long', 'control', 'filtered'] as const;
export const PlayerNameProblemSchema = z.enum(PLAYER_NAME_PROBLEMS);
export type PlayerNameProblem = z.infer<typeof PlayerNameProblemSchema>;

/** Step 1 of the rule alone: trimmed, every whitespace run one space. */
export function normalizePlayerName(raw: string): string {
    return raw.replace(/\s+/gu, ' ').trim();
}

export type PlayerNameCheck = { ok: true; name: string } | { ok: false; reason: PlayerNameProblem };

/**
 * The whole rule: the name as it would be stored, or why it is refused. The
 * problems are checked in `PLAYER_NAME_PROBLEMS` order, so a name with more
 * than one gets the first.
 */
export function checkPlayerName(raw: string): PlayerNameCheck {
    const name = normalizePlayerName(raw);
    if (name.length === 0) return { ok: false, reason: 'empty' };
    if (name.length > PLAYER_NAME_LIMITS.maxUnits) return { ok: false, reason: 'too-long' };
    if (CONTROL.test(name) || BIDI_CONTROLS.test(name) || LONE_SURROGATE.test(name)) {
        return { ok: false, reason: 'control' };
    }
    if (filterChatText(name) !== name) return { ok: false, reason: 'filtered' };
    return { ok: true, name };
}

/** The keyed refusals `PUT /pmd/players/me/name` answers with, each the body's `code`. */
export const PLAYER_NAME_ERROR_CODES = {
    /** 400: the name breaks the rule; the body's `reason` is one of `PLAYER_NAME_PROBLEMS`. */
    invalid: 'name-invalid',
    /** 429: `changesPerWindow` names were already chosen in the last `changeWindowHours`; the body's `nextChangeAt` says when one more may be. */
    cooldown: 'name-cooldown',
} as const;

/**
 * The body: the name to show, raw (api-time applies `checkPlayerName` and
 * stores its result), or `null` for the pseudonym again.
 */
export const SetPlayerNameRequestSchema = z.object({
    name: z.string().max(PLAYER_NAME_LIMITS.rawMaxChars).nullable(),
});
export type SetPlayerNameRequest = z.infer<typeof SetPlayerNameRequestSchema>;

/** The answer: the caller's card as others now see it, and the state of their name. */
export const PlayerNameResponseSchema = z.object({
    /** `GET /pmd/players/me`'s card (`MyPlayerCardSchema`), its `alias` the chosen name or the pseudonym. */
    card: MyPlayerCardSchema,
    /** The chosen name as stored, normalised; null when the pseudonym is shown. */
    name: z.string().nullable(),
    /** The account's pseudonym, what `null` goes back to. */
    pseudonym: z.string(),
    /** ISO time from which another name may be chosen; null when one may be now (a change is left in the window). */
    nextChangeAt: z.string().nullable(),
});
export type PlayerNameResponse = z.infer<typeof PlayerNameResponseSchema>;
