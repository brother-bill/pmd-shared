import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, it } from 'node:test';
import {
    CATALOGUE_COBBLEMON_FORMS,
    COBBLEMON_FORMS,
    COBBLEMON_FORMS_VERSION,
    SPECIES_CATALOG,
    catalogueToCobblemon,
    cobblemonToCatalogue,
    speciesById,
} from '../src';

/**
 * The table snapshot. A Cobblemon, addon or catalogue update that adds,
 * drops or re-buckets a form fails here, so the change is read and decided
 * before it refuses a player's Pokémon.
 */

/** Every Cobblemon form that does not travel under its own id: `cobblemonId bucket catalogueId`. */
const NOT_EXACT = [
    'venusaurgmax battle-only venusaur',
    'venusaurmega battle-only venusaur',
    'charizardgmax battle-only charizard',
    'charizardmegax battle-only charizard',
    'charizardmegay battle-only charizard',
    'blastoisegmax battle-only blastoise',
    'blastoisemega battle-only blastoise',
    'butterfreegmax battle-only butterfree',
    'beedrillmega battle-only beedrill',
    'pidgeotmega battle-only pidgeot',
    'pikachualolabias base-only pikachu',
    'pikachugmax battle-only pikachu',
    'meowthgmax battle-only meowth',
    'alakazammega battle-only alakazam',
    'machampgmax battle-only machamp',
    'slowbromega battle-only slowbro',
    'gengargmax battle-only gengar',
    'gengarmega battle-only gengar',
    'kinglergmax battle-only kingler',
    'exeggcutealolabias base-only exeggcute',
    'cubonealolabias base-only cubone',
    'koffinggalarbias base-only koffing',
    'kangaskhanmega battle-only kangaskhan',
    'pinsirmega battle-only pinsir',
    'gyaradosmega battle-only gyarados',
    'laprasgmax battle-only lapras',
    'eeveegmax battle-only eevee',
    'aerodactylmega battle-only aerodactyl',
    'snorlaxgmax battle-only snorlax',
    'mewtwomegax battle-only mewtwo',
    'mewtwomegay battle-only mewtwo',
    'cyndaquilhisuibias base-only cyndaquil',
    'quilavahisuibias base-only quilava',
    'pichualolabias base-only pichu',
    'ampharosmega battle-only ampharos',
    'unown base-only unown',
    'unownb base-only unown',
    'unownc base-only unown',
    'unownd base-only unown',
    'unowne base-only unown',
    'unownf base-only unown',
    'unowng base-only unown',
    'unownh base-only unown',
    'unowni base-only unown',
    'unownj base-only unown',
    'unownk base-only unown',
    'unownl base-only unown',
    'unownm base-only unown',
    'unownn base-only unown',
    'unowno base-only unown',
    'unownp base-only unown',
    'unownq base-only unown',
    'unownr base-only unown',
    'unowns base-only unown',
    'unownt base-only unown',
    'unownu base-only unown',
    'unownv base-only unown',
    'unownw base-only unown',
    'unownx base-only unown',
    'unowny base-only unown',
    'unownz base-only unown',
    'steelixmega battle-only steelix',
    'scizormega battle-only scizor',
    'heracrossmega battle-only heracross',
    'houndoommega battle-only houndoom',
    'tyranitarmega battle-only tyranitar',
    'sceptilemega battle-only sceptile',
    'blazikenmega battle-only blaziken',
    'swampertmega battle-only swampert',
    'gardevoirmega battle-only gardevoir',
    'sableyemega battle-only sableye',
    'mawilemega battle-only mawile',
    'aggronmega battle-only aggron',
    'medichammega battle-only medicham',
    'manectricmega battle-only manectric',
    'sharpedomega battle-only sharpedo',
    'cameruptmega battle-only camerupt',
    'altariamega battle-only altaria',
    'castformrainy battle-only castform',
    'castformsnowy battle-only castform',
    'castformsunny battle-only castform',
    'banettemega battle-only banette',
    'absolmega battle-only absol',
    'glaliemega battle-only glalie',
    'salamencemega battle-only salamence',
    'metagrossmega battle-only metagross',
    'latiasmega battle-only latias',
    'latiosmega battle-only latios',
    'kyogreprimal battle-only kyogre',
    'groudonprimal battle-only groudon',
    'rayquazamega battle-only rayquaza',
    'cherrimsunshine battle-only cherrim',
    'lopunnymega battle-only lopunny',
    'mimejrgalarbias base-only mimejr',
    'garchompmega battle-only garchomp',
    'lucariomega battle-only lucario',
    'abomasnowmega battle-only abomasnow',
    'gallademega battle-only gallade',
    'oshawotthisuibias base-only oshawott',
    'dewotthisuibias base-only dewott',
    'audinomega battle-only audino',
    'petililhisuibias base-only petilil',
    'darmanitangalarzen battle-only darmanitangalar',
    'darmanitanzen battle-only darmanitan',
    'garbodorgmax battle-only garbodor',
    'sawsbuckautumn base-only sawsbuck',
    'sawsbucksummer base-only sawsbuck',
    'sawsbuckwinter base-only sawsbuck',
    'rufflethisuibias base-only rufflet',
    'meloettapirouette battle-only meloetta',
    'greninjaash battle-only greninjabond',
    'flabebeblue base-only flabebe',
    'flabebeorange base-only flabebe',
    'flabebewhite base-only flabebe',
    'flabebeyellow base-only flabebe',
    'floetteblue base-only floette',
    'floetteorange base-only floette',
    'floettewhite base-only floette',
    'floetteyellow base-only floette',
    'florgesblue base-only florges',
    'florgesorange base-only florges',
    'florgeswhite base-only florges',
    'florgesyellow base-only florges',
    'furfroucinnamon base-only furfrou',
    'furfroucrusader base-only furfrou',
    'furfroudandy base-only furfrou',
    'furfroudebutante base-only furfrou',
    'furfroudiamond base-only furfrou',
    'furfrouheart base-only furfrou',
    'furfroukabuki base-only furfrou',
    'furfroulareine base-only furfrou',
    'furfroulavender base-only furfrou',
    'furfroumatcha base-only furfrou',
    'furfroumatron base-only furfrou',
    'furfroumourner base-only furfrou',
    'furfroupharaoh base-only furfrou',
    'furfrourocker base-only furfrou',
    'furfroustar base-only furfrou',
    'aegislashblade battle-only aegislash',
    'goomyhisuibias base-only goomy',
    'xerneasactive mapped xerneas',
    'zygarde10c mapped zygarde10',
    'zygarde50c mapped zygarde',
    'zygardecomplete battle-only zygarde',
    'dianciemega battle-only diancie',
    'rowlethisuibias base-only rowlet',
    'dartrixhisuibias base-only dartrix',
    'wishiwashischool battle-only wishiwashi',
    'miniormeteor battle-only minior',
    'mimikyubusted battle-only mimikyu',
    'necrozmaultra battle-only necrozma',
    'melmetalgmax battle-only melmetal',
    'rillaboomgmax battle-only rillaboom',
    'cinderacegmax battle-only cinderace',
    'inteleongmax battle-only inteleon',
    'corviknightgmax battle-only corviknight',
    'orbeetlegmax battle-only orbeetle',
    'drednawgmax battle-only drednaw',
    'coalossalgmax battle-only coalossal',
    'flapplegmax battle-only flapple',
    'appletungmax battle-only appletun',
    'sandacondagmax battle-only sandaconda',
    'cramorantgorging battle-only cramorant',
    'cramorantgulping battle-only cramorant',
    'toxtricitygmax battle-only toxtricity',
    'toxtricitylowkeygmax battle-only toxtricitylowkey',
    'centiskorchgmax battle-only centiskorch',
    'hatterenegmax battle-only hatterene',
    'grimmsnarlgmax battle-only grimmsnarl',
    'alcremiegmax battle-only alcremie',
    'alcremiesaltedcream base-only alcremie',
    'eiscuenoiceface battle-only eiscue',
    'morpekohangry battle-only morpeko',
    'copperajahgmax battle-only copperajah',
    'duraludongmax battle-only duraludon',
    'zaciancrowned battle-only zacian',
    'zamazentacrowned battle-only zamazenta',
    'urshifugmax battle-only urshifu',
    'urshifurapidstrikegmax battle-only urshifurapidstrike',
    'palafinhero battle-only palafin',
    'ogerponcornerstonetera battle-only ogerponcornerstone',
    'ogerponhearthflametera battle-only ogerponhearthflame',
    'ogerpontealtera battle-only ogerpon',
    'ogerponwellspringtera battle-only ogerponwellspring',
    'terapagosstellar battle-only terapagos',
    'terapagosterastal battle-only terapagos',
];

