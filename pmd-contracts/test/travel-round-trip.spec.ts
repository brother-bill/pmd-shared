import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import {
    BrobotReturnRequestSchema,
    MinecraftDeliverySchema,
    TravelRecordSchema,
    arrive,
    brobotReturnRequest,
    depart,
    newTravelRecord,
    seededMinecraftIvs,
    type MinecraftArrival,
    type PmdTravelState,
    type TravelRecord,
    type TravelResult,
} from '../src';
import {
    BROBOT_ID,
    COBBLEMON_JSON,
    REGISTER_ID,
    brobotRow,
    minecraftFrom,
    minecraftState,
} from './travel.fixtures';

/**
 * One Pokémon, the whole trip: brobot → PMD → Minecraft (level-up, evolution,
 * new moves, nickname) → PMD → brobot. Pure: every game is played by hand on
 * the shapes the model hands it.
 */

const DEX: Record<string, number> = { pikachunormal: 25, raichualola: 26 };
const MINECRAFT_CAP = 200;
const options = { registerId: REGISTER_ID, minecraftLevelCap: MINECRAFT_CAP };

function value<T>(result: TravelResult<T>): T {
    if (!result.ok) assert.fail(`refused: ${JSON.stringify(result.refusal)}`);
    return result.value;
}

void describe('travel round trip', () => {
    void it('brobot → PMD → Minecraft → PMD → brobot keeps both legs and gives each game what the rules say', () => {
        // ── brobot → PMD ────────────────────────────────────────────────────
        const row = brobotRow();
        let record: TravelRecord = value(newTravelRecord('brobot', BROBOT_ID, row));
        assert.equal(record.core.level, 150);
        assert.equal(record.core.nature, 'timid');

        const inPmd = value(arrive('pmd', record, options));
        assert.equal(inPmd.mirror.level, 100, 'PMD caps at 100');
        assert.deepEqual(inPmd.mirror.moves, [
            'thunderbolt',
            'quickattack',
            'irontail',
            'voltswitch',
        ]);
        assert.equal(inPmd.mirror.heldItem, null, 'held items are never converted');

        // Played in PMD: an item picked up, IQ raised, moves untouched.
        const playedPmd: PmdTravelState = {
            ...inPmd,
            mirror: { ...inPmd.mirror, heldItem: 'oran_berry', iq: 30 },
        };

        // ── PMD → Minecraft ─────────────────────────────────────────────────
        record = value(depart('pmd', record, playedPmd));
        assert.equal(record.core.level, 150, 'PMD at its cap does not lower the core');

        const toMinecraft = value(arrive('minecraft', record, options));
        assert.equal(toMinecraft.base, null, 'first visit');
        assert.ok(
            MinecraftDeliverySchema.safeParse({
                transferId: '11111111-2222-4333-8444-555555555555',
                playerUuid: '66666666-7777-4888-8999-aaaaaaaaaaaa',
                registerId: REGISTER_ID,
                ...toMinecraft,
            }).success,
        );
        const fresh = (toMinecraft as Extract<MinecraftArrival, { base: null }>).apply;
        assert.equal(fresh.showdownId, 'pikachunormal');
        assert.equal(fresh.level, 150);
        assert.equal(fresh.nature, 'timid');
        assert.equal(fresh.ability, 'static');
        assert.deepEqual(fresh.ivs, seededMinecraftIvs(REGISTER_ID));
        assert.equal(fresh.ball, 'cobblemon:poke_ball');

        // Played in Minecraft: levelled, evolved, taught a move, nicknamed,
        // trained, befriended — and given an item of its own.
        const built = minecraftFrom(fresh, null, DEX);
        const playedMinecraft = minecraftState(
            {
                ...built,
                showdownId: 'raichualola',
                dexNo: 26,
                level: 160,
                moves: ['thunderbolt', 'psychic', 'irontail', 'voltswitch'],
                nickname: 'Sparky',
                evs: { hp: 0, atk: 0, def: 0, spa: 252, spd: 4, spe: 252 },
                friendship: 220,
                heldItem: 'cobblemon:light_ball',
            },
            COBBLEMON_JSON,
        );

        // ── Minecraft → PMD ─────────────────────────────────────────────────
        record = value(depart('minecraft', record, playedMinecraft));
        assert.equal(record.core.species, 'Raichu-Alola');
        assert.equal(record.core.dexNo, 26);
        assert.equal(record.core.level, 160);
        assert.deepEqual(record.core.moves, ['thunderbolt', 'psychic', 'irontail', 'voltswitch']);
        assert.equal(record.core.nickname, 'Sparky');
        assert.equal(record.core.friendship, 220);
        assert.deepEqual(
            record.core.ivs,
            seededMinecraftIvs(REGISTER_ID),
            'learned from Minecraft',
        );

        const backInPmd = value(arrive('pmd', record, options));
        assert.equal(backInPmd.species, 'Raichu-Alola');
        assert.equal(backInPmd.dexNo, 26);
        assert.equal(backInPmd.mirror.level, 100);
        assert.deepEqual(backInPmd.mirror.moves, [
            'thunderbolt',
            'psychic',
            'irontail',
            'voltswitch',
        ]);
        assert.equal(backInPmd.mirror.heldItem, 'oran_berry', "PMD's own item comes back");
        assert.equal(backInPmd.mirror.iq, 30, "PMD's own IQ comes back");

        // ── PMD → brobot ────────────────────────────────────────────────────
        record = value(depart('pmd', record, backInPmd));
        assert.equal(record.core.level, 160, 'never regresses');
        assert.equal(record.core.nickname, 'Sparky', 'PMD does not model it and does not drop it');

        const home = value(arrive('brobot', record, options));
        assert.deepEqual(home, {
            level: 160,
            species: { nameId: 'raichualola', name: 'Raichu-Alola', dexNum: 26 },
            moves: ['thunderbolt', 'psychic', 'irontail', 'voltswitch'],
        });
        const body = brobotReturnRequest(home, {
            twitchId: '123456',
            pmdRegisterId: REGISTER_ID,
            nonce: '22222222-3333-4444-8555-666666666666',
        });
        assert.equal(body.level, 100, 'clamped to the wire, which brobot caps');
        assert.ok(BrobotReturnRequestSchema.safeParse(body).success);

        // Both legs survive, verbatim, and the record is still a valid v2.
        assert.deepEqual(record.legs.brobot?.native, row);
        assert.equal(record.legs.brobot.native.item, 'lightball');
        assert.deepEqual(record.legs.minecraft?.native, playedMinecraft);
        assert.equal(record.legs.minecraft.native.pokemon.heldItem, 'cobblemon:light_ball');
        assert.equal(record.origin.game, 'brobot');
        assert.ok(TravelRecordSchema.safeParse(JSON.parse(JSON.stringify(record))).success);

        // A second trip to Minecraft restores its leg and changes nothing but
        // the level, since nothing changed elsewhere.
        const again = value(arrive('minecraft', record, options));
        assert.deepEqual(again, { base: COBBLEMON_JSON, apply: { level: 160 } });
    });

    void it('brings home what brobot did on its own, and what nobody changed comes back as it was', () => {
        let record = value(newTravelRecord('brobot', BROBOT_ID, brobotRow()));
        const inPmd = value(arrive('pmd', record, options));
        record = value(depart('pmd', record, inPmd));
        // brobot has it back and levels it; the next bring folds that in.
        const home = value(arrive('brobot', record, options));
        assert.deepEqual(home, { level: 150 }, 'nothing but the level to tell brobot');
        record = value(depart('brobot', record, brobotRow({ level: 175 })));
        assert.equal(record.core.level, 175);
        const backInPmd = value(arrive('pmd', record, options));
        assert.equal(backInPmd.mirror.level, 100);
        assert.deepEqual(backInPmd.mirror.moves, inPmd.mirror.moves);
    });
});
