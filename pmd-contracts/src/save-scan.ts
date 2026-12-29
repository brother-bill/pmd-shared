import { z } from 'zod';
import { SAVE_PLAUSIBILITY_RATES, checkSavePlausibility } from './save-plausibility';
import type { SavePlausibilityCode, SavePlausibilityFlag } from './save-plausibility';
import { PmdSaveBlobSchema } from './save-schema';
import type { SaveClamp } from './save-schema';
import { SaveStampSchema, saveBaseFigures } from './save-signature';
import type { SaveBaseFigures, SaveSignatureCheck } from './save-signature';
import { saveSlotOf } from './save-slots';
import { ROSTER_IQ_MAX, STAT_BOOST_KEYS, isStatBoostInRange, levelForXp, statBoostMax } from './save-values';

/**
 * Save scan rules: what api-time and the client both run over a save, in two
 * steps.
 *
 * 1. `clampImpossibleSave` runs on the raw JSON BEFORE `PmdSaveBlobSchema`
 *    parses it, and pulls back into range the values the schema (or a game
 *    constant) calls impossible. Without it `PUT /pmd/save` refuses a level
 *    101 save with a 400 and the save simply stops syncing; with it the save
 *    is stored clamped (`SaveResponse.adjusted`) and the clamp is a reason.
 * 2. `scanSave` describes what about a save deserves a look: the clamps, the
 *    lineage stamp, figures grown faster than play allows since the verified
 *    base (#5940's `checkSavePlausibility` for money, the bank and EXP), item
 *    quantities past the population, and roster values outside their limits
 *    (save-values.ts), which `scanSaveValues` also runs alone.
 *
 * DESCRIBES ONLY: nothing here sanctions, refuses or hides anything. A reason
 * is a signal on the admin scale (`info` | `warn` | `high`), and a person
 * decides what it means.
 *
 * Read as defensively as `save-progress.ts` and `save-signature.ts`: a field
 * of the wrong type counts as nothing, and neither function throws on any
 * input. Pure and browser-safe: no clock, no IO, no Node.
 */

// ── clamping ────────────────────────────────────────────────────────────────

/**
 * The ranges a clamp pulls a value into: the schema's own bounds
 * (save-schema.ts), restated as numbers so the clamp and the schema are read
 * side by side. A bound changed there is changed here.
 */
const CLAMP_RANGE = {
    /** `PmdRosterEntrySchema.level`: `pmd-online`'s `MAX_LEVEL`. */
    level: { min: 1, max: 100 },
    /** `PmdRosterEntrySchema.dexNo`: the National Dex's last number. */
    dexNo: { min: 0, max: 1025 },
    /** `PmdProgressSchema.highestUnlockedIndex`. */
    highestUnlockedIndex: { min: 1, max: 105 },
    /** `PmdRosterEntrySchema.moves` and `.pp`: a Pokémon knows four moves. */
    movesMax: 4,
    /** `PmdRosterEntrySchema.moveLinks`: one flag per gap between four moves. */
    moveLinksMax: 3,
} as const;

/**
 * `clampImpossibleSave`'s answer: the save with every impossible value
 * clamped (a new object, the input untouched; still raw JSON, for the schema
 * to parse), and what was clamped, in blob order.
 */
export interface SaveClampResult {
    readonly blob: unknown;
    readonly clamps: SaveClamp[];
}

/**
 * Clamp the values in a raw save that the schema or the game's constants call
 * impossible, so the save parses instead of being refused whole:
 *
 * - a roster entry's `level` to 1–100 and `dexNo` to 0–1025;
 * - a roster entry's `moves` and `pp` to their first four, and `moveLinks` to
 *   the three gaps between them (the clamp records the lengths, at
 *   `roster.N.moves.length`);
 * - a negative `profile.money`, `profile.bankMoney`, bag `qty` or storage
 *   `qty` to 0. A bag stack clamped to 0 is dropped from the bag, which holds
 *   no empty stacks (`PmdBagEntrySchema.qty` is positive); its clamp keeps
 *   the path it had in the save as pushed;
 * - `progress.highestUnlockedIndex` to 1–105.
 *
 * Bag and storage stacks are NOT clamped to a stack size: core holds no stack
 * cap (99 is pmd-online's `BALANCE.itemStackCap`, quoted in prose only, and a
 * bag row may hold several stacks of one item), so no stack size is
 * impossible here.
 *
 * Only numbers are clamped. A value of the wrong type (a string level, a
 * moves object) is left as it is: it is malformed, not impossible, and the
 * schema refuses it as before. A save that is not an object comes back as is,
 * with no clamps.
 */
