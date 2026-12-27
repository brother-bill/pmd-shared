/**
 * Wiki comments and their votes (api-time `PmdWikiController` and
 * `PmdWikiVotesController`, both under `pmd/wiki`): the two public reads,
 * the author's three writes, and the thumbs on a comment. And a move's or
 * ability's Discord forum post (#7235): the link that opens it, and the
 * Discuss button's press, which alone creates one.
 */
import { defineRoute, doc, intParam } from '@singularity/http-contract';
import {
    CastWikiVoteSchema,
    DISCUSSION_POSTS_PER_HOUR,
    DISCUSSION_TOPIC_ERRORS,
    DISCUSSION_TOPIC_KEY_MAX,
    DISCUSSION_TOPIC_KINDS,
    EditWikiCommentSchema,
    PATCH_NONE,
    PATCH_NOTE_LIMITS,
    PostWikiCommentSchema,
    WIKI_COMMENT_LIMITS,
    WikiCommentPageSchema,
    WikiCommentSchema,
    WikiVoteTallySchema,
} from '../../core';
import { z } from 'zod';
import { PmdErrorResponse, optionalSession, pageQuery, session, signedIn, throttled, uuidParam } from '../pmd-common/schemas';

/** `?cursor&limit` on both comment lists: the shared cursor, the comment page's own ceiling. */
const commentPageQuery = () => ({
    cursor: pageQuery().cursor,
    limit: intParam(z.int().min(1).max(WIKI_COMMENT_LIMITS.pageMax)).default(WIKI_COMMENT_LIMITS.pageDefault).meta({
        description: `Comments per page, at most ${WIKI_COMMENT_LIMITS.pageMax}; absent is ${WIKI_COMMENT_LIMITS.pageDefault}.`,
    }),
});

const commentId = () => z.object({ id: uuidParam('The comment\'s id.') });

export const pmdListWikiComments = defineRoute({
    operationId: 'pmdListWikiComments',
    method: 'get',
    path: '/pmd/wiki/comments',
    tags: ['PmdWiki'],
    security: optionalSession,
    summary: 'Top-level wiki comments, newest first',
    description: doc`
        Public: a guest reads every comment too, with \`isMine\` false on every
        row and \`votes.mine\` null. Keyset-paged, \`limit\` at most
        ${WIKI_COMMENT_LIMITS.pageMax}. Each row carries \`replyCount\` for its
        whole thread, live replies only, and its \`votes\`.

        Deleted comments are left out, in the query, so pages stay full. A
        deleted top-level comment that still has live replies is represented
        by its thread's oldest live reply, which then leads the thread (its
        \`rootId\` still names the thread, the id
        \`/pmd/wiki/comments/{rootId}/replies\` takes) and keeps the deleted
        root's place in the feed; one with no live reply is gone with its
        thread.

        \`patch=<tag>\` narrows to roots posted in that patch's window: from its
        release's \`publishedAt\` up to the next newer release's (open for the
        newest). The window is by when a comment was posted, not by its
        \`gameVersion\`. \`patch=${PATCH_NONE}\` is the roots posted before the first
        release (every root, while no release exists). A tag with no mirrored
        patch note is refused 404 with \`message\` \`patch_not_found\`.
    `,
    query: z.object({
        topicId: z.string().min(1).max(WIKI_COMMENT_LIMITS.topicIdMax).optional().meta({ description: doc`
            The wiki page whose threads to list; absent is today's single page
            (the comments stored with a null \`topicId\`).
        ` }),
        patch: z.string().min(1).max(PATCH_NOTE_LIMITS.tagMax).optional().meta({ description: doc`
            A patch note's release tag, to list only the roots posted in that
            patch's window, or \`${PATCH_NONE}\` for the roots posted before the first
            release. Absent lists every root.
        ` }),
        ...commentPageQuery(),
    }),
    responses: {
        200: { description: 'One page of top-level comments (or their stand-ins)', body: WikiCommentPageSchema },
        400: { description: 'A query parameter is out of bounds, or `cursor` is not one this list issued', body: PmdErrorResponse },
        404: { description: '`patch` names no mirrored patch note: `message` is `patch_not_found`', body: PmdErrorResponse },
        ...throttled('wiki-read'),
    },
});

