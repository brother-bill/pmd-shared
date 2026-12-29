import { z } from 'zod';
import { EVOLUTION_EDGES } from './evolution-edges.generated';
import { PostCreditSchema } from './mission';
import { SaveSlotIdSchema } from './save-slots';
// Type-only: save-schema imports REGISTER_CONFIG from here at runtime.
import type { PmdSaveBlob } from './save-schema';

/**
 * The Guild Register (design doc 28; umbrella doc 19 §4–§5).
 *
 * The rest of PMD-Online is client-authoritative: the client plays the game
 * and the server stores the blob it is handed. The register is the deliberate
 * exception. A *server-minted* Pokémon is one this server created — an
 * official raid prize, the personality-quiz starter, or the one-time partner
 * pick — and only those carry the verified badge, may be listed on the
 * market, and may be brought to a battle against another player. Everything
 * else a save contains is unverified, and unverified is the normal case, not
 * a failure state: solo play never touches any of this.
 *
 * Which means the tables the client used to own — the quiz's nature→starter
 * pairs and the partner shortlist — now have to live somewhere BOTH halves
 * read, or the server could not tell a legitimate starter request from an
 * invented one. That is this file. The client keeps importing them from
 * here; it must never re-inline a copy, because a local copy is exactly the
 * drift that turns a valid mint into a 400 for the player.
 */

// ── tuning ──────────────────────────────────────────────────────────────────

export const REGISTER_CONFIG = {
    /**
     * Hard ceiling on roster entries a player may hold (owner, 2026-09-09:
     * "1,000 max per player … Need to set pokemon free to make space").
     * Enforced on the wire by `PmdSaveBlobSchema.roster.max()`, so a save
     * over the cap is refused rather than silently truncated, and mirrored
     * by the client's `BALANCE.rosterCap` — one number, two readers.
     *
     * Keeper (a), as every save list bound needs one (`SAVE_LIMITS` in
     * save-schema.ts): gameplay refuses first. Every acquisition point checks
     * `BALANCE.rosterCap` and asks the player to release one instead, and
     * the server refuses a mint past it, so an honest roster never reaches
     * the wire bound (860 at most on 2026-12-16).
     */
    rosterCap: 1000,

    /**
     * Probability the weekly raid prize is minted in its shiny coat.
     *
     * Kept at 1 on purpose: doc 03 has always described the weekly legendary
     * as fought and taken home shiny, and this ticket moved *where the roll
     * happens*, not what it yields. A client that rolled its own coat always
     * won, so the roll is now the server's — and with it in one shared knob
     * the owner can turn the guarantee down without a client release.
     */
    raidShinyChance: 1,

    /** Distinct quiz natures, and therefore the ceiling on starter mints. */
    starterNatureCount: 16,

    /** Exactly one partner per account, forever — the story allows one. */
    partnerCount: 1,

    /**
     * Pokémon an account may register per game day (`gameDayKey`) from every
     * repeatable source together: wild recruits, Eggs, and first arrivals from
     * Minecraft and brobot (pmd-online doc 100 §4.6 rule 3). Wild recruits
     * keep their own lower limit inside it (`ACQUISITION_CONFIG.slotsPerDay`).
     * A starter, a partner, the raid prize and a gift do not count, nor does a
     * Pokémon coming back. An arrival past it is refused `daily-limit`
     * (`MinecraftDepositRefusalSchema`, `TransferBlockedReasonSchema`).
     */
    sealedArrivalsPerDay: 12,
} as const;

// ── the shared species tables ───────────────────────────────────────────────

/**
 * Personality-quiz outcome → the starter pair that nature may claim.
 *
 * Verbatim from the client's `QUIZ_CONFIG.nature_to_pokemon`. The quiz scores
 * a nature offline (it must — doc 21 §6: no unlock reads the network), then
 * asks the server to mint the one the player picked. The server cannot re-run
 * the quiz, so this table and `NATURE_NEWCOMERS` are the whole of what it can
 * check: the nature must exist and the species must be one of that nature's
 * two or its newcomer.
 */
