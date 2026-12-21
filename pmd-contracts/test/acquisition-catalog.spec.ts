import assert from 'node:assert/strict';
import { it } from 'node:test';
import {
    ACQUISITION_CATALOG,
    ACQUISITION_CATALOG_VERSION,
    acquisitionDungeon,
    acquisitionSpecies,
    isAcquisitionPoolMember,
} from '../src';

const prototypeKeys = [
    '__proto__',
    'constructor',
    'toString',
    'hasOwnProperty',
    'valueOf',
    'prototype',
];

void it('names a 64-hex version and the wild shiny rate (1/1024, owner 2026-12-19)', () => {
    assert.match(ACQUISITION_CATALOG_VERSION, /^[a-f0-9]{64}$/);
    assert.equal(ACQUISITION_CATALOG.rareCoatChance, 1 / 1024);
});

void it('is deeply frozen', () => {
    assert.ok(Object.isFrozen(ACQUISITION_CATALOG));
    assert.ok(Object.isFrozen(ACQUISITION_CATALOG.dungeons));
    const [dungeon] = Object.values(ACQUISITION_CATALOG.dungeons);
    assert.ok(Object.isFrozen(dungeon.pool));
    assert.ok(Object.isFrozen(dungeon.pool[0]));
    assert.throws(() => {
        (ACQUISITION_CATALOG as { rareCoatChance: number }).rareCoatChance = 1;
    }, TypeError);
});

void it('holds every pool species in the species table, inside the dungeon depth', () => {
    const dungeons = Object.entries(ACQUISITION_CATALOG.dungeons);
    assert.ok(dungeons.length >= 100);
    for (const [id, dungeon] of dungeons) {
        assert.ok(Number.isInteger(dungeon.floors) && dungeon.floors >= 1, id);
        assert.ok(dungeon.pool.length > 0, id);
        for (const entry of dungeon.pool) {
            const species = acquisitionSpecies(entry.species);
            assert.ok(species, `${id}: ${entry.species}`);
            assert.ok(
                Number.isInteger(species.dexNo) && species.dexNo >= 1 && species.dexNo <= 1025,
            );
            if (entry.floors) assert.ok(entry.floors[0] >= 1 && entry.floors[0] <= entry.floors[1]);
        }
    }
    for (const { gender } of Object.values(ACQUISITION_CATALOG.species)) {
        if (typeof gender === 'string') assert.ok(['N', 'M', 'F'].includes(gender));
        else assert.ok(gender.male > 0 && gender.male < 1);
    }
});

void it('checks membership by floor band and regular depth', () => {
    // A species that spawns only from a floor past 1 is not a member below its band.
    const [id, , banded] = Object.entries(ACQUISITION_CATALOG.dungeons)
        .flatMap(([dungeonId, d]) => d.pool.map(entry => [dungeonId, d, entry] as const))
        .find(
            ([, d, entry]) =>
                entry.floors &&
                entry.floors[0] > 1 &&
                entry.floors[0] <= d.floors &&
                d.pool.filter(other => other.species === entry.species).length === 1,
        )!;
    const [min] = banded.floors!;
    assert.equal(isAcquisitionPoolMember(id, min, banded.species), true);
    assert.equal(isAcquisitionPoolMember(id, min - 1, banded.species), false);

    const tinyWoods = acquisitionDungeon('tiny-woods')!;
    const species = tinyWoods.pool.find(entry => !entry.floors)!.species;
    assert.equal(isAcquisitionPoolMember('tiny-woods', 1, species), true);
    assert.equal(isAcquisitionPoolMember('tiny-woods', tinyWoods.floors, species), true);
    // The boss floor past the regular depth, floor 0 and fractional floors fail closed.
    for (const floor of [0, -1, tinyWoods.floors + 1, 1.5, Number.NaN, Number.POSITIVE_INFINITY]) {
        assert.equal(isAcquisitionPoolMember('tiny-woods', floor, species), false, String(floor));
    }
    assert.equal(isAcquisitionPoolMember('tiny-woods', 1, 'Missingno'), false);
    assert.equal(isAcquisitionPoolMember('no-such-dungeon', 1, species), false);
});

void it('never resolves a prototype key as a dungeon or species', () => {
    for (const key of prototypeKeys) {
        assert.equal(acquisitionDungeon(key), undefined, key);
        assert.equal(acquisitionSpecies(key), undefined, key);
        assert.equal(isAcquisitionPoolMember(key, 1, 'Pikachu'), false, key);
        for (const id of Object.keys(ACQUISITION_CATALOG.dungeons).slice(0, 3)) {
            assert.equal(isAcquisitionPoolMember(id, 1, key), false, `${id}: ${key}`);
        }
    }
});
