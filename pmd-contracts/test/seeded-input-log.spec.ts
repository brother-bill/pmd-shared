import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import {
    EndSeededAttemptRequestSchema,
    SEEDED_INPUT_LOG_LIMITS,
    SEEDED_LOG_ACTION_OPS,
    SEEDED_LOG_BAZAAR_STALLS,
    SEEDED_LOG_CHECKOUT_ANSWERS,
    SEEDED_LOG_DIRECTIONS,
    SEEDED_LOG_YES_NO_OPS,
    SEEDED_RUN_MAX_FLOORS,
    SeededInputLogSchema,
    SeededInputLogWriter,
    readSeededInputLog,
    type SeededInputLog,
    type SeededLogActionType,
    type SeededLogEntry,
    type SeededLogYesNoPrompt,
} from '../src';

const L = SEEDED_INPUT_LOG_LIMITS;

function written(entries: readonly SeededLogEntry[]): SeededInputLog {
    const writer = new SeededInputLogWriter();
    for (const entry of entries) assert.equal(writer.append(entry), true, JSON.stringify(entry));
    return writer.toLog();
}

function readBack(log: SeededInputLog): readonly SeededLogEntry[] {
    const read = readSeededInputLog(log);
    assert.ok(read.ok, read.ok ? '' : read.error);
    return read.entries;
}

/** Every kind of entry the log can say, each field used at least once. */
const EVERY_ENTRY: readonly SeededLogEntry[] = [
    { kind: 'floor', floor: 1 },
    ...SEEDED_LOG_DIRECTIONS.map(direction => ({ kind: 'action', type: 'move', direction }) as const),
    { kind: 'action', type: 'attack', direction: 'up' },
    { kind: 'action', type: 'attack', direction: 'left', name: 'Ember' },
    { kind: 'action', type: 'attack', direction: 'down-left', name: 'Ember', confused: true },
    { kind: 'action', type: 'useMove', direction: 'right', name: "King's Shield" },
    { kind: 'action', type: 'useItem', name: 'oran-berry' },
    { kind: 'action', type: 'useItem', name: 'elixir', target: 'ally-2', targetMove: 'Ember' },
    { kind: 'action', type: 'throwItem', direction: 'up-right', name: 'gravelerock', at: { x: 10, y: 12 } },
    { kind: 'action', type: 'giveItem', name: 'power-band', target: 'player' },
    { kind: 'action', type: 'takeItem', target: 'ally-2' },
    { kind: 'action', type: 'sellItem', name: 'oran-berry' },
    { kind: 'action', type: 'wait' },
    { kind: 'action', type: 'megaEvolve' },
    { kind: 'action', type: 'breakWall', at: { x: 0, y: 999 } },
    ...(Object.keys(SEEDED_LOG_YES_NO_OPS) as SeededLogYesNoPrompt[]).flatMap(prompt =>
        [true, false, null].map(answer => ({ kind: 'choice', prompt, answer }) as const),
    ),
    { kind: 'choice', prompt: 'learn-move', forget: 'Ember' },
    { kind: 'choice', prompt: 'learn-move', forget: null },
    { kind: 'choice', prompt: 'full-bag', drop: 7 },
    { kind: 'choice', prompt: 'full-bag', drop: null },
    ...SEEDED_LOG_CHECKOUT_ANSWERS.map(answer => ({ kind: 'choice', prompt: 'checkout', answer }) as const),
    ...SEEDED_LOG_BAZAAR_STALLS.flatMap(stall =>
        [`${stall}:offer`, 'buy:oran_berry', null].map(offer => ({ kind: 'choice', prompt: 'bazaar', stall, offer }) as const),
    ),
    { kind: 'choice', prompt: 'trawl', keep: 'reviver_seed' },
    { kind: 'choice', prompt: 'trawl', keep: null },
    { kind: 'floor', floor: 2 },
    { kind: 'resumed' },
    { kind: 'gap' },
    { kind: 'floor', floor: SEEDED_RUN_MAX_FLOORS },
];

