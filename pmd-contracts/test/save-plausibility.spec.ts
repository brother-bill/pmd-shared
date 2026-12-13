import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import {
    SAVE_PLAUSIBILITY_CODES,
    SAVE_PLAUSIBILITY_RATES,
    SAVE_PLAUSIBILITY_VITAMIN_CAP,
    SAVE_SCHEMA_VERSION,
    SavePlausibilityFlagSchema,
    checkSavePlausibility,
    pmdXpForLevel,
    saveBaseFigures,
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

        void it('vitamin-over-cap: a boost past the cap, or below zero', () => {
            const over = SAVE_PLAUSIBILITY_VITAMIN_CAP.atk + 1;
            const flag = only(check(withRoster(progressed(), 1, { statBoosts: { atk: over } }), null), 'vitamin-over-cap');
            assert.equal(flag.field, 'roster.1.statBoosts.atk');
            assert.equal(flag.limit, SAVE_PLAUSIBILITY_VITAMIN_CAP.atk);
            only(check(withRoster(progressed(), 1, { statBoosts: { maxHp: -5 } }), null), 'vitamin-over-cap');
            // Nothing raises Speed for good: any speed boost is over its cap of 0.
            assert.equal(SAVE_PLAUSIBILITY_VITAMIN_CAP.speed, 0);
            only(check(withRoster(progressed(), 1, { statBoosts: { speed: 1 } }), null), 'vitamin-over-cap');
        });

        void it('move-not-learnable', () => {
            const flag = only(check(withRoster(progressed(), 1, { moves: ['Thunder Shock', 'Flamethrower'] }), null), 'move-not-learnable');
            assert.equal(flag.field, 'roster.1.moves.1');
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
            // A legendary boss recruit is possible.
            assert.deepEqual(check(withRoster(progressed(), 2, { species: 'Mewtwo', origin: 'boss', moves: ['Confusion'] }), null), []);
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
