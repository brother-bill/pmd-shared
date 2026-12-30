/**
 * The guild register and wild-recruit acquisition (api-time): the register
 * routes of `PmdController` (`/pmd/registry*`, `POST /pmd/raid/claim`) and
 * all of `PmdAcquisitionController` (`/pmd/registry/acquisition/*`).
 */
import { defineRoute, doc } from '@singularity/http-contract';
import {
    AcquisitionRunGrantSchema,
    AcquisitionSlotGrantSchema,
    AttestationRequestSchema,
    AttestationResponseSchema,
    ChangeGenderRequestSchema,
    ChangeGenderResponseSchema,
    ClaimRaidRequestSchema,
    MintEggRequestSchema,
    MintPartnerRequestSchema,
    MintResponseSchema,
    MintStarterRequestSchema,
    OpenAcquisitionRunRequestSchema,
    REGISTER_GENDER_ERRORS,
    REGISTRATION_CONFIG,
    ReceiptPageSchema,
    RedeemAcquisitionRequestSchema,
    RegisterReceiptsRequestSchema,
    RegisterReceiptsResponseSchema,
    RegisterOriginSchema,
    RegisterStatusSchema,
    ReleaseResponseSchema,
    RequestReceiptsRequestSchema,
    RequestReceiptsResponseSchema,
    ReserveAcquisitionSlotRequestSchema,
    RunNumberRequestSchema,
    RunNumberSchema,
} from '../../core';
import { z } from 'zod';
import { PmdErrorResponse, idempotencyKeyHeader, pageQuery, session, signedIn, throttled, uuidParam } from '../pmd-common/schemas';
import { PmdRegistryPage } from './schemas';

export const pmdListRegistry = defineRoute({
    operationId: 'pmdListRegistry',
    method: 'get',
    path: '/pmd/registry',
    tags: ['PmdRegister'],
    security: session,
    summary: 'One page of your registered Pokémon, newest first',
    description: doc`
        The signed-in player's register rows, keyset-paged newest first, so
        a row minted or released while the pages are read is neither skipped
        nor repeated. \`status\` and \`origin\` narrow the page; without them
        every row is listed, released and transferred ones included.
    `,
    query: z.object({
        ...pageQuery(),
        status: RegisterStatusSchema.optional().meta({ description: 'Only rows in this status; absent lists every status.' }),
        origin: RegisterOriginSchema.optional().meta({ description: 'Only rows minted by this path; absent lists every origin.' }),
    }),
    responses: {
        200: { description: 'The page, and the cursor to the next one', body: PmdRegistryPage },
        400: { description: 'A query value out of bounds, or a `cursor` this endpoint did not issue', body: PmdErrorResponse },
        ...signedIn,
        ...throttled('registry-read'),
    },
});

export const pmdGetAttestation = defineRoute({
    operationId: 'pmdGetAttestation',
    method: 'get',
    path: '/pmd/registry/attestation',
    tags: ['PmdRegister'],
    security: session,
    summary: 'Signed, 24h statement of your roster for a battle peer',
    description: doc`
        A signed statement of what the player holds, for the peer on the
        other side of a battle to verify with the register's public key
        (\`PMD_REGISTRY_PUBLIC_KEY\`). It lists the active, roster-held rows
        only: a Pokémon in the vault is not in the party about to battle, and
        one on the market is not the player's to bring. Team name and rank
        tier come off the synced save; a player who never synced attests with
        an empty team name and tier 1. A row never synced attests at level 1
        with no moves and a null \`mirrorHash\`.

        \`payload\` is the base64 of the signed bytes (so nothing on the way
        can re-serialise them) and \`sig\` the base64 Ed25519 signature over
        them; it expires 24 hours after \`issuedAt\`. This GET signs no
        \`holder\`, so its bytes are what they always were; the POST binds a
        device key.
    `,
    responses: {
        200: { description: 'The signed statement', body: AttestationResponseSchema },
        ...signedIn,
        ...throttled('registry-read'),
    },
});

