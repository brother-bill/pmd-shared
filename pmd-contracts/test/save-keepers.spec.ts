import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import type { z } from 'zod';
import { IQ_SKILLS_OFF_LIMIT, MISSION_CLAIM_ITEMS_MAX, PmdSaveBlobSchema, REGISTER_CONFIG, SAVE_LIMITS, SAVE_SLOT_IDS } from '../src';

/**
 * Every list and record in the save has a keeper (`SAVE_LIMITS` in
 * save-schema.ts): what holds an honest save under its bound, so normal play
 * never meets it. PMD-ONLINE-CV (2026-12-16) was a list without one: claimed
 * rescue missions filled `missionsMax` and three players' cloud saves stopped.
 *
 * This spec walks `PmdSaveBlobSchema` and finds every array and record in it.
 * Each must be listed in `KEEPERS` below with its keeper, so a change that
 * adds a list to the save fails here until somebody has said what keeps it
 * bounded. The keeper's own guard test (a catalog's headroom, a prune
 * window's size) lives where the catalog does: pmd-online's
 * `save-list-keepers.spec.ts`.
 */

/** (a) gameplay refuses before the bound; (b) one entry per catalog item, with headroom; (c) pruned. */
type KeeperKind = 'gameplay' | 'catalog' | 'prune';

type Keeper =
    | {
          kind: KeeperKind;
          /** The bound's name, as the save schema applies it. */
          limit: string;
          /** For an array: the bound, which the schema must apply as its `max`. */
          max?: number;
          /** The keeper, in a line. */
          why: string;
      }
    | {
          kind: 'none';
          limit: string;
          /** Why it has none yet. Only `KNOWN_GAPS` may say this, and that list only shrinks. */
          gap: string;
      };

const KEEPERS: Record<string, Keeper> = {
    'profile.storyFlags': {
        kind: 'catalog',
        limit: 'recordEntriesMax',
        why: 'one key per story flag the game defines',
    },
    'profile.story.beats': {
        kind: 'catalog',
        limit: 'recordEntriesMax',
        why: 'one key per beat the story defines',
    },
    'profile.story.choices': {
        kind: 'catalog',
        limit: 'recordEntriesMax',
        why: 'one key per choice point the story defines',
    },
    'profile.story.witnessed': {
        kind: 'catalog',
        limit: 'recordEntriesMax',
        why: 'one key per scene the story defines',
    },
    'profile.rescueThanksJournal': {
        kind: 'prune',
        limit: 'recordEntriesMax',
        why:
            'settled receipts (a send debited, a receive collected) go RESCUE_THANKS_KEEP_DAYS ' +
            'after their last update, as the server refuses a second take of either ' +
            '(settledThanksPastKeep); unfinished ones are kept',
    },
    'profile.settings': {
        kind: 'catalog',
        limit: 'recordEntriesMax',
        why: 'one accessory key per Pokémon (rosterCap) plus the settings the client defines',
    },
    'profile.moveRanks': {
        kind: 'catalog',
        limit: 'recordEntriesMax',
        why: 'one key per damaging move (471 in gen 9)',
    },
    roster: {
        kind: 'gameplay',
        limit: 'REGISTER_CONFIG.rosterCap',
        max: REGISTER_CONFIG.rosterCap,
        why: 'every acquisition point checks BALANCE.rosterCap, and the server refuses a mint past it',
    },
    'roster[].moves': { kind: 'gameplay', limit: '4', max: 4, why: 'a Pokémon knows four moves' },
    'roster[].pp': { kind: 'gameplay', limit: '4', max: 4, why: 'one PP count per move' },
    'roster[].moveLinks': { kind: 'gameplay', limit: '3', max: 3, why: 'one flag per gap between four moves' },
    'roster[].iqSkillsOff': {
        kind: 'catalog',
        limit: 'IQ_SKILLS_OFF_LIMIT',
        max: IQ_SKILLS_OFF_LIMIT,
        why: "one name per skill in the client's IQ table (62)",
    },
    bag: {
        kind: 'gameplay',
        limit: 'bagMax',
        max: SAVE_LIMITS.bagMax,
        why: "the client's largest bag is 56 slots",
    },
    storage: {
        kind: 'catalog',
        limit: 'storageMax',
        max: SAVE_LIMITS.storageMax,
        why: 'one row per item id, so at most the item registry (pmd-online guards the headroom)',
    },
    'storage[].collapseReceipts': {
        kind: 'prune',
        limit: 'recordEntriesMax',
        why: "pending collapse credits, cleared when the profile's completed receipt lands",
    },
    'progress.clearedIds': {
        kind: 'catalog',
        limit: 'dungeonIdsMax',
        max: SAVE_LIMITS.dungeonIdsMax,
        why: 'one id per dungeon (pmd-online guards the headroom)',
    },
    'progress.unlockedIds': {
        kind: 'catalog',
        limit: 'dungeonIdsMax',
        max: SAVE_LIMITS.dungeonIdsMax,
        why: 'one id per dungeon (pmd-online guards the headroom)',
    },
    'progress.arrivedRegionIds': {
        kind: 'catalog',
        limit: 'dungeonIdsMax',
        max: SAVE_LIMITS.dungeonIdsMax,
        why: 'one id per region (pmd-online guards the headroom)',
    },
    'progress.firstClearedAt': {
        kind: 'catalog',
        limit: 'recordEntriesMax',
        why: 'one key per dungeon',
    },
    missions: {
        kind: 'prune',
        limit: 'missionsMax',
        max: SAVE_LIMITS.missionsMax,
        why:
            'claimed board jobs and board rescues go after a week, then the oldest claimed docs ' +
            'until the ledger fits (pmd-online guards what the net may not drop)',
    },
    'missions[].missionJson': {
        kind: 'catalog',
        limit: 'missionJsonBytes',
        why: "the Mission shape's own fields, and capped by serialized size",
    },
    'missions[].progress': {
        kind: 'catalog',
        limit: 'recordEntriesMax',
        why: "one key per step of the mission's own objective",
    },
    'missions[].claim.rewardItemIds': {
        kind: 'gameplay',
        limit: 'MISSION_CLAIM_ITEMS_MAX',
        max: MISSION_CLAIM_ITEMS_MAX,
        why: 'a turn-in pays at most the reward item, the SOS offer and a treasure',
    },
    slots: {
        kind: 'gameplay',
        limit: 'SAVE_SLOT_IDS.length',
        why: `one parked copy per other save slot (${SAVE_SLOT_IDS.length} slots)`,
    },
};

