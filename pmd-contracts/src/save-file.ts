import { z } from 'zod';
import {
    PmdSaveBlobSchema,
    SAVE_LIMITS,
    SAVE_SCHEMA_VERSION,
    SUPPORTED_SAVE_SCHEMA_VERSIONS,
    serializedSaveBytes,
} from './save-schema';
import type { PmdSaveBlob } from './save-schema';

/**
 * The `pmd-online-save` file (ticket #5526): a save as a file a player keeps,
 * the bundle cloud sync uploads wrapped in an envelope that says what the
 * file is. pmd-online writes it (Settings → Save slots, its
 * `features/settings/lib/save-file.ts`, ticket 5418), and client-time's admin
 * "Import save" reads it. One definition here, so the two cannot drift.
 *
 * The envelope:
 *
 * - `format`: always `PMD_SAVE_FILE_FORMAT`, so other JSON is told apart from
 *   a broken save file.
 * - `formatVersion`: the envelope's own shape (`PMD_SAVE_FILE_FORMAT_VERSION`).
 *   A file whose envelope is newer than this reader is refused as newer.
 * - `schemaVersion`: the save's (`SAVE_SCHEMA_VERSION`), repeated outside so a
 *   newer save is told apart from a broken one before the save is read.
 * - `exportedAt`, `teamName`: what a confirm names, read without the save.
 * - `save`: the blob, held to `PmdSaveBlobSchema`.
 *
 * Browser-safe: no Node API, as pmd-online and client-time both bundle it.
 */
export const PMD_SAVE_FILE_FORMAT = 'pmd-online-save';

/** The envelope's shape. Bumped only when the envelope itself changes. */
export const PMD_SAVE_FILE_FORMAT_VERSION = 1;

/** The key of the envelope that holds the save. */
const SAVE_KEY = 'save';

/** The keys that make a value a save file, not a blob (a blob has neither). */
const PMD_SAVE_FILE_KEYS = ['format', SAVE_KEY] as const;

const WholeVersionSchema = z.number().int().min(1);

/** The envelope as pmd-online writes it. */
export const PmdSaveFileSchema = z.object({
    format: z.literal(PMD_SAVE_FILE_FORMAT),
    formatVersion: WholeVersionSchema,
    schemaVersion: WholeVersionSchema,
    exportedAt: z.string().max(SAVE_LIMITS.stampMax),
    teamName: z.string().max(SAVE_LIMITS.teamNameMax),
    [SAVE_KEY]: PmdSaveBlobSchema,
});

export type PmdSaveFile = z.infer<typeof PmdSaveFileSchema>;

/**
 * An import, read: the save to import and whether it came as a raw blob or
 * inside a save file, or every reason it cannot be imported, each led by the
 * path it is about (`save.roster[3].species: …`).
 */
export type SaveImportRead =
    | { readonly ok: true; readonly blob: PmdSaveBlob; readonly source: 'blob' | 'file' }
    | { readonly ok: false; readonly issues: string[] };

/**
 * Read a value (parsed JSON) an operator handed over to import: either a raw
 * save blob (what api-time stores and the save API answers) or a
 * `pmd-online-save` file as pmd-online exports it. Never throws.
 *
 * The save must pass `PmdSaveBlobSchema` and serialize to at most
 * `SAVE_LIMITS.maxBodyBytes`, the body ceiling the save route takes. Which
 * slot the save is (`slot`) is kept; the parked slots (`slots`) are dropped,
 * as api-time alone writes them and ignores a sent copy.
 *
 * A value is read as a save file when it has `format` or `save` at its top
 * level, and as a raw blob otherwise. Issue paths are relative to what was
 * handed over: `save.profile.teamName` in a file, `profile.teamName` in a blob.
 */
export function readSaveImport(value: unknown): SaveImportRead {
    if (!isRecord(value)) {
        return refuse(`(top level): expected a ${PMD_SAVE_FILE_FORMAT} file or a save blob (a JSON object), got ${kindOf(value)}`);
    }
    return PMD_SAVE_FILE_KEYS.some(key => key in value) ? readFile(value) : readBlob(value);
}

