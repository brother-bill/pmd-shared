import { z } from 'zod';
import { SAVE_ERRORS, SaveResponseSchema } from './save-schema';

/**
 * "Real progress" in one save slot (the follow-up to #5525): the one answer
 * the client and api-time give to "would replacing this save lose something
 * the player earned?".
 *
 * A save has real progress when ANY of these holds:
 *
 *  - a story beat past the tutorial is complete (`profile.story.beats`, a
 *    `spine.act<N>.*` or `spine.square.*` beat that is not one of
 *    `SAVE_TUTORIAL_STORY_BEATS`);
 *  - any dungeon is cleared (`progress.clearedIds`);
 *  - the roster is larger than the starting grant's (`SAVE_STARTING_GRANT.rosterSize`);
 *  - money and the Persian Bank together hold more than the starting grant's
 *    (`SAVE_STARTING_GRANT.money`).
 *
 * The starting grant is what a brand-new game holds once the tutorial rescue
 * is settled: its hero and partner, and the rescue's reward of 300 Poké
 * (pmd-online `story-quests.ts`). The player report behind this (#5525) is
 * exactly that save, pushed over one with 33 Pokémon and a bank of 3,471.
 *
 * The definition is deliberately narrow on the "progress" side: a story beat
 * counts only when it belongs to a campaign a fresh game cannot reach without
 * a dungeon cleared, so a new game never reads as progress and walks past the
 * server's refusal. A new game that has merely scraped together a few Poké
 * above the grant does read as progress, and the per-slot "most progress"
 * snapshot (#5532) is what protects that case.
 *
 * Read defensively, like every reader of a stored blob: anything of the wrong
 * type counts as nothing, so a malformed or pre-schema save never throws the
 * write it rides on. `null`/`undefined` (a slot never stored, or a reset) has
 * no progress.
 */

/** What a brand-new game holds once its tutorial is settled. */
export const SAVE_STARTING_GRANT = {
    /** The hero and the partner. */
    rosterSize: 2,
    /** Wallet plus bank: the tutorial rescue's 300 Poké. */
    money: 300,
} as const;

/** Story beats a fresh game completes before it can clear anything: the beach cold open and the tutorial rescue. */
export const SAVE_TUTORIAL_STORY_BEATS: readonly string[] = ['spine.act1.awakening', 'spine.act1.tutorial'];

/** Beats whose campaigns sit behind the first dungeon (Act 1's later beats, the acts after it, the square's after the guild induction). */
const PROGRESS_BEAT = /^spine\.(act\d+|square)\./;

/** How far one slot's save has got, in counts only (never blob contents): what the refusal carries and what support's log line shows. */
export const SaveProgressSummarySchema = z.object({
    /** Completed story beats past the tutorial. */
    storyBeats: z.number().int().nonnegative(),
    /** `progress.clearedIds`, counted. */
    clearedDungeons: z.number().int().nonnegative(),
    /** `roster`, counted. */
    rosterSize: z.number().int().nonnegative(),
    /** `profile.money`. */
    money: z.number().nonnegative(),
    /** `profile.bankMoney` (absent = 0). */
    bankMoney: z.number().nonnegative(),
});
export type SaveProgressSummary = z.infer<typeof SaveProgressSummarySchema>;

function recordOf(value: unknown): Record<string, unknown> {
    return typeof value === 'object' && value !== null && !Array.isArray(value)
        ? (value as Record<string, unknown>)
        : {};
}

function amountOf(value: unknown): number {
    return typeof value === 'number' && Number.isFinite(value) && value > 0 ? value : 0;
}

/** The progress summary of one slot's save (`saveSlotView`), or of anything stored where one should be. */
export function saveProgressSummary(save: unknown): SaveProgressSummary {
    const blob = recordOf(save);
    const profile = recordOf(blob['profile']);
    const beats = recordOf(recordOf(profile['story'])['beats']);
    const cleared = recordOf(blob['progress'])['clearedIds'];
    const roster = blob['roster'];
    return {
        storyBeats: Object.entries(beats).filter(
            ([beat, done]) => done === true && PROGRESS_BEAT.test(beat) && !SAVE_TUTORIAL_STORY_BEATS.includes(beat),
        ).length,
        clearedDungeons: Array.isArray(cleared) ? cleared.length : 0,
        rosterSize: Array.isArray(roster) ? roster.length : 0,
        money: amountOf(profile['money']),
        bankMoney: amountOf(profile['bankMoney']),
    };
}

/** Does this summary show real progress (see the file's docblock)? */
export function summaryHasRealProgress(summary: SaveProgressSummary): boolean {
    return (
        summary.storyBeats > 0 ||
        summary.clearedDungeons > 0 ||
        summary.rosterSize > SAVE_STARTING_GRANT.rosterSize ||
        summary.money + summary.bankMoney > SAVE_STARTING_GRANT.money
    );
}

/** Does this save have real progress (see the file's docblock)? */
export function hasRealSaveProgress(save: unknown): boolean {
    return summaryHasRealProgress(saveProgressSummary(save));
}

/**
 * The body of a 409 `save.freshOverProgress` (`PUT /pmd/save`): the push
 * carried a save with no real progress, and the slot it would replace has
 * some, so nothing was written. Beside `code` and `message` it carries the
 * stored slot's `SaveResponse` (as `save.superseded` does), so the client can
 * ask the player "Which save do you want?" without another round trip, and
 * both summaries for that prompt.
 *
 * The answers: keep the stored save (adopt `blob` at `slotRevision`), or start
 * over on purpose, which is `POST /pmd/save/reset` for that slot (the old save
 * goes to the row's history) followed by the push. `?fork=true` does not get
 * past this refusal: it answers the stale-save question, not this one.
 */
export const SaveFreshOverProgressResponseSchema = SaveResponseSchema.extend({
    code: z.literal(SAVE_ERRORS.freshOverProgress),
    message: z.string(),
    /** The stored slot's progress, the save the push would have replaced. */
    storedProgress: SaveProgressSummarySchema,
    /** The pushed save's progress. */
    incomingProgress: SaveProgressSummarySchema,
});
export type SaveFreshOverProgressResponse = z.infer<typeof SaveFreshOverProgressResponseSchema>;