export const NATURE_STARTERS: Readonly<Record<string, readonly [string, string]>> = {
    Hardy: ['Torchic', 'Treecko'],
    Docile: ['Charmander', 'Bulbasaur'],
    Brave: ['Pikachu', 'Charmander'],
    Jolly: ['Totodile', 'Eevee'],
    Impish: ['Piplup', 'Chimchar'],
    Naive: ['Chimchar', 'Skitty'],
    Timid: ['Cyndaquil', 'Turtwig'],
    Hasty: ['Shinx', 'Pikachu'],
    Sassy: ['Riolu', 'Totodile'],
    Calm: ['Chikorita', 'Cyndaquil'],
    Relaxed: ['Phanpy', 'Vulpix'],
    Lonely: ['Bulbasaur', 'Mudkip'],
    Quirky: ['Squirtle', 'Piplup'],
    Quiet: ['Treecko', 'Chikorita'],
    Rash: ['Mudkip', 'Torchic'],
    Bold: ['Turtwig', 'Squirtle'],
};

/**
 * Personality-quiz outcome → the newcomer offered beside that nature's pair: a
 * first partner of generations 5 to 9, and the gender it comes with (owner
 * 2026-12-22, pmd-online `docs/implementation/personality-quiz-length.md`,
 * "Generation 5 to 9 starters").
 *
 * Kept out of `NATURE_STARTERS` so those pairs stay Explorers of Sky's.
 * Fifteen species over sixteen natures: Grookey has two rows, one of each
 * gender.
 */
export const NATURE_NEWCOMERS: Readonly<Record<string, { readonly species: string; readonly gender: 'M' | 'F' }>> = {
    Hardy: { species: 'Popplio', gender: 'M' },
    Docile: { species: 'Quaxly', gender: 'F' },
    Brave: { species: 'Oshawott', gender: 'M' },
    Jolly: { species: 'Grookey', gender: 'M' },
    Impish: { species: 'Tepig', gender: 'M' },
    Naive: { species: 'Grookey', gender: 'F' },
    Timid: { species: 'Sobble', gender: 'M' },
    Hasty: { species: 'Scorbunny', gender: 'F' },
    Sassy: { species: 'Snivy', gender: 'F' },
    Calm: { species: 'Rowlet', gender: 'M' },
    Relaxed: { species: 'Fuecoco', gender: 'F' },
    Lonely: { species: 'Litten', gender: 'F' },
    Quirky: { species: 'Sprigatito', gender: 'M' },
    Quiet: { species: 'Froakie', gender: 'F' },
    Rash: { species: 'Fennekin', gender: 'F' },
    Bold: { species: 'Chespin', gender: 'M' },
};

/** The 16 quiz natures, in table order. */
export const QUIZ_NATURES: readonly string[] = Object.keys(NATURE_STARTERS);

/**
 * Curated partner candidates (doc 13 §2 — the Partner is the story's
 * emotional center). Every playable starter/partner from the mystery dungeon
 * series entries: Rescue Team (RB/DX), Explorers (T/D/S), Gates to Infinity,
 * and Super Mystery Dungeon. The one-time post-quiz pick offers this list
 * minus the species the quiz already assigned.
 */
export const PARTNER_CANDIDATES: readonly string[] = [
    // Kanto
    'Bulbasaur',
    'Charmander',
    'Squirtle',
    'Pikachu',
    'Vulpix',
    'Meowth',
    'Psyduck',
    'Machop',
    'Cubone',
    'Eevee',
    // Johto
    'Chikorita',
    'Cyndaquil',
    'Totodile',
    // Hoenn
    'Treecko',
    'Torchic',
    'Mudkip',
    'Skitty',
    // Sinnoh
    'Turtwig',
    'Chimchar',
    'Piplup',
    'Munchlax',
    'Riolu',
    'Shinx',
    'Phanpy',
    // Unova (Gates to Infinity)
    'Snivy',
    'Tepig',
    'Oshawott',
    'Axew',
    // Kalos (Super Mystery Dungeon)
    'Chespin',
    'Fennekin',
    'Froakie',
];

