/**
 * One day boundary for everything: the game day, 02:00 America/New_York
 * (owner decision 2026-10-04, #1453). `gameDayKey` in game-day.ts is THE
 * day — for shared content and pacing caps alike — and `healGameDayStamp`
 * is the heal for a stored cap stamp.
 *
 * This file is what is left of the two boundaries that came before it, kept
 * only because api-time and pmd-online are separate repositories that still
 * import these helpers:
 *
 * - UTC, `utcDayKey` (daily-gen.ts), which keyed the shared content;
 * - device-local, `localDayKey` (here), which keyed the pacing caps, so a cap
 *   rolled at the player's own midnight.
 *
 * Two boundaries meant one save carried two clocks, and a ticket had to pick
 * between them per purpose. One boundary, fixed to a zone rather than to the
 * device, removes that choice: a cap and the content it paces now roll at
 * the same instant for every player. Do not stamp anything new with these.
 */

/**
 * Local calendar day key for an instant, e.g. `2026-09-11`.
 *
 * Deliberately device-local, and deliberately NOT in daily-gen.ts: never
 * seed generated content with this, or two clients in different time zones
 * generate different days. Total and offline-safe — it reads the clock it
 * was handed and cannot throw or block.
 *
 * @deprecated Stamp pacing caps with `gameDayKey` from game-day.ts: one game
 * day for everything (owner 2026-10-04).
 */
export function localDayKey(at: Date = new Date()): string {
    const pad = (n: number) => String(n).padStart(2, '0');
    return `${at.getFullYear()}-${pad(at.getMonth() + 1)}-${pad(at.getDate())}`;
}

/**
 * Normalise a stored pacing-cap day stamp onto the local-day boundary.
 *
 * This is the lazy runtime heal for saves stamped before the boundary moved
 * (no migration: every ledger field is an opaque `YYYY-MM-DD` string and the
 * schema is unchanged). A stamp from the FUTURE is one no local-day build
 * could have written — it is either a UTC stamp laid down west of UTC, where
 * the UTC day runs ahead of the player's, or a clock that has since been
 * wound back. Either way it names the period the player is in right now, so
 * it is clamped to today rather than being read as "not today".
 *
 * What that buys, stated exactly, because an existing ledger must not be
 * quietly re-credited:
 *
 * - **No save ever gets a free reset west of UTC.** That is the direction the
 *   old bug ran in — `toISOString()` stamped tomorrow's date from 17:00
 *   local, so the allowance reset twice a day, every day. The clamp closes it.
 * - **No save ever loses an allowance.** Every ticket earned stays earned and
 *   counts against exactly one day.
 * - The one residual: a save east of UTC, upgraded mid-day, may roll over
 *   once at the moment of the change (its UTC stamp is yesterday's local
 *   key and reads as stale). That is one extra allowance, one time, on one
 *   save — and the alternative, accepting a stale-looking stamp as today,
 *   would collide with a genuine yesterday stamp and cap that player
 *   permanently. Bounded and one-way is the right trade.
 *
 * @deprecated Use `healGameDayStamp(stored, gameDayKey(at))` from
 * game-day.ts: the same clamp, against the game day rather than a device
 * clock.
 */
export function healDayKey(stored: string | undefined, at: Date = new Date()): string | undefined {
    if (!stored) return stored;
    const today = localDayKey(at);
    return stored > today ? today : stored;
}
