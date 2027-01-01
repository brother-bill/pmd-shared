import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import {
    LEGALITY_TABLE,
    SAVE_PLAUSIBILITY_CODES,
    SAVE_PLAUSIBILITY_RATES,
    SAVE_SCHEMA_VERSION,
    SavePlausibilityFlagSchema,
    checkSavePlausibility,
    guardianSourcesOf,
    pmdXpForLevel,
    saveBaseFigures,
    statBoostMax,
} from '../src';
import type { PmdSaveBlob, SavePlausibilityBase, SavePlausibilityCode, SavePlausibilityFlag } from '../src';

const BASE_AT = Date.parse('2026-12-01T10:00:00.000Z');
const at = (minutes: number) => new Date(BASE_AT + minutes * 60_000).toISOString();

type Entry = PmdSaveBlob['roster'][number];

function mon(id: string, species: string, overrides: Partial<Entry> = {}): Entry {
    return {
        id, species, dexNo: 0, level: 5, xp: 0, moves: [], heldItem: null,
        partySlot: -1, isBossRecruit: false, recruitedAt: at(-600), ...overrides,
    };
}

const TUTORIAL_BEATS = { 'spine.act1.awakening': true, 'spine.act1.tutorial': true };

/** The verified base: a fresh game, tutorial settled, Tiny Woods open. */
function baseBlob(): PmdSaveBlob {
    return {
        profile: {
            id: 'main', teamName: 'Team', money: 300, rankPoints: 20, storyFlags: {}, updatedAt: at(0),
            story: { beats: { ...TUTORIAL_BEATS }, choices: {}, witnessed: {} },
        },
        roster: [
            mon('hero', 'Riolu', { origin: 'quiz', partySlot: 0, moves: ['Quick Attack'] }),
            mon('partner', 'Pikachu', { origin: 'partner', partySlot: 1, moves: ['Thunder Shock', 'Quick Attack'] }),
        ],
        bag: [], storage: [], missions: [],
        progress: { id: 'main', highestUnlockedIndex: 1, clearedIds: [], unlockedIds: ['tiny-woods'], updatedAt: at(0) },
        savedAt: at(0), schemaVersion: SAVE_SCHEMA_VERSION,
    };
}

/**
 * The same game `minutes` later, played honestly: Tiny Woods cleared, a wild
 * Wurmple recruited, two levels, some Poké earned and some banked, a beat.
 */
function progressed(minutes = 120): PmdSaveBlob {
    const save = baseBlob();
    return {
        ...save,
        profile: {
            ...save.profile, money: 1200, bankMoney: 500, rankPoints: 40, updatedAt: at(minutes),
            story: { beats: { ...TUTORIAL_BEATS, 'spine.act1.bidoof': true }, choices: {}, witnessed: {} },
        },
        roster: [
            mon('hero', 'Riolu', { origin: 'quiz', partySlot: 0, level: 7, xp: pmdXpForLevel(7) + 10, moves: ['Quick Attack'] }),
            mon('partner', 'Pikachu', {
                origin: 'partner', partySlot: 1, level: 6, xp: pmdXpForLevel(6) + 5,
                moves: ['Thunder Shock', 'Quick Attack'], statBoosts: { atk: 1 }, heldItem: 'oran_berry',
            }),
            mon('wurmple', 'Wurmple', { origin: 'wild', level: 3, moves: ['Tackle', 'String Shot'], recruitedAt: at(minutes / 2) }),
        ],
        bag: [{ itemId: 'oran_berry', qty: 2 }],
        storage: [{ itemId: 'apple_red', qty: 1 }],
        progress: {
            ...save.progress, clearedIds: ['tiny-woods'], firstClearedAt: { 'tiny-woods': at((minutes * 3) / 4) },
            updatedAt: at(minutes),
        },
        savedAt: at(minutes),
    };
}