/**
 * National dex number for every species the register can mint.
 *
 * The client resolves dex numbers through `@pkmn/data`, which this lib
 * deliberately does not depend on (see board-gen: the contracts stay
 * dex-free so both halves can load them cheaply). Only the mintable species
 * need numbers here, and they are a closed set of forty — so they are
 * written down rather than computed.
 *
 * Raid bosses are NOT in this map: their dex numbers already ride the
 * `RAID_SCHEDULE` rows in raid-gen, which is the authority for a raid mint.
 */
export const REGISTER_SPECIES_DEX: Readonly<Record<string, number>> = {
    Bulbasaur: 1,
    Charmander: 4,
    Squirtle: 7,
    Pikachu: 25,
    Vulpix: 37,
    Meowth: 52,
    Psyduck: 54,
    Machop: 66,
    Cubone: 104,
    Eevee: 133,
    Chikorita: 152,
    Cyndaquil: 155,
    Totodile: 158,
    Phanpy: 231,
    Treecko: 252,
    Torchic: 255,
    Mudkip: 258,
    Skitty: 300,
    Turtwig: 387,
    Chimchar: 390,
    Piplup: 393,
    Shinx: 403,
    Munchlax: 446,
    Riolu: 447,
    Snivy: 495,
    Tepig: 498,
    Oshawott: 501,
    Axew: 610,
    Chespin: 650,
    Fennekin: 653,
    Froakie: 656,
    Rowlet: 722,
    Litten: 725,
    Popplio: 728,
    Grookey: 810,
    Scorbunny: 813,
    Sobble: 816,
    Sprigatito: 906,
    Fuecoco: 909,
    Quaxly: 912,
};

/**
 * Dex number for a mintable species, or null when it is not one.
 *
 * `Object.prototype.hasOwnProperty.call` works with ES2020 libraries and
 * guards this and the starter tables below: these read strings straight off
 * a request body, and every
 * JavaScript object answers to `constructor`, `toString` and `__proto__` with
 * something truthy. A lookup that trusted `?? null` would let
 * `{ species: 'constructor' }` past the check that is supposed to decide
 * whether a species is real.
 */
export function registerDexNo(species: string): number | null {
    return Object.prototype.hasOwnProperty.call(REGISTER_SPECIES_DEX, species) ? REGISTER_SPECIES_DEX[species] : null;
}

/** True when `species` is one of the pair `nature` may claim from the quiz, or its newcomer. */
export function isStarterForNature(nature: string, species: string): boolean {
    if (!Object.prototype.hasOwnProperty.call(NATURE_STARTERS, nature)) return false;
    return NATURE_STARTERS[nature].includes(species) || NATURE_NEWCOMERS[nature].species === species;
}

/** True when `species` is on the one-time partner shortlist. */
export function isPartnerCandidate(species: string): boolean {
    return PARTNER_CANDIDATES.includes(species);
}

/**
 * The identity a registered Pokémon has once `registered` has evolved into
 * `claimed`, or null when that is not an evolution.
 *
 * A registered Pokémon's species is the register's (doc 28 §2), and evolving
 * at the Luminous Spring (doc 12) is the one legitimate way it changes — a
 * change the register only ever hears about from the next synced save. So
 * `putSave` accepts a different species exactly when this says yes, and
 * adopts what this returns:
 *
 *  - **Forward only.** Charmander may come back as Charmeleon, or as
 *    Charizard when a device evolved it twice between syncs. Never back to
 *    Charmander, and never across to a sibling branch (Vaporeon → Jolteon).
 *  - **Along the Spring's own edges**, generated from the client's dex into
 *    `EVOLUTION_EDGES`. A Bulbasaur re-skinned into Rayquaza is not on any
 *    of them, and is refused exactly as before. A usual form may also
 *    become its own regional form (Cubone → Marowak-Alola, Pikachu →
 *    Raichu-Alola): the table carries those edges without their region,
 *    because which region's form a Pokémon may take is the Spring's to
 *    enforce, as `REGISTER_FORM_SWAPS` leaves the hour to it. A regional
 *    form of another line (Pikachu → Weezing-Galar) is on no edge.
 *  - **The dex number is the table's**, not the save's, so the row never
 *    learns an identity from a client payload.
 *
 * `Object.prototype.hasOwnProperty.call`, as in `registerDexNo`, keeps this
 * compatible with ES2020: both names come straight off a request body.
 */
