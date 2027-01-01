import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import {
    ACCESSORY_FIT_FACINGS,
    ACCESSORY_FIT_MAX_TOKENS,
    ACCESSORY_FIT_REACH,
    ACCESSORY_FIT_RULES,
    ACCESSORY_FIT_SLOTS,
    RANK_TIER_RP,
    SPECIES_CATALOG,
    WORLD_PAYLOAD_LIMITS,
    WORLD_PRESENCE_DIRS,
    WORLD_PRESENCE_KEYS,
    WORLD_PRESENCE_LOCATIONS,
    WORLD_PRESENCE_VALUE_SCHEMAS,
    WORLD_PUBLIC_ROOMS,
    WORLD_REGION_ROOMS,
    WORLD_TOWN_ROOMS,
    formatAccessoryFitTokens,
    isWorldPresenceValue,
} from '../src';

/**
 * Audit WORLD-04: the relay holds each presence value to a per-key schema, so
 * presence is not a broadcast text channel around the chat rules. The schemas
 * must take every value an honest client sends (a refused one is a field
 * that silently stops updating), and nothing that reads as a message.
 */
async function runTests(): Promise<void> {
    const sentence = 'buy cheap gold at example.com, DM me';
    const longest = 'x'.repeat(WORLD_PAYLOAD_LIMITS.maxStringChars);

    await describe('presence value schemas: coverage', async () => {
        await it('has exactly one schema per WORLD_PRESENCE_KEYS key', () => {
            assert.deepEqual(
                Object.keys(WORLD_PRESENCE_VALUE_SCHEMAS).sort(),
                [...WORLD_PRESENCE_KEYS].sort(),
            );
        });

        await it('refuses every value for a key outside the projection, prototype names too', () => {
            for (const key of ['floor', 'hp', 'wid', 'homeOwner', 'constructor', '__proto__', 'toString'])
                assert.equal(isWorldPresenceValue(key, 1), false, key);
        });

        await it('knows every public room as a town location, or a region room for zone', () => {
            const regionRooms: readonly string[] = WORLD_REGION_ROOMS;
            for (const room of WORLD_PUBLIC_ROOMS) {
                if ((WORLD_TOWN_ROOMS as readonly string[]).includes(room))
                    assert.ok((WORLD_PRESENCE_LOCATIONS as readonly string[]).includes(room), room);
                else {
                    assert.ok(regionRooms.includes(room), room);
                    assert.ok((WORLD_PRESENCE_LOCATIONS as readonly string[]).includes('zone'));
                    assert.equal(isWorldPresenceValue('zoneId', room), true, room);
                }
            }
        });
    });

    await describe('presence value schemas: what an honest client sends', async () => {
        await it('takes every species name in the catalogue, PMD spellings, and Unknown', () => {
            const names = [
                ...SPECIES_CATALOG.map(entry => entry.name),
                ...SPECIES_CATALOG.map(entry => entry.name.normalize('NFC')),
                // pmd-online's own `pokemon.config.ts` spellings.
                'Nidoran♀',
                'Nidoran♂',
                "Farfetch'd",
                'Mr. Mime',
                'Mime Jr.',
                'Porygon-Z',
                'Ho-Oh',
                'Unknown',
            ];
            for (const name of names)
                assert.equal(isWorldPresenceValue('species', name), true, name);
        });

        await it('takes every rank badge glyph', () => {
            for (const glyph of ['⚪', '🥉', '🥈', '🥇', '💎', '🌟', '⚡', '🔥', '👑', '🏆', '⚡️', '👍🏽'])
                assert.equal(isWorldPresenceValue('badge', glyph), true, glyph);
        });

        await it('takes every rank tier', () => {
            for (let tier = 1; tier <= RANK_TIER_RP.length; tier++)
                assert.equal(isWorldPresenceValue('rankTier', tier), true, String(tier));
        });

        await it('takes no accessories, one, or one per slot', () => {
            for (const list of ['', 'straw-hat', 'straw-hat,gold-pendant', 'chef-toque,gold-pendant,round_specs'])
                assert.equal(isWorldPresenceValue('accessories', list), true, list);
        });

        await it('takes a worn id and a maximal fit token for every slot, plain, packed or wide (parent #7316)', () => {
            const corner = {
                x: ACCESSORY_FIT_RULES.x.min,
                y: ACCESSORY_FIT_RULES.y.min,
                rotation: ACCESSORY_FIT_RULES.rotation.min,
                layer: 'behind',
            } as const;
            const facings = Object.fromEntries(ACCESSORY_FIT_FACINGS.map(facing => [facing, corner]));
            const far = { ...corner, x: ACCESSORY_FIT_REACH.x.max, y: ACCESSORY_FIT_REACH.y.max };
            const farFacings = Object.fromEntries(ACCESSORY_FIT_FACINGS.map(facing => [facing, far]));
            for (const [slotFit, count] of [
                [corner, ACCESSORY_FIT_SLOTS.length],
                [{ ...corner, facings }, ACCESSORY_FIT_SLOTS.length],
                [{ ...far, facings: farFacings }, ACCESSORY_FIT_MAX_TOKENS],
            ] as const) {
                const tokens = formatAccessoryFitTokens(
                    Object.fromEntries(ACCESSORY_FIT_SLOTS.map(slot => [slot, slotFit])),
                    ACCESSORY_FIT_REACH,
                );
                assert.equal(tokens.length, count);
                const list = ['chef-toque', 'round-specs', 'gold-pendant', ...tokens].join(',');
                assert.equal(isWorldPresenceValue('accessories', list), true, list);
            }
        });

        await it('takes every location and every facing', () => {
            for (const location of WORLD_PRESENCE_LOCATIONS)
                assert.equal(isWorldPresenceValue('location', location), true, location);
            for (const dir of WORLD_PRESENCE_DIRS)
                assert.equal(isWorldPresenceValue('dir', dir), true, dir);
        });

        await it('takes float positions, an elevation, a heading and the flags (doc 73)', () => {
            const pose = {
                x: 412.25,
                y: -96.75,
                z: 12.5,
                hd: 359,
                mv: 1,
                inCutscene: 0,
                fs: 2,
                vf: 1,
                shiny: 0,
                lk: 3,
                sp: 0x9e3779b9,
                gd: 2,
                pt: '0af',
                helper: 1,
            };
            for (const [key, value] of Object.entries(pose))
                assert.equal(isWorldPresenceValue(key, value), true, key);
            // 360 and fractions are the same facing, as parsePresence reads them.
            for (const hd of [0, 12.5, 360]) assert.equal(isWorldPresenceValue('hd', hd), true);
            for (const coord of [0, 100_000, -100_000])
                assert.equal(isWorldPresenceValue('x', coord), true);
        });

        await it('takes every Spinda spot seed, none and the full 32-bit word (doc 94 §7)', () => {
            for (const sp of [0, 1, 0x7fffffff, 0x80000000, 0xffffffff])
                assert.equal(isWorldPresenceValue('sp', sp), true, String(sp));
        });

        await it('takes every look, the usual colors (0) through alt 9', () => {
            for (let lk = 0; lk <= 9; lk++) assert.equal(isWorldPresenceValue('lk', lk), true, String(lk));
        });

        await it('takes every gender: none, male and female', () => {
            for (const gd of [0, 1, 2]) assert.equal(isWorldPresenceValue('gd', gd), true, String(gd));
        });

        await it('takes the town forme of a held item or a fusion in a key of its own, and leaves tm to the Megas (docs 109, 113)', () => {
            const formes = ['Primal', 'Origin', 'Wellspring', 'Hearthflame', 'Cornerstone', 'Crowned', 'Black', 'White', 'Dusk-Mane', 'Dawn-Wings'];
            for (const tf of ['', ...formes]) assert.equal(isWorldPresenceValue('tf', tf), true, tf);
            for (const tf of ['Mega', 'primal', 'Primal ', 'BlackWhite', 'Dusk Mane', 'Ultra', 'Wellspring Mask', 'Wellspring-Tera', 'Teal', sentence, 1, null])
                assert.equal(isWorldPresenceValue('tf', tf), false, String(tf));
            // An older game refuses the whole record over a `tm` it does not know.
            for (const tm of formes) assert.equal(isWorldPresenceValue('tm', tm), false, tm);
        });

        await it('takes every lake phase, every held species or none, and both shiny bits (doc 108 §5)', () => {
            for (let fl = 0; fl <= 6; fl++) assert.equal(isWorldPresenceValue('fl', fl), true, String(fl));
            for (const fc of ['', ...SPECIES_CATALOG.map(entry => entry.name)])
                assert.equal(isWorldPresenceValue('fc', fc), true, fc);
            for (const fcs of [0, 1]) assert.equal(isWorldPresenceValue('fcs', fcs), true, String(fcs));
        });
    });

    await describe('presence value schemas: what is not presence', async () => {
        await it('refuses free text in every string key', () => {
            for (const key of ['species', 'badge', 'accessories', 'location', 'dir', 'fc', 'pt', 'zoneId', 'placeKey']) {
                assert.equal(isWorldPresenceValue(key, sentence), false, key);
                assert.equal(isWorldPresenceValue(key, longest), false, key);
            }
        });

        await it('refuses a species that is a link, a markup fragment or past its length', () => {
            for (const species of [
                'https://example.com',
                '<b>Pikachu</b>',
                'Pikachu\nline two',
                ' Pikachu',
                '',
                'A'.repeat(33),
                'Pikachu (DM me)',
            ])
                assert.equal(isWorldPresenceValue('species', species), false, species);
        });

        await it('refuses a held species that is free text, a link or past its length', () => {
            for (const fc of [sentence, 'https://example.com', 'A'.repeat(33), ' ', 0, null])
                assert.equal(isWorldPresenceValue('fc', fc), false, String(fc));
        });

        await it('refuses a badge with letters or digits in it, or past one glyph run', () => {
            for (const badge of ['', 'Gold', '🥇 Gold', '1', '🥇'.repeat(9)])
                assert.equal(isWorldPresenceValue('badge', badge), false, badge);
        });

        await it('refuses an accessory list with spaces, capitals or too many ids', () => {
            for (const list of [
                'straw hat',
                'Straw-Hat',
                'straw-hat,',
                ',straw-hat',
                'a,b,c,d,e,f,g,h,i',
                'x'.repeat(33),
            ])
                assert.equal(isWorldPresenceValue('accessories', list), false, list);
        });

        await it('refuses an unknown location, facing or party tag', () => {
            assert.equal(isWorldPresenceValue('location', 'mars'), false);
            assert.equal(isWorldPresenceValue('location', 'HUB'), false);
            assert.equal(isWorldPresenceValue('dir', 0), false);
            assert.equal(isWorldPresenceValue('dir', 'north'), false);
            for (const pt of ['0AF', 'xyz', '0afe', 7])
                assert.equal(isWorldPresenceValue('pt', pt), false, String(pt));
        });

        await it('refuses a string where a number goes, and numbers out of range', () => {
            for (const key of ['x', 'y', 'z', 'hd', 'rankTier', 'mv', 'inCutscene', 'fs', 'fl', 'fcs', 'vf', 'shiny', 'lk', 'sp', 'gd', 'helper'])
                assert.equal(isWorldPresenceValue(key, '1'), false, key);
            for (const [key, value] of [
                ['x', 100_000.5],
                ['y', -1e9],
                ['z', Number.NaN],
                ['x', Number.POSITIVE_INFINITY],
                ['hd', -1],
                ['hd', 361],
                ['rankTier', 0],
                ['rankTier', RANK_TIER_RP.length + 1],
                ['rankTier', 2.5],
                ['fs', 3],
                ['fl', 7],
                ['fl', -1],
                ['fl', 1.5],
                ['fl', Number.NaN],
                ['fcs', 2],
                ['mv', 2],
                ['shiny', 0.5],
                ['helper', 2],
                ['helper', -1],
                ['sp', -1],
                ['sp', 0x100000000],
                ['sp', 1.5],
                ['sp', Number.NaN],
                ['gd', -1],
                ['gd', 3],
                ['gd', 1.5],
                ['lk', -1],
                ['lk', 10],
                ['lk', 1.5],
                ['lk', Number.NaN],
            ] as const)
                assert.equal(isWorldPresenceValue(key, value), false, `${key}=${value}`);
        });
    });
}

runTests().catch((error: unknown) => {
    console.error(error);
    process.exitCode = 1;
});
