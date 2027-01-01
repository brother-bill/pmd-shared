import { FORMER_PIT_MINI_BOSSES, LEGALITY_TABLE, type LegalGate } from './legality-table.generated';
import { pitDungeonOn, type PitRunOrder } from './pit-order';
import { rankTierForRp } from './register';
import { mixSeed, mulberry32 } from './rng';
import type { PmdSaveBlob } from './save-schema';
import { isPitMiniBossFloor, PIT_BOSS_INTERVAL, PIT_MINI_BOSS_INTERVAL } from './unlock-ledger';

/**
 * Reading the legality table (legality-table.generated.ts) against a save:
 * which gates its progress has opened, and where each guardian can come from.
 * What `checkSavePlausibility` asks when it judges a boss, raid or pond
 * recruit by the save's story progress.
 *
 * Pure and browser-safe: no clock, no IO, no Node.
 */

/**
 * The player state a gate reads, built from a save the way pmd-online's
 * `buildGateSnapshot` (gate-snapshot.ts) builds it from the client's
 * database: beats and choices without their `spine.` storage prefix, a clear
 * count of 1 for every cleared dungeon (counts are not persisted), the rank
 * tier from the rank points, and the regions arrived at. Keys and tokens are
 * empty, as the client's are.
 */
export interface LegalitySnapshot {
    readonly beats: ReadonlySet<string>;
    readonly choices: Readonly<Record<string, string>>;
    readonly cleared: ReadonlySet<string>;
    readonly rankTier: number;
    readonly regions: ReadonlySet<string>;
}

function stripSpine(key: string): string {
    return key.startsWith('spine.') ? key.slice('spine.'.length) : key;
}

export function legalitySnapshot(save: PmdSaveBlob): LegalitySnapshot {
    const story = save.profile.story;
    const rankPoints = save.profile.rankPoints;
    return {
        beats: new Set(
            Object.entries(story?.beats ?? {})
                .filter(([, done]) => done === true)
                .map(([key]) => stripSpine(key)),
        ),
        choices: Object.fromEntries(
            Object.entries(story?.choices ?? {}).map(([key, option]) => [stripSpine(key), option]),
        ),
        cleared: new Set(save.progress.clearedIds),
        rankTier: rankTierForRp(typeof rankPoints === 'number' && Number.isFinite(rankPoints) ? rankPoints : 0),
        regions: new Set(save.progress.arrivedRegionIds ?? []),
    };
}

/** pmd-online's `evaluateGate`, over a `LegalitySnapshot`. */
export function legalGateOpen(gate: LegalGate, snapshot: LegalitySnapshot): boolean {
    switch (gate.kind) {
        case 'beat':
            return snapshot.beats.has(gate.beat);
        case 'cleared':
            // Every clear counts once, as in the client's snapshot.
            return snapshot.cleared.has(gate.dungeonId) && (gate.times ?? 1) <= 1;
        case 'region':
            return snapshot.regions.has(gate.regionId);
        case 'key':
        case 'token':
            return false;
        case 'rank':
            return snapshot.rankTier >= gate.tier;
        case 'choice':
            return snapshot.choices[gate.choiceId] === gate.is;
        case 'all':
            return gate.of.every(g => legalGateOpen(g, snapshot));
        case 'any':
            return gate.of.some(g => legalGateOpen(g, snapshot));
    }
}

/** A gate in a reviewer's words: `tiny-woods cleared`, `beat square.pond`, `rank tier 2`. */
export function describeLegalGate(gate: LegalGate): string {
    switch (gate.kind) {
        case 'beat':
            return `beat ${gate.beat}`;
        case 'cleared':
            return gate.times && gate.times > 1 ? `${gate.dungeonId} cleared ${gate.times} times` : `${gate.dungeonId} cleared`;
        case 'region':
            return `region ${gate.regionId} reached`;
        case 'key':
            return `key ${gate.keyId}`;
        case 'token':
            return `${gate.count} ${gate.tokenId}`;
        case 'rank':
            return `rank tier ${gate.tier}`;
        case 'choice':
            return `choice ${gate.choiceId} = ${gate.is}`;
        case 'all':
        case 'any': {
            const parts = gate.of.map(g => (g.kind === 'all' || g.kind === 'any' ? `(${describeLegalGate(g)})` : describeLegalGate(g)));
            return parts.join(gate.kind === 'all' ? ' and ' : ' or ');
        }
    }
}