export const pmdListWikiCommentReplies = defineRoute({
    operationId: 'pmdListWikiCommentReplies',
    method: 'get',
    path: '/pmd/wiki/comments/{rootId}/replies',
    tags: ['PmdWiki'],
    security: optionalSession,
    summary: 'One thread, flat and oldest first',
    description: doc`
        Public, like the top-level list. Every descendant of \`rootId\`, not
        just its direct answers: the thread as a conversation, oldest first,
        deleted replies left out. Inside a thread each row's \`replyCount\` is
        its direct live answers. Each row carries its \`votes\`.

        \`rootId\` must be a top-level comment: a reply's id is refused 400 with
        \`message\` \`comment_not_root\`, and an unknown id 404
        \`comment_not_found\`. A deleted root's thread omits the reply that
        stands in for it on the top-level list, and 404s
        (\`comment_not_found\`) once nothing live is left in it.
    `,
    params: z.object({
        rootId: uuidParam('The thread\'s top-level comment: a row of the top-level list\'s `rootId`, or its `id` when `rootId` is null.'),
    }),
    query: z.object(commentPageQuery()),
    responses: {
        200: { description: 'One page of the thread\'s live replies', body: WikiCommentPageSchema },
        400: { description: doc`
            \`rootId\` is not a uuid, a query parameter is out of bounds or
            \`cursor\` is not one this list issued, or \`rootId\` is a reply
            (\`message\` \`comment_not_root\`)
        `, body: PmdErrorResponse },
        404: { description: 'No such comment, or a deleted root with nothing live left under it: `message` is `comment_not_found`', body: PmdErrorResponse },
        ...throttled('wiki-read'),
    },
});

export const pmdPostWikiComment = defineRoute({
    operationId: 'pmdPostWikiComment',
    method: 'post',
    path: '/pmd/wiki/comments',
    tags: ['PmdWiki'],
    security: session,
    summary: 'Leave a comment, or reply to one',
    description: doc`
        Omit \`parentId\` for a top-level comment. Replies may answer any
        comment including your own and including another reply; a reply
        inherits its thread's \`topicId\`, so \`topicId\` is ignored when
        \`parentId\` is present. The body is trimmed, 1 to
        ${WIKI_COMMENT_LIMITS.bodyMax} characters, and may carry no HTML tag.
        \`gameVersion\` is the poster's own build, stored for display and
        grouping only. Answers the new comment, \`replyCount\` 0.

        Each account may post ${WIKI_COMMENT_LIMITS.perUserLifetime} comments
        for life, deleted ones counted: past that, 403 with \`message\`
        \`comment_cap_reached\`, checked before the parent is looked up. A
        \`parentId\` naming no comment is 404 \`comment_not_found\`; one naming a
        deleted comment is 409 \`comment_parent_deleted\`.
    `,
    body: PostWikiCommentSchema,
    responses: {
        201: { description: 'The new comment', body: WikiCommentSchema },
        400: { description: doc`
            Not a valid comment: an empty or over-long body, a body with an
            HTML tag (the issue message \`comment_html\`), a \`gameVersion\` that is
            not a build string (\`game_version_invalid\`), or a malformed
            \`parentId\` or \`topicId\`
        `, body: PmdErrorResponse },
        ...signedIn,
        403: { description: `The account has used all ${WIKI_COMMENT_LIMITS.perUserLifetime} of its lifetime comments, deleted ones included: \`message\` is \`comment_cap_reached\``, body: PmdErrorResponse },
        404: { description: '`parentId` names no comment: `message` is `comment_not_found`', body: PmdErrorResponse },
        409: { description: '`parentId` names a deleted comment: `message` is `comment_parent_deleted`', body: PmdErrorResponse },
        ...throttled('wiki-write'),
    },
});

export const pmdEditWikiComment = defineRoute({
    operationId: 'pmdEditWikiComment',
    method: 'patch',
    path: '/pmd/wiki/comments/{id}',
    tags: ['PmdWiki'],
    security: session,
    summary: 'Rewrite your own comment (stamps `editedAt`)',
    description: doc`
        Replaces the body of a comment the caller wrote, and nothing else, and
        stamps \`editedAt\`. The body follows the posting rules (trimmed, 1 to
        ${WIKI_COMMENT_LIMITS.bodyMax} characters, no HTML tag). Answers the
        comment with its live \`replyCount\`.

        An unknown id is 404 \`comment_not_found\`; someone else's comment is
        403 \`comment_not_yours\` (checked first); a deleted one is 409
        \`comment_deleted\`.
    `,
    params: commentId(),
    body: EditWikiCommentSchema,
    responses: {
        200: { description: 'The comment as rewritten', body: WikiCommentSchema },
        400: { description: '`id` is not a uuid, or not a valid body (empty, over-long, or an HTML tag: `comment_html`)', body: PmdErrorResponse },
        ...signedIn,
        403: { description: 'Someone else\'s comment: `message` is `comment_not_yours`', body: PmdErrorResponse },
        404: { description: 'No such comment: `message` is `comment_not_found`', body: PmdErrorResponse },
        409: { description: 'The comment has been deleted: `message` is `comment_deleted`', body: PmdErrorResponse },
        ...throttled('wiki-write'),
    },
});

