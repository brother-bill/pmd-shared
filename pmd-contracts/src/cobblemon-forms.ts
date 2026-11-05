import {
    CATALOGUE_COBBLEMON_FORMS,
    COBBLEMON_FORMS,
    type CatalogueFormTarget,
    type CobblemonForm,
    type CobblemonFormBucket,
} from './cobblemon-forms.generated';
import { toShowdownId } from './species-catalog';

/**
 * Lookups over the generated Cobblemon form table
 * (`cobblemon-forms.generated.ts`, ~1.4k forms each way). Indexed on first
 * use, like the species catalogue; a travel rule runs a couple per Pokémon.
 */

let byCobblemonId: ReadonlyMap<string, CobblemonForm> | undefined;
let byCatalogueId: ReadonlyMap<string, CatalogueFormTarget> | undefined;
let genderForms: ReadonlyMap<string, CobblemonForm> | undefined;

function index(): void {
    byCobblemonId = new Map(COBBLEMON_FORMS.map(form => [form.cobblemonId, form]));
    byCatalogueId = new Map(CATALOGUE_COBBLEMON_FORMS.map(target => [target.catalogueId, target]));
    genderForms = new Map(
        COBBLEMON_FORMS.filter(form => form.gender).map(form => [
            `${form.species} ${form.gender}`,
            form,
        ]),
    );
}

export type CobblemonGender = 'M' | 'F' | 'N';

export interface CobblemonFormOptions {
    /** The Pokémon's gender; it decides only Showdown's gendered formes (`meowsticf`). */
    readonly gender?: CobblemonGender | null;
    /** The Pokémon's aspects; only a form's `aspectFormes` ever read them. */
    readonly aspects?: readonly string[];
}

export type CobblemonToCatalogue =
    | { readonly bucket: Exclude<CobblemonFormBucket, 'refused'>; readonly catalogueId: string }
    | { readonly bucket: 'refused'; readonly catalogueId: null };

/**
 * The species-catalogue entry a Cobblemon Pokémon travels as, from the id the
 * mod sends (`species.showdownId` + `form.formOnlyShowdownId`: `pikachunormal`,
 * `raichualola`); undefined for an id no server form has.
 *
 * The id picks the form. Gender then moves a gendered forme to the Pokémon's
 * own (`meowsticnormal`, female → `meowsticf`), and an aspect picks a
 * catalogue forme only where the form lists it in `aspectFormes` (a Vivillon
 * pattern, a Minior core): Alpha, size, costume and regional-bias aspects
 * never do. An aspect-picked forme is reported as `mapped`.
 */
export function cobblemonToCatalogue(
    cobblemonId: string,
    options: CobblemonFormOptions = {},
): CobblemonToCatalogue | undefined {
    if (!byCobblemonId) index();
    let form = byCobblemonId!.get(toShowdownId(cobblemonId));
    if (!form) return undefined;
    if (form.gender && (options.gender === 'M' || options.gender === 'F')) {
        form = genderForms!.get(`${form.species} ${options.gender}`) ?? form;
    }
    if (form.catalogueId === null) return { bucket: 'refused', catalogueId: null };
    const aspects = new Set(options.aspects ?? []);
    const picked = form.aspectFormes.find(forme => aspects.has(forme.aspect));
    if (picked) return { bucket: 'mapped', catalogueId: picked.catalogueId };
    return {
        bucket: form.bucket as Exclude<CobblemonFormBucket, 'refused'>,
        catalogueId: form.catalogueId,
    };
}

/** The table row for an id the mod sends (`pikachualolabias`); undefined for an id no server form has. */
export function cobblemonForm(cobblemonId: string): CobblemonForm | undefined {
    if (!byCobblemonId) index();
    return byCobblemonId!.get(toShowdownId(cobblemonId));
}

/**
 * The Cobblemon form a catalogue entry becomes on the server, in the mod's
 * spelling: `exact`, the `nearest` (the species' base form) where Cobblemon
 * lacks the forme, or `absent` (no `cobblemonId`) where the species is missing
 * or not implemented. Undefined for a battle-only or unknown entry.
 */
export function catalogueToCobblemon(catalogueId: string): CatalogueFormTarget | undefined {
    if (!byCatalogueId) index();
    return byCatalogueId!.get(toShowdownId(catalogueId));
}
