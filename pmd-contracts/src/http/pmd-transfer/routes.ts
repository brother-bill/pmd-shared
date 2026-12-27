/**
 * Travelling Pokémon, the player's side (api-time): brobot ⇄ PMD
 * (`BrobotTransferController`, `/pmd/transfer/brobot…`) and PMD ⇄ Minecraft
 * (`MinecraftTravelPlayerController`, `/pmd/transfer/minecraft…`), the
 * Kangaskhan storage dialog's "Travelling Pokémon" and Minecraft panes.
 * The Minecraft server's own signed side is `pmd-minecraft-travel`.
 */
import { defineRoute, doc } from '@singularity/http-contract';
import {
    MinecraftTravelListResponseSchema,
    MinecraftTravelResponseSchema,
    REGISTER_CONFIG,
    TRANSFER_CONFIG,
    TRAVEL_RULES,
    TransferResponseSchema,
    TravellingListResponseSchema,
} from '../../core';
import { z } from 'zod';
import { idempotencyKeyHeader, PmdErrorResponse, session, signedIn, throttled, uuidParam } from '../pmd-common/schemas';

const brobotIdParams = () => z.object({
    brobotId: uuidParam('The brobot Pokémon\'s row uuid (`TravellingPokemon.brobotId`), its identity forever.'),
});

/** The refusals brobot's own failures become (api-time's `BrobotClientService`). */
const brobotFailures = {
    502: { description: '`brobot_unavailable`: brobot could not be reached, timed out, failed or answered outside its contract; nothing moved here either', body: PmdErrorResponse },
    503: { description: '`brobot_not_configured`: the server has no brobot URL or service token', body: PmdErrorResponse },
} as const;

export const pmdListBrobotTravellers = defineRoute({
    operationId: 'pmdListBrobotTravellers',
    method: 'get',
    path: '/pmd/transfer/brobot',
    tags: ['PmdTransfer'],
    security: session,
    summary: 'Your brobot Pokémon, and whether each is here or in brobot',
    description: doc`
        Every brobot Pokémon on the signed-in player's linked Twitch
        account, in either game, read from brobot's internal API, with
        where each is: \`here\`, \`in-brobot\`, or \`in-minecraft\` (it went
        on from PMD to Minecraft, or is on its way there, whatever brobot
        says). \`canMove\` and \`blockedReason\` say whether a bring or
        send-back would be refused now and why. \`pmdLevel\` is the mirrored
        level while here, \`min(brobotLevel, ${TRANSFER_CONFIG.pmdLevelCap})\`
        while in brobot; \`registerId\` is null until it has first been
        brought.

        \`linked: false\` with an empty list when no Twitch account is
        linked: the normal answer, not an error.
    `,
    responses: {
        200: { description: 'The linked account\'s brobot Pokémon, or `linked: false` and none', body: TravellingListResponseSchema },
        ...signedIn,
        ...throttled('registry-read'),
        ...brobotFailures,
    },
});

export const pmdBringFromBrobot = defineRoute({
    operationId: 'pmdBringFromBrobot',
    method: 'post',
    path: '/pmd/transfer/brobot/{brobotId}/bring',
    tags: ['PmdTransfer'],
    security: session,
    summary: `Bring a brobot Pokémon into PMD (level capped at ${TRANSFER_CONFIG.pmdLevelCap})`,
    description: doc`
        Imports once, then moves the same register row back and forth.
        The first bring mints the register row (\`origin: 'brobot'\`,
        \`originKey\` the brobot uuid, a deterministic id) and starts its
        travel record from brobot's row; a later one flips that row back
        to \`holder: 'roster'\` with what changed in brobot applied (an
        evolution, a new moveset). Levels never regress. Either way brobot
        is then told the Pokémon departed, under that register id. The
        client adds a roster entry with \`id = pokemon.id\`,
        \`origin: 'brobot'\`, \`registered: true\` and the mirror's
        level, XP and moves.

        One transaction: the register change and the ledger row are
        written, then brobot is called, and only its success commits. A
        brobot failure is 502 \`brobot_unavailable\` with nothing changed
        here either, and a retry with the same key runs again.

        Idempotent on \`Idempotency-Key\`, which becomes the ledger's and
        brobot's nonce: a key that already brought this Pokémon replays
        (\`replayed: true\`), as does a Pokémon already here on both sides.
        A key another account used is a 409 \`transfer_in_progress\`.

        Refused with 409 \`twitch_not_linked\` without a linked Twitch
        account; 404 \`brobot_pokemon_not_found\` when the linked account
        does not own it; 409 \`transfer_blocked\` with \`reason\`
        (\`register-closed\`, \`away-elsewhere\`: brobot holds it in PMD
        under another account's register row, \`in-minecraft\`,
        \`held-by-market\`, or \`daily-limit\`: a first bring past the
        ${REGISTER_CONFIG.sealedArrivalsPerDay} Pokémon an account may register in a game day from every
        source together, which a later day may bring), or with \`refusal\` when the travel model
        refuses the move (brobot's species is not a forward evolution of
        the one on record, or is one the catalogue lacks); 409
        \`brobot_refused\` when brobot's own exclusivity rules refuse it;
        409 \`transfer_in_progress\` when another move of it is in flight.
    `,
    params: brobotIdParams(),
    headers: idempotencyKeyHeader(),
    responses: {
        201: { description: 'Brought, or replayed: the register row as it now stands and where the Pokémon is', body: TransferResponseSchema },
        400: { description: '`brobotId` is not a uuid, or `Idempotency-Key` is missing or not a uuid (`idempotency-required`)', body: PmdErrorResponse },
        ...signedIn,
        404: { description: '`brobot_pokemon_not_found`: the linked Twitch account owns no such brobot Pokémon', body: PmdErrorResponse },
        409: { description: doc`
            Nothing moved: \`twitch_not_linked\`, \`transfer_blocked\`
            (\`reason\` a \`TransferBlockedReason\`, or \`refusal\` a travel
            refusal code), \`brobot_refused\` or \`transfer_in_progress\`
        `, body: PmdErrorResponse },
        ...throttled('transfer-write'),
        ...brobotFailures,
    },
});