export function clampImpossibleSave(raw: unknown): SaveClampResult {
    const clamps: SaveClamp[] = [];
    if (!isRecord(raw)) return { blob: raw, clamps };
    const blob: Record<string, unknown> = { ...raw };

    if (isRecord(blob['profile'])) {
        const profile = { ...blob['profile'] };
        for (const key of ['money', 'bankMoney'] as const) {
            clampField(profile, key, `profile.${key}`, 0, Number.POSITIVE_INFINITY, clamps);
        }
        blob['profile'] = profile;
    }

    if (Array.isArray(blob['roster'])) {
        blob['roster'] = (blob['roster'] as unknown[]).map((value, index) => {
            const clamped = clampRosterEntry(value, `roster.${index}`);
            clamps.push(...clamped.clamps);
            return clamped.entry;
        });
    }

    if (Array.isArray(blob['bag'])) {
        const kept: unknown[] = [];
        (blob['bag'] as unknown[]).forEach((value, index) => {
            if (!isRecord(value)) {
                kept.push(value);
                return;
            }
            const row = { ...value };
            if (clampField(row, 'qty', `bag.${index}.qty`, 0, Number.POSITIVE_INFINITY, clamps)) return;
            kept.push(row);
        });
        blob['bag'] = kept;
    }

    if (Array.isArray(blob['storage'])) {
        blob['storage'] = (blob['storage'] as unknown[]).map((value, index) => {
            if (!isRecord(value)) return value;
            const row = { ...value };
            clampField(row, 'qty', `storage.${index}.qty`, 0, Number.POSITIVE_INFINITY, clamps);
            return row;
        });
    }

    if (isRecord(blob['progress'])) {
        const progress = { ...blob['progress'] };
        const range = CLAMP_RANGE.highestUnlockedIndex;
        clampField(progress, 'highestUnlockedIndex', 'progress.highestUnlockedIndex', range.min, range.max, clamps);
        blob['progress'] = progress;
    }

    return { blob, clamps };
}

/** `clampRosterEntry`'s answer: the entry clamped (still raw JSON) and what was clamped. */
export interface RosterEntryClampResult {
    readonly entry: unknown;
    readonly clamps: SaveClamp[];
}

/**
 * The roster-entry part of `clampImpossibleSave`, alone, so a whole save
 * (`PUT /pmd/save`) and one changed entry (`POST /pmd/roster/changes`,
 * `roster-rows.ts`) run one rule: `level` to 1–100, `dexNo` to 0–1025,
 * `moves` and `pp` to their first four, `moveLinks` to its first three. Each
 * clamp's path is `at` and the field (`roster.3.level` for a save's fourth
 * entry); `at` empty, the field alone. As `clampImpossibleSave`: a new
 * object, the input untouched; only numbers and over-long lists are clamped;
 * anything not an object comes back as it is, with no clamps.
 */
export function clampRosterEntry(raw: unknown, at = ''): RosterEntryClampResult {
    const clamps: SaveClamp[] = [];
    if (!isRecord(raw)) return { entry: raw, clamps };
    const entry: Record<string, unknown> = { ...raw };
    const path = (field: string) => (at === '' ? field : `${at}.${field}`);
    clampField(entry, 'dexNo', path('dexNo'), CLAMP_RANGE.dexNo.min, CLAMP_RANGE.dexNo.max, clamps);
    clampField(entry, 'level', path('level'), CLAMP_RANGE.level.min, CLAMP_RANGE.level.max, clamps);
    const { movesMax, moveLinksMax } = CLAMP_RANGE;
    for (const [key, max] of [['moves', movesMax], ['pp', movesMax], ['moveLinks', moveLinksMax]] as const) {
        const list = entry[key];
        if (Array.isArray(list) && list.length > max) {
            entry[key] = list.slice(0, max);
            clamps.push({ path: path(`${key}.length`), before: list.length, after: max });
        }
    }
    return { entry, clamps };
}