export const pmdCreateHolderAttestation = defineRoute({
    operationId: 'pmdCreateHolderAttestation',
    method: 'post',
    path: '/pmd/registry/attestation',
    tags: ['PmdRegister'],
    security: session,
    summary: 'Signed, 24h roster statement bound to a device key',
    description: doc`
        The same statement as \`GET /pmd/registry/attestation\`, with the
        device's Ed25519 public key signed in as \`holder\`: what a Dojo seat
        binds to. It says that whoever held this account's login at
        \`issuedAt\` registered that key, nothing more. Nothing is stored; the
        signature is the record. Same \`registry-read\` limit as the GET.

        \`holderKey\` must be the canonical base64 of the raw 32-byte public
        key and a point on the curve; anything else (base64url, an SPKI DER,
        32 bytes that are no point) is refused 400 with \`code\`
        \`register.attestation.bad-holder-key\`.
    `,
    body: AttestationRequestSchema,
    responses: {
        200: { description: 'The signed statement, `holder` included', body: AttestationResponseSchema },
        400: { description: 'No `holderKey` string, or `register.attestation.bad-holder-key` (in `code`): not a raw Ed25519 public key', body: PmdErrorResponse },
        ...signedIn,
        ...throttled('registry-read'),
    },
});

export const pmdMintStarter = defineRoute({
    operationId: 'pmdMintStarter',
    method: 'post',
    path: '/pmd/registry/starter',
    tags: ['PmdRegister'],
    security: session,
    summary: 'Register the personality-quiz starter (one per nature)',
    description: doc`
        Mints the quiz starter into the roster as a server-minted Pokémon
        (\`origin\` \`starter\`, never shiny). The quiz runs offline, so the
        server checks only that the answer is possible: \`nature\` is one of
        the sixteen quiz natures and \`species\` one of that nature's two
        (\`NATURE_STARTERS\`) or its newcomer (\`NATURE_NEWCOMERS\`);
        anything else is a 400.

        One row per nature per save slot (\`slot\` absent is 1, and another
        slot mints its own row), so sixteen per slot at most. Idempotent: a
        second call for a nature and slot already minted answers with that
        row and \`alreadyMinted: true\`, whichever of the three it names,
        and so does the loser of two racing calls.
    `,
    body: MintStarterRequestSchema,
    responses: {
        201: { description: 'The register row; `alreadyMinted` tells a replay from the first mint', body: MintResponseSchema },
        400: { description: 'Not a valid body, or `species` is not a starter the `nature` can be assigned', body: PmdErrorResponse },
        ...signedIn,
        ...throttled('registry-write'),
    },
});

export const pmdMintPartner = defineRoute({
    operationId: 'pmdMintPartner',
    method: 'post',
    path: '/pmd/registry/partner',
    tags: ['PmdRegister'],
    security: session,
    summary: 'Register the one-time partner pick (exactly one per account)',
    description: doc`
        Mints the one-time partner pick into the roster (\`origin\`
        \`partner\`, never shiny). \`species\` must be on the partner
        shortlist (\`PARTNER_CANDIDATES\`); anything else is a 400.

        Exactly one partner per save slot, forever (\`slot\` absent is 1;
        another slot's partner is a row of its own). A second call in a slot
        answers with the partner already minted there and
        \`alreadyMinted: true\`, whatever species it names.
    `,
    body: MintPartnerRequestSchema,
    responses: {
        201: { description: 'The register row; `alreadyMinted` tells a replay from the first mint', body: MintResponseSchema },
        400: { description: 'Not a valid body, or `species` is not on the partner shortlist', body: PmdErrorResponse },
        ...signedIn,
        ...throttled('registry-write'),
    },
});