/** Where a boss recruit of one species can honestly come from, and what opens it. */
export interface GuardianSource {
    readonly kind: 'revisit' | 'pit' | 'pit-mini-boss';
    /** The guardian's dungeon (`revisit`), or the dungeon whose segment the Pit floor is in (the other two). */
    readonly dungeon: string;
    /**
     * The first Pit floor in that segment whose trial (`pit`) or mini boss
     * (`pit-mini-boss`) can be this species in the fixed order
     * (`PIT_ORDER_FIXED`). Absent for one only an order of the day puts there.
     */
    readonly floor?: number;
    /** The coats it joins in here: `shiny` for a Pit trial and a boss that fights as a group; `any` for the Pit's mini bosses. */
    readonly joins: 'any' | 'shiny';
    readonly gate: LegalGate;
}

/** Which segment of the Pit `floor` is in, in the fixed order: an index into `guardians` (pmd-online's `pitSegmentDef`). */
function pitSegmentOf(floor: number): number {
    return Math.floor((floor - 1) / LEGALITY_TABLE.pit.segmentFloors) % LEGALITY_TABLE.guardians.length;
}

/**
 * The table's row for the mini boss on Pit floor `floor` of a run laid out by
 * `order`. Undefined on a floor with no mini boss, and for an order that names
 * no dungeon there (`pitDungeonOn`).
 *
 * The table lists each segment's last floor, which is where every mini boss
 * is: `PIT_MINI_BOSS_INTERVAL` is a multiple of `segmentFloors`.
 */
function miniBossRow(floor: number, order: PitRunOrder): number | undefined {
    if (!isPitMiniBossFloor(floor)) return undefined;
    const dungeon = pitDungeonOn(order, floor);
    const row = LEGALITY_TABLE.guardians.findIndex(guardian => guardian.dungeon === dungeon);
    return row < 0 ? undefined : row;
}

/** `dungeon`'s mini bosses of earlier tables (`FORMER_PIT_MINI_BOSSES`), if any. */
function formerMiniBossesOf(dungeon: string) {
    return Object.prototype.hasOwnProperty.call(FORMER_PIT_MINI_BOSSES, dungeon)
        ? FORMER_PIT_MINI_BOSSES[dungeon]
        : undefined;
}

/**
 * Who the mini boss on Pit floor `floor` can be on a run laid out by `order`,
 * the fixed order by default, sorted by name: that floor's strongest wild
 * Pokémon, never a legendary (pmd-online doc 103 §2.2). The run's seed picks
 * one (`pitMiniBossesDrawn`). After them, those only an earlier table lists:
 * a game older than this table still has them. Empty on a floor with no mini
 * boss, and for an order that names no dungeon there.
 */
export function pitMiniBossesOn(floor: number, order: PitRunOrder = {}): readonly string[] {
    const row = miniBossRow(floor, order);
    if (row === undefined) return [];
    const current = LEGALITY_TABLE.pit.miniBosses[row];
    const former = formerMiniBossesOf(LEGALITY_TABLE.guardians[row].dungeon);
    return former?.miniBosses.length ? [...current, ...former.miniBosses] : current;
}

/** Salt of the stream a run's mini bosses are drawn on. */
const MINI_BOSS_STREAM = 0x3b05510;

/**
 * Who the mini boss on Pit floor `floor` is on the run built from
 * `layoutSeed` and laid out by `order`: the game's own draw
 * (`pitMiniBossSpecies`, features/dungeon/lib/pit-mini-boss.ts). One name, or
 * two where a rest floor in the segment would change who the strongest are.
 * After them, whom the same roll gives from an earlier table's lists, which a
 * game older than this table draws from. Empty where `pitMiniBossesOn` is.
 *
 * Changing the draw changes who stands on a run already under way, so the game
 * and this file only ever change together.
 */
