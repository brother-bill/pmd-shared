import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import {
    COBBLEMON_FORMS,
    TravelRecordSchema,
    arrive,
    depart,
    minecraftDisplayedAs,
    newTravelRecord,
    speciesById,
    travelArrivedAs,
    type CobblemonForm,
    type MinecraftArrival,
    type MinecraftNative,
    type TravelRecord,
    type TravelResult,
} from '../src';
import {
    BROBOT_ID,
    COBBLEMON_UUID,
    REGISTER_ID,
    brobotRow,
    minecraftFrom,
    minecraftState,
    pmdState,
    summary,
} from './travel.fixtures';

/**
 * Forms the catalogue and Cobblemon do not share (parent #2973). A transfer
 * is never blocked because one game lacks a form: PMD shows a Cobblemon form
 * it lacks as the base species and Minecraft's leg keeps the form; Minecraft
 * gets the nearest form of a forme it lacks and PMD keeps the forme.
 */

const options = { registerId: REGISTER_ID, minecraftLevelCap: 100 };

function value<T>(result: TravelResult<T>): T {
    if (!result.ok) assert.fail(`refused: ${JSON.stringify(result.refusal)}`);
    return result.value;
}

/** A Cobblemon Pokémon in `form`, as the mod would read it. */
function inForm(form: CobblemonForm) {
    const native: MinecraftNative = { Species: form.species, Form: form.form, Level: 40 };
    const pokemon = summary({
        showdownId: form.cobblemonId,
        // A refused form has no catalogue entry; any dex number does for it.
        dexNo: form.catalogueId ? speciesById(form.catalogueId)!.dexNo : 1,
        aspects: [...form.aspects],
        gender: form.gender ?? 'M',
    });
    return minecraftState(pokemon, native);
}

/** Minecraft → PMD → Minecraft, nothing changed in PMD. */
function throughPmd(record: TravelRecord): TravelRecord {
    return value(depart('pmd', record, value(arrive('pmd', record, options))));
}