export const pmdClaimRaid = defineRoute({
    operationId: 'pmdClaimRaid',
    method: 'post',
    path: '/pmd/raid/claim',
    tags: ['PmdRegister'],
    security: session,
    summary: 'Take home the live week\'s raid legendary (one per week)',
    description: doc`
        Mints the week's raid legendary into the roster (\`origin\` \`raid\`).
        The species is read off the shared raid schedule, never reported, and
        the shiny roll is the server's (\`REGISTER_CONFIG.raidShinyChance\`).

        Only the live game week may be claimed: any other \`weekKey\`, past
        weeks included, is a 400, so a new account cannot walk back through
        the rotation. One claim per week: a replay answers with the same row
        and \`alreadyMinted: true\`. The claim is recorded apart from the
        Pokémon, so releasing the legendary does not hand the week back. A
        first claim also credits the week's raid share of vault Poké, and
        \`postCredit\` says how much (absent from an older server).

        Refused 409 \`raid.no-run\` (\`RAID_ERRORS\`, as the \`message\`)
        when the server has no run on record that fits this week's raid.
        Nothing is claimed and the week stays open, so the raid can be run
        again online.
    `,
    body: ClaimRaidRequestSchema,
    responses: {
        201: { description: 'The register row; `alreadyMinted` tells a replay from the first claim', body: MintResponseSchema },
        400: { description: 'Not a valid body, or `weekKey` is not the live raid week', body: PmdErrorResponse },
        ...signedIn,
        409: { description: '`raid.no-run`: no run on record fits this week\'s raid; nothing claimed, and the week stays open', body: PmdErrorResponse },
        ...throttled('registry-write'),
    },
});

export const pmdMintEgg = defineRoute({
    operationId: 'pmdMintEgg',
    method: 'post',
    path: '/pmd/registry/egg',
    tags: ['PmdRegister'],
    security: session,
    summary: 'Register the Pokémon hatched from a daily notice\'s Egg (one per notice)',
    description: doc`
        Mints the Pokémon an Egg hatched into the roster (\`origin\`
        \`egg\`; pmd-online doc 91 §2.1). The Egg is the "???" reward of a
        daily board notice, named by \`missionId\`, and the server checks the
        claim itself: this account turned the notice in
        (\`POST /pmd/board/complete\`), the notice carries an Egg by the
        shared rule (\`boardEgg\`), and its own clock has reached
        \`eggHatchDueAt\` of the turn-in's server time. The hatch's dungeon
        steps are the client's to count; the server never sees them.

        The server rolls the coat (\`shiny\`); nothing in the request names
        one. The client shows the returned row's coat, never one of its own.

        One row per notice per account. Idempotent: a second call for a
        notice already hatched answers with that row and
        \`alreadyMinted: true\`, whatever species it names, and so does the
        loser of two racing calls.

        Every refusal changes nothing: 400 when the notice carried no Egg
        or \`species\` cannot hatch from one; 404 when no notice with this
        \`missionId\` was turned in on the account; 409 before the due
        instant (the \`message\` names it) or when the account already
        holds \`REGISTER_CONFIG.rosterCap\` active rows. After a 409 the
        Egg is still hatchable, once it is due or there is room.
    `,
    body: MintEggRequestSchema,
    responses: {
        201: { description: 'The register row; `alreadyMinted` tells a replay from the first hatch', body: MintResponseSchema },
        400: { description: 'Not a valid body, the notice carried no Egg, or `species` cannot hatch from one', body: PmdErrorResponse },
        ...signedIn,
        404: { description: 'No notice with this `missionId` was turned in on the account', body: PmdErrorResponse },
        409: { description: 'Before the Egg\'s due instant (the `message` names it), or the roster is full; nothing changed', body: PmdErrorResponse },
        ...throttled('registry-write'),
    },
});