export const pmdDeleteWikiComment = defineRoute({
    operationId: 'pmdDeleteWikiComment',
    method: 'delete',
    path: '/pmd/wiki/comments/{id}',
    tags: ['PmdWiki'],
    security: session,
    summary: 'Delete your own comment — its live replies stay readable',
    description: doc`
        A soft delete of a comment the caller wrote. Idempotent: deleting a
        comment already deleted answers the same way. It answers with the
        tombstone rather than 204 (\`deleted\` true, empty \`body\` and
        \`authorName\`, null \`authorAvatar\` and \`editedAt\`, \`isMine\` false):
        its \`id\` and \`rootId\` are what the client takes off its page, and its
        \`replyCount\` (live rows) says whether a thread outlived it, so the
        page should re-read to find the reply now standing in its place. The
        deleted comment still counts toward the lifetime cap.

        An unknown id is 404 \`comment_not_found\`; someone else's comment is
        403 \`comment_not_yours\`.
    `,
    params: commentId(),
    responses: {
        200: { description: 'The tombstone', body: WikiCommentSchema },
        400: { description: '`id` is not a uuid', body: PmdErrorResponse },
        ...signedIn,
        403: { description: 'Someone else\'s comment: `message` is `comment_not_yours`', body: PmdErrorResponse },
        404: { description: 'No such comment: `message` is `comment_not_found`', body: PmdErrorResponse },
        ...throttled('wiki-write'),
    },
});

export const pmdVoteOnWikiComment = defineRoute({
    operationId: 'pmdVoteOnWikiComment',
    method: 'put',
    path: '/pmd/wiki/comments/{id}/vote',
    tags: ['PmdWiki'],
    security: session,
    summary: 'Cast your vote on a comment, or change it',
    description: doc`
        One vote per account per comment: a second \`PUT\` replaces the first.
        Casting the vote you already have changes nothing. Answers the
        comment's tally after the write, your own vote included in
        \`up\`/\`down\`.

        Only a live comment written by somebody else takes a vote: an unknown
        id is 404 with \`message\` \`vote_target_not_found\`, a deleted comment
        409 \`vote_target_deleted\` (checked before ownership, so the refusal
        never says who wrote a comment that is gone), and your own comment
        403 \`vote_own_comment\`.
    `,
    params: commentId(),
    body: CastWikiVoteSchema,
    responses: {
        200: { description: 'The comment\'s tally after the vote', body: WikiVoteTallySchema },
        400: { description: '`id` is not a uuid, or `value` is not `up` or `down`', body: PmdErrorResponse },
        ...signedIn,
        403: { description: 'The comment is your own: `message` is `vote_own_comment`', body: PmdErrorResponse },
        404: { description: 'No comment with that id: `message` is `vote_target_not_found`', body: PmdErrorResponse },
        409: { description: 'The comment has been deleted: `message` is `vote_target_deleted`', body: PmdErrorResponse },
        ...throttled('wiki-vote'),
    },
});

export const pmdRemoveWikiCommentVote = defineRoute({
    operationId: 'pmdRemoveWikiCommentVote',
    method: 'delete',
    path: '/pmd/wiki/comments/{id}/vote',
    tags: ['PmdWiki'],
    security: session,
    summary: 'Remove your vote from a comment',
    description: doc`
        Idempotent: removing a vote you never cast succeeds (so does removing
        one from your own comment, which you can never have voted on).
        Answers the comment's tally after the removal.

        An unknown id is 404 with \`message\` \`vote_target_not_found\`; a
        deleted comment is 409 \`vote_target_deleted\`.
    `,
    params: commentId(),
    responses: {
        200: { description: 'The comment\'s tally after the removal', body: WikiVoteTallySchema },
        400: { description: '`id` is not a uuid', body: PmdErrorResponse },
        ...signedIn,
        404: { description: 'No comment with that id: `message` is `vote_target_not_found`', body: PmdErrorResponse },
        409: { description: 'The comment has been deleted: `message` is `vote_target_deleted`', body: PmdErrorResponse },
        ...throttled('wiki-vote'),
    },
});

/** `{kind}/{id}` on both Discuss routes: the topic, as the wiki's page anchors it. */
const discussionTopicParams = () => z.object({
    kind: z.enum(DISCUSSION_TOPIC_KINDS).meta({ description: 'What the topic is: `move` or `ability`.' }),
    id: z.string().min(1).max(DISCUSSION_TOPIC_KEY_MAX).meta({ description: 'The move\'s or ability\'s id, @pkmn\'s `toID` of its name (`thunderpunch`).' }),
});