export function registerEvolution(
    registered: string,
    claimed: string,
): { species: string; dexNo: number } | null {
    if (!Object.prototype.hasOwnProperty.call(EVOLUTION_EDGES, claimed)) return null;
    const seen = new Set<string>();
    let frontier = [claimed];
    while (frontier.length > 0) {
        const next: string[] = [];
        for (const species of frontier) {
            if (seen.has(species) || !Object.prototype.hasOwnProperty.call(EVOLUTION_EDGES, species)) continue;
            seen.add(species);
            for (const from of EVOLUTION_EDGES[species].from) {
                if (from === registered) {
                    return { species: claimed, dexNo: EVOLUTION_EDGES[claimed].dexNo };
                }
                next.push(from);
            }
        }
        frontier = next;
    }
    return null;
}

/**
 * Groups of sibling forms a registered Pokémon may change between, freely and
 * repeatably (owner, 2026-12-15, ticket #6651).
 *
 * `registerEvolution` refuses a sibling on purpose (Vaporeon never becomes
 * Jolteon), and the three Lycanroc forms are siblings: each evolves from
 * Rockruff, and all three are dex 745. The Spring may nonetheless turn a
 * Lycanroc into the form of the current hour, when it is not already in it.
 * The hour is the Spring's to enforce: the server has no clock to check it
 * against and does not try. It accepts only that one form in a group became
 * another.
 *
 * Source: the client's `HOUR_EVOLUTIONS` (pmd-online
 * `features/dungeon/lib/progression/evolution.ts`). A pmd-online spec holds
 * the two equal (ticket `progression`), so a form the Spring can produce is
 * never refused here, and a group added there must be added here.
 */
export const REGISTER_FORM_SWAPS: readonly (readonly string[])[] = Object.freeze([
    Object.freeze(['Lycanroc', 'Lycanroc-Dusk', 'Lycanroc-Midnight']),
]);

/**
 * The identity a registered Pokémon has once `registered` has changed form
 * into `claimed`, or null when the two are not different forms in one
 * `REGISTER_FORM_SWAPS` group.
 *
 * As in `registerEvolution`, the dex number is `EVOLUTION_EDGES`', never the
 * caller's, and `Object.prototype.hasOwnProperty.call` guards both names: they
 * come straight off a request body.
 */
export function registerFormChange(
    registered: string,
    claimed: string,
): { species: string; dexNo: number } | null {
    if (registered === claimed) return null;
    if (!Object.prototype.hasOwnProperty.call(EVOLUTION_EDGES, registered)) return null;
    if (!Object.prototype.hasOwnProperty.call(EVOLUTION_EDGES, claimed)) return null;
    const group = REGISTER_FORM_SWAPS.find((forms) => forms.includes(registered));
    if (!group || !group.includes(claimed)) return null;
    return { species: claimed, dexNo: EVOLUTION_EDGES[claimed].dexNo };
}

/**
 * Whether a registered Pokémon's species may change from `registered` to
 * `claimed`, and the identity it then has: a forward evolution
 * (`registerEvolution`) or a change of form (`registerFormChange`). This is
 * the one function `putSave` calls.
 */
export function registerSpeciesChange(
    registered: string,
    claimed: string,
): { species: string; dexNo: number } | null {
    return registerEvolution(registered, claimed) ?? registerFormChange(registered, claimed);
}

// ── the rank ladder, as much of it as the server needs ──────────────────────

/**
 * Cumulative RP required per team-rank tier (doc 04).
 *
 * The full ladder — bag slots, storage caps, tier rewards, badge glyphs —
 * stays in the client's `rank.config.ts`, because none of it is anything the
 * server decides. The server needs exactly one thing: which tier a rank-point
 * total lands in, so the attestation can say so. Duplicating just the
 * thresholds keeps this lib small; the client should derive its `rpNeeded`
 * column from here so the two cannot drift.
 */