/**
 * Clamp `record[key]` into `min`–`max` when it is a finite number outside
 * it, recording the clamp. True when it clamped.
 */
function clampField(
    record: Record<string, unknown>,
    key: string,
    path: string,
    min: number,
    max: number,
    clamps: SaveClamp[],
): boolean {
    const before = record[key];
    if (typeof before !== 'number' || !Number.isFinite(before)) return false;
    const after = Math.min(max, Math.max(min, before));
    if (after === before) return false;
    record[key] = after;
    clamps.push({ path, before, after });
    return true;
}

// ── the reasons ─────────────────────────────────────────────────────────────

/**
 * Every reason `scanSave` can give. Closed and stable: a reader (the admin
 * signals, the client) switches on these, and a new rule adds a code here.
 *
 * - `impossible-value`: `clampImpossibleSave` clamped something. `high`.
 * - `stamp-signature-mismatch`: the save's `verifiedBase` claims a signature
 *   that does not hold. `high`.
 * - `stamp-unsigned`: the save carries no `verifiedBase`. `info`: every save
 *   from before #5690, and every save from a server with no signing key.
 * - `money-gain`, `bank-gain`, `xp-gain`: `checkSavePlausibility`'s
 *   `money-rate`, `bank-rate` and `xp-rate` against the verified base. `warn`.
 * - `roster-gain`, `shiny-gain`: the roster and the shiny count grew past
 *   `SAVE_SCAN_LIMITS` since the verified base. `warn`.
 * - `unlock-gain`: `highestUnlockedIndex` grew past `SAVE_SCAN_LIMITS` since
 *   the verified base. `info`: one rank-up opens whole regions at once, so an
 *   honest save can jump dozens of indices in a minute.
 * - `saved-in-future`: the save is stamped later than the reader's clock
 *   allows (`checkSavePlausibility`'s flag of the same name), which would
 *   stretch every allowance above. `warn`. Only with `context.now`.
 * - `item-quantity-outlier`: one item's quantity is over the population's
 *   given percentile. `warn`. Only with `context.population`.
 * - `stat-boost-range`: Pokémon with a permanent stat boost outside 0 to
 *   `statBoostMax`. `warn` for a boost below 0 or any Speed boost; `info` when
 *   every one is only over its limit (`OVER_LIMIT_BOOST_SEVERITY`).
 * - `iq-range`: Pokémon with more IQ than `ROSTER_IQ_MAX`. `warn`.
 * - `level-xp-mismatch`: Pokémon at a level their EXP does not give. `info`.
 *
 * The last three need no base, and each is one reason for the whole save: its
 * evidence is a `ValueEvidence`.
 */
export const SAVE_SCAN_REASON_CODES = [
    'impossible-value',
    'stamp-signature-mismatch',
    'stamp-unsigned',
    'money-gain',
    'bank-gain',
    'xp-gain',
    'roster-gain',
    'shiny-gain',
    'unlock-gain',
    'saved-in-future',
    'item-quantity-outlier',
    'stat-boost-range',
    'iq-range',
    'level-xp-mismatch',
] as const;
export const SaveScanReasonCodeSchema = z.enum(SAVE_SCAN_REASON_CODES);
export type SaveScanReasonCode = (typeof SAVE_SCAN_REASON_CODES)[number];

/**
 * How much a reason deserves a look: the admin signals' scale
 * (`PmdAdminSignalSeverity`, `@singularity/contracts`). `info`: worth
 * knowing, explains itself. `warn`: unusual, with an innocent reading.
 * `high`: hard to explain without tampering or a bug. None is a sanction.
 */
export const SaveScanSeveritySchema = z.enum(['info', 'warn', 'high']);
export type SaveScanSeverity = z.infer<typeof SaveScanSeveritySchema>;

