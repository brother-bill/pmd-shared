/**
 * Homes, plots and player cards: the components these routes need that
 * @singularity/pmd-contracts does not hold, listed in `pmdHomeOwnSchemas` under
 * their component names (src/http/pmd.ts merges them into `schemas`).
 */
import { doc } from '@singularity/http-contract';
import { PutHomeRequestSchema } from '@singularity/pmd-contracts';

/**
 * The home as `PUT /pmd/homes/mine` accepts it: the input stage of
 * pmd-contracts' `PutHomeRequestSchema` (= `PmdHomeSchema`). That schema
 * validates a union of the visitor and legacy layouts and then pipes it into
 * one fieldwise wire object, so it converts to two different JSON Schemas:
 * the union as a request, the wire object as a response. A component must
 * convert the same way on both sides, and a `.meta()` clone of the whole
 * schema still refers to it, so the request names the pipe's own input stage
 * (`.in`: the union and the identity transform, the very objects
 * pmd-contracts validates with) and the response form stays `PmdHome`. What a
 * client may send is unchanged: `z.input` of the two is the same type.
 */
export const PmdHomeUpload = PutHomeRequestSchema.in.meta({ description: doc`
    A home layout as uploaded: either the visitor layout (rooms carrying their
    own geometry and furniture, tier 0 being the tent alone) or the legacy
    layout (surface-only rooms and one home-wide \`placed\` list). Stored
    verbatim and served back as a \`PmdHome\`.
` });

/** This module's own components, by name. */
export interface PmdHomeOwnSchemas {
    PmdHomeUpload: typeof PmdHomeUpload;
}

export const pmdHomeOwnSchemas: PmdHomeOwnSchemas = { PmdHomeUpload };
