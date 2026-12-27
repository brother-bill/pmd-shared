import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import {
    EVOLUTION_EDGES,
    GIFT_CATALOG,
    LEDGER_KINDS,
    LedgerRowSchema,
    MINECRAFT_TRAVEL_ERRORS,
    SPECIES_CATALOG,
    TRANSFER_ERRORS,
    TRAVEL_RULES,
    arrive,
    depart,
    departFromPmd,
    giftLearnset,
    giftSpecWarnings,
    isTravelLegendary,
    minecraftTravelLevel,
    newTravelRecord,
    pmdRoutes,
    pokeConservationHolds,
    toShowdownId,
    travelLearnableMoves,
    travelMoves,
    type PmdTravelState,
    type TravelRecord,
    type TravelResult,
} from '../src';
import { BROBOT_ID, REGISTER_ID, brobotRow, minecraftState, pmdState, summary } from './travel.fixtures';

const options = {
    registerId: REGISTER_ID,
    minecraftLevelCap: TRAVEL_RULES.minecraftLevelMax,
};

function value<T>(result: TravelResult<T>): T {
    if (!result.ok) assert.fail(`refused: ${JSON.stringify(result.refusal)}`);
    return result.value;
}

/** `state` with `mirror`'s fields changed. */
function pmdWith(mirror: Partial<PmdTravelState['mirror']>, state = pmdState()): PmdTravelState {
    return { ...state, mirror: { ...state.mirror, ...mirror } };
}

void describe('travel rules: the numbers', () => {
    void it('are doc 100 §8', () => {
        assert.deepEqual(TRAVEL_RULES, {
            minecraftLevelMax: 50,
            sendsPerDay: 10,
            minecraftLegendariesPerDay: 1,
        });
    });
});

void describe('travel rules: the moves that travel', () => {
    void it('are those the species can learn, as ids, in order', () => {
        assert.deepEqual(
            travelMoves('Pikachu', ['Thunderbolt', 'Spore', 'quickattack', 'No Such Move']),
            ['thunderbolt', 'quickattack'],
        );
        assert.deepEqual(travelMoves('pikachu', ['Volt Tackle']), ['volttackle'], 'an Egg move');
    });

    void it('an evolved Pokémon keeps what it learned before it evolved', () => {
        // Dragon Rage is Charmander's, on an older list; Fake Out is a Pichu Egg move.
        assert.deepEqual(travelMoves('Charizard', ['Dragon Rage']), ['dragonrage']);
        assert.deepEqual(travelMoves('Raichu-Alola', ['Fake Out', 'Spore']), ['fakeout']);
    });

    void it('nothing is lost along any evolution PMD allows', () => {
        for (const [species, { from }] of Object.entries(EVOLUTION_EDGES)) {
            const evolved = travelLearnableMoves(species);
            for (const earlier of from) {
                const lost = [...travelLearnableMoves(earlier)].filter(move => !evolved.has(move));
                assert.deepEqual(lost, [], `${earlier} → ${species}`);
            }
        }
    });

    void it('a Lycanroc keeps the moves of the form it was', () => {
        const forms = ['Lycanroc', 'Lycanroc-Dusk', 'Lycanroc-Midnight'].map(form =>
            [...travelLearnableMoves(form)].sort(),
        );
        assert.deepEqual(forms[0], forms[1]);
        assert.deepEqual(forms[0], forms[2]);
    });

    void it('is the learnset giftSpecWarnings reads, plus what PMD teaches besides', () => {
        const extra = new Map<string, string[]>();
        for (const [species, { dexNo }] of Object.entries(GIFT_CATALOG.species)) {
            const learnable = travelLearnableMoves(species);
            const learnset = giftLearnset(species)!;
            const moves = [...new Set(Object.values(learnset).flat() as string[])].concat('Tackle');
            const warned = new Set(
                giftSpecWarnings({ species, dexNo, gender: null, moves, heldItem: null }).map(w => w.move),
            );
            for (const move of moves) {
                const travels = learnable.has(toShowdownId(move));
                if (!warned.has(move)) assert.ok(travels, `${species}: ${move}`);
                else if (travels) extra.set(move, [...(extra.get(move) ?? []), species]);
            }
        }
        // PMD's TMs that the table files, for some species, under its event
        // moves; and the Tackle a species with no move yet joins with.
        assert.deepEqual([...extra.keys()].sort(), [
            'Air Slash', 'Attract', 'Aura Sphere', 'Blast Burn', 'Blizzard', 'Calm Mind',
            'Captivate', 'Charm', 'Curse', 'Dig', 'Disarming Voice', 'Draco Meteor',
            'Draining Kiss', 'Dream Eater', 'Electric Terrain', 'Endeavor', 'False Swipe',
            'Feather Dance', 'Flamethrower', 'Fly', 'Foul Play', 'Frenzy Plant', 'Hydro Cannon',
            'Hydro Pump', 'Iron Tail', 'Leaf Storm', 'Mega Punch', 'Night Shade', 'Outrage',
            'Overheat', 'Pain Split', 'Phantom Force', 'Reflect', 'Rock Slide', 'Solar Beam',
            'Strength', 'Swords Dance', 'Tackle', 'Take Down',
        ]);
        assert.deepEqual(extra.get('Tackle'), [
            'Bounsweet', 'Ditto', 'Grumpig', 'Smeargle', 'Spoink', 'Steenee', 'Tsareena', 'Wailmer', 'Wailord',
        ]);
        // An event move PMD has no TM for stays.
        assert.deepEqual(travelMoves('Pikachu', ['Sing', 'Thunderbolt']), ['thunderbolt']);
    });

    void it('a species with no row in that table reads the full one, or its base species', () => {
        for (const species of ['Tranquill', 'Zebstrika', 'Vivillon-Ocean', 'Gastrodon-East']) {
            assert.equal(giftLearnset(species), undefined, species);
        }
        assert.deepEqual(travelMoves('Tranquill', ['Air Slash', 'Spore']), ['airslash']);
        assert.deepEqual(travelMoves('Zebstrika', ['Wild Charge', 'Spore']), ['wildcharge']);
        assert.deepEqual(
            [...travelLearnableMoves('Vivillon-Ocean')].sort(),
            [...travelLearnableMoves('Vivillon')].sort(),
        );
        for (const { name } of SPECIES_CATALOG) {
            assert.ok(travelLearnableMoves(name).size > 0, name);
        }
        assert.deepEqual(travelMoves('Not A Species', ['Tackle']), []);
        assert.deepEqual(travelMoves('__proto__', ['Tackle']), []);
    });

    void it('an empty move list stays empty', () => {
        assert.deepEqual(travelMoves('Pikachu', []), []);
        assert.deepEqual(travelMoves('Pikachu', [], ['spore']), []);
    });

    void it('a move another game gave it travels too', () => {
        assert.deepEqual(travelMoves('Pikachu', ['spore', 'surf'], ['Spore']), ['spore', 'surf']);
    });
});