/**
 * One reason: a stable `code`, its `severity`, a one-line English `summary`,
 * and the facts it rests on (`evidence`, keys by code), so it maps onto an
 * admin signal as it stands.
 */
export const SaveScanReasonSchema = z.object({
    code: SaveScanReasonCodeSchema,
    severity: SaveScanSeveritySchema,
    summary: z.string(),
    evidence: z.record(z.string(), z.unknown()),
});
export type SaveScanReason = z.infer<typeof SaveScanReasonSchema>;

/**
 * `scanSave`'s answer. `flagged` when any reason is `warn` or `high`; a save
 * whose only reasons are `info` (an unsigned stamp, an unlock jump) is `clean`.
 */
export const SaveScanResultSchema = z.object({
    verdict: z.enum(['clean', 'flagged']),
    reasons: z.array(SaveScanReasonSchema),
});
export type SaveScanResult = z.infer<typeof SaveScanResultSchema>;

// ── the thresholds ──────────────────────────────────────────────────────────

/**
 * Every threshold the scan applies, in one place.
 *
 * A figure is over when it grew by more than `burst + perHour × hours` since
 * the verified base, `hours` being the real time between the base's `savedAt`
 * and the save's (0 when the save is stamped earlier, or either is
 * unreadable).
 *
 * - `money`, `bank`, `totalXp`: `SAVE_PLAUSIBILITY_RATES`, which
 *   `checkSavePlausibility` applies (with its adjustments: a bank withdrawal
 *   is not income, and EXP is counted for the Pokémon the base held). They
 *   are listed here, not restated: tune them there.
 * - `rosterSize`: recruits arrive one floor at a time (a wild recruit, a
 *   pond catch, a boss), and in batches from outside (vault withdrawals,
 *   brobot, Minecraft, gifts). 60 an hour is one every other floor at the
 *   plausibility pace's 144 floors an hour; the burst is a sitting's batch.
 * - `shinyCount`: a wild coat is 1 in 256 (`ACQUISITION_CATALOG.rareCoatChance`)
 *   and the raid's prize is one a week, so a few an hour is already generous;
 *   the burst is a sealed batch from elsewhere.
 * - `highestUnlockedIndex`: an index moves by clears, a clear every eight
 *   floors (18 an hour at the plausibility pace), and one clear can open
 *   several dungeons of the progression web, so two indices a clear. A
 *   rank-up opens whole regions past any such pace, which is why
 *   `unlock-gain` is only `info`.
 *
 * Loose on purpose, like the plausibility rates: they find absurd saves, not
 * fast players. These three are this file's, not the game's, and the owner
 * may retune them.
 */
export const SAVE_SCAN_LIMITS = {
    money: SAVE_PLAUSIBILITY_RATES.money,
    bank: SAVE_PLAUSIBILITY_RATES.bank,
    totalXp: SAVE_PLAUSIBILITY_RATES.xp,
    rosterSize: { burst: 50, perHour: 60 },
    shinyCount: { burst: 5, perHour: 4 },
    highestUnlockedIndex: { burst: 10, perHour: 36 },
    /** The most clamps an `impossible-value` reason lists in its evidence (its `count` is all of them). */
    clampEvidenceMax: 20,
    /** The most Pokémon a roster value reason lists in its evidence (its `count` is all of them). */
    valueEvidenceMax: 5,
} as const;

/**
 * How much a boost that is only over its limit says. `info` while the game
 * does not hold boosts to `STAT_TOTAL_MAX` itself; `warn` once it does.
 */
const OVER_LIMIT_BOOST_SEVERITY: SaveScanSeverity = 'info';

// ── the context ─────────────────────────────────────────────────────────────

/**
 * A verified figure set the reader holds for this slot: the figures
 * (`saveBaseFigures`) of a save the server stored and trusts, and when that
 * save was stamped.
 */
export interface SaveScanPrevious {
    readonly figures: SaveBaseFigures;
    readonly savedAt: string;
}