export function pitMiniBossesDrawn(layoutSeed: number, floor: number, order: PitRunOrder = {}): readonly string[] {
    const row = miniBossRow(floor, order);
    if (row === undefined) return [];
    const roll = mulberry32(mixSeed(mixSeed(layoutSeed, MINI_BOSS_STREAM), floor))();
    const former = formerMiniBossesOf(LEGALITY_TABLE.guardians[row].dungeon);
    const draws = [...LEGALITY_TABLE.pit.miniBossDraws[row], ...(former?.miniBossDraws ?? [])];
    return [...new Set(draws.map(three => three[Math.floor(roll * three.length)]))];
}

/** `segment`'s floor in `first`, as a source carries it: left out when it has none. */
function floorOf(first: ReadonlyMap<number, number>, segment: number): { floor?: number } {
    const floor = first.get(segment);
    return floor === undefined ? {} : { floor };
}

let sourcesBySpecies: ReadonlyMap<string, readonly GuardianSource[]> | undefined;

/**
 * Every source a boss recruit can come from, by exact species, built on
 * first use:
 *
 * - `revisit`: a guardian joins at its dungeon once that is cleared
 *   (pmd-online `maybeRecruitBoss`), in its own coat or, on the visit's roll,
 *   a shiny one. In a boss that fights as a group, each shiny member joins
 *   and a plain one never does.
 * - `pit`: a trial of the Pit holds the guardian of the dungeon that floor
 *   wears, always shiny, once the Pit opens. The order of the day
 *   (pit-order.ts) can put any dungeon on any trial floor but one whose
 *   guardian fights as a group.
 * - `pit-mini-boss`: a mini boss of the Pit, in either coat, once the Pit
 *   opens. The order of the day can put any dungeon on a floor with one. Those
 *   of earlier tables count too: a save keeps who joined before.
 */
function guardianSources(): ReadonlyMap<string, readonly GuardianSource[]> {
    if (!sourcesBySpecies) {
        const table = LEGALITY_TABLE;
        const sources = new Map<string, GuardianSource[]>();
        const add = (species: string, source: GuardianSource) => {
            const list = sources.get(species) ?? [];
            list.push(source);
            sources.set(species, list);
        };
        for (const guardian of table.guardians) {
            add(guardian.species, {
                kind: 'revisit',
                dungeon: guardian.dungeon,
                joins: guardian.joins,
                gate: { kind: 'cleared', dungeonId: guardian.dungeon },
            });
        }
        // The fixed order repeats within `count` trials, the mini bosses with them.
        const count = table.guardians.length;
        const firstTrial = new Map<number, number>();
        const firstMiniBoss = new Map<number, number>();
        for (let floor = PIT_MINI_BOSS_INTERVAL; floor <= count * PIT_BOSS_INTERVAL; floor += PIT_MINI_BOSS_INTERVAL) {
            const first = isPitMiniBossFloor(floor) ? firstMiniBoss : firstTrial;
            const segment = pitSegmentOf(floor);
            if (!first.has(segment)) first.set(segment, floor);
        }
        table.guardians.forEach(({ dungeon, species, joins }, segment) => {
            // A guardian that joins in any coat fights alone (`LegalGuardian.joins`).
            if (joins === 'any') {
                add(species, { kind: 'pit', dungeon, ...floorOf(firstTrial, segment), joins: 'shiny', gate: table.opens.pit });
            }
            for (const wild of [...table.pit.miniBosses[segment], ...(formerMiniBossesOf(dungeon)?.miniBosses ?? [])]) {
                add(wild, { kind: 'pit-mini-boss', dungeon, ...floorOf(firstMiniBoss, segment), joins: 'any', gate: table.opens.pit });
            }
        });
        sourcesBySpecies = sources;
    }
    return sourcesBySpecies;
}

/** The sources a boss recruit of exactly `species` can come from; empty when no guardian or mini boss is it. */
export function guardianSourcesOf(species: string): readonly GuardianSource[] {
    return guardianSources().get(species) ?? [];
}

let legendarySet: ReadonlySet<string> | undefined;

/** Whether pmd-online counts `species` (this exact name) as a legendary or mythical. */
export function isLegalLegendary(species: string): boolean {
    legendarySet ??= new Set(LEGALITY_TABLE.legendaries);
    return legendarySet.has(species);
}

let moveSet: ReadonlySet<string> | undefined;

/** Whether some learnset names `move` (the name a roster entry holds). */
export function isLegalMove(move: string): boolean {
    moveSet ??= new Set(LEGALITY_TABLE.moves);
    return moveSet.has(move);
}
