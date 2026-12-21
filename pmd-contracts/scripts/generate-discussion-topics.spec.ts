import assert from 'node:assert/strict';
import { it } from 'node:test';
import { resolve } from 'node:path';
import { parseGeneratorArgs, type PackageLoader } from './pmd-source';
import {
    MAX_ID,
    MOVE_TYPES,
    evaluateDiscussionTopics,
    generateDiscussionTopics,
    main,
    pmdExists,
    toId,
    topicCount,
} from './generate-discussion-topics';

interface FixtureData {
    id: string;
    name: string;
    exists?: boolean;
    isNonstandard?: string | null;
    type?: string;
}

interface FixtureSpecies extends FixtureData {
    num: number;
    abilities: Record<string, string>;
    isCosmeticForme?: boolean;
}

interface Fixture {
    moves: FixtureData[];
    abilities: FixtureData[];
    species: FixtureSpecies[];
    eosSpecies: FixtureSpecies[];
}

const filler = <T>(count: number, make: (i: number) => T): T[] =>
    Array.from({ length: count }, (_, i) => make(i));

/** Every fixture move's type, by name; `Normal` unless listed. */
const MOVE_TYPE: Record<string, string> = {
    'Thunder Punch': 'Electric',
    'Hidden Power Bug': 'Bug',
    'G-Max Wildfire': 'Fire',
};

const fillerAbilities = filler(260, i => ({ id: `filler${i}`, name: `Filler${i}` }));

const base: Fixture = {
    moves: [
        { id: 'thunderpunch', name: 'Thunder Punch' },
        // The seventeen Hidden Power types share the dex id; the anchor is the name's.
        { id: 'hiddenpower', name: 'Hidden Power' },
        { id: 'hiddenpower', name: 'Hidden Power Bug', isNonstandard: 'Past' },
        { id: 'gmaxwildfire', name: 'G-Max Wildfire', isNonstandard: 'Past' },
        // Left out by pmdExists.
        { id: 'paleowave', name: 'Paleo Wave', isNonstandard: 'CAP' },
        { id: 'ghostmove', name: 'Ghost Move', exists: false },
        { id: 'futuremove', name: 'Future Move', isNonstandard: 'Future' },
        ...filler(800, i => ({ id: `move${i}`, name: `Move ${i}` })),
    ].map(move => ({ type: MOVE_TYPE[move.name] ?? 'Normal', ...move })),
    abilities: [
        { id: 'static', name: 'Static' },
        { id: 'lightningrod', name: 'Lightning Rod' },
        { id: 'cursedbody', name: 'Cursed Body' },
        { id: 'levitate', name: 'Levitate' },
        { id: 'toughclaws', name: 'Tough Claws' },
        { id: 'asoneglastrier', name: 'As One (Glastrier)' },
        { id: 'mountaineer', name: 'Mountaineer', isNonstandard: 'CAP' },
        { id: 'noability', name: 'No Ability', isNonstandard: 'Past' },
        ...fillerAbilities,
    ],
    species: [
        { id: 'pikachu', name: 'Pikachu', num: 25, abilities: { 0: 'Static', H: 'Lightning Rod' } },
        { id: 'gengar', name: 'Gengar', num: 94, abilities: { 0: 'Cursed Body' } },
        {
            id: 'charizardmegax',
            name: 'Charizard-Mega-X',
            num: 6,
            abilities: { 0: 'Tough Claws' },
        },
        {
            id: 'calyrexice',
            name: 'Calyrex-Ice',
            num: 898,
            abilities: { 0: 'As One (Glastrier)' },
        },
        // Left out: a CAP species, a cosmetic forme and a dex number of 0.
        { id: 'syclant', name: 'Syclant', num: -1, abilities: { 0: 'Mountaineer' }, isNonstandard: 'CAP' },
        {
            id: 'pikachustarter',
            name: 'Pikachu-Starter',
            num: 25,
            abilities: { 0: 'Mountaineer' },
            isCosmeticForme: true,
        },
        { id: 'missingno', name: 'MissingNo.', num: 0, abilities: { 0: 'Mountaineer' } },
        ...fillerAbilities.map((ability, i) => ({
            id: `species${i}`,
            name: `Species${i}`,
            num: 500 + i,
            abilities: { 0: ability.name },
        })),
    ],
    // Explorers of Sky's Gengar has Levitate: eosAbilities gives it that one.
    eosSpecies: [{ id: 'gengar', name: 'Gengar', num: 94, abilities: { 0: 'Levitate' } }],
};