void describe('travel rules: the level that travels', () => {
    void it('to Minecraft: 50 at most on a first visit, never below where it left', () => {
        assert.equal(minecraftTravelLevel(30, null), 30);
        assert.equal(minecraftTravelLevel(100, null), 50);
        assert.equal(minecraftTravelLevel(90, 90), 90);
        assert.equal(minecraftTravelLevel(100, 62), 62);
        assert.equal(minecraftTravelLevel(100, 20), 50);
        assert.equal(minecraftTravelLevel(35, 20), 35);
        assert.equal(minecraftTravelLevel(80, null, 100), 80);
    });
});

void describe('travel rules in the travel model', () => {
    const moves = ['Thunderbolt', 'Spore'];
    const sent = (state: PmdTravelState, record: TravelRecord | null = null): TravelRecord =>
        value(departFromPmd(record, REGISTER_ID, state));

    void it('a first visit to Minecraft: level 50, the moves that travel; PMD keeps its own', () => {
        const state = pmdWith({ level: 80, xp: 80 ** 3, moves });
        let record = sent(state);
        const there = value(arrive('minecraft', record, options));
        assert.equal(there.base, null);
        assert.equal(there.apply.level, 50);
        assert.deepEqual(there.apply.moves, ['thunderbolt']);

        record = value(
            depart('minecraft', record, minecraftState(summary({ level: 51, moves: ['thunderbolt'] }))),
        );
        assert.deepEqual(value(arrive('pmd', record, options)).mirror, state.mirror);
    });

    void it('a first visit with no move that travels leaves the choice to Minecraft', () => {
        const there = value(arrive('minecraft', sent(pmdWith({ moves: ['Spore'] })), options));
        assert.deepEqual(there.apply.moves, []);
    });

    void it('a return visit: never lower than it left, whatever the cap', () => {
        let record = value(newTravelRecord('minecraft', 'c', minecraftState(summary({ level: 90 }))));
        const home = value(arrive('pmd', record, options));
        record = sent(home, record);
        assert.equal(value(arrive('minecraft', record, options)).apply.level, 90);
        // The default cap does not lower one either.
        let high = value(newTravelRecord('minecraft', 'c', minecraftState(summary({ level: 140 }))));
        high = sent(value(arrive('pmd', high, options)), high);
        assert.equal(value(arrive('minecraft', high, { registerId: REGISTER_ID })).apply.level, 140);
    });

    void it('a return visit: a move Minecraft gave it goes back beside a new one', () => {
        let record = value(
            newTravelRecord('minecraft', 'c', minecraftState(summary({ moves: ['spore', 'growl'] }))),
        );
        const home = value(arrive('pmd', record, options));
        const unchanged = value(arrive('minecraft', sent(home, record), options));
        assert.equal('moves' in unchanged.apply, false);

        record = sent(pmdWith({ moves: ['Spore', 'Thunderbolt'] }, home), record);
        assert.deepEqual(value(arrive('minecraft', record, options)).apply.moves, ['spore', 'thunderbolt']);
    });

    void it('a return visit with no move that travels: each game keeps its own', () => {
        const there = minecraftState(summary({ moves: ['growl'] }));
        let record = value(newTravelRecord('minecraft', 'c', there));
        const home = pmdWith({ moves: ['Spore'] }, value(arrive('pmd', record, options)));
        record = sent(home, record);
        const back = value(arrive('minecraft', record, options));
        assert.equal('moves' in back.apply, false);
        record = value(depart('minecraft', record, there));
        assert.deepEqual(value(arrive('pmd', record, options)).mirror.moves, ['Spore']);
    });

    void it('home to brobot: its PMD level whole, and only moves that travel are sent', () => {
        const row = brobotRow({ level: 20 });
        const brought = value(newTravelRecord('brobot', BROBOT_ID, row));
        const home = value(arrive('pmd', brought, options));
        const record = sent(pmdWith({ level: 100, moves }, home), brought);
        const back = value(arrive('brobot', record, options));
        assert.deepEqual(back, { level: 100, moves: ['thunderbolt'] });

        const none = sent(pmdWith({ moves: ['Spore'] }, home), brought);
        assert.deepEqual(value(arrive('brobot', none, options)), { level: 20 });
    });
});