export const RANK_TIER_RP: readonly number[] = [
    0, 100, 300, 800, 2000, 4000, 7500, 12000, 20000, 35000,
];

/** Team-rank tier (1-based) for a rank-point total. */
export function rankTierForRp(rankPoints: number): number {
    let tier = 1;
    for (let i = 0; i < RANK_TIER_RP.length; i++) {
        if (rankPoints >= RANK_TIER_RP[i]) tier = i + 1;
    }
    return tier;
}

// ── wire shapes ─────────────────────────────────────────────────────────────

/**
 * Where a registered Pokémon currently sits. Only `roster` is in the player's
 * party; `vault` is stored, and `listing`/`parcel` mean the market or the
 * post office is holding it (doc 19 §5) — which is why release refuses those
 * two: something else already has a claim on the row.
 *
 * `brobot` means the Pokémon is not in PMD at all: it came from the Twitch
 * bot and has been sent back there (brobot migration plan §4). The row stays
 * `active` — it is still this player's, and bringing it back reuses it — but
 * a save that still lists it has its roster entry dropped on sync.
 *
 * `minecraft` is the same for Minecraft (Cobblemon, `minecraft-travel.ts`):
 * on its way there, in Minecraft, or arrived from it and waiting in the hub to
 * be brought into the party. The save drops it the same way (`awayInMinecraft`).
 */
export const RegisterHolderSchema = z.enum([
    'roster',
    'vault',
    'listing',
    'parcel',
    'brobot',
    'minecraft',
]);
export type RegisterHolder = z.infer<typeof RegisterHolderSchema>;

/**
 * How the row came to exist. This is the verification itself — every value
 * here names a path the server minted, and there is no value meaning "the
 * client said so". `filed` covers admin/support grants, `event` a future
 * distribution, `recruit` the field-report path (decision log 2026-09-09),
 * `vault` a doc-24 vault deposit folded into this entity, `brobot` a
 * Pokémon brought over from the Twitch bot (`originKey` = its brobot uuid),
 * `minecraft` one first deposited from Minecraft (`originKey` = its
 * Cobblemon uuid), and `egg` one hatched from a daily board notice's Egg
 * (pmd-online doc 91 §2.1: the mint checks the claim and `eggHatchDueAt`).
 */
export const RegisterOriginSchema = z.enum([
    'starter',
    'partner',
    'raid',
    'recruit',
    'vault',
    'event',
    'filed',
    'brobot',
    'minecraft',
    'egg',
]);
export type RegisterOrigin = z.infer<typeof RegisterOriginSchema>;

/** `released` and `transferred` are both terminal; only `active` counts. */
export const RegisterStatusSchema = z.enum(['active', 'released', 'transferred']);
export type RegisterStatus = z.infer<typeof RegisterStatusSchema>;

/**
 * The mutable half of a registered Pokémon — everything the player changes by
 * playing. The client owns these values (it ran the dungeon), so they are
 * *mirrored* onto the row at sync rather than authored by the server, and the
 * mirror is hashed so an attestation can name a specific state of a specific
 * Pokémon. The immutable half (species, dexNo, shiny) is the server's, and a
 * blob that disagrees with it is refused.
 */
export const RegisterMirrorSchema = z.object({
    level: z.number().int().min(1).max(100),
    xp: z.number().int().nonnegative(),
    moves: z.array(z.string()).max(4),
    iq: z.number().int().nonnegative(),
    heldItem: z.string().nullable(),
    statBoosts: z.object({
        atk: z.number().int(),
        def: z.number().int(),
        spAtk: z.number().int(),
        spDef: z.number().int(),
        speed: z.number().int(),
        maxHp: z.number().int(),
    }),
});
export type RegisterMirror = z.infer<typeof RegisterMirrorSchema>;

/**
 * The roster fields a mirror is built from. Structural rather than the whole
 * save entry, so the client can pass its own `PmdRosterEntry` verbatim and
 * api-time a parsed save-blob entry, and both reach the same function.
 */
export type RegisterMirrorSource = Pick<
    PmdSaveBlob['roster'][number],
    'level' | 'xp' | 'moves' | 'iq' | 'heldItem' | 'statBoosts'
