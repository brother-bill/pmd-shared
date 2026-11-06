import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import {
    STAT_KEYS,
    TRAVEL_CONFIG,
    TravelRecordSchema,
    arrive,
    depart,
    newTravelRecord,
    seededMinecraftIvs,
    upgradeTravelRecord,
    type MinecraftArrival,
    type TravelRecord,
    type TravelResult,
} from '../src';
import {
    BROBOT_ID,
    COBBLEMON_JSON,
    COBBLEMON_UUID,
    REGISTER_ID,
    brobotRow,
    minecraftState,
    pmdState,
    summary,
} from './travel.fixtures';

const options = { registerId: REGISTER_ID, minecraftLevelCap: 100 };

function value<T>(result: TravelResult<T>): T {
    if (!result.ok) assert.fail(`refused: ${JSON.stringify(result.refusal)}`);
    return result.value;
}

/** A Pokémon minted in PMD that has been to Minecraft once and come back. */
function visitedMinecraft(): TravelRecord {
    let record = value(newTravelRecord('pmd', REGISTER_ID, pmdState()));
    const there = value(arrive('minecraft', record, options));
    assert.equal(there.base, null);
    record = value(depart('minecraft', record, minecraftState(summary({ level: 30 }))));
    return record;
}

void describe('travel rules', () => {
    void it('level: the core keeps the highest ever seen, and each game gets min(core, its cap)', () => {
        let record = value(newTravelRecord('brobot', BROBOT_ID, brobotRow({ level: 150 })));
        const inPmd = value(arrive('pmd', record, options));
        assert.equal(inPmd.mirror.level, 100);
        assert.equal(inPmd.mirror.xp, 100 ** 3);
        record = value(depart('pmd', record, inPmd));
        assert.equal(record.core.level, 150, 'PMD at 100 does not lower 150');

        const capped = value(
            arrive('minecraft', record, { registerId: REGISTER_ID, minecraftLevelCap: 120 }),
        );
        assert.equal(capped.apply.level, 120);
        const uncapped = value(arrive('minecraft', record, { registerId: REGISTER_ID }));
        assert.equal(uncapped.apply.level, TRAVEL_CONFIG.minecraftDefaultLevelCap);
        assert.equal(value(arrive('brobot', record, options)).level, 150, 'brobot is uncapped');

        // A lower level in any game never lowers the core.
        record = value(depart('brobot', record, brobotRow({ level: 5 })));
        assert.equal(record.core.level, 150);
    });

    void it('level: XP already earned past the floor is kept, and raised to a new floor', () => {
        let record = value(newTravelRecord('pmd', REGISTER_ID, pmdState()));
        record = value(depart('minecraft', record, minecraftState(summary({ level: 30 }))));
        const back = value(arrive('pmd', record, options));
        assert.equal(back.mirror.xp, 27_000, 'same level: same XP');
        record = value(depart('minecraft', record, minecraftState(summary({ level: 50 }))));
        assert.equal(value(arrive('pmd', record, options)).mirror.xp, 50 ** 3);
    });

    void it('species: only a forward evolution or forme change, else a typed refusal', () => {
        const record = value(newTravelRecord('pmd', REGISTER_ID, pmdState()));
        const leave = (species: string, dexNo: number) =>
            depart('pmd', record, pmdState({ species, dexNo }));

        const raichu = value(leave('Raichu', 26));
        assert.equal(raichu.core.species, 'Raichu');
        assert.equal(raichu.core.dexNo, 26);
        assert.equal(value(leave('Raichu-Alola', 26)).core.species, 'Raichu-Alola');

        for (const [species, dexNo] of [
            ['Pichu', 172],
            ['Jolteon', 135],
            ['Raichu-Mega-X', 26],
        ] as const) {
            const refused = leave(species, dexNo);
            assert.equal(refused.ok, false, species);
            assert.equal(refused.refusal.code, 'not-forward-evolution');
            assert.equal(refused.refusal.game, 'pmd');
        }

        // A forme change within one species is allowed both ways.
        let rotom = value(
            newTravelRecord('pmd', REGISTER_ID, pmdState({ species: 'Rotom', dexNo: 479 })),
        );
        rotom = value(depart('pmd', rotom, pmdState({ species: 'Rotom-Wash', dexNo: 479 })));
        assert.equal(rotom.core.species, 'Rotom-Wash');
        rotom = value(depart('pmd', rotom, pmdState({ species: 'Rotom', dexNo: 479 })));
        assert.equal(rotom.core.species, 'Rotom');

        // Minecraft speaks Cobblemon forms table keys; one the table lacks is
        // refused, the bare catalogue spelling of a base form included.
        for (const showdownId of ['fakemon', 'pikachu']) {
            const unknown = depart('minecraft', record, minecraftState(summary({ showdownId })));
            assert.equal(unknown.ok ? null : unknown.refusal.code, 'unknown-species', showdownId);
        }
        const evolved = value(
            depart(
                'minecraft',
                record,
                minecraftState(summary({ showdownId: 'raichualola', dexNo: 26 })),
            ),
        );
        assert.equal(evolved.core.species, 'Raichu-Alola');
    });

    void it('species: a Shellos-East that evolved in Minecraft deposits as Gastrodon-East, never plain Gastrodon', () => {
        const shellos = value(
            newTravelRecord('pmd', REGISTER_ID, pmdState({ species: 'Shellos-East', dexNo: 422 })),
        );
        const there = value(arrive('minecraft', shellos, options));
        assert.equal(there.apply.showdownId, 'shelloseast');
        const deposit = (showdownId: string) =>
            depart(
                'minecraft',
                shellos,
                minecraftState(summary({ showdownId, dexNo: 423, aspects: ['east-sea'] })),
            );

        const gastrodon = value(deposit('gastrodoneast'));
        assert.equal(gastrodon.core.species, 'Gastrodon-East');
        assert.equal(gastrodon.core.dexNo, 423);
        assert.equal(value(arrive('pmd', gastrodon, options)).species, 'Gastrodon-East');

        // The East Sea forme carries over: brobot refuses a plain Gastrodon too.
        const plain = deposit('gastrodonnormal');
        assert.equal(plain.ok ? null : plain.refusal.code, 'not-forward-evolution');
    });

    void it('shiny and gender are immutable: the core always wins', () => {
        const record = visitedMinecraft();
        const next = value(
            depart('minecraft', record, minecraftState(summary({ shiny: true, gender: 'M' }))),
        );
        assert.equal(next.core.shiny, false);
        assert.equal(next.core.gender, 'F');
        assert.deepEqual(value(arrive('pmd', next, options)).gender, 'F');
    });

    void it('moves: a game gets its own back unless they changed elsewhere, and only a change made there travels', () => {
        // PMD had its own moveset; brobot's is different. Nothing changed: each keeps its own.
        let record = upgradeTravelRecord(
            {
                route: 'pmd/transfer/brobot/bring',
                twitchId: '1',
                brobot: brobotRow(),
                mintedAt: 'x',
            },
            pmdState({ mirror: { ...pmdState().mirror, moves: ['thundershock', 'growl'] } }),
        )!;
        const inPmd = value(arrive('pmd', record, options));
        assert.deepEqual(inPmd.mirror.moves, ['thundershock', 'growl'], 'its own back');
        record = value(depart('pmd', record, inPmd));
        assert.deepEqual(record.core.moves, [
            'thunderbolt',
            'quickattack',
            'irontail',
            'voltswitch',
        ]);
        assert.equal(
            value(arrive('brobot', record, options)).moves,
            undefined,
            'brobot keeps its own',
        );

        // The player changes PMD's: that change travels to brobot.
        const relearned = {
            ...inPmd,
            mirror: { ...inPmd.mirror, moves: ['Thunder Punch', 'growl'] },
        };
        record = value(depart('pmd', record, relearned));
        assert.deepEqual(record.core.moves, ['thunderpunch', 'growl']);
        assert.deepEqual(value(arrive('brobot', record, options)).moves, ['thunderpunch', 'growl']);

        // Spelling is not a change: `Thunder Punch` and `thunderpunch` are one move.
        const respelled = {
            ...relearned,
            mirror: { ...relearned.mirror, moves: ['thunderpunch', 'Growl'] },
        };
        assert.deepEqual(value(depart('pmd', record, respelled)).core.moves, [
            'thunderpunch',
            'growl',
        ]);
    });

    void it('nickname, nature, IVs, EVs, friendship: change-only, null known as "none" only for the nickname', () => {
        let record = visitedMinecraft();
        assert.equal(record.core.nature, 'adamant', 'learned: the core did not know it');
        assert.equal(record.core.friendship, 70);
        record = value(depart('minecraft', record, minecraftState(summary({ nickname: 'Volt' }))));
        assert.equal(record.core.nickname, 'Volt');
        // Back in PMD and out again: PMD does not model it and does not drop it.
        record = value(depart('pmd', record, value(arrive('pmd', record, options))));
        assert.equal(record.core.nickname, 'Volt');
        // Cleared in Minecraft: cleared everywhere.
        const back = value(arrive('minecraft', record, options));
        assert.deepEqual(back.apply, { level: 40 });
        record = value(depart('minecraft', record, minecraftState(summary({ nickname: null }))));
        assert.equal(record.core.nickname, null);
        // A brobot row with no nature does not erase the core's.
        let fromBrobot = value(newTravelRecord('brobot', BROBOT_ID, brobotRow()));
        fromBrobot = value(depart('brobot', fromBrobot, brobotRow({ nature: '', ability: '' })));
        assert.equal(fromBrobot.core.nature, 'timid');
        assert.equal(fromBrobot.core.ability, 'static');
    });

    void it('Minecraft: a returning Pokémon restores its leg and applies only what changed', () => {
        let record = visitedMinecraft();
        const unchanged = value(arrive('minecraft', record, options));
        assert.deepEqual(unchanged, { base: COBBLEMON_JSON, apply: { level: 30 } });

        const inPmd = value(arrive('pmd', record, options));
        record = value(
            depart('pmd', record, {
                ...inPmd,
                species: 'Raichu',
                dexNo: 26,
                mirror: { ...inPmd.mirror, level: 45, moves: ['thunder', 'growl'] },
            }),
        );
        const changed = value(arrive('minecraft', record, options));
        assert.deepEqual(changed, {
            base: COBBLEMON_JSON,
            apply: { level: 45, showdownId: 'raichunormal', moves: ['thunder', 'growl'] },
        });
    });

    void it('Minecraft first visit: IVs seeded from the register id, EVs zero, a Poké Ball, nature and ability only when known', () => {
        const record = value(newTravelRecord('pmd', REGISTER_ID, pmdState()));
        const first = value(arrive('minecraft', record, options)) as Extract<
            MinecraftArrival,
            { base: null }
        >;
        assert.equal(first.base, null);
        assert.deepEqual(first.apply, {
            showdownId: 'pikachunormal',
            level: 30,
            shiny: false,
            gender: 'F',
            moves: ['thundershock', 'quickattack'],
            ivs: seededMinecraftIvs(REGISTER_ID),
            evs: { hp: 0, atk: 0, def: 0, spa: 0, spd: 0, spe: 0 },
            ball: 'cobblemon:poke_ball',
        });
        // Stable across calls, in range, and different per register id.
        assert.deepEqual(seededMinecraftIvs(REGISTER_ID), seededMinecraftIvs(REGISTER_ID));
        for (const key of STAT_KEYS) {
            const iv = seededMinecraftIvs(REGISTER_ID)[key];
            assert.ok(Number.isInteger(iv) && iv >= 0 && iv <= 31);
        }
        assert.notDeepEqual(seededMinecraftIvs(REGISTER_ID), seededMinecraftIvs(BROBOT_ID));

        const fromBrobot = value(newTravelRecord('brobot', BROBOT_ID, brobotRow()));
        const known = value(arrive('minecraft', fromBrobot, options)) as Extract<
            MinecraftArrival,
            { base: null }
        >;
        assert.equal(known.apply.nature, 'timid');
        assert.equal(known.apply.ability, 'static');
    });

    void it('brobot only takes back its own; depart and arrive never mutate their input', () => {
        const record = value(newTravelRecord('pmd', REGISTER_ID, pmdState()));
        const refused = arrive('brobot', record, options);
        assert.equal(refused.ok ? null : refused.refusal.code, 'no-brobot-row');

        const frozen = JSON.parse(JSON.stringify(record)) as TravelRecord;
        value(depart('minecraft', record, minecraftState(summary({ level: 60 }))));
        value(arrive('minecraft', record, options));
        value(arrive('pmd', record, options));
        assert.deepEqual(record, frozen);
    });

    void it('v1 provenance upgrades without a migration; v2 reads back; anything else is not a traveller', () => {
        const brobot = brobotRow({ level: 42 });
        const v1 = {
            route: 'pmd/transfer/brobot/bring',
            twitchId: '123456',
            brobot,
            mintedAt: '2026-10-01T00:00:00.000Z',
            market: { mint: { mintedFor: 1 }, chain: [] },
        };
        const upgraded = upgradeTravelRecord(v1)!;
        assert.equal(upgraded.version, 2);
        assert.deepEqual(upgraded.origin, { game: 'brobot', key: BROBOT_ID });
        assert.equal(upgraded.core.species, 'Pikachu');
        assert.equal(upgraded.core.level, 42);
        assert.deepEqual(upgraded.legs.brobot?.native, brobot);
        assert.equal(upgraded.legs.pmd, undefined);
        assert.ok(TravelRecordSchema.safeParse(upgraded).success);

        // Upgrading while away in brobot keeps what PMD had.
        const away = upgradeTravelRecord(
            v1,
            pmdState({ mirror: { ...pmdState().mirror, level: 60 } }),
        )!;
        assert.equal(away.core.level, 60);
        const back = value(arrive('pmd', away, options));
        assert.deepEqual(back.mirror.moves, ['thundershock', 'quickattack']);
        assert.equal(back.mirror.heldItem, 'oran_berry');
        assert.equal(back.mirror.iq, 12);

        // Stored v2 under the travel key, or as the whole value, reads back as is.
        const stored = { ...v1, [TRAVEL_CONFIG.provenanceKey]: away };
        assert.deepEqual(upgradeTravelRecord(stored), away);
        assert.deepEqual(upgradeTravelRecord(JSON.parse(JSON.stringify(away))), away);
        assert.throws(() => upgradeTravelRecord({ ...v1, travel: { version: 3 } }));

        for (const other of [null, 'x', [], { route: 'pmd/registry/starter', nature: 'Hardy' }]) {
            assert.equal(upgradeTravelRecord(other), null);
        }
    });

    void it('a Pokémon first seen in Minecraft starts its record there', () => {
        const record = value(
            newTravelRecord(
                'minecraft',
                COBBLEMON_UUID,
                minecraftState(summary({ nickname: 'Pip' })),
            ),
        );
        assert.deepEqual(record.origin, { game: 'minecraft', key: COBBLEMON_UUID });
        assert.equal(record.core.nickname, 'Pip');
        assert.equal(record.core.gender, 'M');
        const inPmd = value(arrive('pmd', record, options));
        assert.deepEqual(inPmd, {
            species: 'Pikachu',
            dexNo: 25,
            shiny: false,
            gender: 'M',
            mirror: {
                level: 40,
                xp: 40 ** 3,
                moves: ['thundershock', 'growl'],
                iq: 0,
                heldItem: null,
                statBoosts: { atk: 0, def: 0, spAtk: 0, spDef: 0, speed: 0, maxHp: 0 },
            },
        });
    });
});