function packagesFor(fixture: Fixture = base, pin = '0.10.10 sha512-fixture=='): PackageLoader {
    const data = <T extends FixtureData>(entry: T, kind: string) => ({
        exists: true,
        isNonstandard: null,
        kind,
        ...entry,
    });
    const table = <T extends FixtureData>(entries: T[], kind: string) => {
        const all = entries.map(entry => data(entry, kind));
        return { all: () => all, get: (name: string) => all.find(entry => entry.name === name) };
    };
    const gens: Record<number, unknown> = {
        9: {
            moves: table(fixture.moves, 'Move'),
            abilities: table(fixture.abilities, 'Ability'),
            species: table(fixture.species, 'Species'),
        },
        4: { species: table(fixture.eosSpecies, 'Species') },
    };
    return name => {
        assert.equal(name, '@pkmn/dex');
        return { pin, exports: { Dex: { forGen: (gen: number) => gens[gen] } } };
    };
}

const versionOf = (output: string): string =>
    /DISCUSSION_TOPICS_VERSION = '([a-f0-9]{64})'/.exec(output)![1];
/** The rows of each kind's array in a generated module, in order. */
const topics = (output: string): { kind: string; id: string; name: string; type?: string }[] => {
    const rows: { kind: string; id: string; name: string; type?: string }[] = [];
    let kind: string | undefined;
    for (const line of output.split('\n')) {
        const start = /^const (MOVE|ABILITY)_ROWS: /.exec(line);
        if (start) kind = start[1].toLowerCase();
        else if (line === '];') kind = undefined;
        const row = /^ {4}\{ id: "([^"]*)", name: ("(?:[^"\\]|\\.)*")(?:, type: "([A-Za-z]+)")? \},$/.exec(line);
        if (row) {
            assert.ok(kind, line);
            const name = JSON.parse(row[2]) as string;
            // The optional group is undefined when the row has no type.
            const type = row[3] as string | undefined;
            rows.push(type === undefined ? { kind, id: row[1], name } : { kind, id: row[1], name, type });
        }
    }
    return rows;
};
const has = (output: string, kind: string, id: string): boolean =>
    topics(output).some(topic => topic.kind === kind && topic.id === id);

void it('lists every generation-9 move pmdExists keeps, anchored by its name', () => {
    const output = evaluateDiscussionTopics(packagesFor());
    assert.equal(evaluateDiscussionTopics(packagesFor()), output, 'byte-identical on regeneration');
    assert.match(output, /^ {4}\{ id: "thunderpunch", name: "Thunder Punch", type: "Electric" \},$/m);
    for (const id of ['hiddenpower', 'hiddenpowerbug', 'gmaxwildfire']) {
        assert.ok(has(output, 'move', id), id);
    }
    for (const id of ['paleowave', 'ghostmove', 'futuremove']) assert.ok(!has(output, 'move', id), id);
    assert.equal(topics(output).filter(topic => topic.kind === 'move').length, 804);
    // Each move carries the type whose wiki page lists it; no ability has one.
    const typeOf = (id: string) => topics(output).find(topic => topic.kind === 'move' && topic.id === id)?.type;
    assert.equal(typeOf('hiddenpowerbug'), 'Bug');
    assert.equal(typeOf('hiddenpower'), 'Normal');
    assert.ok(topics(output).every(topic => (topic.kind === 'move') === (topic.type !== undefined)));
    assert.match(output, /\/\/ @pkmn\/dex: 0\.10\.10 sha512-fixture==\n/);
});

void it('lists every ability a species holds, any slot, and the ones Explorers of Sky gives dex 1..493', () => {
    const output = evaluateDiscussionTopics(packagesFor());
    for (const id of ['static', 'lightningrod', 'cursedbody', 'levitate', 'toughclaws', 'asoneglastrier']) {
        assert.ok(has(output, 'ability', id), id);
    }
    // Held only by a CAP species, a cosmetic forme or MissingNo.; and the placeholder.
    assert.ok(!has(output, 'ability', 'mountaineer'));
    assert.ok(!has(output, 'ability', 'noability'));
    assert.equal(topics(output).filter(topic => topic.kind === 'ability').length, 266);
    assert.match(output, /^ {4}\{ id: "asoneglastrier", name: "As One \(Glastrier\)" \},$/m);
});

void it('sorts moves before abilities, each by id, every id lowercase alphanumeric and every key within 64', () => {
    const output = evaluateDiscussionTopics(packagesFor());
    const list = topics(output);
    assert.equal(topicCount(output), list.length);
    const firstAbility = list.findIndex(topic => topic.kind === 'ability');
    assert.ok(list.slice(0, firstAbility).every(topic => topic.kind === 'move'));
    assert.ok(list.slice(firstAbility).every(topic => topic.kind === 'ability'));
    for (const run of [list.slice(0, firstAbility), list.slice(firstAbility)]) {
        const ids = run.map(topic => topic.id);
        assert.deepEqual(ids, [...ids].sort());
    }
    for (const topic of list) {
        assert.match(topic.id, /^[a-z0-9]+$/);
        assert.equal(topic.id, toId(topic.name));
        assert.ok(`${topic.kind}:${topic.id}`.length <= 64, topic.id);
    }
});