export const pmdReleasePokemon = defineRoute({
    operationId: 'pmdReleasePokemon',
    method: 'post',
    path: '/pmd/registry/{id}/release',
    tags: ['PmdRegister'],
    security: session,
    summary: 'Set a registered Pokémon free — final, and idempotent',
    description: doc`
        Releases one of the caller's register rows to make space under the
        roster cap. Final: \`released\` is terminal, and the register keeps
        the row so the history of what was minted stays complete. Idempotent:
        releasing a row already released answers with it and
        \`alreadyReleased: true\`.

        Refused 409, with nothing changed, for a row that is not active (a
        \`transferred\` one), one the market or the post office holds
        (\`holder\` \`listing\` or \`parcel\`: withdraw it first), one in
        Minecraft (bring it back first), and one that came from brobot (send
        it back instead).
    `,
    params: z.object({
        id: uuidParam('The register row\'s id.'),
    }),
    responses: {
        201: { description: 'The row, now released; `alreadyReleased` tells a replay from the first call', body: ReleaseResponseSchema },
        400: { description: '`id` is not a uuid', body: PmdErrorResponse },
        ...signedIn,
        404: { description: 'No such Pokémon in the caller\'s register', body: PmdErrorResponse },
        409: { description: 'Not active, held by the market or post office, in Minecraft, or from brobot; nothing changed', body: PmdErrorResponse },
        ...throttled('registry-release'),
    },
});

export const pmdChangePokemonGender = defineRoute({
    operationId: 'pmdChangePokemonGender',
    method: 'post',
    path: '/pmd/registry/{id}/gender',
    tags: ['PmdRegister'],
    security: session,
    summary: 'Give a registered Pokémon the other gender its species has',
    description: doc`
        Sets the gender of one of the caller's register rows to the one
        named, and the same Pokémon's in the caller's stored roster. Nothing
        else about it changes. Idempotent, because the request names the
        gender it wants: a row that has it already is answered as it is, with
        \`alreadyChanged: true\`.

        A save or roster change that still says the earlier gender (a second
        device, or a tab closed before it wrote the answer down) is not
        refused for it: the rest of it is stored, with the register's gender,
        and the answer carries that back. One naming a gender the species
        cannot have is refused as any other re-skin is.

        Refused 409 with nothing changed (\`REGISTER_GENDER_ERRORS\`, as the
        \`code\`): \`${REGISTER_GENDER_ERRORS.notOnTeam}\` for a row that is
        not active on the caller's roster,
        \`${REGISTER_GENDER_ERRORS.oneGender}\` for a species with no gender
        or only one, and \`${REGISTER_GENDER_ERRORS.travelled}\` for a
        Pokémon that has been in brobot or Minecraft.
    `,
    params: z.object({
        id: uuidParam('The register row\'s id.'),
    }),
    body: ChangeGenderRequestSchema,
    responses: {
        200: { description: 'The row, with that gender; `alreadyChanged` tells a repeat from the first call', body: ChangeGenderResponseSchema },
        400: { description: '`id` is not a uuid, or `gender` is neither `M` nor `F`', body: PmdErrorResponse },
        ...signedIn,
        404: { description: 'No such Pokémon in the caller\'s register', body: PmdErrorResponse },
        409: { description: 'Not on the caller\'s roster, a species without both genders, or one that has been in another game; nothing changed', body: PmdErrorResponse },
        ...throttled('registry-write'),
    },
});