void describe('seeded input log: round trip', () => {
    void it('reads back every kind of entry it wrote, through the wire schema', () => {
        const log = written(EVERY_ENTRY);
        const wire = SeededInputLogSchema.parse(JSON.parse(JSON.stringify(log)));
        assert.deepEqual(readBack(wire), EVERY_ENTRY);
    });

    void it('covers every action type', () => {
        const said = new Set(EVERY_ENTRY.flatMap(entry => (entry.kind === 'action' ? [entry.type] : [])));
        assert.deepEqual([...said].sort(), (Object.keys(SEEDED_LOG_ACTION_OPS) as SeededLogActionType[]).sort());
    });

    void it('rides the end request, and the end request still stands without one', () => {
        const log = written(EVERY_ENTRY);
        const body = { floor: 4, turns: 210, outcome: 'fainted', log };
        const parsed = EndSeededAttemptRequestSchema.parse(JSON.parse(JSON.stringify(body)));
        assert.deepEqual(parsed.log && readBack(parsed.log), EVERY_ENTRY);
        assert.equal(EndSeededAttemptRequestSchema.safeParse({ floor: 4, turns: 210, outcome: 'fainted' }).success, true);
    });

    void it('folds a command repeated in a row into one token, and names each string once', () => {
        const step = { kind: 'action', type: 'move', direction: 'right' } as const;
        const swing = { kind: 'action', type: 'attack', direction: 'right', name: 'Ember' } as const;
        const entries: SeededLogEntry[] = [{ kind: 'floor', floor: 3 }, ...Array<SeededLogEntry>(12).fill(step), swing, swing, { kind: 'choice', prompt: 'stairs', answer: true }];
        const log = written(entries);
        assert.equal(log.stream, '#3s2*12a2.0*2S1');
        assert.deepEqual(log.names, ['Ember']);
        assert.deepEqual(readBack(log), entries);
    });

    void it('says a bazaar answer as its stall digit and the offer\'s name, and folds a repeat', () => {
        const buy = { kind: 'choice', prompt: 'bazaar', stall: 'wares', offer: 'buy:oran_berry' } as const;
        const entries: SeededLogEntry[] = [
            { kind: 'choice', prompt: 'bazaar', stall: 'heal', offer: null },
            buy,
            buy,
            buy,
            { kind: 'choice', prompt: 'bazaar', stall: 'escape', offer: 'escape' },
            { kind: 'choice', prompt: 'bazaar', stall: 'escape', offer: null },
        ];
        const log = written(entries);
        assert.equal(log.stream, 'Z0-Z2.0*3Z4.1Z4-');
        assert.deepEqual(log.names, ['buy:oran_berry', 'escape']);
        assert.deepEqual(readBack(log), entries);
    });

    void it('keeps no bazaar answer for an unknown stall or an offer the log cannot name', () => {
        const writer = new SeededInputLogWriter();
        assert.equal(writer.append({ kind: 'choice', prompt: 'bazaar', stall: 'casino' as 'heal', offer: null }), false);
        assert.equal(writer.append({ kind: 'choice', prompt: 'bazaar', stall: 'wares', offer: 'say "hi"' }), false);
        assert.equal(writer.append({ kind: 'choice', prompt: 'bazaar', stall: 'wares', offer: '' }), false);
        assert.equal(writer.append({ kind: 'choice', prompt: 'bazaar', stall: 'wares', offer: 'x'.repeat(L.maxNameChars + 1) }), false);
        assert.equal(writer.truncated, false);
        assert.deepEqual(writer.toLog(), { v: 1, names: [], stream: '', truncated: false });
    });

    void it('says a Trawl pick as the kept item\'s name, sharing it with the item\'s later use', () => {
        const entries: SeededLogEntry[] = [
            { kind: 'floor', floor: 1 },
            { kind: 'choice', prompt: 'trawl', keep: 'oran_berry' },
            { kind: 'action', type: 'useItem', name: 'oran_berry' },
            { kind: 'floor', floor: 2 },
            { kind: 'choice', prompt: 'trawl', keep: null },
        ];
        const log = written(entries);
        assert.equal(log.stream, '#1T.0u.0#2T-');
        assert.deepEqual(log.names, ['oran_berry']);
        assert.deepEqual(readBack(log), entries);
    });

    void it('never folds a marker', () => {
        const log = written([{ kind: 'resumed' }, { kind: 'resumed' }, { kind: 'gap' }, { kind: 'gap' }]);
        assert.equal(log.stream, 'rr~~');
    });

    void it('starts a new token past maxRepeat', () => {
        const wait = { kind: 'action', type: 'wait' } as const;
        const log = written(Array<SeededLogEntry>(L.maxRepeat + 3).fill(wait));
        assert.equal(log.stream, `w*${L.maxRepeat}w*3`);
        assert.equal(readBack(log).length, L.maxRepeat + 3);
    });

    void it('carries on after a reopened log, and knows the floor it ended on', () => {
        const first = written([{ kind: 'floor', floor: 5 }, { kind: 'action', type: 'attack', direction: 'up', name: 'Ember' }, { kind: 'floor', floor: 6 }]);
        const writer = new SeededInputLogWriter(first);
        assert.deepEqual(writer.lastFloor(), { floor: 6, since: false });
        assert.equal(writer.count, 3);
        writer.append({ kind: 'resumed' });
        writer.append({ kind: 'action', type: 'attack', direction: 'up', name: 'Ember' });
        assert.deepEqual(writer.lastFloor(), { floor: 6, since: true });
        const log = writer.toLog();
        assert.equal(log.stream, '#5a4.0#6ra4.0');
        assert.deepEqual(log.names, ['Ember']);
    });

    void it('refuses to reopen a log that does not read, and starts empty', () => {
        const writer = new SeededInputLogWriter({ v: 1, names: [], stream: 'zz', truncated: false });
        assert.equal(writer.count, 0);
        assert.equal(writer.toLog().stream, '');
    });

    void it('keeps nothing it cannot say (a name the log cannot hold, a floor off the run)', () => {
        const writer = new SeededInputLogWriter();
        assert.equal(writer.append({ kind: 'action', type: 'useItem', name: 'x'.repeat(L.maxNameChars + 1) }), false);
        assert.equal(writer.append({ kind: 'action', type: 'useItem', name: 'say "hi"' }), false);
        assert.equal(writer.append({ kind: 'floor', floor: SEEDED_RUN_MAX_FLOORS + 1 }), false);
        assert.equal(writer.append({ kind: 'action', type: 'throwItem', name: 'stick', at: { x: -1, y: 0 } }), false);
        assert.equal(writer.truncated, false);
        assert.deepEqual(writer.toLog(), { v: 1, names: [], stream: '', truncated: false });
    });
});