void describe('travel rules: the refusals and the ledger kind', () => {
    void it('each game has its own key for the daily send limit, and its route says so', () => {
        assert.equal(TRANSFER_ERRORS.dailySendLimit, 'transfer_daily_send_limit');
        assert.equal(MINECRAFT_TRAVEL_ERRORS.dailySendLimit, 'minecraft_travel_daily_send_limit');
        const saying = (code: string): string[] =>
            pmdRoutes
                .filter(route => route.description?.includes(`\`${code}\``))
                .filter(route => JSON.stringify(route.responses).includes(`\`${code}\``))
                .map(route => route.operationId);
        assert.deepEqual(saying(TRANSFER_ERRORS.dailySendLimit), ['pmdSendBackToBrobot']);
        assert.deepEqual(saying(MINECRAFT_TRAVEL_ERRORS.dailySendLimit), ['pmdSendToMinecraft']);
        assert.equal(MINECRAFT_TRAVEL_ERRORS.dailyLegendaryLimit, 'minecraft_travel_daily_legendary_limit');
        assert.deepEqual(saying(MINECRAFT_TRAVEL_ERRORS.dailyLegendaryLimit), ['pmdSendToMinecraft']);
    });

    void it('one legendary a day to Minecraft, counted as the game counts them (owner, 2026-12-24)', () => {
        assert.equal(TRAVEL_RULES.minecraftLegendariesPerDay, 1);
        for (const species of ['Mewtwo', 'mewtwo', 'Mew', 'Articuno-Galar', 'Deoxys-Attack', 'Cosmog', 'Tapu Koko', 'Meltan']) {
            assert.equal(isTravelLegendary(species), true, species);
        }
        for (const species of ['Bidoof', 'Dragonite', 'Nihilego', 'Great Tusk', 'Raichu-Alola', 'Not A Pokemon', 'constructor', '']) {
            assert.equal(isTravelLegendary(species), false, species);
        }
    });

    void it('a correction is a ledger row of its own, and the Poké it takes back is accounted for', () => {
        assert.equal(LEDGER_KINDS.at(-1), 'correction');
        const row = {
            id: 1, kind: 'correction', listingId: null, parcelId: null, itemId: null, pokemonId: null,
            qty: null, poke: -500, balanceAfter: 100, createdAt: '2026-12-22T00:00:00.000Z',
            provenance: {
                mint: {
                    source: 'event', sourceId: 'correction', dayKey: '2026-12-22', mintedFor: 1,
                    at: '2026-12-22T00:00:00.000Z',
                },
                chain: [],
            },
        };
        assert.equal(LedgerRowSchema.safeParse(row).success, true);
        const totals = {
            wallets: 100, feesDestroyed: 0, importTakings: 0, escrowedInParcels: 0, withdrawn: 0, minted: 600,
        };
        assert.equal(pokeConservationHolds(totals), false);
        assert.equal(pokeConservationHolds({ ...totals, corrected: 500 }), true);
    });
});
