import assert from 'node:assert/strict';
import { after, describe, it } from 'node:test';
import {
    PmdSaveBlobSchema,
    SAVE_PLAUSIBILITY_RATES,
    SAVE_SCAN_LIMITS,
    SAVE_SCAN_REASON_CODES,
    SAVE_SCHEMA_VERSION,
    SaveClampSchema,
    SaveScanResultSchema,
    clampImpossibleSave,
    clampRosterEntry,
    pmdXpForLevel,
    saveBaseFigures,
    saveItemQuantities,
    scanSave,
    scanSaveValues,
    statBoostMax,
} from '../src';
import type { PmdSaveBlob, SaveScanContext, SaveScanReason, SaveScanReasonCode, SaveScanResult, SaveStamp } from '../src';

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

/** The verified base: a fresh game, tutorial settled. */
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

/** A well-formed lineage stamp of `save` (its signature is not checked by shape). */
function stampOf(save: PmdSaveBlob, overrides: Partial<SaveStamp> = {}): SaveStamp {
    return {
        v: 1, origin: 'cloud-save', accountId: 7, slot: 1, revision: 3, savedAt: save.savedAt,
        blobHash: 'a'.repeat(64), stampedAt: save.savedAt, figures: saveBaseFigures(save),
        keyId: '2026-12', signature: 'c2lnbmF0dXJl', ...overrides,
    };
}

/** The same game `minutes` later, played honestly, carrying the base's stamp. */
function progressed(minutes = 120): PmdSaveBlob {
    const save = baseBlob();
    return {
        ...save,
        profile: { ...save.profile, money: 1200, bankMoney: 500, rankPoints: 40, updatedAt: at(minutes) },
        roster: [
            mon('hero', 'Riolu', { origin: 'quiz', partySlot: 0, level: 7, xp: pmdXpForLevel(7) + 10, moves: ['Quick Attack'] }),
            mon('partner', 'Pikachu', {
                origin: 'partner', partySlot: 1, level: 6, xp: pmdXpForLevel(6) + 5,
                moves: ['Thunder Shock', 'Quick Attack'], heldItem: 'oran_berry',
            }),
            mon('wurmple', 'Wurmple', { origin: 'wild', level: 3, moves: ['Tackle', 'String Shot'], recruitedAt: at(minutes / 2) }),
        ],
        bag: [{ itemId: 'oran_berry', qty: 2 }],
        storage: [{ itemId: 'apple_red', qty: 1 }],
        progress: { ...save.progress, clearedIds: ['tiny-woods'], firstClearedAt: { 'tiny-woods': at(minutes / 2) }, updatedAt: at(minutes) },
        savedAt: at(minutes),
        verifiedBase: stampOf(save),
    };
}

/** `count` wild recruits joined after the base. */
function recruits(count: number, overrides: Partial<Entry> = {}): Entry[] {
    return Array.from({ length: count }, (_, i) => mon(`new-${i}`, 'Wurmple', { origin: 'wild', recruitedAt: at(1), ...overrides }));
}

/** Every code a case below raises, so the closed set cannot outgrow the spec. */
const covered = new Set<SaveScanReasonCode>();

function scan(save: unknown, context?: SaveScanContext): SaveScanResult {
    const result = scanSave(save, context);
    SaveScanResultSchema.parse(result);
    for (const reason of result.reasons) covered.add(reason.code);
    return result;
}

const codes = (result: SaveScanResult) => result.reasons.map(reason => reason.code);

function only(result: SaveScanResult, code: SaveScanReasonCode): SaveScanReason {
    assert.deepEqual(codes(result), [code]);
    return result.reasons[0];
}