void describe('seeded input log: the size bound', () => {
    void it('stops at the stream bound, says so, and keeps a log that still reads', () => {
        const writer = new SeededInputLogWriter();
        let kept = 0;
        // Two directions in turn: nothing folds, every step costs two characters.
        for (let i = 0; i < L.maxStreamChars; i += 1) {
            if (!writer.append({ kind: 'action', type: 'move', direction: i % 2 ? 'up' : 'down' })) break;
            kept += 1;
        }
        assert.equal(writer.truncated, true);
        assert.equal(kept, L.maxStreamChars / 2);
        assert.equal(writer.append({ kind: 'action', type: 'wait' }), false, 'nothing after the stop');
        const log = writer.toLog();
        assert.equal(log.truncated, true);
        assert.equal(log.stream.length, L.maxStreamChars);
        assert.equal(SeededInputLogSchema.safeParse(log).success, true);
        assert.equal(readBack(log).length, kept);
    });

    void it('stops at the names bound', () => {
        const writer = new SeededInputLogWriter();
        for (let i = 0; i < L.maxNames; i += 1) assert.equal(writer.append({ kind: 'action', type: 'useItem', name: `item-${i}` }), true);
        assert.equal(writer.append({ kind: 'action', type: 'useItem', name: 'one-more' }), false);
        assert.equal(writer.truncated, true);
        assert.equal(writer.toLog().names.length, L.maxNames);
    });

    void it('stops at the entry bound', () => {
        const writer = new SeededInputLogWriter();
        const wait = { kind: 'action', type: 'wait' } as const;
        for (let i = 0; i < L.maxEntries; i += 1) assert.equal(writer.append(wait), true);
        assert.equal(writer.append(wait), false);
        assert.equal(writer.truncated, true);
        assert.equal(readBack(writer.toLog()).length, L.maxEntries);
    });

    void it('holds a 99-floor run of 400 unfolded commands a floor', () => {
        const writer = new SeededInputLogWriter();
        for (let floor = 1; floor <= SEEDED_RUN_MAX_FLOORS; floor += 1) {
            assert.equal(writer.append({ kind: 'floor', floor }), true);
            for (let i = 0; i < 400; i += 1) {
                assert.equal(writer.append({ kind: 'action', type: 'move', direction: i % 2 ? 'up' : 'down' }), true, `floor ${floor} step ${i}`);
            }
        }
        assert.equal(writer.truncated, false);
    });

    void it('keeps the largest end body the schema allows under api-time\'s JSON parser', () => {
        // Every name at its longest in the widest UTF-8 a name may hold (3
        // bytes a UTF-16 unit), and the stream at its longest.
        const names = Array.from({ length: L.maxNames }, (_, i) => `${String(i).padStart(3, '0')}${'€'.repeat(L.maxNameChars - 3)}`);
        const stream = 'w'.repeat(L.maxStreamChars);
        const log: SeededInputLog = { v: 1, names, stream, truncated: true };
        const read = readSeededInputLog(log);
        assert.ok(read.ok, read.ok ? '' : read.error);
        const body = { floor: SEEDED_RUN_MAX_FLOORS, turns: 100_000, outcome: 'gave-up', log };
        assert.equal(EndSeededAttemptRequestSchema.safeParse(body).success, true);
        const bytes = Buffer.byteLength(JSON.stringify(body), 'utf8');
        assert.ok(bytes <= L.maxEndBodyBytes, `${bytes} bytes > ${L.maxEndBodyBytes}`);
    });
});