>;

/**
 * A roster entry's mutable state, normalised into the mirror's shape.
 *
 * Normalised, not copied: the save schema leaves `iq`, `statBoosts` and each
 * of its six stats optional, so the same Pokémon can arrive spelled several
 * ways. The mirror is hashed (`canonicalHash`) and the hash goes into a
 * signed attestation, so two spellings of one state must not produce two
 * hashes — absent means zero, once, here.
 *
 * Shared, not restated: api-time hashes this to sign `mirrorHash`, and the
 * client hashes it to check a peer's Pokémon against that signature (doc 62
 * §3). The golden vector in `test/register-mirror.spec.ts` pins the bytes.
 */
export function mirrorOf(entry: RegisterMirrorSource): RegisterMirror {
    const boosts = entry.statBoosts ?? {};
    return {
        level: entry.level,
        xp: entry.xp,
        moves: [...entry.moves],
        iq: entry.iq ?? 0,
        heldItem: entry.heldItem ?? null,
        statBoosts: {
            atk: boosts.atk ?? 0,
            def: boosts.def ?? 0,
            spAtk: boosts.spAtk ?? 0,
            spDef: boosts.spDef ?? 0,
            speed: boosts.speed ?? 0,
            maxHp: boosts.maxHp ?? 0,
        },
    };
}

/**
 * The exact form a Pokémon arrived as from a game PMD shows it differently
 * from: a Cobblemon form the catalogue lacks (`pikachualolabias`, a Mega that
 * Mega Showdown persisted), which PMD shows as its base species. The travel core's
 * `originalForm` (`travel.ts`), without the game. It only drives art; null or
 * absent means the Pokémon is shown as itself.
 */
export const ArrivedAsSchema = z.object({
    /** The other game's id for the form, e.g. the Cobblemon `venusaurmega`. */
    id: z
        .string()
        .min(1)
        .max(40)
        .regex(/^[a-z0-9]+$/),
    /** Its name in `@pkmn` style, e.g. `Venusaur-Mega`. */
    name: z.string().min(1).max(64),
});
export type ArrivedAs = z.infer<typeof ArrivedAsSchema>;

/** A registered Pokémon as the API returns it. */
export const RegisteredPokemonSchema = z.object({
    id: z.string(),
    holder: RegisterHolderSchema,
    species: z.string(),
    dexNo: z.number().int().min(0).max(1025),
    shiny: z.boolean(),
    gender: z.enum(['M', 'F']).nullable(),
    origin: RegisterOriginSchema,
    status: RegisterStatusSchema,
    mirror: RegisterMirrorSchema.nullable(),
    mirrorHash: z.string().nullable(),
    releasedAt: z.string().nullable(),
    createdAt: z.string(),
    /** The exact form it arrived as, where PMD shows it as its base species; optional for older servers. */
    arrivedAs: ArrivedAsSchema.nullable().optional(),
});
export type RegisteredPokemon = z.infer<typeof RegisteredPokemonSchema>;

/** POST /pmd/registry/starter — the quiz result, plus which of the nature's three. */
export const MintStarterRequestSchema = z.object({
    nature: z.string().max(32),
    species: z.string().max(40),
    /**
     * The save slot the quiz was taken in (`save-slots.ts`); absent = 1.
     * Another slot mints its own row (`slotOriginKey`), so a second save's
     * starter is not a replay of the first's.
     */
    slot: SaveSlotIdSchema.optional(),
});

/** POST /pmd/registry/partner — the one-time pick. */
export const MintPartnerRequestSchema = z.object({
    species: z.string().max(40),
    /** As the starter's: one partner per save slot, absent = 1. */
    slot: SaveSlotIdSchema.optional(),
});

/**
 * POST /pmd/registry/egg — hatch the Egg a daily board notice paid
 * (pmd-online doc 91 §2.1, EG-2). The notice is named by its id alone: the
 * server finds this account's turn-in of it, re-runs `boardEgg` on it and
 * checks its own clock against `eggHatchDueAt` of the turn-in. `species` is
 * the one fixed at turn-in (doc 91 §3.2). The coat is the server's roll, so
 * nothing here names one.
 */