void describe('clampImpossibleSave', () => {
    void it('leaves a possible save as it is, with no clamps', () => {
        const save = progressed();
        const { blob, clamps } = clampImpossibleSave(save);
        assert.deepEqual(clamps, []);
        assert.deepEqual(blob, save);
    });

    void it('clamps a roster level to 1–100', () => {
        const save = progressed();
        save.roster[0] = { ...save.roster[0], level: 101 };
        save.roster[1] = { ...save.roster[1], level: 0 };
        const { blob, clamps } = clampImpossibleSave(save);
        assert.deepEqual(clamps, [
            { path: 'roster.0.level', before: 101, after: 100 },
            { path: 'roster.1.level', before: 0, after: 1 },
        ]);
        const parsed = PmdSaveBlobSchema.parse(blob);
        assert.deepEqual(parsed.roster.map(entry => entry.level), [100, 1, 3]);
    });

    void it('clamps a dexNo to 0–1025', () => {
        const save = progressed();
        save.roster[0] = { ...save.roster[0], dexNo: 2000 };
        save.roster[1] = { ...save.roster[1], dexNo: -4 };
        const { blob, clamps } = clampImpossibleSave(save);
        assert.deepEqual(clamps, [
            { path: 'roster.0.dexNo', before: 2000, after: 1025 },
            { path: 'roster.1.dexNo', before: -4, after: 0 },
        ]);
        PmdSaveBlobSchema.parse(blob);
    });

    void it('keeps the first four moves and PP', () => {
        const save = progressed();
        save.roster[1] = { ...save.roster[1], moves: ['Thunder Shock', 'Quick Attack', 'Growl', 'Tail Whip', 'Thunder Wave', 'Agility'], pp: [1, 2, 3, 4, 5] };
        const { blob, clamps } = clampImpossibleSave(save);
        assert.deepEqual(clamps, [
            { path: 'roster.1.moves.length', before: 6, after: 4 },
            { path: 'roster.1.pp.length', before: 5, after: 4 },
        ]);
        const parsed = PmdSaveBlobSchema.parse(blob);
        assert.deepEqual(parsed.roster[1].moves, ['Thunder Shock', 'Quick Attack', 'Growl', 'Tail Whip']);
        assert.deepEqual(parsed.roster[1].pp, [1, 2, 3, 4]);
    });

    void it('keeps the first three move links, so an over-long moveset with links still syncs', () => {
        const save = progressed();
        save.roster[1] = { ...save.roster[1], moves: ['Thunder Shock', 'Quick Attack', 'Growl', 'Tail Whip', 'Agility'], moveLinks: [true, false, true, true] };
        assert.equal(PmdSaveBlobSchema.safeParse(save).success, false);
        const { blob, clamps } = clampImpossibleSave(save);
        assert.deepEqual(clamps, [
            { path: 'roster.1.moves.length', before: 5, after: 4 },
            { path: 'roster.1.moveLinks.length', before: 4, after: 3 },
        ]);
        assert.deepEqual(PmdSaveBlobSchema.parse(blob).roster[1].moveLinks, [true, false, true]);
    });

    void it('clamps negative money and bank to 0', () => {
        const save = progressed();
        save.profile = { ...save.profile, money: -50, bankMoney: -1 };
        const { blob, clamps } = clampImpossibleSave(save);
        assert.deepEqual(clamps, [
            { path: 'profile.money', before: -50, after: 0 },
            { path: 'profile.bankMoney', before: -1, after: 0 },
        ]);
        const parsed = PmdSaveBlobSchema.parse(blob);
        assert.equal(parsed.profile.money, 0);
        assert.equal(parsed.profile.bankMoney, 0);
    });

    void it('clamps a negative storage qty to 0, and drops a bag stack clamped to 0', () => {
        const save = progressed();
        save.bag = [{ itemId: 'apple_red', qty: -3 }, { itemId: 'oran_berry', qty: 2 }];
        save.storage = [{ itemId: 'apple_red', qty: -7, lockedQty: 4 }];
        const { blob, clamps } = clampImpossibleSave(save);
        assert.deepEqual(clamps, [
            { path: 'bag.0.qty', before: -3, after: 0 },
            { path: 'storage.0.qty', before: -7, after: 0 },
        ]);
        const parsed = PmdSaveBlobSchema.parse(blob);
        assert.deepEqual(parsed.bag, [{ itemId: 'oran_berry', qty: 2 }]);
        assert.deepEqual(parsed.storage, [{ itemId: 'apple_red', qty: 0, lockedQty: 4 }]);
    });

    void it('clamps highestUnlockedIndex to 1–105', () => {
        for (const [before, after] of [[400, 105], [0, 1], [-2, 1]]) {
            const save = progressed();
            save.progress = { ...save.progress, highestUnlockedIndex: before };
            const { blob, clamps } = clampImpossibleSave(save);
            assert.deepEqual(clamps, [{ path: 'progress.highestUnlockedIndex', before, after }]);
            assert.equal(PmdSaveBlobSchema.parse(blob).progress.highestUnlockedIndex, after);
        }
    });

    void it('clamps no stack to a stack size: core holds no stack cap', () => {
        const save = progressed();
        save.bag = [{ itemId: 'oran_berry', qty: 500 }];
        save.storage = [{ itemId: 'apple_red', qty: 5000 }];
        assert.deepEqual(clampImpossibleSave(save).clamps, []);
    });

    void it('every clamp is a SaveClamp, and the input is never changed', () => {
        const save = progressed();
        save.roster[0] = { ...save.roster[0], level: 250, dexNo: 9999, moves: ['a', 'b', 'c', 'd', 'e'] };
        save.profile = { ...save.profile, money: -1 };
        save.bag = [{ itemId: 'oran_berry', qty: -1 }];
        const before = JSON.stringify(save);
        const { clamps } = clampImpossibleSave(save);
        assert.equal(clamps.length, 5);
        for (const clamp of clamps) SaveClampSchema.parse(clamp);
        assert.equal(JSON.stringify(save), before);
    });

    void it('leaves malformed values for the schema to refuse, and never throws', () => {
        for (const raw of [null, undefined, 7, 'save', [], [1, 2]]) {
            assert.deepEqual(clampImpossibleSave(raw), { blob: raw, clamps: [] });
        }
        const odd = {
            profile: 'rich', progress: [], bag: [null, 3, { qty: 'many' }], storage: 'boxes',
            roster: [null, { level: '200', dexNo: Number.POSITIVE_INFINITY, moves: 'Tackle', pp: {} }],
        };
        const { blob, clamps } = clampImpossibleSave(odd);
        assert.deepEqual(clamps, []);
        assert.deepEqual(blob, odd);
    });
});

