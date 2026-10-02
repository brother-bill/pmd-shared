/**
 * The one URL every spec boots the app on.
 *
 * Since doc 40 the app opens on a loading screen, a 19-second intro film and
 * a "Press START" title card, on every single page load. That is correct for
 * a player and wrong for a suite: 55 specs each sitting through the film —
 * and, on a cold browser context, each first having to get PAST the autoplay
 * gate with a gesture before anything advances — is minutes of wall clock
 * spent on a screen none of them assert anything about.
 *
 * `?title=0` sends the preloader straight to `MainMenuScene`, which is
 * exactly where every spec used to start. Note what it is NOT keyed on:
 * `?debug` alone still shows the title, because capturing or probing the
 * title screen is a thing the debug hooks exist for (`shouldShowTitle` in
 * `src/app/core/boot/boot-sequence.ts` is the definition).
 *
 * A new spec uses `APP_URL`, or `appUrl({ debug: '1' })` when it needs more
 * parameters. Do not hand-write `page.goto('/')` — it boots the front door.
 */

/** Bare app boot, title sequence bypassed. */
export const APP_URL = '/?title=0';

/** `APP_URL` plus extra query parameters (the bypass always comes along). */
export function appUrl(params: Record<string, string> = {}): string {
    const query = new URLSearchParams({ title: '0', ...params });
    return `/?${query.toString()}`;
}