export const pmdSendBackToBrobot = defineRoute({
    operationId: 'pmdSendBackToBrobot',
    method: 'post',
    path: '/pmd/transfer/brobot/{brobotId}/send-back',
    tags: ['PmdTransfer'],
    security: session,
    summary: 'Send a Pokémon back to brobot with its PMD level',
    description: doc`
        The register row goes to \`holder: 'brobot'\` (still \`active\`:
        the next bring reuses it), and brobot is handed what the travel
        model says it arrives as: the level (the highest any game has
        seen, capped at ${TRANSFER_CONFIG.pmdLevelCap} on the wire), and the
        species and moves only when they changed while it was away. brobot
        keeps the higher of that level and its own, so a 150 that visited
        as 100 returns as 150. The client removes the roster entry with
        \`pokemon.id\`.

        Only moves the species, or one it evolved from, can learn are
        sent. An account may send ${TRAVEL_RULES.sendsPerDay} Pokémon back in a game day; past
        that it is a 409 \`transfer_daily_send_limit\` with nothing moved.

        One transaction, as a bring: a brobot failure is 502
        \`brobot_unavailable\` with nothing changed here either.

        Idempotent on \`Idempotency-Key\`: a key that already sent this
        Pokémon back replays (\`replayed: true\`), as does a Pokémon already
        in brobot on both sides. A key another account used is a 409
        \`transfer_in_progress\`.

        Refused with 409 \`twitch_not_linked\` without a linked Twitch
        account; 404 \`brobot_pokemon_not_found\` when the linked account
        does not own it, or it has never been brought into PMD; 409
        \`transfer_blocked\` with \`reason\` (\`in-minecraft\` while
        Minecraft holds it: it must come back to PMD first,
        \`held-by-market\` while listed or in a parcel, \`register-closed\`,
        \`away-elsewhere\`), or with \`refusal\` when the travel model
        refuses the move; 409 \`brobot_refused\`; 409
        \`transfer_in_progress\` when another move of it is in flight.
    `,
    params: brobotIdParams(),
    headers: idempotencyKeyHeader(),
    responses: {
        201: { description: 'Sent back, or replayed: the register row as it now stands and where the Pokémon is', body: TransferResponseSchema },
        400: { description: '`brobotId` is not a uuid, or `Idempotency-Key` is missing or not a uuid (`idempotency-required`)', body: PmdErrorResponse },
        ...signedIn,
        404: { description: '`brobot_pokemon_not_found`: the linked Twitch account owns no such brobot Pokémon, or it was never brought into PMD', body: PmdErrorResponse },
        409: { description: doc`
            Nothing moved: \`twitch_not_linked\`, \`transfer_blocked\`
            (\`reason\` a \`TransferBlockedReason\`, or \`refusal\` a travel
            refusal code), \`brobot_refused\` or \`transfer_in_progress\`;
            or \`transfer_daily_send_limit\`, the game day's sends to
            brobot are made
        `, body: PmdErrorResponse },
        ...throttled('transfer-write'),
        ...brobotFailures,
    },
});