void describe('clampRosterEntry', () => {
    /** Every roster clamp at once, on two entries, beside one the clamp leaves alone. */
    function impossibleRoster(): PmdSaveBlob {
        const save = progressed();
        save.roster[0] = { ...save.roster[0], level: 250, dexNo: 9999, moves: ['a', 'b', 'c', 'd', 'e'], pp: [1, 2, 3, 4, 5, 6] };
        save.roster[2] = { ...save.roster[2], level: 0, dexNo: -1 };
        return save;
    }

    void it('is clampImpossibleSave\'s roster rule: entry by entry, the same entries and the same clamps', () => {
        for (const save of [progressed(), impossibleRoster()]) {
            const whole = clampImpossibleSave(save);
            const roster = (whole.blob as PmdSaveBlob).roster;
            const one = save.roster.map((entry, index) => clampRosterEntry(entry, `roster.${index}`));
            assert.deepEqual(one.map(result => result.entry), roster);
            assert.deepEqual(one.flatMap(result => result.clamps), whole.clamps.filter(clamp => clamp.path.startsWith('roster.')));
        }
    });

    void it('names each clamp by the field alone when no path is given', () => {
        const { entry, clamps } = clampRosterEntry(impossibleRoster().roster[0]);
        assert.deepEqual(clamps, [
            { path: 'dexNo', before: 9999, after: 1025 },
            { path: 'level', before: 250, after: 100 },
            { path: 'moves.length', before: 5, after: 4 },
            { path: 'pp.length', before: 6, after: 4 },
        ]);
        for (const clamp of clamps) SaveClampSchema.parse(clamp);
        assert.equal(PmdSaveBlobSchema.shape.roster.element.parse(entry).level, 100);
    });

    void it('never changes its input, and leaves what is not an object as it is', () => {
        const raw = impossibleRoster().roster[0];
        const before = JSON.stringify(raw);
        clampRosterEntry(raw, 'x');
        assert.equal(JSON.stringify(raw), before);
        for (const odd of [null, undefined, 7, 'mon', [1]]) assert.deepEqual(clampRosterEntry(odd), { entry: odd, clamps: [] });
    });
});