export const pmdOpenAcquisitionRun = defineRoute({
    operationId: 'pmdOpenAcquisitionRun',
    method: 'post',
    path: '/pmd/registry/acquisition/runs',
    tags: ['PmdRegister'],
    security: session,
    summary: 'Open an acquisition run for a dungeon entry, with the bag it carries in',
    description: doc`
        Step 1 of wild-recruit acquisition (protocol v1): a run grant for one
        dungeon of the acquisition catalog, with the window
        (\`slotsUntil\`, \`ACQUISITION_CONFIG.runWindowMs\` after the server's
        receipt) in which its slots may be reserved. Signed in only: a
        guest's recruits stay local and unsealed.

        A retry under the same \`Idempotency-Key\` returns the run it opened,
        even after a deploy moved the catalog, and never opens a second; the
        same key with a different body is a 422 \`idempotency-mismatch\`.

        Every refusal is a keyed \`acquisition.*\` code (\`ACQUISITION_ERRORS\`)
        as the \`message\`, which the client treats as a missed slot: 400
        \`acquisition.protocol-unsupported\`, \`acquisition.catalog-mismatch\`
        or \`acquisition.dungeon-unknown\`; 409 \`acquisition.run-day-cap\` past
        \`ACQUISITION_CONFIG.runGrantsPerDay\` run grants this game day.

        The server accepts two catalogs: its current one and the one before
        it (\`ACQUISITION_CATALOG_PREVIOUS\`), so a recruit still seals in the
        gap after an api-time deploy moved the catalog and before the
        client's deploy caught up. \`acquisition.catalog-mismatch\` means
        \`catalogVersion\` is neither; its body
        (\`AcquisitionCatalogMismatchRefusalSchema\`) carries the key as both
        \`code\` and \`message\`, and the server's CURRENT \`catalogVersion\`;
        \`pending: true\` in it says the server has not got the request's
        catalog yet, so ask again later.
        The dungeon is looked up in the catalog the request names, and the
        run grant echoes that \`catalogVersion\`: the run stays under the
        catalog it was opened with.

        The bag carried in (\`loadout\`) is stored on the run row for
        \`ACQUISITION_CONFIG.retentionMs\` (14 days) past the window and
        compared with the last accepted save of \`saveSlot\` (its bag plus
        storage, within a tolerance) as a report-only signal: never a refusal.
        An \`entryKind\` other than \`expedition\` (a Pit, raid, story or dojo
        entry) opens a loadout-only run: any activity id, no catalog check,
        no recruit slots, counted against
        \`ACQUISITION_CONFIG.loadoutRunsPerDay\` instead.

        A run started with a run number (\`pmdCreateRunNumber\`, its own or
        its party host's) names it as \`numberKey\`; the grant's
        \`numberKey\` is the one the run was opened with. A run opened again
        with a number this account has opened one with before (a resume, a
        rejoin) is the same run and does not count against the day, the
        first 30 times. Nor does the first run opened with a number that has
        a \`fromFloor\`, when it carries on a run this account opened without
        a number in the same dungeon.

        A Pit run may name the order its dungeons come in: \`pitRule\`, and
        \`pitDay\`, the game day it began on. Absent is the fixed order.
    `,
    headers: idempotencyKeyHeader(),
    body: OpenAcquisitionRunRequestSchema,
    responses: {
        201: { description: 'The run grant (or, on a retry, the one already opened under the key), echoing the catalog it was opened under', body: AcquisitionRunGrantSchema },
        400: { description: doc`
            Not a valid body; no \`Idempotency-Key\` uuid
            (\`idempotency-required\`); \`acquisition.protocol-unsupported\`,
            \`acquisition.catalog-mismatch\` (neither the server's current nor
            its previous catalog; the body carries the server's current
            \`catalogVersion\`, \`AcquisitionCatalogMismatchRefusalSchema\`) or
            \`acquisition.dungeon-unknown\`
        `, body: PmdErrorResponse },
        ...signedIn,
        409: { description: '`acquisition.run-day-cap`: the game day\'s run grants are spent', body: PmdErrorResponse },
        422: { description: '`idempotency-mismatch`: the key was used for a different request', body: PmdErrorResponse },
        ...throttled('acquisition-write'),
    },
});

