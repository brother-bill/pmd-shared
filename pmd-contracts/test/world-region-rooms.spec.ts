import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import {
    WORLD_PRESENCE_KEYS,
    WORLD_PRESENCE_LOCATIONS,
    WORLD_PUBLIC_ROOMS,
    WORLD_REGION_IDS,
    WORLD_REGION_ROOMS,
    WORLD_TOWN_ROOMS,
    WorldRoomKeySchema,
    WorldRosterEntrySchema,
    isWorldPresenceValue,
} from '../src';

/**
 * Region maps as Zosma rooms (pmd-online doc 68 §5, doc 71 item 14). A room is
 * a town presence location, or `region:<id>` for a peer at location `zone`
 * whose `zoneId` names it; any other zone (the guild hall) is in no room.
 */
async function runTests(): Promise<void> {
    await describe('region rooms', async () => {
        await it('lists the ten REGIONS ids and evensong, once each', () => {
            assert.equal(WORLD_REGION_IDS.length, 11);
            assert.equal(new Set(WORLD_REGION_IDS).size, WORLD_REGION_IDS.length);
            assert.ok((WORLD_REGION_IDS as readonly string[]).includes('evensong'));
        });

        await it('spells every region room region: plus a listed id, in list order', () => {
            assert.equal(WORLD_REGION_ROOMS.length, WORLD_REGION_IDS.length);
            WORLD_REGION_ROOMS.forEach((room, i) => {
                assert.equal(room, `region:${WORLD_REGION_IDS[i]}`);
            });
        });

        await it('keeps the town rooms as presence locations', () => {
            for (const room of WORLD_TOWN_ROOMS)
                assert.ok((WORLD_PRESENCE_LOCATIONS as readonly string[]).includes(room), room);
        });

        await it('makes the public rooms the town rooms followed by the region rooms', () => {
            assert.deepEqual([...WORLD_PUBLIC_ROOMS], [...WORLD_TOWN_ROOMS, ...WORLD_REGION_ROOMS]);
        });

        await it('accepts each region room as a room key and refuses an unlisted region', () => {
            for (const room of WORLD_REGION_ROOMS)
                assert.equal(WorldRoomKeySchema.safeParse(room).success, true, room);
            for (const room of ['region:nowhere', 'region:', 'region:Evensong', 'the-sealed-coast', 'zone'])
                assert.equal(WorldRoomKeySchema.safeParse(room).success, false, room);
        });

        await it('parses a roster entry standing in a region room', () => {
            const entry = { id: 'p1', alias: 'Ada', room: 'region:evensong' };
            assert.equal(WorldRosterEntrySchema.safeParse(entry).success, true);
        });
    });

    await describe('region presence keys', async () => {
        await it('projects zoneId and placeKey', () => {
            assert.ok((WORLD_PRESENCE_KEYS as readonly string[]).includes('zoneId'));
            assert.ok((WORLD_PRESENCE_KEYS as readonly string[]).includes('placeKey'));
        });

        await it('takes a region zoneId, or none', () => {
            assert.equal(isWorldPresenceValue('zoneId', 'region:the-sealed-coast'), true);
            assert.equal(isWorldPresenceValue('zoneId', ''), true);
            for (const room of WORLD_REGION_ROOMS)
                assert.equal(isWorldPresenceValue('zoneId', room), true, room);
        });

        await it('drops any other zoneId, the guild hall included', () => {
            for (const zoneId of ['guild-hall', 'region:nowhere', 'the-sealed-coast', 'hub', 0, null])
                assert.equal(isWorldPresenceValue('zoneId', zoneId), false, String(zoneId));
        });

        await it('takes a region id as placeKey, or none, and nothing else', () => {
            assert.equal(isWorldPresenceValue('placeKey', ''), true);
            for (const id of WORLD_REGION_IDS)
                assert.equal(isWorldPresenceValue('placeKey', id), true, id);
            for (const placeKey of ['guild-hall', 'region:the-sealed-coast', 'nowhere', 1])
                assert.equal(isWorldPresenceValue('placeKey', placeKey), false, String(placeKey));
        });
    });
}

runTests().catch((error: unknown) => {
    console.error(error);
    process.exitCode = 1;
});