void describe('seeded input log: what does not read', () => {
    const bad: readonly [string, Partial<SeededInputLog>][] = [
        ['a token naming a name the table lacks', { stream: 'a2.0' }],
        ['a direction past 7', { stream: 's8' }],
        ['an unknown action', { stream: 'q1' }],
        ['an unknown prompt', { stream: 'Q1' }],
        ['a repeat of one', { stream: 'w*1' }],
        ['a repeat past the bound', { stream: `w*${L.maxRepeat + 1}` }],
        ['a folded marker', { stream: 'r*2' }],
        ['floor 0', { stream: '#0' }],
        ['a floor past the run', { stream: `#${SEEDED_RUN_MAX_FLOORS + 1}` }],
        ['a stream that starts mid-token', { stream: '3s2' }],
        ['a checkout answer past the list', { stream: 'P3' }],
        ['a bazaar stall past the list', { stream: `Z${SEEDED_LOG_BAZAAR_STALLS.length}-` }],
        ['a bazaar stall past the list, with an offer', { names: ['buy:oran_berry'], stream: 'Z9.0' }],
        ['a bazaar offer naming a name the table lacks', { names: ['buy:oran_berry'], stream: 'Z2.1' }],
        ['a bazaar answer with no stall', { stream: 'Z-' }],
        ['a bazaar answer with neither offer nor none', { stream: 'Z2' }],
        ['a bazaar answer with a bare offer mark', { stream: 'Z2.' }],
        ['a bazaar answer folded once', { stream: 'Z2-*1' }],
        ['a trawl pick naming a name the table lacks', { names: ['oran_berry'], stream: 'T.1' }],
        ['a trawl pick with neither item nor none', { stream: 'T' }],
        ['a trawl pick answered like a yes/no prompt', { stream: 'T1' }],
        ['a name listed twice', { names: ['Ember', 'Ember'] }],
        ['a name with a quote', { names: ['say "hi"'] }],
        ['a name with a control character', { names: ['tab\there'] }],
        ['a name with a lone surrogate', { names: ['half\ud83d'] }],
        ['another version', { v: 2 as 1 }],
        ['more entries than the bound', { stream: `w*${L.maxRepeat}`.repeat(Math.ceil(L.maxEntries / L.maxRepeat) + 1) }],
    ];
    for (const [what, change] of bad) {
        void it(`refuses ${what}`, () => {
            const log: SeededInputLog = { v: 1, names: [], stream: '', truncated: false, ...change };
            assert.equal(readSeededInputLog(log).ok, false);
            assert.equal(SeededInputLogSchema.safeParse(log).success, false);
            assert.equal(EndSeededAttemptRequestSchema.safeParse({ floor: 1, turns: 0, outcome: 'fainted', log }).success, false);
        });
    }

    void it('says why a bazaar answer does not read: an unknown stall, or a bad name', () => {
        const errorOf = (log: SeededInputLog): string => {
            const read = readSeededInputLog(log);
            return read.ok ? '' : read.error;
        };
        assert.match(errorOf({ v: 1, names: [], stream: 'Z5-', truncated: false }), /unknown stall/);
        assert.match(errorOf({ v: 1, names: ['heal'], stream: 'Z0.3', truncated: false }), /no such name/);
    });

    void it('reads an empty log', () => {
        assert.deepEqual(readBack({ v: 1, names: [], stream: '', truncated: false }), []);
    });
});