/**
 * The lists that have no keeper yet. This only shrinks: giving one a keeper
 * takes it off, and a new list is never added here (give it a keeper).
 */
const KNOWN_GAPS: string[] = [];

interface Collection {
    kind: 'array' | 'record';
    /** An array's `max`, when the schema sets one. */
    max: number | null;
}

/** The parts of a zod 4 schema's definition this walk reads. */
interface SchemaDef {
    type: string;
    shape?: Record<string, z.ZodType>;
    element?: z.ZodType;
    valueType?: z.ZodType;
    innerType?: z.ZodType;
    options?: z.ZodType[];
    in?: z.ZodType;
    left?: z.ZodType;
    right?: z.ZodType;
    checks?: { _zod: { def: { check: string; maximum?: number } } }[];
}

function defOf(schema: z.ZodType): SchemaDef {
    return (schema as unknown as { _zod: { def: SchemaDef } })._zod.def;
}

/** Wrappers whose content is the schema that matters. */
const WRAPPERS = new Set([
    'optional',
    'nullable',
    'default',
    'prefault',
    'readonly',
    'catch',
    'nonoptional',
]);

/** Leaves: nothing a list can hide inside. */
const LEAVES = new Set([
    'string',
    'number',
    'int',
    'boolean',
    'bigint',
    'literal',
    'enum',
    'null',
    'undefined',
    'unknown',
    'any',
    'custom',
    'date',
    'template_literal',
]);

/** Every array and record in `schema`, by path: `a.b`, `a[]` for an array's items, `a{}` for a record's values. */
function collections(schema: z.ZodType, path = '', found = new Map<string, Collection>()) {
    const def = defOf(schema);
    if (LEAVES.has(def.type)) return found;
    if (WRAPPERS.has(def.type)) return collections(def.innerType!, path, found);
    switch (def.type) {
        case 'object':
            for (const [key, value] of Object.entries(def.shape!))
                collections(value, path ? `${path}.${key}` : key, found);
            return found;
        case 'array': {
            const max = def.checks?.find(check => check._zod.def.check === 'max_length');
            found.set(path, { kind: 'array', max: max?._zod.def.maximum ?? null });
            return collections(def.element!, `${path}[]`, found);
        }
        case 'record':
            found.set(path, { kind: 'record', max: null });
            return collections(def.valueType!, `${path}{}`, found);
        case 'union':
            for (const option of def.options!) collections(option, path, found);
            return found;
        case 'pipe':
            return collections(def.in!, path, found);
        case 'intersection':
            collections(def.left!, path, found);
            return collections(def.right!, path, found);
        default:
            // A tuple, a lazy, a map or a set: a shape this walk cannot see
            // into is a list it cannot vouch for. Teach it the shape.
            throw new Error(`save-keepers: cannot walk a ${def.type} at ${path || '(root)'}`);
    }
}

void describe('save keepers: every list in the save has one', () => {
    const found = collections(PmdSaveBlobSchema);

    void it('finds the lists it should (the walk sees the whole blob)', () => {
        for (const path of ['roster', 'storage', 'missions', 'profile.story.beats', 'slots'])
            assert.ok(found.has(path), path);
    });

    void it('lists a keeper for every array and record in the save, and none that is gone', () => {
        const unlisted = [...found.keys()].filter(path => !(path in KEEPERS));
        assert.deepEqual(
            unlisted,
            [],
            'A list or record was added to the save with no keeper. Say what keeps it under its ' +
                'bound in normal play (SAVE_LIMITS in save-schema.ts names the three kinds), add ' +
                "the keeper's guard test, and list it in KEEPERS here.",
        );
        const gone = Object.keys(KEEPERS).filter(path => !found.has(path));
        assert.deepEqual(gone, [], 'KEEPERS lists a path the save no longer has: drop it');
    });

    void it('applies the bound each keeper is stated against', () => {
        for (const [path, keeper] of Object.entries(KEEPERS)) {
            if (keeper.kind === 'none' || keeper.max === undefined) continue;
            const collection = found.get(path);
            assert.equal(collection?.kind, 'array', path);
            assert.equal(collection.max, keeper.max, `${path} is bounded by ${keeper.limit}`);
        }
        // Every array is bounded, and states that bound here.
        for (const [path, collection] of found) {
            if (collection.kind !== 'array') continue;
            assert.notEqual(collection.max, null, `${path} has no max`);
            const keeper = KEEPERS[path] as Keeper | undefined;
            assert.ok(keeper && keeper.kind !== 'none' && keeper.max !== undefined, `${path} names no max`);
        }
    });

    void it('has no list without a keeper beyond the known gaps, and that list only shrinks', () => {
        const none = Object.entries(KEEPERS)
            .filter(([, keeper]) => keeper.kind === 'none')
            .map(([path]) => path);
        assert.deepEqual(none, KNOWN_GAPS);
    });
});