/**
 * The population's item quantities at one percentile: `itemQuantity[itemId]`
 * is the quantity (`saveItemQuantities`, so both sides count alike) that
 * `percentile` per cent of saves hold at most, e.g. `{ percentile: 99,
 * itemQuantity: { 'oran-berry': 140 } }`. An item it does not name is not
 * judged.
 */
export interface SaveScanPopulation {
    readonly percentile: number;
    readonly itemQuantity: Readonly<Record<string, number>>;
}

/**
 * What the reader knows beside the save. Every field is optional; a rule
 * whose input is missing does not run.
 *
 * - `previous`: the verified figure set to diff against. Absent, the save's
 *   own `verifiedBase` stamp is the base, unless its signature is known not
 *   to hold.
 * - `population`: item quantity percentiles.
 * - `clamps`: what the caller's own `clampImpossibleSave` clamped before this
 *   scan, when it scans the save as stored rather than as pushed. Added to
 *   whatever this scan's own clamp pass finds.
 * - `stampCheck`: `verifySaveStamp`'s answer for the save's `verifiedBase`
 *   (it needs the keyring and is async, so the caller runs it). Absent, the
 *   scan judges only the shape: no stamp is `unsigned`, a stamp that does not
 *   parse is `signature-mismatch`, a well-formed one is not judged.
 * - `handedOverPoke`: Poké the server knows it handed this save since the
 *   base (a money gift, a vault withdrawal). `money-gain` and `bank-gain`
 *   are judged without it (`SavePlausibilityInput.handedOverPoke`), and
 *   their evidence names it.
 * - `now`: the reader's clock, for `saved-in-future`.
 */
export interface SaveScanContext {
    readonly previous?: SaveScanPrevious | null;
    readonly population?: SaveScanPopulation | null;
    readonly clamps?: readonly SaveClamp[];
    readonly stampCheck?: SaveSignatureCheck;
    readonly handedOverPoke?: number;
    readonly now?: Date;
}

// ── the scan ────────────────────────────────────────────────────────────────

/** The plausibility flags the scan turns into reasons, and the code each becomes. */
const PLAUSIBILITY_REASONS: Partial<Record<SavePlausibilityCode, { code: SaveScanReasonCode; what: string }>> = {
    'money-rate': { code: 'money-gain', what: 'Poké on hand' },
    'bank-rate': { code: 'bank-gain', what: 'The Persian Bank' },
    'xp-rate': { code: 'xp-gain', what: "The roster's EXP" },
};

/**
 * Scan a save (raw, as pushed or as stored) and say what about it deserves a
 * look, in a stable order: clamps, the stamp, figure gains, the clock, items,
 * roster values.
 * Never throws; a save that is not a save object is scanned as an empty one.
 *
 * The save is clamped first (`clampImpossibleSave`), and every later rule
 * reads the clamped save. Money, bank and EXP gains need the clamped save to
 * parse (`checkSavePlausibility` reads a typed blob); one that does not is
 * refused by `PUT /pmd/save` anyway, and the other rules still run.
 */
