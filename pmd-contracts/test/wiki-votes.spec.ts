import assert from 'node:assert/strict';
import { it } from 'node:test';
import {
    CastWikiVoteSchema,
    PatchNoteSchema,
    WIKI_VOTE_ERRORS,
    WIKI_VOTE_ERROR_CODES,
    WikiCommentSchema,
    WikiVoteTallySchema,
    WikiVoteValueSchema,
} from '../src';

const comment = {
    id: '6f9619ff-8b86-4d11-b42d-00c04fc964ff',
    topicId: null,
    parentId: null,
    rootId: null,
    authorName: 'Brave Charizard #4821',
    authorAvatar: 'charizard',
    isMine: false,
    body: 'Bring an Oran Berry to floor 3.',
    deleted: false,
    replyCount: 0,
    createdAt: '2026-11-15T12:00:00Z',
    editedAt: null,
    gameVersion: '2026.11.15+a1b2c3d',
};
const note = {
    tag: 'v2026.11.15',
    title: 'Autumn patch',
    body: '- Votes on comments',
    publishedAt: '2026-11-15T09:00:00Z',
    isPrerelease: false as const,
};

async function runTests(): Promise<void> {
    await it('parses a tally, for a voter and for a guest', () => {
        const voter = { up: 3, down: 1, mine: 'up' as const };
        const guest = { up: 0, down: 0, mine: null };
        assert.deepEqual(WikiVoteTallySchema.parse(voter), voter);
        assert.deepEqual(WikiVoteTallySchema.parse(guest), guest);
        assert.equal(WikiVoteTallySchema.safeParse({ up: 0, down: 0 }).success, false);
        for (const bad of [-1, 1.5, '2']) {
            assert.equal(WikiVoteTallySchema.safeParse({ ...guest, up: bad }).success, false);
            assert.equal(WikiVoteTallySchema.safeParse({ ...guest, down: bad }).success, false);
        }
    });

    await it('carries the tally on a comment and a patch note, and parses without it', () => {
        const votes = { up: 2, down: 0, mine: null };
        assert.deepEqual(WikiCommentSchema.parse({ ...comment, votes }), { ...comment, votes });
        assert.deepEqual(PatchNoteSchema.parse({ ...note, votes }), { ...note, votes });
        // An older server sends no `votes`; it still parses, and stays absent.
        assert.equal('votes' in WikiCommentSchema.parse(comment), false);
        assert.equal('votes' in PatchNoteSchema.parse(note), false);
        assert.equal(WikiCommentSchema.safeParse({ ...comment, votes: { up: 1 } }).success, false);
    });

    await it('casts only up or down', () => {
        assert.deepEqual(CastWikiVoteSchema.parse({ value: 'up' }), { value: 'up' });
        assert.deepEqual(CastWikiVoteSchema.parse({ value: 'down' }), { value: 'down' });
        for (const value of ['sideways', 'UP', '', null, 1, undefined]) {
            assert.equal(CastWikiVoteSchema.safeParse({ value }).success, false);
            assert.equal(WikiVoteValueSchema.safeParse(value).success, false);
        }
        assert.equal(
            WikiVoteTallySchema.safeParse({ up: 0, down: 0, mine: 'sideways' }).success,
            false,
        );
    });

    await it('exports unique snake_case error codes', () => {
        assert.equal(new Set(WIKI_VOTE_ERROR_CODES).size, WIKI_VOTE_ERROR_CODES.length);
        for (const code of WIKI_VOTE_ERROR_CODES) assert.match(code, /^[a-z]+(_[a-z]+)*$/);
        assert.deepEqual(WIKI_VOTE_ERRORS, {
            targetNotFound: 'vote_target_not_found',
            ownComment: 'vote_own_comment',
            targetDeleted: 'vote_target_deleted',
        });
    });
}

runTests().catch((error: unknown) => {
    console.error(error);
    process.exitCode = 1;
});