export const pmdListMinecraftTravellers = defineRoute({
    operationId: 'pmdListMinecraftTravellers',
    method: 'get',
    path: '/pmd/transfer/minecraft',
    tags: ['PmdTransfer'],
    security: session,
    summary: 'Your Pokémon held by Minecraft: waiting in the hub, on the way, or there',
    description: doc`
        The signed-in player's active register rows Minecraft holds,
        newest first: \`arrived\` (deposited in Minecraft and waiting in
        PMD's hub to be brought; \`transferId\` is the arrival to bring),
        \`on-the-way\` (sent, not yet delivered; \`transferId\` is the
        delivery to cancel) or \`in-minecraft\` (delivered; \`transferId\`
        null). A traveller PMD shows as its base species carries
        \`arrivedAs\`, its exact Cobblemon form.

        \`available: false\` when Minecraft travel is not configured (the
        pane hides); \`linked: false\`, with no travellers and a null
        \`minecraftName\`, when no Minecraft account is linked (the pane
        shows the link prompt).
    `,
    responses: {
        200: { description: 'Availability, the link, and the travellers', body: MinecraftTravelListResponseSchema },
        ...signedIn,
        ...throttled('registry-read'),
    },
});

export const pmdBringFromMinecraft = defineRoute({
    operationId: 'pmdBringFromMinecraft',
    method: 'post',
    path: '/pmd/transfer/minecraft/arrivals/{transferId}/bring',
    tags: ['PmdTransfer'],
    security: session,
    summary: 'Bring a Pokémon deposited in Minecraft into your party',
    description: doc`
        An \`arrived\` deposit into the party: the register row goes to
        \`holder: 'roster'\` with the PMD mirror the travel model builds
        (never below the row's own level or XP; an evolution in Minecraft
        comes with it), and the transfer is \`taken\`. Add the roster
        entry from \`pokemon\` (\`id = pokemon.id\`, \`origin: 'minecraft'\`,
        \`registered: true\`, the mirror's level, XP and moves);
        \`traveller\` is null, as it is home.

        A transfer already taken replays (\`replayed: true\`) whatever key
        the retry carries. An \`Idempotency-Key\` already used on another
        move is a 409 \`minecraft_travel_in_progress\`.

        Refused with 503 \`minecraft_travel_not_configured\` when travel is
        not configured; 404 \`minecraft_transfer_not_found\` for no such
        arrival on this account (also once its Pokémon has been traded
        away); 409 \`minecraft_travel_blocked\` (\`reason:
        'register-closed'\`) when the register row is no longer active; 409
        \`minecraft_travel_in_progress\` when the arrival is not waiting to
        be brought; 409 \`minecraft_travel_refused\` with \`refusal\` when
        the travel model refuses it.
    `,
    params: z.object({
        transferId: uuidParam('The arrival to bring: an `arrived` traveller\'s `transferId`.'),
    }),
    headers: idempotencyKeyHeader(),
    responses: {
        201: { description: 'Brought, or replayed: `action: \'bring\'`, the register row, `traveller` null', body: MinecraftTravelResponseSchema },
        400: { description: '`transferId` is not a uuid, or `Idempotency-Key` is missing or not a uuid (`idempotency-required`)', body: PmdErrorResponse },
        ...signedIn,
        404: { description: '`minecraft_transfer_not_found`: no such Minecraft arrival on this account', body: PmdErrorResponse },
        409: { description: doc`
            Nothing moved: \`minecraft_travel_blocked\` (\`reason\`),
            \`minecraft_travel_refused\` (\`refusal\`), or
            \`minecraft_travel_in_progress\` (the arrival is not waiting, or
            the key was used on another move)
        `, body: PmdErrorResponse },
        ...throttled('transfer-write'),
        503: { description: '`minecraft_travel_not_configured`: Minecraft travel is not configured', body: PmdErrorResponse },
    },
});