export function scanSave(save: unknown, context: SaveScanContext = {}): SaveScanResult {
    const reasons: SaveScanReason[] = [];
    const { blob, clamps: found } = clampImpossibleSave(save);

    const clamps = [...(context.clamps ?? []), ...found];
    if (clamps.length > 0) {
        reasons.push({
            code: 'impossible-value',
            severity: 'high',
            summary: `${clamps.length} impossible ${clamps.length === 1 ? 'value' : 'values'} clamped (${clamps[0].path} first)`,
            evidence: { count: clamps.length, clamps: clamps.slice(0, SAVE_SCAN_LIMITS.clampEvidenceMax) },
        });
    }

    const stamp = recordOf(blob)['verifiedBase'];
    const stampCheck = context.stampCheck ?? stampShape(stamp);
    if (stampCheck === 'signature-mismatch') {
        reasons.push({
            code: 'stamp-signature-mismatch',
            severity: 'high',
            summary: 'The verified-base stamp claims a signature that does not hold',
            evidence: { stampCheck },
        });
    } else if (stampCheck === 'unsigned') {
        reasons.push({
            code: 'stamp-unsigned',
            severity: 'info',
            summary: 'The save carries no verified-base stamp',
            evidence: { stampCheck },
        });
    }

    const base = context.previous ?? (stampCheck === 'signature-mismatch' ? null : stampBase(stamp));
    const parsed = PmdSaveBlobSchema.safeParse(blob);
    if (parsed.success) {
        const file = parsed.data;
        const flags = checkSavePlausibility({
            file,
            base: base ? { figures: base.figures, savedAt: base.savedAt, slot: saveSlotOf(file) } : null,
            // Without a reader's clock, the file's own stamp: `saved-in-future` cannot fire against it.
            now: context.now ?? new Date(Date.parse(file.savedAt)),
            handedOverPoke: context.handedOverPoke,
        });
        if (base) reasons.push(...plausibilityGains(flags, base, file.savedAt, wholeOf(context.handedOverPoke)));
        if (context.now) reasons.push(...futureReasons(flags));
    }
    if (base) reasons.push(...figureGains(blob, base));

    if (context.population) reasons.push(...itemOutliers(blob, context.population));

    reasons.push(...valueReasons(blob));
    return resultOf(reasons);
}

/**
 * Only the rules about the values a save holds (`stat-boost-range`,
 * `iq-range`, `level-xp-mismatch`), for a stored save: no base, stamp, clock
 * or population is read, so it answers the same whenever it is run. Never
 * throws.
 */
export function scanSaveValues(save: unknown): SaveScanResult {
    return resultOf(valueReasons(save));
}

function resultOf(reasons: SaveScanReason[]): SaveScanResult {
    return { verdict: reasons.some(reason => reason.severity !== 'info') ? 'flagged' : 'clean', reasons };
}

/** A stamp's signature, judged by shape alone (no keyring): see `SaveScanContext.stampCheck`. */
function stampShape(stamp: unknown): SaveSignatureCheck | undefined {
    if (stamp === undefined || stamp === null) return 'unsigned';
    return SaveStampSchema.safeParse(stamp).success ? undefined : 'signature-mismatch';
}

/** The base a well-formed stamp names; null for none or a malformed one. */
function stampBase(stamp: unknown): SaveScanPrevious | null {
    const parsed = SaveStampSchema.safeParse(stamp);
    return parsed.success ? { figures: parsed.data.figures, savedAt: parsed.data.savedAt } : null;
}

function plausibilityGains(
    flags: SavePlausibilityFlag[],
    base: SaveScanPrevious,
    savedAt: string,
    handedOverPoke: number,
): SaveScanReason[] {
    const hours = hoursBetween(base.savedAt, savedAt);
    const reasons: SaveScanReason[] = [];
    for (const flag of flags) {
        const rule = PLAUSIBILITY_REASONS[flag.code];
        if (!rule) continue;
        reasons.push({
            code: rule.code,
            severity: 'warn',
            summary: `${rule.what} grew from ${String(flag.base)} to ${String(flag.file)} in ${describeHours(hours)}, past ${String(flag.limit)}`,
            evidence: {
                field: flag.field, base: flag.base, file: flag.file, limit: flag.limit ?? null, hours, note: flag.note,
                ...(handedOverPoke > 0 && flag.code !== 'xp-rate' ? { handedOverPoke } : {}),
            },
        });
    }
    return reasons;
}

function futureReasons(flags: SavePlausibilityFlag[]): SaveScanReason[] {
    return flags
        .filter(flag => flag.code === 'saved-in-future')
        .map(flag => ({
            code: 'saved-in-future' as const,
            severity: 'warn' as const,
            summary: `The save is stamped ${String(flag.file)}, later than now allows`,
            evidence: { savedAt: flag.file, latest: flag.limit ?? null },
        }));
}

/** The figures this file judges itself, how each reads, and how much a gain past its limit says. */
const FIGURE_RULES = [
    { code: 'roster-gain', figure: 'rosterSize', severity: 'warn', what: 'The roster' },
    { code: 'shiny-gain', figure: 'shinyCount', severity: 'warn', what: 'The shiny count' },
    { code: 'unlock-gain', figure: 'highestUnlockedIndex', severity: 'info', what: 'The highest unlocked dungeon index' },
] as const;