/** Where both Discuss routes redirect: the topic's post, or the forum itself. */
const discussionLocation = () => z.object({
    Location: z.url().meta({ description: 'The post\'s URL or the forum\'s, `https://discord.com/channels/<server>/<post or forum>`: never another site.' }),
});

/** The refusals both Discuss routes share. */
const discussionRefusals = {
    400: { description: `\`kind\` is not one of ${DISCUSSION_TOPIC_KINDS.join(', ')}, or \`id\` is empty or over ${DISCUSSION_TOPIC_KEY_MAX} characters`, body: PmdErrorResponse },
    404: { description: `The kind and id name no topic: \`message\` is \`${DISCUSSION_TOPIC_ERRORS.notFound}\``, body: PmdErrorResponse },
    ...throttled('wiki-discuss'),
} as const;

export const pmdOpenWikiDiscussion = defineRoute({
    operationId: 'pmdOpenWikiDiscussion',
    method: 'get',
    path: '/pmd/wiki/discuss/{kind}/{id}',
    tags: ['PmdWiki'],
    security: [],
    summary: 'Open a move\'s or ability\'s Discord discussion (redirect)',
    description: doc`
        A link to a topic's discussion: a browser navigation, not a fetch.
        Public: no session is read. Answers 302 with \`Location\` set to the
        topic's post in the Discord server's forum when it has one, and to
        the forum itself when it has none.

        Following the link never creates a post, whoever or whatever follows
        it: \`POST\` to the same path does. A post a moderator deleted is
        forgotten here, and the answer is the forum.

        The topics are \`DISCUSSION_TOPICS\` (\`findDiscussionTopic(kind, id)\`):
        every move and ability a player can meet, \`id\` in @pkmn's \`toID\`
        form, the wiki page's anchor (\`thunderpunch\`). A pair the list does
        not hold is 404 \`${DISCUSSION_TOPIC_ERRORS.notFound}\`, and Discord is
        not asked. When the bot cannot confirm a stored post, the answer is
        that post all the same.
    `,
    params: discussionTopicParams(),
    responses: {
        302: { description: 'The topic\'s Discord post, or the forum when it has none', headers: discussionLocation() },
        ...discussionRefusals,
    },
});

export const pmdStartWikiDiscussion = defineRoute({
    operationId: 'pmdStartWikiDiscussion',
    method: 'post',
    path: '/pmd/wiki/discuss/{kind}/{id}',
    tags: ['PmdWiki'],
    security: [],
    summary: 'Press Discuss: open a move\'s or ability\'s Discord post, creating it if there is none (redirect)',
    description: doc`
        The wiki's Discuss button (#7235, owner 2026-12-20): a plain HTML form
        with no fields, so it works without scripts. Public: a guest presses
        it, and any body is ignored. Answers 303 with \`Location\` set to the
        topic's post in the Discord server's forum, which the browser then
        opens with a GET.

        One post per topic, made on demand: the first press for a topic
        creates its post, and every press after that, by anyone, redirects to
        that same post. A press creates the post at most once, however many
        arrive together. A post a moderator deleted is made anew.

        Everybody together may create ${DISCUSSION_POSTS_PER_HOUR} posts an
        hour. Past that, a press for a topic with no post answers 303 to the
        forum itself and creates nothing; a topic that has a post still opens
        it.

        A press from another site is refused: an \`Origin\` that is not an
        allowed one, or a \`Sec-Fetch-Site\` of \`cross-site\`, is 403
        \`origin_not_allowed\`. The topics are those of the
        \`GET\`, and a pair the list does not hold is 404
        \`${DISCUSSION_TOPIC_ERRORS.notFound}\`. When the post cannot be made
        because the bot cannot reach Discord, or the forum is at Discord's
        active-thread limit, the answer is 503
        \`${DISCUSSION_TOPIC_ERRORS.unavailable}\`; nothing is stored, so a
        later press tries again.
    `,
    params: discussionTopicParams(),
    responses: {
        303: { description: 'The topic\'s Discord post, created first if it had none, or the forum when no more posts may be created this hour', headers: discussionLocation() },
        ...discussionRefusals,
        403: { description: 'The press came from another site: `code` is `origin_not_allowed`', body: PmdErrorResponse },
        503: { description: `The bot cannot reach Discord, or the forum is at Discord's active-thread limit: \`message\` is \`${DISCUSSION_TOPIC_ERRORS.unavailable}\``, body: PmdErrorResponse },
    },
});

export const pmdWikiRoutes = [
    pmdListWikiComments,
    pmdListWikiCommentReplies,
    pmdPostWikiComment,
    pmdEditWikiComment,
    pmdDeleteWikiComment,
    pmdVoteOnWikiComment,
    pmdRemoveWikiCommentVote,
    pmdOpenWikiDiscussion,
    pmdStartWikiDiscussion,
] as const;