export const MintEggRequestSchema = z.object({
    /** The daily notice whose "???" was the Egg (`CompleteBoardMissionRequestSchema.missionId`). */
    missionId: z.string().max(64),
    species: z.string().max(40),
});

/**
 * Keyed refusals of `POST /pmd/raid/claim`. The code is the exception message,
 * as `ACQUISITION_ERRORS`' are.
 */
export const RAID_ERRORS = {
    /**
     * 409: the server has no run on record that fits this week's raid. Nothing
     * is claimed and the week stays open, so the raid can be run again online.
     */
    noRun: 'raid.no-run',
} as const;
export type RaidErrorCode = (typeof RAID_ERRORS)[keyof typeof RAID_ERRORS];

/** POST /pmd/raid/claim — the week whose prize is being taken home. */
export const ClaimRaidRequestSchema = z.object({
    weekKey: z.string().max(16),
});

/**
 * Every mint answers the same way. `alreadyMinted` is how a replay is told
 * apart from a first call — the row is returned either way, because a client
 * that retried through a dropped response needs the row, not an error.
 */
export const MintResponseSchema = z.object({
    pokemon: RegisteredPokemonSchema,
    alreadyMinted: z.boolean(),
    /**
     * What the claim paid into the Post Vault. Only `POST /pmd/raid/claim`
     * fills it: no other mint pays a Post credit. Absent from an older server.
     */
    postCredit: PostCreditSchema.optional(),
});
export type MintResponse = z.infer<typeof MintResponseSchema>;

/** POST /pmd/registry/:id/release — final, and idempotent. */
export const ReleaseResponseSchema = z.object({
    pokemon: RegisteredPokemonSchema,
    alreadyReleased: z.boolean(),
});
export type ReleaseResponse = z.infer<typeof ReleaseResponseSchema>;

/**
 * Keyed refusals of `POST /pmd/registry/:id/gender`, each a 409 with nothing
 * changed.
 */
export const REGISTER_GENDER_ERRORS = {
    /** The Pokémon is not on the caller's team: in the vault, on sale, in another game, or no longer registered. */
    notOnTeam: 'register.gender.not-on-team',
    /** Its species has no gender, or only one. */
    oneGender: 'register.gender.one-gender',
    /** It has been in brobot or Minecraft, which keep a gender of their own for it. */
    travelled: 'register.gender.travelled',
} as const;
export type RegisterGenderErrorCode = (typeof REGISTER_GENDER_ERRORS)[keyof typeof REGISTER_GENDER_ERRORS];

/**
 * POST /pmd/registry/:id/gender. The gender the Pokémon is to have, never "the
 * other one": sent again, the request changes nothing.
 */
export const ChangeGenderRequestSchema = z.object({
    gender: z.enum(['M', 'F']),
});
export type ChangeGenderRequest = z.infer<typeof ChangeGenderRequestSchema>;

/** `alreadyChanged`: the register held that gender before this request, as it does on a repeat. */
export const ChangeGenderResponseSchema = z.object({
    pokemon: RegisteredPokemonSchema,
    alreadyChanged: z.boolean(),
});
export type ChangeGenderResponse = z.infer<typeof ChangeGenderResponseSchema>;

/** GET /pmd/registry filters, on top of the shared page query. */
export const RegistryListFilterSchema = z.object({
    status: RegisterStatusSchema.optional(),
    origin: RegisterOriginSchema.optional(),
});

/**
 * Keyed reasons a save blob was refused or repaired by the register.
 *
 * Keys rather than prose because the client turns them into `story.*` strings
 * (every string is an i18n key) and because a support ticket that quotes a key
 * is diagnosable where one quoting a translated sentence is not.
 */
export const REGISTER_SYNC_ERRORS = {
    /** The blob re-skinned a registered Pokémon: immutable fields disagree. */
    speciesMismatch: 'register.sync.species-mismatch',
    /** The blob claimed a register uuid this player does not hold. */
    foreignRow: 'register.sync.foreign-row',
} as const;