function figureGains(blob: unknown, base: SaveScanPrevious): SaveScanReason[] {
    const now = saveBaseFigures(blob);
    const hours = hoursBetween(base.savedAt, recordOf(blob)['savedAt']);
    const reasons: SaveScanReason[] = [];
    for (const rule of FIGURE_RULES) {
        const was = wholeOf(base.figures[rule.figure]);
        const is = now[rule.figure];
        const { burst, perHour } = SAVE_SCAN_LIMITS[rule.figure];
        const allowed = burst + perHour * hours;
        if (is - was > allowed) {
            const limit = Math.floor(was + allowed);
            reasons.push({
                code: rule.code,
                severity: rule.severity,
                summary: `${rule.what} grew from ${was} to ${is} in ${describeHours(hours)}, past ${limit}`,
                evidence: { figure: rule.figure, base: was, file: is, limit, hours },
            });
        }
    }
    return reasons;
}

/**
 * How many of each item a save holds: bag and storage quantities (storage's
 * locked over-cap bin included) and one per held item. Read defensively; a
 * malformed row counts as nothing. Exported so a population's percentiles
 * (`SaveScanPopulation`) are counted the same way the scan counts.
 */
export function saveItemQuantities(save: unknown): Map<string, number> {
    const blob = recordOf(save);
    const totals = new Map<string, number>();
    const add = (itemId: unknown, qty: number) => {
        if (typeof itemId !== 'string' || qty <= 0) return;
        totals.set(itemId, (totals.get(itemId) ?? 0) + qty);
    };
    for (const row of arrayOf(blob['bag'])) {
        const record = recordOf(row);
        add(record['itemId'], wholeOf(record['qty']));
    }
    for (const row of arrayOf(blob['storage'])) {
        const record = recordOf(row);
        add(record['itemId'], wholeOf(record['qty']) + wholeOf(record['lockedQty']));
    }
    for (const entry of arrayOf(blob['roster'])) add(recordOf(entry)['heldItem'], 1);
    return totals;
}

function itemOutliers(blob: unknown, population: SaveScanPopulation): SaveScanReason[] {
    const reasons: SaveScanReason[] = [];
    const thresholds = recordOf(population.itemQuantity);
    for (const [itemId, quantity] of saveItemQuantities(blob)) {
        if (!Object.prototype.hasOwnProperty.call(thresholds, itemId)) continue;
        const threshold = thresholds[itemId];
        if (typeof threshold !== 'number' || !Number.isFinite(threshold) || quantity <= threshold) continue;
        reasons.push({
            code: 'item-quantity-outlier',
            severity: 'warn',
            summary: `${quantity} × ${itemId}, over the ${population.percentile}th percentile's ${threshold}`,
            evidence: { itemId, quantity, threshold, percentile: population.percentile },
        });
    }
    return reasons;
}

// ── roster values ───────────────────────────────────────────────────────────

/** One value outside its range. `limit` is the bound crossed; for a level, the level its EXP gives. */
interface ValueFinding {
    readonly index: number;
    readonly id: unknown;
    readonly species: unknown;
    readonly field: string;
    readonly value: number;
    readonly limit: number;
}

/**
 * A roster value reason's evidence: how many Pokémon (`count`) and values
 * (`values`) are outside, the value furthest from its limit (`worst`), and
 * the first `valueEvidenceMax` Pokémon in roster order (`first`), each with
 * its own furthest value.
 */
interface ValueEvidence extends Record<string, unknown> {
    readonly count: number;
    readonly values: number;
    readonly worst: ValueFinding;
    readonly first: readonly ValueFinding[];
}