export const pmdReserveAcquisitionSlot = defineRoute({
    operationId: 'pmdReserveAcquisitionSlot',
    method: 'post',
    path: '/pmd/registry/acquisition/runs/{runKey}/slots',
    tags: ['PmdRegister'],
    security: session,
    summary: 'Reserve a recruit slot; the server rolls its coat and gender',
    description: doc`
        Step 2: the species the client saw faint, and the floor. The server
        authors the recruit's identity (the catalog's dex number, its own
        coat and gender rolls) before the offer is shown, under the
        \`acquisitionKey\` the roster entry is created with; the grant is
        redeemable until \`redeemBy\`. No request names a time, seed, coat,
        gender or dex number: every window and pace is measured from the
        server's receipt. Once the day's rare-coat allowance is spent a slot
        is plain, never refused, and that is not disclosed.

        A retry under the same \`Idempotency-Key\` returns the same slot; the
        same key with a different request is a 422 \`idempotency-mismatch\`.
        The checks run in order, the first failure refusing with its keyed
        code as the \`message\` (\`ACQUISITION_ERRORS\`) and writing nothing:
        400 \`acquisition.protocol-unsupported\`,
        \`acquisition.catalog-mismatch\`; 404 \`acquisition.run-unknown\` (no
        such run of the caller's); 410 \`acquisition.run-expired\` (past
        \`slotsUntil\`); 400 \`acquisition.dungeon-unknown\`,
        \`acquisition.floor-out-of-range\`; 409 \`acquisition.floor-regressed\`
        (below the run's last slot floor), \`acquisition.pace\` (floor N
        sooner than \`(N − 1) × ACQUISITION_CONFIG.paceMsPerFloor\` after the
        run grant); 400 \`acquisition.species-not-in-pool\`; 409
        \`acquisition.run-cap\` (\`slotsPerRun\`, or any slot on a
        loadout-only run, whose cap is 0) and \`acquisition.day-cap\`
        (\`slotsPerDay\`).

        \`acquisition.catalog-mismatch\` means \`catalogVersion\` is neither
        the server's current catalog nor the one before it; its body
        (\`AcquisitionCatalogMismatchRefusalSchema\`) carries the server's
        CURRENT \`catalogVersion\`. The floor and pool are checked against
        the catalog the run was opened under, and the slot grant echoes that
        run's \`catalogVersion\`, as the run grant did.
    `,
    params: z.object({
        runKey: uuidParam('The run grant\'s `runKey`.'),
    }),
    headers: idempotencyKeyHeader(),
    body: ReserveAcquisitionSlotRequestSchema,
    responses: {
        201: { description: 'The slot grant: the identity the offer must show, echoing the catalog its run was opened under', body: AcquisitionSlotGrantSchema },
        400: { description: doc`
            Not a valid body, or \`runKey\` is not a uuid; no
            \`Idempotency-Key\` uuid (\`idempotency-required\`);
            \`acquisition.protocol-unsupported\`, \`acquisition.catalog-mismatch\`
            (neither the server's current nor its previous catalog; the body
            carries the server's current \`catalogVersion\`),
            \`acquisition.dungeon-unknown\`, \`acquisition.floor-out-of-range\` or
            \`acquisition.species-not-in-pool\`
        `, body: PmdErrorResponse },
        ...signedIn,
        404: { description: '`acquisition.run-unknown`: no run with this `runKey` belongs to the caller', body: PmdErrorResponse },
        409: { description: '`acquisition.floor-regressed`, `acquisition.pace`, `acquisition.run-cap` or `acquisition.day-cap`', body: PmdErrorResponse },
        410: { description: '`acquisition.run-expired`: received after the run\'s `slotsUntil`', body: PmdErrorResponse },
        422: { description: '`idempotency-mismatch`: the key was used for a different request', body: PmdErrorResponse },
        ...throttled('acquisition-write'),
    },
});