void describe('scanSave', () => {
    void it('a clean save: well-stamped, grown at play pace', () => {
        assert.deepEqual(scan(progressed()), { verdict: 'clean', reasons: [] });
    });

    void it('impossible-value: any clamp is high', () => {
        const save = progressed();
        save.roster[0] = { ...save.roster[0], level: 101 };
        const result = scan(save);
        // The clamped level is still not the one its EXP gives.
        assert.deepEqual(codes(result), ['impossible-value', 'level-xp-mismatch']);
        const reason = result.reasons[0];
        assert.equal(result.verdict, 'flagged');
        assert.equal(reason.severity, 'high');
        assert.deepEqual(reason.evidence, { count: 1, clamps: [{ path: 'roster.0.level', before: 101, after: 100 }] });
    });

    void it('impossible-value: counts the clamps the caller already applied', () => {
        const applied = [{ path: 'profile.money', before: -3, after: 0 }];
        const reason = only(scan(progressed(), { clamps: applied }), 'impossible-value');
        assert.deepEqual(reason.evidence, { count: 1, clamps: applied });
    });

    void it('impossible-value: lists at most clampEvidenceMax clamps, and counts all', () => {
        const save = progressed();
        save.roster = recruits(SAVE_SCAN_LIMITS.clampEvidenceMax + 5, { level: 150, recruitedAt: at(-600) });
        const reason = scan(save).reasons.find(r => r.code === 'impossible-value')!;
        assert.equal(reason.evidence['count'], SAVE_SCAN_LIMITS.clampEvidenceMax + 5);
        assert.equal((reason.evidence['clamps'] as unknown[]).length, SAVE_SCAN_LIMITS.clampEvidenceMax);
    });

    void it('stamp-unsigned: a save with no stamp is info, and clean', () => {
        const { verifiedBase: _stamp, ...save } = progressed();
        const result = scan(save);
        const reason = only(result, 'stamp-unsigned');
        assert.equal(reason.severity, 'info');
        assert.equal(result.verdict, 'clean');
        // The caller's own verdict is taken as given.
        only(scan(progressed(), { stampCheck: 'unsigned' }), 'stamp-unsigned');
    });

    void it('stamp-signature-mismatch: a malformed stamp, or one the keyring refuses, is high', () => {
        const malformed = { ...progressed(), verifiedBase: { v: 1, figures: 'lots' } };
        const reason = only(scan(malformed), 'stamp-signature-mismatch');
        assert.equal(reason.severity, 'high');
        assert.equal(scan(malformed).verdict, 'flagged');
        only(scan(progressed(), { stampCheck: 'signature-mismatch' }), 'stamp-signature-mismatch');
        // A genuine stamp, current or retired, is no reason.
        assert.deepEqual(scan(progressed(), { stampCheck: 'signed' }).reasons, []);
        assert.deepEqual(scan(progressed(), { stampCheck: 'signed-retired-key' }).reasons, []);
    });

    void it('a stamp whose signature does not hold is no base', () => {
        // The stamp claims an empty roster an hour ago; were it trusted, the roster grew too fast.
        const save = { ...progressed(60), roster: [...progressed(60).roster, ...recruits(200)] };
        save.verifiedBase = stampOf(baseBlob(), { figures: { ...saveBaseFigures(baseBlob()), rosterSize: 0 } });
        assert.ok(codes(scan(save)).includes('roster-gain'));
        assert.deepEqual(codes(scan(save, { stampCheck: 'signature-mismatch' })), ['stamp-signature-mismatch']);
    });

    void describe('figure gains since the verified base, scaled by the time between', () => {
        void it('money-gain, bank-gain: from checkSavePlausibility\'s rates', () => {
            const rich = progressed(60);
            rich.profile = { ...rich.profile, money: 300 + SAVE_PLAUSIBILITY_RATES.money.burst + SAVE_PLAUSIBILITY_RATES.money.perHour + 1, bankMoney: 0 };
            const money = only(scan(rich), 'money-gain');
            assert.equal(money.severity, 'warn');
            assert.equal(money.evidence['field'], 'profile.money');
            assert.equal(money.evidence['hours'], 1);

            const banked = progressed(60);
            banked.profile = { ...banked.profile, bankMoney: 10_000_000 };
            assert.equal(only(scan(banked), 'bank-gain').severity, 'warn');
        });

        void it('xp-gain: from checkSavePlausibility\'s rate', () => {
            const save = progressed(1);
            save.roster = save.roster.map(entry => (entry.id === 'wurmple' ? entry : { ...entry, level: 100, xp: pmdXpForLevel(100) }));
            const reason = only(scan(save), 'xp-gain');
            assert.equal(reason.severity, 'warn');
            assert.equal(reason.evidence['field'], 'roster');
        });

        void it('roster-gain', () => {
            const { burst, perHour } = SAVE_SCAN_LIMITS.rosterSize;
            const withRecruits = (count: number) => ({ ...progressed(60), roster: [...progressed(60).roster.slice(0, 2), ...recruits(count)] });
            assert.deepEqual(scan(withRecruits(burst + perHour)).reasons, []);
            const reason = only(scan(withRecruits(burst + perHour + 1)), 'roster-gain');
            assert.equal(reason.severity, 'warn');
            assert.deepEqual(reason.evidence, { figure: 'rosterSize', base: 2, file: 2 + burst + perHour + 1, limit: 2 + burst + perHour, hours: 1 });
        });

        void it('shiny-gain', () => {
            const { burst, perHour } = SAVE_SCAN_LIMITS.shinyCount;
            const withShinies = (count: number) => ({ ...progressed(60), roster: [...progressed(60).roster, ...recruits(count, { shiny: true })] });
            assert.deepEqual(scan(withShinies(burst + perHour)).reasons, []);
            const reason = only(scan(withShinies(burst + perHour + 1)), 'shiny-gain');
            assert.equal(reason.evidence['base'], 0);
            assert.equal(reason.evidence['limit'], burst + perHour);
        });

        void it('unlock-gain', () => {
            const { burst, perHour } = SAVE_SCAN_LIMITS.highestUnlockedIndex;
            const unlocked = (index: number, minutes = 60) => {
                const save = progressed(minutes);
                return { ...save, progress: { ...save.progress, highestUnlockedIndex: index } };
            };
            assert.deepEqual(scan(unlocked(1 + burst + perHour)).reasons, []);
            assert.equal(only(scan(unlocked(1 + burst + perHour + 1)), 'unlock-gain').severity, 'info');
            // Twice the time, twice the hourly allowance.
            assert.deepEqual(scan(unlocked(1 + burst + perHour + 1, 120)).reasons, []);
            // Stamped no later than the base: the burst alone.
            only(scan(unlocked(1 + burst + 1, 0)), 'unlock-gain');
        });

        void it('a rank-up that opens whole regions in a minute is info, and the save stays clean', () => {
            const save = progressed(1);
            save.profile = { ...save.profile, rankPoints: 5000 };
            save.progress = { ...save.progress, highestUnlockedIndex: 80 };
            const result = scan(save);
            const reason = only(result, 'unlock-gain');
            assert.equal(reason.severity, 'info');
            assert.equal(reason.evidence['file'], 80);
            assert.equal(result.verdict, 'clean');
        });

        void it('one top-stake casino win is no reason, on top of a full board; a second is', () => {
            // Blackjack at the 50,000 limit, split, both hands doubled and won: 200,000 in, 400,000 out.
            const win = 200_000;
            const fullBoard = SAVE_PLAUSIBILITY_RATES.money.burst - win;
            assert.ok(fullBoard > 0);
            const won = (gain: number) => {
                const save = progressed(0);
                return { ...save, profile: { ...save.profile, money: 300 + gain, bankMoney: 0 } };
            };
            assert.deepEqual(scan(won(win)).reasons, []);
            assert.deepEqual(scan(won(win + fullBoard)).reasons, []);
            assert.equal(only(scan(won(2 * win)), 'money-gain').severity, 'warn');
        });

        void describe('Poké the server knows it handed over', () => {
            const GIFT = 1_000_000;
            const holding = (money: number, bankMoney = 0) => {
                const save = progressed(0);
                return { ...save, profile: { ...save.profile, money, bankMoney } };
            };
            const moneyLimit = 300 + SAVE_PLAUSIBILITY_RATES.money.burst;
            const bankLimit = SAVE_PLAUSIBILITY_RATES.bank.burst;

            void it('a known gift is no gain; what grew beside it is still judged', () => {
                only(scan(holding(300 + GIFT)), 'money-gain');
                assert.deepEqual(scan(holding(300 + GIFT), { handedOverPoke: GIFT }).reasons, []);
                assert.deepEqual(scan(holding(moneyLimit + GIFT), { handedOverPoke: GIFT }).reasons, []);
                const over = only(scan(holding(moneyLimit + GIFT + 1), { handedOverPoke: GIFT }), 'money-gain');
                assert.equal(over.evidence['limit'], moneyLimit + GIFT);
                assert.equal(over.evidence['handedOverPoke'], GIFT);
            });

            void it('a gift put in the bank is no gain there either', () => {
                only(scan(holding(300, GIFT)), 'bank-gain');
                assert.deepEqual(scan(holding(300, bankLimit + GIFT), { handedOverPoke: GIFT }).reasons, []);
                only(scan(holding(300, bankLimit + GIFT + 1), { handedOverPoke: GIFT }), 'bank-gain');
            });

            void it('one gift does not excuse two gains', () => {
                const both = holding(moneyLimit + GIFT, bankLimit + GIFT);
                assert.deepEqual(codes(scan(both, { handedOverPoke: GIFT })), ['bank-gain']);
                const split = holding(moneyLimit + GIFT / 2, bankLimit + GIFT / 2);
                assert.deepEqual(scan(split, { handedOverPoke: GIFT }).reasons, []);
            });

            void it('no amount, or one that is not a positive number, changes nothing', () => {
                const rich = holding(300 + GIFT);
                const plain = scan(rich);
                for (const handedOverPoke of [undefined, 0, -GIFT, Number.NaN, Number.POSITIVE_INFINITY]) {
                    assert.deepEqual(scan(rich, { handedOverPoke }), plain);
                }
            });
        });

        void it('the reader\'s previous figures are the base, over the save\'s stamp', () => {
            const save = { ...progressed(60), roster: [...progressed(60).roster, ...recruits(5)] };
            const previous = { figures: { ...saveBaseFigures(baseBlob()), rosterSize: 2 }, savedAt: at(59) };
            // One minute of play cannot add five Pokémon past the burst… unless the burst covers it.
            assert.deepEqual(scan(save, { previous }).reasons, []);
            const tight = { figures: saveBaseFigures(baseBlob()), savedAt: at(60) };
            const many = { ...save, roster: [...save.roster, ...recruits(SAVE_SCAN_LIMITS.rosterSize.burst)] };
            only(scan(many, { previous: tight }), 'roster-gain');
            // With no base at all, no gains are judged.
            const { verifiedBase: _stamp, ...unstamped } = many;
            assert.deepEqual(codes(scan(unstamped)), ['stamp-unsigned']);
        });
    });

    void it('saved-in-future: only against the reader\'s clock', () => {
        const save = progressed(60 * 24 * 30);
        assert.deepEqual(scan(save).reasons, []);
        const reason = only(scan(save, { now: new Date(BASE_AT + 3_600_000) }), 'saved-in-future');
        assert.equal(reason.severity, 'warn');
        assert.equal(reason.evidence['savedAt'], save.savedAt);
        assert.deepEqual(scan(save, { now: new Date(BASE_AT + 60 * 24 * 31 * 60_000) }).reasons, []);
    });

    void describe('item-quantity-outlier', () => {
        const population = { percentile: 99, itemQuantity: { oran_berry: 40, apple_red: 10 } };

        void it('counts bag, storage (locked bin included) and held items', () => {
            const save = progressed();
            save.bag = [{ itemId: 'oran_berry', qty: 20 }, { itemId: 'oran_berry', qty: 15 }];
            save.storage = [{ itemId: 'oran_berry', qty: 3, lockedQty: 1 }, { itemId: 'apple_red', qty: 10 }];
            assert.deepEqual([...saveItemQuantities(save)], [['oran_berry', 40], ['apple_red', 10]]);
            assert.deepEqual(scan(save, { population }).reasons, []);
        });

        void it('one item over the percentile is warn', () => {
            const save = progressed();
            save.bag = [{ itemId: 'oran_berry', qty: 41 }, { itemId: 'apple_red', qty: 9 }];
            const reason = only(scan(save, { population }), 'item-quantity-outlier');
            assert.equal(reason.severity, 'warn');
            assert.deepEqual(reason.evidence, { itemId: 'oran_berry', quantity: 42, threshold: 40, percentile: 99 });
        });

        void it('an item the population does not name is not judged', () => {
            const save = progressed();
            save.bag = [{ itemId: 'max_elixir', qty: 999 }, { itemId: 'toString', qty: 999 }, { itemId: '__proto__', qty: 999 }];
            assert.deepEqual(scan(save, { population }).reasons, []);
        });
    });

    void describe('roster values', () => {
        const EVERY_BOOST = { atk: 999, def: 999, spAtk: 999, spDef: 999, speed: 999, maxHp: 999 };
        const boosted = (statBoosts: Entry['statBoosts']) => {
            const save = progressed();
            save.roster[2] = { ...save.roster[2], statBoosts };
            return save;
        };
        const thousand = (): PmdSaveBlob => ({
            ...progressed(),
            roster: recruits(1000, { level: 100, xp: pmdXpForLevel(100), statBoosts: EVERY_BOOST, recruitedAt: at(-600) }),
        });

        void it('1,000 Pokémon at 999 in every boost: one flagged reason, whatever the base', () => {
            const save = thousand();
            const held = { figures: saveBaseFigures(save), savedAt: at(0) };
            const clean = { figures: saveBaseFigures(baseBlob()), savedAt: at(0) };
            const unstamped = { ...save, verifiedBase: undefined };
            for (const result of [scan(save, { previous: held }), scan(save, { previous: clean }), scan(unstamped), scanSaveValues(save)]) {
                assert.equal(result.verdict, 'flagged');
                const reasons = result.reasons.filter(reason => reason.code === 'stat-boost-range');
                assert.equal(reasons.length, 1);
                const [{ severity, evidence }] = reasons;
                assert.equal(severity, 'warn');
                assert.equal(evidence['count'], 1000);
                assert.equal(evidence['values'], 6000);
                assert.deepEqual(evidence['worst'], {
                    index: 0, id: 'new-0', species: 'Wurmple', field: 'statBoosts.speed', value: 999, limit: 0,
                });
                assert.equal((evidence['first'] as unknown[]).length, SAVE_SCAN_LIMITS.valueEvidenceMax);
            }
            assert.deepEqual(codes(scan(save, { previous: held })), ['stat-boost-range']);
        });

        void it('stat-boost-range: a boost at its limit is no reason, for any species', () => {
            const { atk, def, spAtk, spDef, maxHp } = {
                atk: statBoostMax('atk'), def: statBoostMax('def'), spAtk: statBoostMax('spAtk'), spDef: statBoostMax('spDef'), maxHp: statBoostMax('maxHp'),
            };
            assert.deepEqual(scan(boosted({ atk, def, spAtk, spDef, maxHp, speed: 0 })), { verdict: 'clean', reasons: [] });
        });

        void it('stat-boost-range: only over the limit is info, and the save stays clean', () => {
            const result = scan(boosted({ atk: 700, maxHp: 5000 }));
            const reason = only(result, 'stat-boost-range');
            assert.equal(result.verdict, 'clean');
            assert.equal(reason.severity, 'info');
            assert.equal(reason.evidence['count'], 1);
            assert.equal(reason.evidence['values'], 2);
            assert.equal((reason.evidence['worst'] as { field: string }).field, 'statBoosts.maxHp');
        });

        void it('stat-boost-range: any Speed boost, or a boost below 0, is warn', () => {
            for (const boosts of [{ speed: 1 }, { speed: -1 }, { def: -1 }, { atk: 700, speed: 1 }]) {
                const result = scan(boosted(boosts));
                assert.equal(only(result, 'stat-boost-range').severity, 'warn');
                assert.equal(result.verdict, 'flagged');
            }
        });

        void it('iq-range: over 999 is warn, 999 is no reason', () => {
            const save = progressed();
            save.roster[0] = { ...save.roster[0], iq: 999 };
            assert.deepEqual(codes(scan(save)), []);
            save.roster[0] = { ...save.roster[0], iq: 1200 };
            save.roster[1] = { ...save.roster[1], iq: 5000 };
            const reason = only(scan(save), 'iq-range');
            assert.equal(reason.severity, 'warn');
            assert.equal(reason.evidence['count'], 2);
            assert.deepEqual(reason.evidence['worst'], { index: 1, id: 'partner', species: 'Pikachu', field: 'iq', value: 5000, limit: 999 });
            assert.deepEqual((reason.evidence['first'] as { id: string }[]).map(({ id }) => id), ['hero', 'partner']);
        });

        void it('level-xp-mismatch: info, and a recruit with no EXP is no reason', () => {
            const save = progressed();
            save.roster[2] = { ...save.roster[2], level: 40, xp: 0 };
            assert.deepEqual(codes(scan(save)), []);
            save.roster[2] = { ...save.roster[2], level: 40, xp: 1000 };
            const result = scan(save);
            const reason = only(result, 'level-xp-mismatch');
            assert.equal(result.verdict, 'clean');
            assert.equal(reason.severity, 'info');
            assert.deepEqual(reason.evidence['worst'], { index: 2, id: 'wurmple', species: 'Wurmple', field: 'level', value: 40, limit: 10 });
        });

        void it('scanSaveValues: the value rules alone, with no stamp, gain or clamp reason', () => {
            const save = { ...progressed(), verifiedBase: undefined };
            assert.deepEqual(scanSaveValues(save), { verdict: 'clean', reasons: [] });
            save.profile = { ...save.profile, money: 900_000_000 };
            save.roster[0] = { ...save.roster[0], iq: 1000, statBoosts: { atk: 700 }, level: 50 };
            assert.deepEqual(codes(scanSaveValues(save)), ['stat-boost-range', 'iq-range', 'level-xp-mismatch']);
            for (const garbage of [null, 'save', { roster: 'many' }, { roster: [null, { statBoosts: 5, iq: 'x', level: 'x', xp: 9 }] }]) {
                assert.deepEqual(scanSaveValues(garbage), { verdict: 'clean', reasons: [] });
            }
        });
    });

    void it('a malformed save never throws, and a malformed field counts as nothing', () => {
        const garbage: unknown[] = [
            null, undefined, 0, 'save', [], { roster: 'many' },
            { profile: 5, roster: [null, 3, { level: 'x' }], bag: { oran_berry: 9 }, storage: [null], progress: 'far', verifiedBase: null },
            { ...progressed(), roster: [{ shiny: 'yes', level: 200 }], savedAt: 42 },
        ];
        const context: SaveScanContext = {
            now: new Date(BASE_AT),
            population: { percentile: 99, itemQuantity: { oran_berry: 1 } },
            previous: { figures: saveBaseFigures(baseBlob()), savedAt: at(0) },
        };
        for (const save of garbage) {
            assert.doesNotThrow(() => scan(save));
            assert.doesNotThrow(() => scan(save, context));
        }
        // Nothing to read is no stamp, and nothing else.
        assert.deepEqual(scan(null), { verdict: 'clean', reasons: [{ code: 'stamp-unsigned', severity: 'info', summary: 'The save carries no verified-base stamp', evidence: { stampCheck: 'unsigned' } }] });
        // A malformed roster entry's level is clamped as a number, and its shiny is no shiny.
        const odd = scan(garbage[7], { stampCheck: 'signed' });
        assert.deepEqual(codes(odd), ['impossible-value']);
    });

    void it('the thresholds: money, bank and EXP are the plausibility rates', () => {
        assert.equal(SAVE_SCAN_LIMITS.money, SAVE_PLAUSIBILITY_RATES.money);
        assert.equal(SAVE_SCAN_LIMITS.bank, SAVE_PLAUSIBILITY_RATES.bank);
        assert.equal(SAVE_SCAN_LIMITS.totalXp, SAVE_PLAUSIBILITY_RATES.xp);
    });

    after(() => {
        assert.deepEqual([...SAVE_SCAN_REASON_CODES].filter(code => !covered.has(code)), []);
    });
});