function baseOf(blob: PmdSaveBlob, withBlob: boolean, slot = 1): SavePlausibilityBase {
    return { figures: saveBaseFigures(blob), savedAt: blob.savedAt, slot, ...(withBlob ? { blob } : {}) };
}

const NOW = new Date(BASE_AT + 24 * 3_600_000);

function check(file: PmdSaveBlob, base: SavePlausibilityBase | null, now = NOW): SavePlausibilityFlag[] {
    const flags = checkSavePlausibility({ file, base, now });
    for (const flag of flags) SavePlausibilityFlagSchema.parse(flag);
    return flags;
}

const codes = (flags: readonly SavePlausibilityFlag[]) => flags.map(flag => flag.code);

/** Every code a case below raises, so the closed set cannot outgrow the spec. */
const covered = new Set<SavePlausibilityCode>();
function only(flags: readonly SavePlausibilityFlag[], code: SavePlausibilityCode): SavePlausibilityFlag {
    assert.deepEqual(codes(flags), [code]);
    covered.add(code);
    return flags[0];
}

function withRoster(file: PmdSaveBlob, index: number, patch: Partial<Entry>): PmdSaveBlob {
    return { ...file, roster: file.roster.map((entry, i) => (i === index ? { ...entry, ...patch } : entry)) };
}

/** `file` with more dungeons cleared, first cleared as it was saved. */
function withCleared(file: PmdSaveBlob, ...dungeonIds: string[]): PmdSaveBlob {
    const clearedIds = [...file.progress.clearedIds, ...dungeonIds];
    const firstClearedAt = { ...file.progress.firstClearedAt, ...Object.fromEntries(dungeonIds.map(id => [id, file.savedAt])) };
    return { ...file, progress: { ...file.progress, clearedIds, firstClearedAt } };
}

/** `file` with a story beat completed (`spine.`-prefixed, as the client stores it). */
function withBeat(file: PmdSaveBlob, beat: string): PmdSaveBlob {
    const story = file.profile.story!;
    return { ...file, profile: { ...file.profile, story: { ...story, beats: { ...story.beats, [`spine.${beat}`]: true } } } };
}

