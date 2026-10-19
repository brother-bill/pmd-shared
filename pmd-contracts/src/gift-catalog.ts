import { giftSpecies, isGiftItem, isGiftMove } from './gift-catalog.generated';
import { giftLearnset } from './gift-learnsets.generated';
import type { GiftPokemonSpec } from './gifts';

/**
 * Checks an admin-composed gift against the generated catalogue (parent
 * #2662): the species exists, its dex number and gender agree with it, and
 * every move and the held item exist. Those are problems, and refuse the gift.
 *
 * Learnsets (parent #2742) are warnings, never problems: an admin may give a
 * move the species cannot normally learn on purpose, so `giftSpecWarnings`
 * names each one for the admin to acknowledge.
 */

/** Keyed i18n codes for a gift spec the catalogue refuses (the `GIFT_ERRORS` convention). */
export const GIFT_SPEC_PROBLEMS = {
    /** No renderable species has this name. */
    unknownSpecies: 'gift.spec.unknown-species',
    /** `dexNo` is not the species' dex number. */
    dexNoMismatch: 'gift.spec.dex-no-mismatch',
    /** Genderless species need null; fixed-gender species need that gender; others 'M' or 'F'. */
    invalidGender: 'gift.spec.invalid-gender',
    /** The client knows no move by this exact name. */
    unknownMove: 'gift.spec.unknown-move',
    /** No holdable item has this id. */
    unknownItem: 'gift.spec.unknown-item',
} as const;
export const GIFT_SPEC_PROBLEM_CODES = Object.values(GIFT_SPEC_PROBLEMS);
export type GiftSpecProblemCode = (typeof GIFT_SPEC_PROBLEMS)[keyof typeof GIFT_SPEC_PROBLEMS];

export interface GiftSpecProblem {
    readonly code: GiftSpecProblemCode;
    /** The field at fault: `species`, `dexNo`, `gender`, `moves.<index>` or `heldItem`. */
    readonly field: string;
}

/** Keyed i18n codes for a gift spec the catalogue allows but questions. */
export const GIFT_SPEC_WARNINGS = {
    /** The species cannot learn this move by level-up, egg, TM or tutor (events excepted). */
    moveNotLearnable: 'gift.spec.move-not-learnable',
} as const;
export const GIFT_SPEC_WARNING_CODES = Object.values(GIFT_SPEC_WARNINGS);
export type GiftSpecWarningCode = (typeof GIFT_SPEC_WARNINGS)[keyof typeof GIFT_SPEC_WARNINGS];

export interface GiftSpecWarning {
    readonly code: GiftSpecWarningCode;
    /** `moves.<index>`. */
    readonly field: string;
    readonly species: string;
    readonly move: string;
}

export type GiftSpecCheck = Pick<
    GiftPokemonSpec,
    'species' | 'dexNo' | 'gender' | 'moves' | 'heldItem'
>;

/**
 * Every catalogue problem with `spec`, in field order; empty means it passes.
 * An unknown species skips the dex number and gender checks, which need it.
 */
export function giftSpecProblems(spec: GiftSpecCheck): GiftSpecProblem[] {
    const problems: GiftSpecProblem[] = [];
    const species = giftSpecies(spec.species);
    if (!species) {
        problems.push({ code: GIFT_SPEC_PROBLEMS.unknownSpecies, field: 'species' });
    } else {
        if (spec.dexNo !== species.dexNo) {
            problems.push({ code: GIFT_SPEC_PROBLEMS.dexNoMismatch, field: 'dexNo' });
        }
        const rule = species.gender;
        const valid =
            rule === 'N'
                ? spec.gender === null
                : typeof rule === 'string'
                ? spec.gender === rule
                : spec.gender === 'M' || spec.gender === 'F';
        if (!valid) problems.push({ code: GIFT_SPEC_PROBLEMS.invalidGender, field: 'gender' });
    }
    spec.moves.forEach((move, index) => {
        if (!isGiftMove(move)) {
            problems.push({ code: GIFT_SPEC_PROBLEMS.unknownMove, field: `moves.${index}` });
        }
    });
    if (spec.heldItem != null && !isGiftItem(spec.heldItem)) {
        problems.push({ code: GIFT_SPEC_PROBLEMS.unknownItem, field: 'heldItem' });
    }
    return problems;
}

/**
 * One warning per move the species cannot normally learn, in move order. A
 * pre-evolution's moves count, and its base form's egg moves; an event move
 * does not ("normally" excludes events). An unknown species or move is a
 * problem, not a warning, so it warns nothing here.
 */
export function giftSpecWarnings(spec: GiftSpecCheck): GiftSpecWarning[] {
    const learnset = giftLearnset(spec.species);
    if (!learnset) return [];
    const learnable = new Set([
        ...learnset.levelUp,
        ...learnset.egg,
        ...learnset.machine,
        ...learnset.tutor,
    ]);
    const warnings: GiftSpecWarning[] = [];
    spec.moves.forEach((move, index) => {
        if (isGiftMove(move) && !learnable.has(move)) {
            warnings.push({
                code: GIFT_SPEC_WARNINGS.moveNotLearnable,
                field: `moves.${index}`,
                species: spec.species,
                move,
            });
        }
    });
    return warnings;
}