function readFile(file: Record<string, unknown>): SaveImportRead {
    const format = file['format'];
    if (format !== PMD_SAVE_FILE_FORMAT) {
        return refuse(
            format === undefined
                ? `format: missing; a save file says "${PMD_SAVE_FILE_FORMAT}"`
                : `format: expected "${PMD_SAVE_FILE_FORMAT}", got ${JSON.stringify(format)}`,
        );
    }
    const formatVersion = file['formatVersion'];
    if (isWholeNumber(formatVersion) && formatVersion > PMD_SAVE_FILE_FORMAT_VERSION) {
        return refuse(
            `formatVersion: ${formatVersion} is a newer save file than this reader knows (up to ${PMD_SAVE_FILE_FORMAT_VERSION})`,
        );
    }
    // A newer save first: its blob may not parse here, and "broken" would be
    // the wrong thing to say about it.
    const save = file[SAVE_KEY];
    const newer =
        newerSave(file['schemaVersion'], 'schemaVersion') ??
        newerSave(isRecord(save) ? save['schemaVersion'] : undefined, `${SAVE_KEY}.schemaVersion`);
    if (newer) return refuse(newer);

    const issues: string[] = [];
    const parsed = PmdSaveFileSchema.safeParse(file);
    if (!parsed.success) issues.push(...parsed.error.issues.map(describe));
    if (isRecord(save)) issues.push(...sizeIssues(save, SAVE_KEY));
    if (!parsed.success || issues.length > 0) return { ok: false, issues };
    return accept(parsed.data[SAVE_KEY], 'file', SAVE_KEY);
}

function readBlob(blob: Record<string, unknown>): SaveImportRead {
    const newer = newerSave(blob['schemaVersion'], 'schemaVersion');
    if (newer) return refuse(newer);
    const issues: string[] = [];
    const parsed = PmdSaveBlobSchema.safeParse(blob);
    if (!parsed.success) issues.push(...parsed.error.issues.map(describe));
    issues.push(...sizeIssues(blob, ''));
    if (!parsed.success || issues.length > 0) return { ok: false, issues };
    return accept(parsed.data, 'blob', '');
}

/**
 * The save, its parked slots taken off, checked against the body ceiling once
 * more as it will be sent (the schema's defaults filled in, unknown keys gone).
 */
function accept(parsed: PmdSaveBlob, source: 'blob' | 'file', at: string): SaveImportRead {
    const { slots: _parked, ...blob } = parsed;
    const over = overCeiling(blob, at);
    return over ? refuse(over) : { ok: true, blob, source };
}

/**
 * The body ceiling, measured on the save as handed over (without its parked
 * slots), so an over-size save is named even when it is also invalid.
 */
function sizeIssues(save: Record<string, unknown>, at: string): string[] {
    const { slots: _parked, ...rest } = save;
    const over = overCeiling(rest, at);
    return over ? [over] : [];
}

function overCeiling(save: unknown, at: string): string | null {
    const bytes = serializedSaveBytes(save);
    if (bytes <= SAVE_LIMITS.maxBodyBytes) return null;
    return `${at || '(save)'}: ${bytes} bytes serialized, over the ${SAVE_LIMITS.maxBodyBytes}-byte limit a save may be (SAVE_LIMITS.maxBodyBytes)`;
}

function newerSave(version: unknown, at: string): string | null {
    if (!isWholeNumber(version) || version <= SAVE_SCHEMA_VERSION) return null;
    return `${at}: ${version} is a newer save than this reader knows (${SUPPORTED_SAVE_SCHEMA_VERSIONS.join(', ')})`;
}

/** One zod issue as `path: message`. */
function describe(issue: z.core.$ZodIssue): string {
    return `${issuePath(issue.path) || '(top level)'}: ${issue.message}`;
}

/** `['save', 'roster', 3, 'species']` as `save.roster[3].species`. */
function issuePath(path: readonly PropertyKey[]): string {
    let text = '';
    for (const segment of path) {
        if (typeof segment === 'number') text += `[${segment}]`;
        else text += text ? `.${String(segment)}` : String(segment);
    }
    return text;
}

function refuse(issue: string): SaveImportRead {
    return { ok: false, issues: [issue] };
}

function kindOf(value: unknown): string {
    if (value === null) return 'null';
    if (Array.isArray(value)) return 'an array';
    return `a ${typeof value}`;
}

function isRecord(value: unknown): value is Record<string, unknown> {
    return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function isWholeNumber(value: unknown): value is number {
    return typeof value === 'number' && Number.isInteger(value);
}