void describe('checkSavePlausibility', () => {
    void it('raises nothing for a save that progressed normally, with or without the base blob', () => {
        assert.deepEqual(check(progressed(), baseOf(baseBlob(), true)), []);
        assert.deepEqual(check(progressed(), baseOf(baseBlob(), false)), []);
        // Saved a minute later, with nothing changed at all.
        assert.deepEqual(check({ ...baseBlob(), savedAt: at(1) }, baseOf(baseBlob(), true)), []);
    });

    void it('with no base, runs only the checks that need none', () => {
        assert.deepEqual(check(progressed(), null), []);
        // Everything a base would catch: an empty roster, a fortune, no progress.
        const gutted: PmdSaveBlob = {
            ...progressed(),
            roster: [mon('hero', 'Riolu', { origin: 'quiz', moves: ['Quick Attack'] })],
            profile: { ...progressed().profile, money: 9_000_000, bankMoney: 9_000_000, rankPoints: 0 },
            progress: { ...progressed().progress, clearedIds: [], firstClearedAt: {} },
        };
        assert.deepEqual(check(gutted, null), []);
        assert.ok(check(gutted, baseOf(progressed(), true)).length > 0);
        // A check that needs no base still runs.
        only(check(withRoster(progressed(), 0, { level: 7, xp: 1000 }), null), 'level-xp-mismatch');
    });

    void describe('progress going backwards', () => {
        void it('roster-shrank: fewer Pokémon than the base', () => {
            const file = { ...progressed(), roster: progressed().roster.slice(0, 1) };
            const flag = only(check(file, baseOf(baseBlob(), false)), 'roster-shrank');
            assert.equal(flag.base, 2);
            assert.equal(flag.file, 1);
        });

        void it('pokemon-missing: names each base Pokémon gone, with the base blob', () => {
            const file = { ...progressed(), roster: [progressed().roster[0], progressed().roster[2]] };
            const flag = only(check(file, baseOf(baseBlob(), true)), 'pokemon-missing');
            assert.equal(flag.base, 'partner');
            assert.equal(flag.file, null);
        });

        void it('pokemon-missing is not raised for a re-id (register mint) or an evolution', () => {
            const minted = withRoster(progressed(), 1, { id: '3f1c0c3e-0000-4000-8000-000000000001', registered: true });
            assert.deepEqual(check(minted, baseOf(baseBlob(), true)), []);
            const evolved = withRoster(progressed(), 1, { id: 'other', species: 'Raichu', moves: ['Thunder Shock', 'Quick Attack'] });
            assert.deepEqual(check(evolved, baseOf(baseBlob(), true)), []);
        });

        void it('cleared-dungeons-shrank', () => {
            const base = progressed(60);
            const file = { ...progressed(), progress: { ...progressed().progress, clearedIds: [], firstClearedAt: {} } };
            only(check(file, baseOf(base, true)), 'cleared-dungeons-shrank');
        });

        void it('story-beats-shrank', () => {
            const base = progressed(60);
            const file = { ...progressed(), profile: { ...progressed().profile, story: { beats: { ...TUTORIAL_BEATS }, choices: {}, witnessed: {} } } };
            only(check(file, baseOf(base, true)), 'story-beats-shrank');
        });

        void it('rank-points-shrank', () => {
            const file = { ...progressed(), profile: { ...progressed().profile, rankPoints: 10 } };
            only(check(file, baseOf(baseBlob(), true)), 'rank-points-shrank');
        });

        void it('base-slot-mismatch', () => {
            only(check(progressed(), baseOf(baseBlob(), true, 2)), 'base-slot-mismatch');
        });
    });

    void describe('rates over real time', () => {
        const hours = 2;
        const moneyAllowance = 300 + SAVE_PLAUSIBILITY_RATES.money.burst + SAVE_PLAUSIBILITY_RATES.money.perHour * hours;

        void it('money-rate: the wallet grew faster than play earns', () => {
            const at = (money: number) => ({ ...progressed(), profile: { ...progressed().profile, money, bankMoney: 0 } });
            assert.deepEqual(check(at(moneyAllowance), baseOf(baseBlob(), true)), []);
            const flag = only(check(at(moneyAllowance + 1), baseOf(baseBlob(), true)), 'money-rate');
            assert.equal(flag.limit, moneyAllowance);
        });

        void it('money moved out of the bank is not income', () => {
            const base = { ...baseBlob(), profile: { ...baseBlob().profile, bankMoney: 500_000 } };
            const file = { ...progressed(), profile: { ...progressed().profile, money: 400_000, bankMoney: 100_000 } };
            assert.deepEqual(check(file, baseOf(base, true)), []);
        });

        void it('bank-rate: the bank grew faster than play earns', () => {
            const file = { ...progressed(), profile: { ...progressed().profile, bankMoney: 1_000_000 } };
            only(check(file, baseOf(baseBlob(), true)), 'bank-rate');
            // A deposit of what the wallet held is a move, not income.
            const rich = { ...baseBlob(), profile: { ...baseBlob().profile, money: 1_000_000 } };
            const deposited = { ...progressed(), profile: { ...progressed().profile, money: 0, bankMoney: 1_000_000 } };
            assert.deepEqual(check(deposited, baseOf(rich, true)), []);
        });

        void it('xp-rate: the base Pokémon gained EXP faster than play gives', () => {
            const maxed = (file: PmdSaveBlob) => ({
                ...file,
                roster: file.roster.map(entry =>
                    entry.id === 'wurmple' ? entry : { ...entry, level: 100, xp: pmdXpForLevel(100) },
                ),
            });
            only(check(maxed(progressed(1)), baseOf(baseBlob(), true)), 'xp-rate');
            only(check(maxed(progressed(1)), baseOf(baseBlob(), false)), 'xp-rate');
            // A day later, two level-100s are within what play gives.
            assert.deepEqual(check(maxed(progressed(24 * 60)), baseOf(baseBlob(), true), new Date(BASE_AT + 48 * 3_600_000)), []);
        });

        void it('a new recruit\'s EXP is not growth', () => {
            const file = withRoster(progressed(10), 2, { species: 'Wurmple', level: 100, xp: pmdXpForLevel(100) });
            assert.deepEqual(check(file, baseOf(baseBlob(), true)), []);
            assert.deepEqual(check(file, baseOf(baseBlob(), false)), []);
        });
    });

    void describe('each Pokémon', () => {
        void it('level-xp-mismatch: a level its EXP does not give', () => {
            const flag = only(check(withRoster(progressed(), 0, { level: 7, xp: 1000 }), baseOf(baseBlob(), true)), 'level-xp-mismatch');
            assert.equal(flag.limit, 10);
            // A recruit joins at `xp: 0`, whatever its level.
            assert.deepEqual(check(withRoster(progressed(), 2, { level: 30, xp: 0 }), null), []);
        });

        void it('vitamin-over-cap: a boost past statBoostMax, or below zero', () => {
            const max = statBoostMax('atk');
            assert.deepEqual(check(withRoster(progressed(), 1, { statBoosts: { atk: max } }), null), []);
            const flag = only(check(withRoster(progressed(), 1, { statBoosts: { atk: max + 1 } }), null), 'vitamin-over-cap');
            assert.equal(flag.field, 'roster.1.statBoosts.atk');
            assert.equal(flag.limit, max);
            only(check(withRoster(progressed(), 1, { statBoosts: { maxHp: -5 } }), null), 'vitamin-over-cap');
            only(check(withRoster(progressed(), 1, { statBoosts: { speed: 1 } }), null), 'vitamin-over-cap');
        });

        void it('move-not-learnable', () => {
            const flag = only(check(withRoster(progressed(), 1, { moves: ['Thunder Shock', 'Flamethrower'] }), null), 'move-not-learnable');
            assert.equal(flag.field, 'roster.1.moves.1');
            // A species the gift catalogue does not render is checked too (the full learnsets).
            const zebstrika = (moves: string[]) => withRoster(progressed(), 2, { species: 'Zebstrika', origin: 'vault', moves });
            assert.deepEqual(check(zebstrika(['Wild Charge']), null), []);
            only(check(zebstrika(['Wild Charge', 'Surf']), null), 'move-not-learnable');
            // A pre-evolution's move counts: Beautifly keeps Wurmple's String Shot.
            assert.deepEqual(check(withRoster(progressed(), 2, { species: 'Beautifly', moves: ['String Shot'] }), null), []);
        });

        void it('unknown-move', () => {
            only(check(withRoster(progressed(), 1, { moves: ['Thunder Shock', 'Mega Laser Beam'] }), null), 'unknown-move');
        });

        void it('unknown-species', () => {
            only(check(withRoster(progressed(), 2, { species: 'Missingno', origin: 'unfiled', moves: [] }), null), 'unknown-species');
        });

        void it('wild-not-obtainable: a wild recruit no dungeon spawns', () => {
            only(check(withRoster(progressed(), 2, { species: 'Mewtwo', moves: ['Confusion'] }), null), 'wild-not-obtainable');
            // Its evolution is fine: Wurmple → Silcoon → Beautifly.
            assert.deepEqual(check(withRoster(progressed(), 2, { species: 'Beautifly', moves: ['Tackle'] }), null), []);
            // So is a species from a dungeon this save has not unlocked: a party guest recruits in the host's.
            assert.deepEqual(check(withRoster(progressed(), 2, { species: 'Garchomp', moves: ['Tackle'] }), null), []);
        });

        void it('shiny-origin: a shiny partner', () => {
            only(check(withRoster(progressed(), 1, { shiny: true }), null), 'shiny-origin');
            // A shiny wild recruit is possible.
            assert.deepEqual(check(withRoster(progressed(), 2, { shiny: true }), null), []);
        });

        void it('legendary-origin: a legendary from the pond', () => {
            only(check(withRoster(progressed(), 2, { species: 'Mewtwo', origin: 'pond', moves: ['Confusion'] }), null), 'legendary-origin');
            // Any legendary pmd-online names, not only the raid rotation's.
            only(check(withRoster(progressed(), 2, { species: 'Articuno', origin: 'pond', moves: ['Gust'] }), null), 'legendary-origin');
            // A legendary boss recruit is possible, once its dungeon is cleared.
            const mewtwo = withRoster(withCleared(progressed(), 'western-cave'), 2, { species: 'Mewtwo', origin: 'boss', moves: ['Confusion'] });
            assert.deepEqual(check(mewtwo, null), []);
        });

        void describe('by story progress', () => {
            const boss = (species: string, moves: string[], shiny?: true) =>
                withRoster(progressed(), 2, { species, origin: 'boss', moves, ...(shiny ? { shiny } : {}) });

            void it('not-yet-obtainable: a guardian before and after its dungeon is cleared', () => {
                // Mewtwo guards Western Cave (dungeon 5) and joins only on a revisit.
                const before = only(check(boss('Mewtwo', ['Confusion']), null), 'not-yet-obtainable');
                assert.equal(before.field, 'roster.2.origin');
                assert.equal(before.limit, 'western-cave cleared');
                assert.match(before.note, /a revisit of western-cave/);
                assert.deepEqual(check(withCleared(boss('Mewtwo', ['Confusion']), 'western-cave'), null), []);
                // Clearing another dungeon opens nothing for it.
                only(check(withCleared(boss('Mewtwo', ['Confusion']), 'frosty-forest'), null), 'not-yet-obtainable');
            });

            void it('not-yet-obtainable: a shiny Pit prize once the Pit opens', () => {
                // Lugia is the Pit's first trial (floor 50); the Pit opens with Tiny Woods, which this save cleared.
                assert.deepEqual(check(boss('Lugia', ['Gust'], true), null), []);
                // A plain-coated Lugia can only be a revisit of Surrounded Sea.
                const plain = only(check(boss('Lugia', ['Gust']), null), 'not-yet-obtainable');
                assert.equal(plain.limit, 'surrounded-sea cleared');
                assert.deepEqual(check(withCleared(boss('Lugia', ['Gust']), 'surrounded-sea'), null), []);
                // Before Tiny Woods even the shiny one is too early: the fresh save has no clear.
                const fresh = withRoster(baseBlob(), 1, { species: 'Lugia', origin: 'boss', shiny: true, moves: ['Gust'] });
                const early = only(check(fresh, null), 'not-yet-obtainable');
                assert.equal(early.limit, 'surrounded-sea cleared or tiny-woods cleared');
                assert.match(early.note, /the Pit's trial on floor 50 or in an order of the day/);
            });

            void it('a shiny guardian that only an order of the day brings to a trial is a Pit prize too', () => {
                // Zapdos's Mt. Thunder is never on a trial in the fixed order, however deep.
                assert.deepEqual(check(boss('Zapdos', ['Thunder Shock'], true), null), []);
                assert.equal(only(check(boss('Zapdos', ['Thunder Shock']), null), 'not-yet-obtainable').limit, 'mt-thunder cleared');
                const fresh = withRoster(baseBlob(), 1, { species: 'Zapdos', origin: 'boss', shiny: true, moves: ['Thunder Shock'] });
                assert.match(only(check(fresh, null), 'not-yet-obtainable').note, /the Pit's trial in an order of the day/);
            });

            void it('not-yet-obtainable: an evolved guardian counts its pre-evolution\'s dungeon', () => {
                // Solgaleo guards Solar Cave (62); Cosmog, which evolves into it, guards Sky Peak 7th Pass (60).
                assert.deepEqual(check(withCleared(boss('Solgaleo', ['Sunsteel Strike']), 'sky-peak-7th-pass'), null), []);
                only(check(boss('Solgaleo', ['Sunsteel Strike']), null), 'not-yet-obtainable');
            });

            void it('not-yet-obtainable: a raid prize before the raid opens', () => {
                const raid = (file: PmdSaveBlob) => withRoster(file, 1, { species: 'Rayquaza', origin: 'raid', shiny: true, moves: ['Twister'] });
                const flag = only(check(raid(baseBlob()), null), 'not-yet-obtainable');
                assert.equal(flag.limit, 'tiny-woods cleared');
                assert.deepEqual(check(raid(withCleared(baseBlob(), 'tiny-woods')), null), []);
            });

            void it('boss-no-source: a boss recruit no guardian is', () => {
                only(check(boss('Pikachu', ['Quick Attack']), null), 'boss-no-source');
            });

            // Every group boss of the registry, with a move its species knows by level.
            const GROUP_BOSSES = [
                { dungeon: 'tiny-woods', species: 'Bidoof', move: 'Tackle' },
                { dungeon: 'mt-steel', species: 'Meltan', move: 'Thunder Shock' },
            ];

            void it('covers every group boss of the table', () => {
                assert.deepEqual(
                    LEGALITY_TABLE.guardians.filter(g => g.joins === 'shiny').map(g => ({ dungeon: g.dungeon, species: g.species })),
                    GROUP_BOSSES.map(({ dungeon, species }) => ({ dungeon, species })),
                );
            });

            for (const { dungeon, species, move } of GROUP_BOSSES) {
                void it(`a group boss: ${species} of ${dungeon} joins as a shiny once its dungeon is cleared`, () => {
                    assert.deepEqual(guardianSourcesOf(species), [
                        { kind: 'revisit', dungeon, joins: 'shiny', gate: { kind: 'cleared', dungeonId: dungeon } },
                    ]);
                    const recruit = (file: PmdSaveBlob, shiny: boolean) =>
                        withRoster(file, 1, { species, origin: 'boss', moves: [move], ...(shiny ? { shiny } : {}) });
                    const cleared = withCleared(baseBlob(), dungeon);
                    assert.deepEqual(check(recruit(cleared, true), null), []);
                    // Two shinies of one group both join.
                    assert.deepEqual(check(withRoster(recruit(cleared, true), 0, { species, origin: 'boss', shiny: true, moves: [move] }), null), []);
                    assert.equal(only(check(recruit(baseBlob(), true), null), 'not-yet-obtainable').limit, `${dungeon} cleared`);
                    // A plain member never joins.
                    only(check(recruit(cleared, false), null), 'boss-no-source');
                });
            }

            void it('a Pit mini boss of an earlier table stays a source (pmd-online doc 115)', () => {
                // Ambipom was Tiny Meadow's until Scream Tail came to live there, and is no other dungeon's.
                const ambipom = (file: PmdSaveBlob) => withRoster(file, 1, { species: 'Ambipom', origin: 'boss', moves: ['Scratch'] });
                assert.ok(!LEGALITY_TABLE.pit.miniBosses.flat().includes('Ambipom'));
                assert.deepEqual(check(ambipom(withCleared(baseBlob(), 'tiny-woods')), null), []);
                only(check(ambipom(baseBlob()), null), 'not-yet-obtainable');
            });

            void it('a Pit mini boss is a source, in either coat, once the Pit opens', () => {
                // Gligar can be the mini boss on floor 20, and Gliscor evolves from it.
                assert.deepEqual(check(boss('Gligar', ['Poison Sting']), null), []);
                assert.deepEqual(check(boss('Gligar', ['Poison Sting'], true), null), []);
                assert.deepEqual(check(boss('Gliscor', ['Poison Sting']), null), []);
                const fresh = withRoster(baseBlob(), 1, { species: 'Gligar', origin: 'boss', moves: ['Poison Sting'] });
                const early = only(check(fresh, null), 'not-yet-obtainable');
                assert.equal(early.limit, 'tiny-woods cleared');
                assert.match(early.note, /the Pit's mini boss on floor 20 or in an order of the day/);
            });

            void it('shiny-not-yet: a shiny pond catch before the pond opens', () => {
                const catchOf = (file: PmdSaveBlob) => withRoster(file, 2, { species: 'Magikarp', origin: 'pond', shiny: true, moves: ['Splash'] });
                // Tiny Woods is cleared, but not the first graypatch, and the rank is below Bronze.
                const flag = only(check(catchOf(progressed()), null), 'shiny-not-yet');
                assert.equal(flag.field, 'roster.2.shiny');
                assert.match(flag.note, /act1\.first-graypatch/);
                // A plain catch is not the pond's gate's to judge.
                assert.deepEqual(check(withRoster(catchOf(progressed()), 2, { shiny: false }), null), []);
                // Each road that opens the pond: its own beat, the graypatch with Tiny Woods, Bronze rank.
                assert.deepEqual(check(catchOf(withBeat(progressed(), 'square.pond')), null), []);
                assert.deepEqual(check(catchOf(withBeat(progressed(), 'act1.first-graypatch')), null), []);
                const bronze = progressed();
                assert.deepEqual(check(catchOf({ ...bronze, profile: { ...bronze.profile, rankPoints: 100 } }), null), []);
            });
        });

        void it('raid-not-scheduled: a raid prize no week of the rotation names', () => {
            only(check(withRoster(progressed(), 2, { species: 'Pikachu', origin: 'raid', shiny: true, moves: ['Quick Attack'] }), null), 'raid-not-scheduled');
            assert.deepEqual(check(withRoster(progressed(), 2, { species: 'Rayquaza', origin: 'raid', shiny: true, moves: ['Twister'] }), null), []);
        });
    });

    void it('unknown-item: in the bag, in storage and held', () => {
        const file = { ...progressed(), bag: [{ itemId: 'golden_toaster', qty: 1 }] };
        const flag = only(check(file, null), 'unknown-item');
        assert.equal(flag.field, 'bag.0.itemId');
        assert.deepEqual(codes(check({ ...progressed(), storage: [{ itemId: 'golden_toaster', qty: 1 }] }, null)), ['unknown-item']);
        assert.deepEqual(codes(check(withRoster(progressed(), 1, { heldItem: 'golden_toaster' }), null)), ['unknown-item']);
    });

    void describe('time', () => {
        void it('saved-before-base', () => {
            const base = { ...baseBlob(), savedAt: at(180) };
            only(check(progressed(), baseOf(base, true)), 'saved-before-base');
        });

        void it('saved-in-future: past the clock-skew tolerance', () => {
            const sixHours = 6 * 3_600_000;
            const savedAt = Date.parse(progressed().savedAt);
            assert.deepEqual(check(progressed(), null, new Date(savedAt - sixHours)), []);
            only(check(progressed(), null, new Date(savedAt - sixHours - 1)), 'saved-in-future');
        });

        void it('cleared-after-save', () => {
            const file = { ...progressed(), progress: { ...progressed().progress, firstClearedAt: { 'tiny-woods': at(121) } } };
            only(check(file, null), 'cleared-after-save');
        });

        void it('recruited-after-save', () => {
            only(check(withRoster(progressed(), 2, { recruitedAt: at(121) }), null), 'recruited-after-save');
        });
    });

    void it('has a case for every code', () => {
        assert.deepEqual([...covered].sort(), [...SAVE_PLAUSIBILITY_CODES].sort());
    });
});
