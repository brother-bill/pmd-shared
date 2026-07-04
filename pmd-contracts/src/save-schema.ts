import { z } from 'zod';

/**
 * Snapshot save blob (design doc 09 §2). The client is authoritative;
 * the server validates shape, stores latest + previous, never mutates.
 * Bump SAVE_SCHEMA_VERSION on breaking shape changes.
 */
export const SAVE_SCHEMA_VERSION = 1;

export const PmdProfileSchema = z.object({
    id: z.string(),
    teamName: z.string(),
    quizCompletedAt: z.string().nullish(),
    quizNature: z.string().nullish(),
    money: z.number().int().nonnegative(),
    rankPoints: z.number().int().nonnegative(),
    storyFlags: z.record(z.string(), z.boolean()),
    updatedAt: z.string(),
});

export const PmdRosterEntrySchema = z.object({
    id: z.string(),
    species: z.string(),
    dexNo: z.number().int().min(0).max(1025),
    level: z.number().int().min(1).max(100),
    xp: z.number().int().nonnegative(),
    moves: z.array(z.string()).max(4),
    heldItem: z.string().nullish(),
    partySlot: z.number().int().min(-1).max(2),
    isBossRecruit: z.boolean(),
    recruitedAt: z.string(),
});

export const PmdBagEntrySchema = z.object({
    itemId: z.string(),
    qty: z.number().int().positive(),
});

export const PmdProgressSchema = z.object({
    id: z.string(),
    highestUnlockedIndex: z.number().int().min(1).max(105),
    clearedIds: z.array(z.string()),
    updatedAt: z.string(),
});

export const PmdSaveBlobSchema = z.object({
    profile: PmdProfileSchema,
    roster: z.array(PmdRosterEntrySchema),
    bag: z.array(PmdBagEntrySchema),
    progress: PmdProgressSchema,
    savedAt: z.string(),
    schemaVersion: z.literal(SAVE_SCHEMA_VERSION),
});

export type PmdSaveBlob = z.infer<typeof PmdSaveBlobSchema>;

/** PUT /api/pmd/save request body. */
export const PutSaveRequestSchema = PmdSaveBlobSchema;

/** GET/PUT /api/pmd/save response. */
export const SaveResponseSchema = z.object({
    savedAt: z.string().nullable(),
    schemaVersion: z.number().int().nullable(),
    blob: PmdSaveBlobSchema.nullable(),
});

export type SaveResponse = z.infer<typeof SaveResponseSchema>;
