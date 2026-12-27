import {
    DISCUSSION_TOPICS,
    type DiscussionTopicEntry,
    type DiscussionTopicKind,
} from './discussion-topics.generated';

/**
 * The wiki's discussion topics (#7235, owner 2026-12-20, option C): one
 * Discord forum post per move or ability, made the first time somebody
 * presses that page's Discuss button (`POST /pmd/wiki/discuss/{kind}/{id}`;
 * the `GET` only opens a post that is there).
 * The list is `discussion-topics.generated.ts`: every move and ability a
 * player can meet, by the id the wiki anchors it with (@pkmn's `toID` of its
 * name, `thunderpunch`). A pair not in it has no topic, and the route answers
 * 404 `topic_not_found` without asking Discord.
 */

/** The two kinds, in the order the list holds them. */
export const DISCUSSION_TOPIC_KINDS = Object.freeze(['move', 'ability'] as const) satisfies readonly DiscussionTopicKind[];

/** The longest key `discussionTopicKey` makes: what a store's key column holds. */
export const DISCUSSION_TOPIC_KEY_MAX = 64;

/** Every topic the list holds, moves and abilities together. */
export const DISCUSSION_TOPIC_COUNT: number = DISCUSSION_TOPICS.length;

/**
 * How many discussion posts everybody together may create in any hour. A
 * press past it opens the forum instead. The list holds more topics than the
 * 1,000 active threads Discord allows a server, which its bug and feedback
 * forums share, so what fills the forum has to be slow enough to notice.
 */
export const DISCUSSION_POSTS_PER_HOUR = 30;

/** The refusals' stable keys (the refusal's `message`), by what they mean. */
export const DISCUSSION_TOPIC_ERRORS = {
    /** The kind and id name no topic in the list: 404. */
    notFound: 'topic_not_found',
    /** The bot cannot be reached, or the forum is at Discord's active-thread limit: 503. */
    unavailable: 'discussion_unavailable',
} as const;

/** One topic, with the key its post is stored under. */
export interface DiscussionTopic extends DiscussionTopicEntry {
    /** `move:<id>` or `ability:<id>`, at most `DISCUSSION_TOPIC_KEY_MAX` characters. */
    readonly key: string;
}

const ID = /^[a-z0-9]+$/;

/**
 * The key a topic's post is stored under: `move:<id>` or `ability:<id>`. The
 * id must already be in @pkmn's `toID` form (lowercase letters and digits);
 * anything else, or a key over `DISCUSSION_TOPIC_KEY_MAX` characters, throws.
 * It does not check the list: `findDiscussionTopic` does.
 */
export function discussionTopicKey(kind: DiscussionTopicKind, id: string): string {
    if (!(DISCUSSION_TOPIC_KINDS as readonly string[]).includes(kind)) throw new RangeError(`Not a discussion topic kind: ${String(kind)}`);
    const key = `${kind}:${id}`;
    if (!ID.test(id) || key.length > DISCUSSION_TOPIC_KEY_MAX) {
        throw new RangeError(`Not a discussion topic id: ${JSON.stringify(id)}`);
    }
    return key;
}

let byKey: ReadonlyMap<string, DiscussionTopic> | undefined;

/**
 * The topic a kind and id name, or undefined when the list has none. Takes
 * the raw path segments: an unknown kind, an id not in `toID` form or one the
 * list does not hold is undefined, never a throw. Exact: `ThunderPunch` is
 * not `thunderpunch`.
 */
export function findDiscussionTopic(kind: string, id: string): DiscussionTopic | undefined {
    byKey ??= new Map(
        DISCUSSION_TOPICS.map(entry => {
            const key = discussionTopicKey(entry.kind, entry.id);
            const { kind, id, name, type } = entry;
            return [key, Object.freeze(type === undefined ? { key, kind, id, name } : { key, kind, id, name, type })];
        }),
    );
    if (!(DISCUSSION_TOPIC_KINDS as readonly string[]).includes(kind) || !ID.test(id)) return undefined;
    return byKey.get(`${kind}:${id}`);
}
