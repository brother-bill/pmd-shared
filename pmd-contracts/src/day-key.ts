/**
 * The two day boundaries this game has, and the one rule for choosing
 * between them.
 *
 * - **UTC — `utcDayKey` (daily-gen.ts). SHARED CONTENT.** The daily board,
 *   the hub visitor, the coin-flip prize, the pond's contest species. Every
 *   client and api-time has to name the same day at the same instant or the
 *   content diverges, so these can never read a device clock.
 * - **Local — `localDayKey` (here). PACING CAPS.** The dojo's ticket earn
 *   cap, the Play Yard's, the pond's. A cap exists to pace ONE player, and
 *   "today" for a player is their own calendar day: a cap that rolls over at
 *   17:00 is a cap the player cannot explain (doc 25 §5 sells "one ledger,
 *   one cap" in so many words).
 *
 * Before this module the split was made per ticket rather than per purpose —
 * the yard and the pond stamped UTC while the dojo and sparring stamped
 * local, so one save carried two clocks and a player west of UTC collected a
 * second full allowance hours early, every day. Everything that caps a
 * player now stamps `localDayKey`; everything that generates shared content
 * still stamps `utcDayKey`. A ledger field's doc comment says which, and
 * there is no third answer.
 */

/**
 * Local calendar day key for an instant, e.g. `2026-09-11`.
 *
 * Deliberately device-local, and deliberately NOT in daily-gen.ts: never
 * seed generated content with this, or two clients in different time zones
 * generate different days. Total and offline-safe — it reads the clock it
 * was handed and cannot throw or block.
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
 */
export function healDayKey(stored: string | undefined, at: Date = new Date()): string | undefined {
    if (!stored) return stored;
    const today = localDayKey(at);
    return stored > today ? today : stored;
}