/** Every catalogue forme Cobblemon lacks: `catalogueId match cobblemonId`. */
const NOT_EXACT_BACK = [
    'raticatealolatotem nearest raticatenormal',
    'pikachustarter nearest pikachunormal',
    'marowakalolatotem nearest marowaknormal',
    'eeveestarter nearest eeveenormal',
    'pichuspikyeared nearest pichunormal',
    'throh absent',
    'sawk absent',
    'vivillonarchipelago nearest vivillonnormal',
    'vivilloncontinental nearest vivillonnormal',
    'vivillonelegant nearest vivillonnormal',
    'vivillonfancy nearest vivillonnormal',
    'vivillongarden nearest vivillonnormal',
    'vivillonhighplains nearest vivillonnormal',
    'vivillonicysnow nearest vivillonnormal',
    'vivillonjungle nearest vivillonnormal',
    'vivillonmarine nearest vivillonnormal',
    'vivillonmodern nearest vivillonnormal',
    'vivillonmonsoon nearest vivillonnormal',
    'vivillonocean nearest vivillonnormal',
    'vivillonpolar nearest vivillonnormal',
    'vivillonriver nearest vivillonnormal',
    'vivillonsandstorm nearest vivillonnormal',
    'vivillonsavanna nearest vivillonnormal',
    'vivillonsun nearest vivillonnormal',
    'vivillontundra nearest vivillonnormal',
    'litleo absent',
    'pyroar absent',
    'spritzee absent',
    'aromatisse absent',
    'swirlix absent',
    'slurpuff absent',
    'xerneasneutral nearest xerneasnormal',
    'gumshoostotem nearest gumshoosnormal',
    'vikavolttotem nearest vikavoltnormal',
    'ribombeetotem nearest ribombeenormal',
    'lycanroc absent',
    'lycanrocdusk absent',
    'lycanrocmidnight absent',
    'araquanidtotem nearest araquanidnormal',
    'lurantistotem nearest lurantisnormal',
    'salazzletotem nearest salazzlenormal',
    'miniorblue nearest miniornormal',
    'miniorgreen nearest miniornormal',
    'miniorindigo nearest miniornormal',
    'miniororange nearest miniornormal',
    'miniorviolet nearest miniornormal',
    'minioryellow nearest miniornormal',
    'togedemarutotem nearest togedemarunormal',
    'mimikyutotem nearest mimikyunormal',
    'kommoototem nearest kommoonormal',
];