/** The roster value reasons, each at most once, over a raw save. */
function valueReasons(save: unknown): SaveScanReason[] {
    const boosts: ValueFinding[] = [];
    const iqs: ValueFinding[] = [];
    const levels: ValueFinding[] = [];
    arrayOf(recordOf(save)['roster']).forEach((raw, index) => {
        const entry = recordOf(raw);
        const found = (field: string, value: number, limit: number): ValueFinding =>
            ({ index, id: entry['id'] ?? null, species: entry['species'] ?? null, field, value, limit });

        const statBoosts = recordOf(entry['statBoosts']);
        for (const stat of STAT_BOOST_KEYS) {
            const boost = statBoosts[stat];
            if (!isFiniteNumber(boost) || isStatBoostInRange(stat, boost)) continue;
            boosts.push(found(`statBoosts.${stat}`, boost, boost < 0 ? 0 : statBoostMax(stat)));
        }

        const iq = entry['iq'];
        if (isFiniteNumber(iq) && iq > ROSTER_IQ_MAX) iqs.push(found('iq', iq, ROSTER_IQ_MAX));

        // A recruit joins with no EXP, whatever its level.
        const { level, xp } = entry;
        if (isFiniteNumber(level) && isFiniteNumber(xp) && xp > 0) {
            const reached = levelForXp(xp);
            if (reached !== level) levels.push(found('level', level, reached));
        }
    });

    const onlyOverLimit = boosts.every(({ field, value }) => value > 0 && field !== 'statBoosts.speed');
    return [
        ...valueReason('stat-boost-range', onlyOverLimit ? OVER_LIMIT_BOOST_SEVERITY : 'warn', boosts, 'a stat boost outside its limits'),
        ...valueReason('iq-range', 'warn', iqs, 'IQ over its limit'),
        ...valueReason('level-xp-mismatch', 'info', levels, 'a level its EXP does not give'),
    ];
}

function valueReason(
    code: SaveScanReasonCode,
    severity: SaveScanSeverity,
    findings: readonly ValueFinding[],
    what: string,
): SaveScanReason[] {
    if (findings.length === 0) return [];
    const furthest = new Map<number, ValueFinding>();
    for (const finding of findings) {
        const known = furthest.get(finding.index);
        if (!known || distance(finding) > distance(known)) furthest.set(finding.index, finding);
    }
    const pokemon = [...furthest.values()];
    const worst = pokemon.reduce((most, finding) => (distance(finding) > distance(most) ? finding : most));
    const evidence: ValueEvidence = {
        count: pokemon.length,
        values: findings.length,
        worst,
        first: pokemon.slice(0, SAVE_SCAN_LIMITS.valueEvidenceMax),
    };
    return [{
        code,
        severity,
        summary: `${pokemon.length} Pokémon with ${what} (worst: ${worst.field} ${worst.value}, ${code === 'level-xp-mismatch' ? 'EXP gives' : 'limit'} ${worst.limit})`,
        evidence,
    }];
}

const distance = ({ value, limit }: ValueFinding): number => Math.abs(value - limit);

// ── reading ─────────────────────────────────────────────────────────────────

const MS_PER_HOUR = 3_600_000;

/** Real hours from `from` to `to`; 0 when either is unreadable or `to` is earlier (as the plausibility rates read it). */
function hoursBetween(from: unknown, to: unknown): number {
    const start = typeof from === 'string' ? Date.parse(from) : Number.NaN;
    const end = typeof to === 'string' ? Date.parse(to) : Number.NaN;
    if (!Number.isFinite(start) || !Number.isFinite(end) || end <= start) return 0;
    return (end - start) / MS_PER_HOUR;
}

function describeHours(hours: number): string {
    if (hours <= 0) return 'no time at all';
    if (hours < 1) return `${Math.max(1, Math.round(hours * 60))} minutes`;
    return `${Math.round(hours * 10) / 10} hours`;
}

function isRecord(value: unknown): value is Record<string, unknown> {
    return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function recordOf(value: unknown): Record<string, unknown> {
    return isRecord(value) ? value : {};
}

function arrayOf(value: unknown): readonly unknown[] {
    return Array.isArray(value) ? value : [];
}

function isFiniteNumber(value: unknown): value is number {
    return typeof value === 'number' && Number.isFinite(value);
}

function wholeOf(value: unknown): number {
    return isFiniteNumber(value) && value > 0 ? value : 0;
}