export const pmdSendToMinecraft = defineRoute({
    operationId: 'pmdSendToMinecraft',
    method: 'post',
    path: '/pmd/transfer/minecraft/{registerId}/send',
    tags: ['PmdTransfer'],
    security: session,
    summary: 'Send a registered Pokémon in your party to your linked Minecraft account',
    description: doc`
        PMD → Minecraft. Only an active, registered row held by the party
        travels; the vault, a listing, a parcel and an unregistered roster
        entry do not. The travel model folds the mirror into the travel
        record and builds the delivery (the Minecraft leg's native JSON as
        its \`base\`, or none on a first visit), checked against the wire
        before anything is written. The row goes to \`holder: 'minecraft'\`
        and the traveller is \`on-the-way\` until a Minecraft server claims
        it for the player while they are online; drop the roster entry.

        It arrives at level ${TRAVEL_RULES.minecraftLevelMax} at most, or at the level it last left
        Minecraft at when that is higher. Only moves the species, or one
        it evolved from, can learn are sent. Its PMD
        level and moves are untouched. An account may send ${TRAVEL_RULES.sendsPerDay} Pokémon
        in a game day; past that it is a 409
        \`minecraft_travel_daily_send_limit\` with nothing moved, and
        for a legendary it may be a 409
        \`minecraft_travel_daily_legendary_limit\`, on the same terms.

        Idempotent on \`Idempotency-Key\`: a key that already sent this row
        replays as the row now stands (\`replayed: true\`); one used on any
        other move is a 409 \`minecraft_travel_in_progress\`.

        Refused with 503 \`minecraft_travel_not_configured\` when travel is
        not configured; 409 \`minecraft_not_linked\` without a linked
        Minecraft account; 404 \`minecraft_pokemon_not_found\` for no such
        register row on this account; 409 \`minecraft_travel_blocked\` with
        \`reason\` unless it is active and in the party
        (\`register-closed\`, \`in-minecraft\`, \`away-elsewhere\` while
        brobot holds it, \`held-by-market\`); 409
        \`minecraft_travel_in_progress\` for a row never synced (save the
        game and try again) or another move in flight; 409
        \`minecraft_travel_refused\` with \`refusal\` when the travel model
        refuses it (a species Cobblemon lacks entirely).
    `,
    params: z.object({
        registerId: uuidParam('The register row to send: a registered party Pokémon\'s id.'),
    }),
    headers: idempotencyKeyHeader(),
    responses: {
        201: { description: 'Sent, or replayed: `action: \'send\'`, the register row, and the `on-the-way` traveller', body: MinecraftTravelResponseSchema },
        400: { description: '`registerId` is not a uuid, or `Idempotency-Key` is missing or not a uuid (`idempotency-required`)', body: PmdErrorResponse },
        ...signedIn,
        404: { description: '`minecraft_pokemon_not_found`: no such Pokémon in this account\'s register', body: PmdErrorResponse },
        409: { description: doc`
            Nothing moved: \`minecraft_not_linked\`,
            \`minecraft_travel_blocked\` (\`reason\`),
            \`minecraft_travel_refused\` (\`refusal\`), or
            \`minecraft_travel_in_progress\` (never synced, another move in
            flight, or the key was used on another move); or
            \`minecraft_travel_daily_send_limit\`, the game day's sends to
            Minecraft are made, or
            \`minecraft_travel_daily_legendary_limit\`, no more legendaries
            today
        `, body: PmdErrorResponse },
        ...throttled('transfer-write'),
        503: { description: '`minecraft_travel_not_configured`: Minecraft travel is not configured', body: PmdErrorResponse },
    },
});

export const pmdCancelMinecraftDelivery = defineRoute({
    operationId: 'pmdCancelMinecraftDelivery',
    method: 'post',
    path: '/pmd/transfer/minecraft/{transferId}/cancel',
    tags: ['PmdTransfer'],
    security: session,
    summary: 'Cancel a delivery to Minecraft that no server has picked up yet',
    description: doc`
        An \`on-the-way\` delivery back into the party, only while no
        Minecraft server has claimed it: the transfer is \`cancelled\` and
        the register row goes back to \`holder: 'roster'\` with its mirror
        as it left. Re-add the roster entry from \`pokemon\`; \`traveller\`
        is null. Works while travel is not configured, so a delivery no
        server will claim can still come home.

        A transfer already cancelled replays (\`replayed: true\`) whatever
        key the retry carries; otherwise an \`Idempotency-Key\` already used
        on another move is a 409 \`minecraft_travel_in_progress\`.

        Refused with 409 \`minecraft_transfer_claimed\` once a server has
        claimed it, lease or no lease: the server may already have handed
        it over. 404 \`minecraft_transfer_not_found\` for no such delivery
        on this account (also once its Pokémon has been traded away).
    `,
    params: z.object({
        transferId: uuidParam('The delivery to cancel: an `on-the-way` traveller\'s `transferId`.'),
    }),
    headers: idempotencyKeyHeader(),
    responses: {
        201: { description: 'Cancelled, or replayed: `action: \'cancel\'`, the register row, `traveller` null', body: MinecraftTravelResponseSchema },
        400: { description: '`transferId` is not a uuid, or `Idempotency-Key` is missing or not a uuid (`idempotency-required`)', body: PmdErrorResponse },
        ...signedIn,
        404: { description: '`minecraft_transfer_not_found`: no such delivery to Minecraft on this account', body: PmdErrorResponse },
        409: { description: doc`
            Nothing moved: \`minecraft_transfer_claimed\` (a server has
            claimed it) or \`minecraft_travel_in_progress\` (the key was
            used on another move)
        `, body: PmdErrorResponse },
        ...throttled('transfer-write'),
    },
});

export const pmdTransferRoutes = [
    pmdListBrobotTravellers,
    pmdBringFromBrobot,
    pmdSendBackToBrobot,
    pmdListMinecraftTravellers,
    pmdBringFromMinecraft,
    pmdSendToMinecraft,
    pmdCancelMinecraftDelivery,
] as const;