export const pmdRedeemAcquisition = defineRoute({
    operationId: 'pmdRedeemAcquisition',
    method: 'post',
    path: '/pmd/registry/acquisition/redeem',
    tags: ['PmdRegister'],
    security: session,
    summary: 'Redeem a slot grant into a register row (single-use)',
    description: doc`
        Step 3: the slot grant becomes a register row with the grant's
        identity, \`pokemon.id\` the \`acquisitionKey\` and \`origin\`
        \`recruit\`. Keys only, and no \`Idempotency-Key\`: the keys are the
        server's own. The catalog is not rechecked, so a deploy between the
        grant and its redemption voids nothing.

        Single-use: a replay, even after \`redeemBy\`, answers with the same
        row and \`alreadyMinted: true\`, and so does the loser of two racing
        redemptions. Refusals are keyed codes as the \`message\`
        (\`ACQUISITION_ERRORS\`): 400 \`acquisition.protocol-unsupported\`; 404
        \`acquisition.grant-unknown\` (no grant of the caller's matches both
        keys, or it was purged); 410 \`acquisition.grant-expired\` (past
        \`redeemBy\`, never redeemed); 409 \`acquisition.roster-cap\` (the
        account holds \`REGISTER_CONFIG.rosterCap\` active rows; the grant
        stays redeemable until \`redeemBy\`).
    `,
    body: RedeemAcquisitionRequestSchema,
    responses: {
        201: { description: 'The register row; `alreadyMinted` tells a replay from the first redemption', body: MintResponseSchema },
        400: { description: 'Not a valid body, or `acquisition.protocol-unsupported`', body: PmdErrorResponse },
        ...signedIn,
        404: { description: '`acquisition.grant-unknown`', body: PmdErrorResponse },
        409: { description: '`acquisition.roster-cap`: no room on the roster', body: PmdErrorResponse },
        410: { description: '`acquisition.grant-expired`: past `redeemBy` and never redeemed', body: PmdErrorResponse },
        ...throttled('acquisition-write'),
    },
});

export const pmdCreateRunNumber = defineRoute({
    operationId: 'pmdCreateRunNumber',
    method: 'post',
    path: '/pmd/registry/acquisition/numbers',
    tags: ['PmdRegister'],
    security: session,
    summary: 'Get a run\'s number before its first floor',
    description: doc`
        A key for one run of one dungeon, and the coat number its coats are
        rolled from (\`wildCoatRoll\`, \`bossCoatRoll\`). A party's host asks
        and sends both with the run start; every member then opens a run of
        their own with the \`numberKey\` (\`pmdOpenAcquisitionRun\`). A run
        may also start without one.

        A run that has none may ask during the run, with the same
        \`layoutSeed\` and \`fromFloor\`: the floor after the one it is on.
        The number is for that floor and every later one. Every member then
        opens a new run with it, and asks receipts for what joins from
        \`fromFloor\` on under that run. A shiny or a Pit prize from an
        earlier floor is \`acquisition.not-eligible\`. A Pit run asks only
        on the game day it began (its \`pitDay\`): on another day its run is
        opened without the number.

        A retry under the same \`Idempotency-Key\` returns the same number;
        the same key with a different body is a 422
        \`idempotency-mismatch\`.
    `,
    headers: idempotencyKeyHeader(),
    body: RunNumberRequestSchema,
    responses: {
        201: { description: 'The run number (or, on a retry, the one already given under the key)', body: RunNumberSchema },
        400: { description: 'Not a valid body; no `Idempotency-Key` uuid (`idempotency-required`); or `acquisition.protocol-unsupported`', body: PmdErrorResponse },
        ...signedIn,
        409: { description: '`acquisition.run-day-cap`: no more run numbers this game day', body: PmdErrorResponse },
        422: { description: '`idempotency-mismatch`: the key was used for a different request', body: PmdErrorResponse },
        ...throttled('acquisition-write'),
    },
});