const count = <T>(values: readonly T[], value: T): number => values.filter(v => v === value).length;

void describe('Cobblemon forms table', () => {
    void it('buckets every server form, and lists every one that is not exact', () => {
        assert.match(COBBLEMON_FORMS_VERSION, /^[a-f0-9]{64}$/);
        const buckets = COBBLEMON_FORMS.map(form => form.bucket);
        assert.deepEqual(
            {
                exact: count(buckets, 'exact'),
                mapped: count(buckets, 'mapped'),
                'base-only': count(buckets, 'base-only'),
                'battle-only': count(buckets, 'battle-only'),
                refused: count(buckets, 'refused'),
            },
            { exact: 1217, mapped: 3, 'base-only': 72, 'battle-only': 111, refused: 0 },
        );
        assert.equal(COBBLEMON_FORMS.length, 1403);
        assert.deepEqual(
            COBBLEMON_FORMS.filter(form => form.bucket !== 'exact').map(
                form => `${form.cobblemonId} ${form.bucket} ${form.catalogueId}`,
            ),
            NOT_EXACT,
        );
        assert.ok(Object.isFrozen(COBBLEMON_FORMS));
    });

    void it('maps every non-battle catalogue entry back, and lists every one Cobblemon lacks', () => {
        const matches = CATALOGUE_COBBLEMON_FORMS.map(target => target.match);
        assert.deepEqual(
            {
                exact: count(matches, 'exact'),
                nearest: count(matches, 'nearest'),
                absent: count(matches, 'absent'),
            },
            { exact: 1206, nearest: 39, absent: 11 },
        );
        assert.deepEqual(
            CATALOGUE_COBBLEMON_FORMS.map(target => target.catalogueId),
            SPECIES_CATALOG.filter(entry => !entry.battleOnly).map(entry => entry.id),
        );
        assert.deepEqual(
            CATALOGUE_COBBLEMON_FORMS.filter(target => target.match !== 'exact').map(target =>
                [target.catalogueId, target.match, target.cobblemonId ?? ''].join(' ').trim(),
            ),
            NOT_EXACT_BACK,
        );
        assert.ok(Object.isFrozen(CATALOGUE_COBBLEMON_FORMS));
    });

    void it('keeps the rules each bucket promises', () => {
        const ids = new Set(COBBLEMON_FORMS.map(form => form.cobblemonId));
        assert.equal(ids.size, COBBLEMON_FORMS.length);
        for (const form of COBBLEMON_FORMS) {
            if (form.catalogueId === null) continue;
            const entry = speciesById(form.catalogueId);
            assert.ok(
                entry && !entry.battleOnly,
                `${form.cobblemonId} travels as a holdable forme`,
            );
            const base = speciesById(entry.baseSpecies)!;
            // The mod's id is the species' id plus the form's; a standard form adds `normal`.
            assert.ok(form.cobblemonId.startsWith(base.id), form.cobblemonId);
            if (form.bucket === 'exact') {
                const own = form.form === 'Normal' ? `${form.catalogueId}normal` : form.catalogueId;
                assert.equal(form.cobblemonId, own);
            }
            if (form.bucket === 'base-only') assert.equal(form.catalogueId, base.id);
            for (const forme of form.aspectFormes) {
                assert.equal(speciesById(forme.catalogueId)?.baseSpecies, base.id, forme.aspect);
            }
        }
        for (const target of CATALOGUE_COBBLEMON_FORMS) {
            if (target.match !== 'exact') continue;
            // An exact target comes back as the entry it left as.
            assert.equal(
                cobblemonToCatalogue(target.cobblemonId!)?.catalogueId,
                target.catalogueId,
                target.catalogueId,
            );
        }
    });

    void it('cobblemonToCatalogue: the id picks the form, then gender and listed aspects', () => {
        const to = (id: string, options?: Parameters<typeof cobblemonToCatalogue>[1]) =>
            cobblemonToCatalogue(id, options);
        assert.deepEqual(to('pikachunormal'), { bucket: 'exact', catalogueId: 'pikachu' });
        assert.deepEqual(to('raichualola'), { bucket: 'exact', catalogueId: 'raichualola' });
        assert.deepEqual(to('zygarde10c'), { bucket: 'mapped', catalogueId: 'zygarde10' });
        assert.deepEqual(to('pichualolabias'), { bucket: 'base-only', catalogueId: 'pichu' });
        assert.deepEqual(to('unown'), { bucket: 'base-only', catalogueId: 'unown' });
        assert.deepEqual(to('charizardmegax'), { bucket: 'battle-only', catalogueId: 'charizard' });
        assert.deepEqual(to('darmanitangalarzen'), {
            bucket: 'battle-only',
            catalogueId: 'darmanitangalar',
        });
        assert.deepEqual(to('necrozmaultra'), { bucket: 'battle-only', catalogueId: 'necrozma' });
        // Gender moves a gendered forme to the Pokémon's own, and nothing else.
        assert.equal(to('meowsticnormal', { gender: 'F' })?.catalogueId, 'meowsticf');
        assert.equal(to('meowsticf', { gender: 'M' })?.catalogueId, 'meowstic');
        assert.equal(to('meowsticf', { gender: 'N' })?.catalogueId, 'meowsticf');
        assert.equal(to('indeedeenormal', { gender: 'F' })?.catalogueId, 'indeedeef');
        assert.equal(to('pikachunormal', { gender: 'F' })?.catalogueId, 'pikachu');
        // Aspects pick a catalogue forme only where the form lists them.
        assert.deepEqual(to('vivillonnormal', { aspects: ['male', 'vivillon-wings-modern'] }), {
            bucket: 'mapped',
            catalogueId: 'vivillonmodern',
        });
        assert.equal(to('miniornormal', { aspects: ['yellow-core'] })?.catalogueId, 'minioryellow');
        assert.equal(to('miniornormal', { aspects: ['red-core'] })?.catalogueId, 'minior');
        assert.equal(
            to('vivillonnormal', { aspects: ['vivillon-wings-void'] })?.catalogueId,
            'vivillon',
        );
        assert.equal(to('pichunormal', { aspects: ['region-bias-alola'] })?.catalogueId, 'pichu');
        assert.equal(
            to('pikachunormal', { aspects: ['cosplay', 'rock_star'] })?.catalogueId,
            'pikachu',
        );
        assert.equal(to('rattatanormal', { aspects: ['alolan', 'shiny'] })?.catalogueId, 'rattata');
        assert.equal(to('unown', { aspects: ['character-!'] })?.catalogueId, 'unown');
        for (const id of [
            'pikachu',
            'bulbasaur',
            'fakemonnormal',
            '',
            'constructor',
            '__proto__',
        ]) {
            assert.equal(to(id), undefined, id);
        }
    });

    void it('catalogueToCobblemon: exact, nearest, absent, and nothing for battle formes', () => {
        assert.deepEqual(catalogueToCobblemon('pikachu'), {
            catalogueId: 'pikachu',
            match: 'exact',
            cobblemonId: 'pikachunormal',
        });
        assert.equal(catalogueToCobblemon('Raichu-Alola')?.cobblemonId, 'raichualola');
        assert.equal(catalogueToCobblemon('meowsticf')?.cobblemonId, 'meowsticf');
        assert.equal(catalogueToCobblemon('zygarde')?.cobblemonId, 'zygardenormal');
        assert.equal(catalogueToCobblemon('zygarde10')?.cobblemonId, 'zygarde10');
        assert.equal(catalogueToCobblemon('xerneas')?.cobblemonId, 'xerneasnormal');
        assert.deepEqual(catalogueToCobblemon('vivillonmodern'), {
            catalogueId: 'vivillonmodern',
            match: 'nearest',
            cobblemonId: 'vivillonnormal',
        });
        assert.deepEqual(catalogueToCobblemon('lycanrocdusk'), {
            catalogueId: 'lycanrocdusk',
            match: 'absent',
            cobblemonId: null,
        });
        for (const id of ['charizardmegax', 'zaciancrowned', 'fakemon', 'constructor']) {
            assert.equal(catalogueToCobblemon(id), undefined, id);
        }
    });

    void it('ships the same table as JSON for the mod', () => {
        const json = JSON.parse(
            readFileSync(resolve(__dirname, '../../data/cobblemon-forms.json'), 'utf8'),
        ) as { schema: string; version: string; forms: unknown; catalogue: unknown };
        assert.equal(json.schema, 'singularity/cobblemon-forms@1');
        assert.equal(json.version, COBBLEMON_FORMS_VERSION);
        assert.deepEqual(json.forms, COBBLEMON_FORMS);
        assert.deepEqual(json.catalogue, CATALOGUE_COBBLEMON_FORMS);
    });
});