void describe('travel forms', () => {
    void it('every server form goes Minecraft → PMD → Minecraft as itself: no showdownId back, base verbatim', () => {
        const seen = new Set<string>();
        for (const form of COBBLEMON_FORMS) {
            seen.add(form.bucket);
            const state = inForm(form);
            const made = newTravelRecord('minecraft', COBBLEMON_UUID, state);
            if (form.bucket === 'refused') {
                assert.equal(
                    made.ok ? null : made.refusal.code,
                    'unknown-species',
                    form.cobblemonId,
                );
                continue;
            }
            let record = value(made);
            const entry = speciesById(form.catalogueId!)!;
            assert.equal(record.core.species, entry.name, form.cobblemonId);
            if (form.bucket === 'base-only' || form.bucket === 'battle-only') {
                // Shown as the base species; the form rides along.
                assert.equal(entry.battleOnly, false, form.cobblemonId);
                assert.equal(record.core.originalForm?.id, form.cobblemonId);
                assert.equal(record.core.originalForm.game, 'minecraft');
                assert.equal(minecraftDisplayedAs(state.pokemon), entry.name);
            } else {
                assert.equal(record.core.originalForm, null, form.cobblemonId);
                assert.equal(
                    minecraftDisplayedAs(state.pokemon),
                    form.bucket === 'exact' ? null : entry.name,
                    form.cobblemonId,
                );
            }

            record = throughPmd(record);
            assert.equal(record.core.species, entry.name, form.cobblemonId);
            const back = value(arrive('minecraft', record, options));
            assert.deepEqual(back, { base: state.native, apply: { level: 40 } }, form.cobblemonId);

            // And out again as the same form: nothing moves.
            const again = value(depart('minecraft', record, state));
            assert.deepEqual(again.core, record.core, form.cobblemonId);
            assert.ok(TravelRecordSchema.safeParse(JSON.parse(JSON.stringify(again))).success);
        }
        for (const bucket of ['exact', 'mapped', 'base-only', 'battle-only']) {
            assert.ok(seen.has(bucket), bucket);
        }
        // An id no server form has is refused, as a refused form is.
        const unknown = newTravelRecord(
            'minecraft',
            COBBLEMON_UUID,
            minecraftState(summary({ showdownId: 'fakemonnormal' })),
        );
        assert.equal(unknown.ok ? null : unknown.refusal.code, 'unknown-species');
    });

    void it('the buckets: exact and mapped are their entry, base-only and battle-only the base species with originalForm', () => {
        const core = (showdownId: string, aspects: string[] = []) =>
            value(
                newTravelRecord(
                    'minecraft',
                    COBBLEMON_UUID,
                    minecraftState(summary({ showdownId, aspects })),
                ),
            ).core;
        assert.equal(core('raichualola').species, 'Raichu-Alola');
        assert.equal(core('raichualola').originalForm, null);
        assert.equal(core('zygarde10c').species, 'Zygarde-10%');
        assert.equal(core('zygarde10c').originalForm, null);
        assert.equal(core('vivillonnormal', ['vivillon-wings-modern']).species, 'Vivillon-Modern');

        const alola = core('pikachualolabias');
        assert.equal(alola.species, 'Pikachu');
        assert.equal(alola.dexNo, 25);
        assert.deepEqual(alola.originalForm, {
            game: 'minecraft',
            id: 'pikachualolabias',
            name: 'Pikachu-Alola-Bias',
        });
        assert.deepEqual(travelArrivedAs(alola), {
            id: 'pikachualolabias',
            name: 'Pikachu-Alola-Bias',
        });
        assert.equal(travelArrivedAs(core('pikachunormal')), null);
        assert.equal(core('charizardmegax').species, 'Charizard');
        assert.equal(core('charizardmegax').originalForm?.name, 'Charizard-Mega-X');
        assert.equal(core('darmanitangalarzen').species, 'Darmanitan-Galar');
        assert.equal(core('darmanitangalarzen').originalForm?.id, 'darmanitangalarzen');
        assert.equal(core('unown').species, 'Unown');
    });

    void it('a Mega Showdown persisted Mega leaves Minecraft as its base species, and goes back as the Mega', () => {
        // Sent from PMD as Venusaur; Mega Showdown leaves it Mega.
        let record = value(
            newTravelRecord('pmd', REGISTER_ID, pmdState({ species: 'Venusaur', dexNo: 3 })),
        );
        const fresh = value(arrive('minecraft', record, options)) as Extract<
            MinecraftArrival,
            { base: null }
        >;
        assert.equal(fresh.apply.showdownId, 'venusaurnormal');
        const mega = minecraftState(
            {
                ...minecraftFrom(fresh.apply, null, { venusaurnormal: 3 }),
                showdownId: 'venusaurmega',
            },
            { Species: 'cobblemon:venusaur', Form: 'Mega' },
        );
        record = value(depart('minecraft', record, mega));
        assert.equal(record.core.species, 'Venusaur');
        assert.equal(record.core.originalForm?.id, 'venusaurmega');

        record = throughPmd(record);
        assert.deepEqual(value(arrive('minecraft', record, options)), {
            base: mega.native,
            apply: { level: 30 },
        });
    });

    void it('a PMD evolution while shown as the base species clears originalForm and sends the new species', () => {
        let record = value(
            newTravelRecord(
                'minecraft',
                COBBLEMON_UUID,
                minecraftState(summary({ showdownId: 'pichualolabias', dexNo: 172 })),
            ),
        );
        assert.equal(record.core.species, 'Pichu');
        assert.equal(record.core.originalForm?.id, 'pichualolabias');

        const inPmd = value(arrive('pmd', record, options));
        assert.equal(inPmd.species, 'Pichu');
        record = value(depart('pmd', record, { ...inPmd, species: 'Pikachu', dexNo: 25 }));
        assert.equal(record.core.species, 'Pikachu');
        assert.equal(record.core.originalForm, null);
        assert.equal(travelArrivedAs(record.core), null);

        const back = value(arrive('minecraft', record, options));
        assert.equal(back.apply.showdownId, 'pikachunormal');
        assert.notEqual(back.base, null, 'its leg still comes back');
    });

    void it('a PMD-born forme Cobblemon lacks goes out as the nearest form and comes back exact', () => {
        let record = value(
            newTravelRecord(
                'pmd',
                REGISTER_ID,
                pmdState({ species: 'Vivillon-Modern', dexNo: 666 }),
            ),
        );
        const fresh = value(arrive('minecraft', record, options)) as Extract<
            MinecraftArrival,
            { base: null }
        >;
        assert.equal(fresh.apply.showdownId, 'vivillonnormal');

        // Played in Minecraft as a plain Vivillon: levelled, nothing else.
        const played = minecraftState({
            ...minecraftFrom(fresh.apply, null, { vivillonnormal: 666 }),
            level: 45,
        });
        record = value(depart('minecraft', record, played));
        assert.equal(record.core.species, 'Vivillon-Modern', 'the nearest form is no change');
        assert.equal(record.core.originalForm, null);
        assert.equal(record.core.level, 45);
        const home = value(arrive('pmd', record, options));
        assert.equal(home.species, 'Vivillon-Modern');

        // Out again: unchanged, so no showdownId and Minecraft's own Vivillon back.
        record = value(depart('pmd', record, home));
        assert.deepEqual(value(arrive('minecraft', record, options)), {
            base: played.native,
            apply: { level: 45 },
        });

        // Evolving the nearest form in Minecraft is still an evolution.
        let starter = value(
            newTravelRecord('pmd', REGISTER_ID, pmdState({ species: 'Pikachu-Starter' })),
        );
        const sent = value(arrive('minecraft', starter, options)) as Extract<
            MinecraftArrival,
            { base: null }
        >;
        assert.equal(sent.apply.showdownId, 'pikachunormal');
        starter = value(
            depart(
                'minecraft',
                starter,
                minecraftState({
                    ...minecraftFrom(sent.apply, null, { pikachunormal: 25 }),
                    showdownId: 'raichunormal',
                    dexNo: 26,
                }),
            ),
        );
        assert.equal(starter.core.species, 'Raichu');

        // A forme Cobblemon has goes as itself: Pikachu-Cosplay stays Pikachu-Cosplay.
        const cosplay = value(
            newTravelRecord('pmd', REGISTER_ID, pmdState({ species: 'Pikachu-Cosplay' })),
        );
        const dressed = value(arrive('minecraft', cosplay, options)) as Extract<
            MinecraftArrival,
            { base: null }
        >;
        assert.equal(dressed.apply.showdownId, 'pikachucosplay');
        const kept = value(
            depart(
                'minecraft',
                cosplay,
                minecraftState(minecraftFrom(dressed.apply, null, { pikachucosplay: 25 })),
            ),
        );
        assert.equal(kept.core.species, 'Pikachu-Cosplay');
    });

    void it('a brobot-born forme Cobblemon lacks goes out as the nearest form and comes back exact', () => {
        const row = brobotRow({ nameId: 'miniorblue', name: 'Minior-Blue', dexNum: 774 });
        let record = value(newTravelRecord('brobot', BROBOT_ID, row));
        record = value(depart('pmd', record, value(arrive('pmd', record, options))));
        const fresh = value(arrive('minecraft', record, options)) as Extract<
            MinecraftArrival,
            { base: null }
        >;
        assert.equal(fresh.apply.showdownId, 'miniornormal');

        record = value(
            depart(
                'minecraft',
                record,
                minecraftState(minecraftFrom(fresh.apply, null, { miniornormal: 774 })),
            ),
        );
        assert.equal(record.core.species, 'Minior-Blue');
        assert.equal(value(arrive('pmd', record, options)).species, 'Minior-Blue');
        record = throughPmd(record);
        assert.equal(
            value(arrive('brobot', record, options)).species,
            undefined,
            'no species change',
        );
    });

    void it('refuses only a species Cobblemon lacks entirely; a legacy battle-only core goes as its base', () => {
        const litleo = value(
            newTravelRecord('pmd', REGISTER_ID, pmdState({ species: 'Litleo', dexNo: 667 })),
        );
        const refused = arrive('minecraft', litleo, options);
        assert.equal(refused.ok ? null : refused.refusal.code, 'unknown-species');

        const legacy = value(
            newTravelRecord('pmd', REGISTER_ID, pmdState({ species: 'Venusaur-Mega', dexNo: 3 })),
        );
        assert.equal(legacy.core.species, 'Venusaur-Mega');
        const fresh = value(arrive('minecraft', legacy, options)) as Extract<
            MinecraftArrival,
            { base: null }
        >;
        assert.equal(fresh.apply.showdownId, 'venusaurnormal');
    });

    void it('a record stored before originalForm still parses and travels', () => {
        const record = value(newTravelRecord('pmd', REGISTER_ID, pmdState()));
        const { originalForm, ...older } = record.core;
        assert.equal(originalForm, null);
        const stored = TravelRecordSchema.parse({
            ...record,
            core: older,
            legs: { pmd: { native: pmdState(), coreAtDeparture: older } },
        });
        assert.equal(stored.core.originalForm, undefined);
        assert.equal(travelArrivedAs(stored.core), null);
        const fresh = value(arrive('minecraft', stored, options));
        assert.equal(fresh.apply.showdownId, 'pikachunormal');
    });
});