export const pmdRequestReceipts = defineRoute({
    operationId: 'pmdRequestReceipts',
    method: 'post',
    path: '/pmd/registry/acquisition/receipts',
    tags: ['PmdRegister'],
    security: session,
    summary: 'Get a receipt for each Pokémon that joined on a run',
    description: doc`
        Up to ${REGISTRATION_CONFIG.receiptsPerRequest} Pokémon at once, from any of the caller's runs: a wild
        one, a dungeon's boss, a Pit trial's prize or a mini boss of the Pit.
        A receipt says the Pokémon joined on this account, and can be
        registered (\`pmdRegisterReceipts\`) until its \`registerBy\`.
        Nothing is registered yet. A mini boss counts as a boss, and its
        receipt's \`kind\` is \`boss\`.

        Each item is answered on its own, in the request's order:
        \`issued\` with the receipt, or \`refused\` with a \`code\`
        (\`REGISTRATION_ERRORS\`): \`acquisition.run-unknown\`,
        \`acquisition.not-eligible\`, or \`acquisition.try-later\` (keep the
        item and send it again later). Treat a code you do not know as
        \`acquisition.try-later\`.

        No \`Idempotency-Key\`: the same Pokémon sent again gets the receipt
        it already has. That receipt's own \`entryId\` may be another
        device's.
    `,
    body: RequestReceiptsRequestSchema,
    responses: {
        201: { description: 'One result per item, in the request\'s order', body: RequestReceiptsResponseSchema },
        400: { description: 'Not a valid body, or `acquisition.protocol-unsupported`', body: PmdErrorResponse },
        ...signedIn,
        ...throttled('acquisition-write'),
    },
});

export const pmdListReceipts = defineRoute({
    operationId: 'pmdListReceipts',
    method: 'get',
    path: '/pmd/registry/acquisition/receipts',
    tags: ['PmdRegister'],
    security: session,
    summary: 'Your open receipts, newest first, and the places left today',
    description: doc`
        The signed-in player's receipts that are neither registered nor past
        their \`registerBy\`, from every run, keyset-paged newest first.
        \`places\` is the same on every page: how many Pokémon can still be
        registered this game day. Reads only.
    `,
    query: z.object(pageQuery()),
    responses: {
        200: { description: 'The page, the cursor to the next one, and the places left today', body: ReceiptPageSchema },
        400: { description: 'Not a valid query', body: PmdErrorResponse },
        ...signedIn,
        ...throttled('registry-read'),
    },
});

export const pmdRegisterReceipts = defineRoute({
    operationId: 'pmdRegisterReceipts',
    method: 'post',
    path: '/pmd/registry/acquisition/register',
    tags: ['PmdRegister'],
    security: session,
    summary: 'Register the Pokémon of the receipts you pick',
    description: doc`
        Up to ${REGISTRATION_CONFIG.registersPerRequest} receipts at once, taken in the request's order. Each
        becomes a register row with origin \`recruit\`, as the Pokémon was
        when it joined; an evolution since then reaches the row with the next
        save, as for every registered Pokémon.

        Each receipt is answered on its own: \`registered\` with the row, or
        \`refused\` with a \`code\` (\`REGISTRATION_ERRORS\`).
        \`acquisition.receipt-unknown\` and \`acquisition.receipt-expired\`
        are final. After \`acquisition.day-cap\`,
        \`acquisition.boss-day-cap\`, \`acquisition.roster-cap\`,
        \`acquisition.save-first\` (save the game, then ask again) or
        \`acquisition.try-later\` the receipt stays open. Treat a code you do
        not know as \`acquisition.try-later\`.

        No \`Idempotency-Key\`: a receipt already registered answers with
        its row and \`alreadyRegistered: true\`.
    `,
    body: RegisterReceiptsRequestSchema,
    responses: {
        201: { description: 'One result per receipt, in the request\'s order, and the places left today', body: RegisterReceiptsResponseSchema },
        400: { description: 'Not a valid body, or `acquisition.protocol-unsupported`', body: PmdErrorResponse },
        ...signedIn,
        403: { description: 'This account cannot register now; nothing changed', body: PmdErrorResponse },
        ...throttled('acquisition-write'),
    },
});

export const pmdRegisterRoutes = [
    pmdListRegistry,
    pmdGetAttestation,
    pmdCreateHolderAttestation,
    pmdMintStarter,
    pmdMintPartner,
    pmdClaimRaid,
    pmdMintEgg,
    pmdReleasePokemon,
    pmdChangePokemonGender,
    pmdOpenAcquisitionRun,
    pmdReserveAcquisitionSlot,
    pmdRedeemAcquisition,
    pmdCreateRunNumber,
    pmdRequestReceipts,
    pmdListReceipts,
    pmdRegisterReceipts,
] as const;