void it('moves the version with the pin or the list, and only then', () => {
    const version = versionOf(evaluateDiscussionTopics(packagesFor()));
    assert.equal(versionOf(evaluateDiscussionTopics(packagesFor())), version);
    assert.notEqual(
        versionOf(evaluateDiscussionTopics(packagesFor(base, '0.10.11 sha512-other=='))),
        version,
    );
    const renamed = { ...base, moves: base.moves.map(m => (m.id === 'thunderpunch' ? { ...m, name: 'Thunder Fist' } : m)) };
    assert.notEqual(versionOf(evaluateDiscussionTopics(packagesFor(renamed))), version);
    const retyped = { ...base, moves: base.moves.map(m => (m.id === 'thunderpunch' ? { ...m, type: 'Fire' } : m)) };
    assert.notEqual(versionOf(evaluateDiscussionTopics(packagesFor(retyped))), version);
});

void it('refuses truncated data, unpinned packages, duplicate ids, unknown abilities and over-long ids', () => {
    assert.throws(
        () => evaluateDiscussionTopics(packagesFor({ ...base, moves: base.moves.slice(0, 10) })),
        /Move data is missing or truncated/,
    );
    assert.throws(
        () => evaluateDiscussionTopics(packagesFor({ ...base, species: base.species.slice(0, 10) })),
        /Ability data is missing or truncated/,
    );
    assert.throws(() => evaluateDiscussionTopics(packagesFor(base, '0.10.10')), /Unpinned package/);
    const duplicate = { ...base, moves: [...base.moves, { id: 'thunderpunch2', name: 'Thunder-Punch', type: 'Electric' }] };
    assert.throws(() => evaluateDiscussionTopics(packagesFor(duplicate)), /Duplicate move id thunderpunch/);
    const unknown = {
        ...base,
        species: [...base.species, { id: 'x', name: 'X', num: 600, abilities: { 0: 'Nonexistent' } }],
    };
    assert.throws(() => evaluateDiscussionTopics(packagesFor(unknown)), /X holds Nonexistent/);
    for (const type of [undefined, '???', 'Stellar', 'electric']) {
        const untyped = { ...base, moves: [...base.moves, { id: 'x', name: 'X', type }] };
        assert.throws(() => evaluateDiscussionTopics(packagesFor(untyped)), /The move X has no move page type/, String(type));
    }
    assert.equal(MOVE_TYPES.length, 18);
    const symbols = { ...base, moves: [...base.moves, { id: 'x', name: '???', type: 'Normal' }] };
    assert.throws(() => evaluateDiscussionTopics(packagesFor(symbols)), /no usable id/);
    const prototype = { ...base, moves: [...base.moves, { id: 'x', name: '__proto__', type: 'Normal' }] };
    assert.throws(() => evaluateDiscussionTopics(packagesFor(prototype)), /Invalid move name/);
    assert.throws(
        () => evaluateDiscussionTopics(() => ({ pin: '1 sha512-x==', exports: {} })),
        /Dex\.forGen\(9\)/,
    );
    assert.equal(MAX_ID, 56);
});

void it("copies pmd-online's existence filter and @pkmn's toID", () => {
    assert.equal(pmdExists({ exists: true, isNonstandard: null }), true);
    assert.equal(pmdExists({ exists: true, isNonstandard: 'Past' }), true);
    for (const isNonstandard of ['CAP', 'Custom', 'Future', 'LGPE', 'Unobtainable']) {
        assert.equal(pmdExists({ exists: true, isNonstandard }), false, isNonstandard);
    }
    assert.equal(pmdExists({ exists: false, isNonstandard: null }), false);
    assert.equal(pmdExists({ exists: true, isNonstandard: null, kind: 'Ability', id: 'noability' }), false);
    assert.equal(toId('Thunder Punch'), 'thunderpunch');
    assert.equal(toId('Hidden Power Bug'), 'hiddenpowerbug');
    assert.equal(toId('As One (Glastrier)'), 'asoneglastrier');
    assert.equal(toId('U-turn'), 'uturn');
    assert.equal(toId("King's Shield"), 'kingsshield');
});

void it('requires an explicit verified PMD source, like the other catalogues', () => {
    assert.throws(() => main([]), /Usage/);
    assert.throws(() => main(['--check']), /Usage/);
    assert.throws(() => main(['--source', 'x', '--write']), /Usage/);
    assert.throws(() => main(['--']), /Usage/);
    // `pnpm run generate:discussion-topics -- --source <x> --check` passes the `--` through.
    assert.deepEqual(parseGeneratorArgs(['--', '--source', 'x', '--check']), {
        source: 'x',
        at: undefined,
        candidate: undefined,
        check: true,
        contentOnly: false,
    });
    assert.throws(() => parseGeneratorArgs(['--source', 'x', '--']), /Usage/);
    assert.throws(
        () => generateDiscussionTopics(resolve(__dirname, '../../../../..'), () => ''),
        /canonical PMD repository/,
    );
});
