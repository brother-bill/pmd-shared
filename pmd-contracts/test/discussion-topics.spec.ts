import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import {
    DISCUSSION_TOPICS,
    DISCUSSION_TOPICS_VERSION,
    DISCUSSION_TOPIC_COUNT,
    DISCUSSION_TOPIC_ERRORS,
    DISCUSSION_TOPIC_KEY_MAX,
    DISCUSSION_TOPIC_KINDS,
    discussionTopicKey,
    findDiscussionTopic,
    type DiscussionTopicKind,
} from '../src';

const count = (kind: DiscussionTopicKind): number => DISCUSSION_TOPICS.filter(topic => topic.kind === kind).length;

void describe('the wiki discussion topics', () => {
    void it('counts every move and ability the generated list holds', () => {
        assert.match(DISCUSSION_TOPICS_VERSION, /^[a-f0-9]{64}$/);
        assert.equal(DISCUSSION_TOPIC_COUNT, DISCUSSION_TOPICS.length);
        assert.equal(DISCUSSION_TOPIC_COUNT, count('move') + count('ability'));
        // 892 generation-9 moves and 310 abilities at @pkmn/dex 0.10.10; far fewer is a truncated list.
        assert.ok(count('move') >= 800, `${count('move')} moves`);
        assert.ok(count('ability') >= 250, `${count('ability')} abilities`);
        console.info(
            `${DISCUSSION_TOPIC_COUNT} discussion topics: ${count('move')} moves, ${count('ability')} abilities`,
        );
    });

    void it('holds every id lowercase alphanumeric, once per kind, its key within 64 characters', () => {
        const keys = new Set<string>();
        for (const topic of DISCUSSION_TOPICS) {
            assert.match(topic.id, /^[a-z0-9]+$/, topic.name);
            assert.ok((DISCUSSION_TOPIC_KINDS as readonly string[]).includes(topic.kind), topic.kind);
            // @pkmn's toID of the name, which is the move page's anchor (`moveAnchor`).
            assert.equal(topic.id, topic.name.toLowerCase().replace(/[^a-z0-9]+/g, ''), topic.name);
            const key = discussionTopicKey(topic.kind, topic.id);
            assert.ok(key.length <= DISCUSSION_TOPIC_KEY_MAX, key);
            assert.ok(!keys.has(key), `duplicate ${key}`);
            keys.add(key);
        }
        assert.equal(keys.size, DISCUSSION_TOPIC_COUNT);
        assert.ok(Object.isFrozen(DISCUSSION_TOPICS));
    });

    void it('gives every move one of the eighteen types, the wiki page that lists it, and no ability a type', () => {
        const types = new Set([
            'Normal', 'Fire', 'Water', 'Electric', 'Grass', 'Ice', 'Fighting', 'Poison', 'Ground',
            'Flying', 'Psychic', 'Bug', 'Rock', 'Ghost', 'Dragon', 'Dark', 'Steel', 'Fairy',
        ]);
        const seen = new Set<string>();
        for (const topic of DISCUSSION_TOPICS) {
            if (topic.kind === 'ability') {
                assert.equal('type' in topic, false, topic.id);
                continue;
            }
            assert.ok(topic.type !== undefined && types.has(topic.type), `${topic.id}: ${String(topic.type)}`);
            seen.add(topic.type);
        }
        assert.equal(seen.size, types.size, 'every type page lists a move');
        assert.equal(findDiscussionTopic('ability', 'static')?.type, undefined);
        assert.equal('type' in findDiscussionTopic('ability', 'static')!, false);
    });

    void it('keys a topic move:<id> or ability:<id>, and refuses an id not in toID form', () => {
        assert.equal(DISCUSSION_TOPIC_KEY_MAX, 64);
        assert.deepEqual([...DISCUSSION_TOPIC_KINDS], ['move', 'ability']);
        assert.equal(discussionTopicKey('move', 'thunderpunch'), 'move:thunderpunch');
        assert.equal(discussionTopicKey('ability', 'static'), 'ability:static');
        assert.equal(discussionTopicKey('ability', 'a'.repeat(56)).length, 64);
        assert.throws(() => discussionTopicKey('ability', 'a'.repeat(57)), RangeError);
        assert.equal(discussionTopicKey('move', 'a'.repeat(59)).length, 64);
        assert.throws(() => discussionTopicKey('move', 'a'.repeat(60)), RangeError);
        for (const id of ['', 'Thunder Punch', 'ThunderPunch', 'thunder-punch', 'flabébé', '../x']) {
            assert.throws(() => discussionTopicKey('move', id), RangeError, JSON.stringify(id));
        }
        assert.throws(() => discussionTopicKey('item' as DiscussionTopicKind, 'leftovers'), RangeError);
    });

    void it('finds a listed move or ability by kind and id, with its key and name', () => {
        assert.deepEqual(
            { ...findDiscussionTopic('move', 'thunderpunch') },
            { key: 'move:thunderpunch', kind: 'move', id: 'thunderpunch', name: 'Thunder Punch', type: 'Electric' },
        );
        assert.deepEqual(
            { ...findDiscussionTopic('ability', 'static') },
            { key: 'ability:static', kind: 'ability', id: 'static', name: 'Static' },
        );
        // The Hidden Power types are anchored by their names, not the shared dex id,
        // and each is listed on its own type's page.
        assert.equal(findDiscussionTopic('move', 'hiddenpowerbug')?.name, 'Hidden Power Bug');
        assert.equal(findDiscussionTopic('move', 'hiddenpowerbug')?.type, 'Bug');
        assert.equal(findDiscussionTopic('move', 'hiddenpower')?.type, 'Normal');
        assert.equal(findDiscussionTopic('move', 'hiddenpower')?.name, 'Hidden Power');
        // A past-generation move the wiki lists, and a Mega forme's ability.
        assert.equal(findDiscussionTopic('move', 'pursuit')?.name, 'Pursuit');
        assert.equal(findDiscussionTopic('ability', 'toughclaws')?.name, 'Tough Claws');
        // Explorers of Sky's Gengar has Levitate (eosAbilities).
        assert.equal(findDiscussionTopic('ability', 'levitate')?.name, 'Levitate');
        assert.equal(findDiscussionTopic('ability', 'asoneglastrier')?.name, 'As One (Glastrier)');
        assert.ok(Object.isFrozen(findDiscussionTopic('move', 'thunderpunch')));
        for (const topic of DISCUSSION_TOPICS) {
            assert.equal(findDiscussionTopic(topic.kind, topic.id)?.name, topic.name, topic.id);
        }
    });

    void it('finds nothing for a pair the list does not hold, never throwing on raw path segments', () => {
        const misses: [string, string][] = [
            ['move', 'static'],
            ['ability', 'thunderpunch'],
            ['move', 'notamove'],
            ['item', 'leftovers'],
            ['Move', 'thunderpunch'],
            ['move', 'ThunderPunch'],
            ['move', 'thunder-punch'],
            ['move', ''],
            ['move', 'a'.repeat(200)],
            ['__proto__', 'constructor'],
            // Left out by pmd-online's filter: CAP content and the placeholder ability.
            ['move', 'paleowave'],
            ['ability', 'mountaineer'],
            ['ability', 'noability'],
        ];
        for (const [kind, id] of misses) {
            assert.equal(findDiscussionTopic(kind, id), undefined, `${kind}:${id}`);
        }
    });

    void it('names the refusal keys the route documents', () => {
        assert.deepEqual(DISCUSSION_TOPIC_ERRORS, {
            notFound: 'topic_not_found',
            unavailable: 'discussion_unavailable',
        });
    });
});
