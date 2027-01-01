import { z } from 'zod';
import { RUN_LOADOUT_LIMITS } from './run-loadout';
import { WORLD_PRESENCE_LOCATIONS } from './world';

/**
 * The bug report's connection section (#6942, the layout the owner approved
 * on 2026-12-17): `BugReportDiagnostics.connection`, what the game knows
 * about the player's multiplayer links when the report is sent.
 *
 * It mirrors pmd-online's anonymised issue report summary
 * (`IssueReportSummary`, `features/multiplayer/lib/issue-report.ts`), plus
 * the floor's round state and the newest event-log entries the party
 * screen's copy report carries. Anonymised by construction there, and
 * refused here otherwise: every level is a strict object of closed words,
 * numbers, times and bounded strings, every array is capped, and a peer is
 * named only by the event log's per-session alias (`P1`, `me`, `relay`, a
 * connection's `pc3`), never by an id, a name, an address or a URL.
 *
 * The word lists are defined here so pmd-online can pin its own unions equal
 * to them (`IceRoute`, `CandidateType`, `RelaySocketState` and the rest): a
 * word added on one side and not the other is a compile error there, not a
 * 400 in a player's report.
 *
 * Free text (a round's desync reason or Unstuck line, an event's `detail`)
 * goes through `scrubReportText` on both sides, as a report's other free
 * text does.
 */

// ── Bounds ──────────────────────────────────────────────────────────────────

/** Caps on the connection section, each pmd-online's own where it has one. */
export const BUG_REPORT_CONNECTION_LIMITS = {
    /** Links (`links`), each a room and a peer seen this session. */
    linksMax: 64,
    /**
     * Per-peer and per-connection lists: the connectivity line's routes and
     * relay protocols, the send buffers, an attempt's sockets and its
     * connections (`BALANCE.mpDiagnosticConnectionCap`).
     */
    connectionsMax: 64,
    /** Message kinds a report's rates list, the busiest first (`RATE_KINDS_CAP`). */
    rateKindsMax: 40,
    /** Rejoin status changes kept (`BALANCE.partyLinkHealth.rejoinHistoryCap`). */
    rejoinHistoryMax: 16,
    /** Zosma state changes kept (`BALANCE.worldAvailability.transitionCap`). */
    worldTransitionsMax: 5,
    /** Party join attempts carried (`BALANCE.mpDiagnosticAttemptExportCap`). */
    attemptsMax: 4,
    /** One connection's state changes kept, the newest (`BALANCE.mpDiagnosticTransitionCap`). */
    transitionsMax: 24,
    /** Players a round waits on. */
    waitingOnMax: 16,
    /** Completed rounds queued behind the engine's active one. */
    pendingRoundsMax: 32,
    /** Event-log entries carried, the newest (`REPORT_RECENT_EVENTS`). */
    recentEventsMax: 30,
    /** An event's `detail` (`MP_LOG_DETAIL_MAX_CHARS`), in UTF-16 code units. */
    eventDetailMaxChars: 160,
    /** A round's desync reason, Unstuck line or engine gap, in UTF-16 code units. */
    roundTextMaxChars: 300,
} as const;

const L = BUG_REPORT_CONNECTION_LIMITS;

// ── Word lists ──────────────────────────────────────────────────────────────

/**
 * The ICE route a link rides on (`IceRoute`): host to host on one network,
 * peer to peer through NAT, through a TURN server, or not known (no selected
 * pair yet, or the stats could not be read).
 */
export const BUG_REPORT_ICE_ROUTES = ['direct-lan', 'direct-nat', 'relayed', 'unknown'] as const;
export type BugReportIceRoute = (typeof BUG_REPORT_ICE_ROUTES)[number];

/** An ICE candidate's type (`CandidateType`). */
export const BUG_REPORT_CANDIDATE_TYPES = ['host', 'srflx', 'prflx', 'relay'] as const;
export type BugReportCandidateType = (typeof BUG_REPORT_CANDIDATE_TYPES)[number];

/** A remote candidate applied, by type, an mDNS host apart (`AppliedCandidateType`). */
export const BUG_REPORT_APPLIED_CANDIDATE_TYPES = ['host', 'mdns', 'srflx', 'prflx', 'relay'] as const;
export type BugReportAppliedCandidateType = (typeof BUG_REPORT_APPLIED_CANDIDATE_TYPES)[number];

/** How a relayed link reaches its TURN server. */
export const BUG_REPORT_RELAY_PROTOCOLS = ['udp', 'tcp', 'tls'] as const;
export type BugReportRelayProtocol = (typeof BUG_REPORT_RELAY_PROTOCOLS)[number];

/** The transport between a selected pair's two candidates. */
export const BUG_REPORT_TRANSPORT_PROTOCOLS = ['udp', 'tcp'] as const;
export type BugReportTransportProtocol = (typeof BUG_REPORT_TRANSPORT_PROTOCOLS)[number];

/** A signalling relay socket's state (`RelaySocketState`). */
export const BUG_REPORT_RELAY_SOCKET_STATES = ['connecting', 'open', 'closing', 'closed'] as const;
export type BugReportRelaySocketState = (typeof BUG_REPORT_RELAY_SOCKET_STATES)[number];

/** The event log's rooms (`MpLogRoom`): the P2P party and the Zosma world. */
export const BUG_REPORT_LOG_ROOMS = ['party', 'world'] as const;
export type BugReportLogRoom = (typeof BUG_REPORT_LOG_ROOMS)[number];

/** An event-log entry's direction (`MpLogDir`); `sys` is something that was not a message. */
export const BUG_REPORT_LOG_DIRS = ['send', 'recv', 'sys'] as const;
export type BugReportLogDir = (typeof BUG_REPORT_LOG_DIRS)[number];

/** Whether the last TURN credential fetch was made signed in (`TurnAccount`). */
export const BUG_REPORT_TURN_ACCOUNTS = ['signed-in', 'signed-out'] as const;
export type BugReportTurnAccount = (typeof BUG_REPORT_TURN_ACCOUNTS)[number];

/**
 * How an attempt's TURN credential request ended (`JoinAttemptDiagnostics['turn']`).
 * `consent-required`: refused 403 `online_consent_required`, because the
 * player had not accepted the online-play notice.
 */
export const BUG_REPORT_TURN_OUTCOMES = ['ok', 'unconfigured', 'signed-out', 'consent-required', 'timeout', 'error'] as const;
export type BugReportTurnOutcome = (typeof BUG_REPORT_TURN_OUTCOMES)[number];

/** Why a join attempt failed, as its diagnostics record it (`RecordedJoinFailure`). */
export const BUG_REPORT_JOIN_FAILURES = ['password', 'pairing', 'join-error', 'unavailable'] as const;
export type BugReportJoinFailure = (typeof BUG_REPORT_JOIN_FAILURES)[number];

/** Whether an attempt opened the party room or joined one. */
export const BUG_REPORT_ATTEMPT_INTENTS = ['create', 'join'] as const;
export type BugReportAttemptIntent = (typeof BUG_REPORT_ATTEMPT_INTENTS)[number];

/** `current`: the attempt was still in progress when the report was taken. */
export const BUG_REPORT_ATTEMPT_STATES = ['current', 'ended'] as const;
export type BugReportAttemptState = (typeof BUG_REPORT_ATTEMPT_STATES)[number];

/**
 * An attempt's connection: `member`, bound to a peer; `attempt`, it began
 * pairing but no peer was bound; `pooled`, an offer prepared that never paired.
 */
export const BUG_REPORT_CONNECTION_ROLES = ['member', 'attempt', 'pooled'] as const;
export type BugReportConnectionRole = (typeof BUG_REPORT_CONNECTION_ROLES)[number];

/** Whether a connection's statistics were read. */
export const BUG_REPORT_STATS_STATES = ['not-requested', 'pending', 'available', 'unavailable'] as const;
export type BugReportStatsState = (typeof BUG_REPORT_STATS_STATES)[number];

/**
 * A peer connection's four state machines, each with WebRTC's own words
 * plus `unknown` for anything else.
 */
export const BUG_REPORT_SIGNALLING_STATES = [
    'stable',
    'have-local-offer',
    'have-remote-offer',
    'have-local-pranswer',
    'have-remote-pranswer',
    'closed',
    'unknown',
] as const;
export type BugReportSignallingState = (typeof BUG_REPORT_SIGNALLING_STATES)[number];
export const BUG_REPORT_GATHERING_STATES = ['new', 'gathering', 'complete', 'unknown'] as const;
export type BugReportGatheringState = (typeof BUG_REPORT_GATHERING_STATES)[number];
export const BUG_REPORT_ICE_STATES = [
    'new',
    'checking',
    'connected',
    'completed',
    'disconnected',
    'failed',
    'closed',
    'unknown',
] as const;
export type BugReportIceState = (typeof BUG_REPORT_ICE_STATES)[number];
export const BUG_REPORT_PEER_CONNECTION_STATES = [
    'new',
    'connecting',
    'connected',
    'disconnected',
    'failed',
    'closed',
    'unknown',
] as const;
export type BugReportPeerConnectionState = (typeof BUG_REPORT_PEER_CONNECTION_STATES)[number];

/** Which of the four a transition is. */
export const BUG_REPORT_TRANSITION_KINDS = ['signalling', 'gathering', 'ice', 'connection'] as const;
export type BugReportTransitionKind = (typeof BUG_REPORT_TRANSITION_KINDS)[number];

/** Why a connected link went away (`LinkDropCause`); `silent`: nothing came from it any more. */
export const BUG_REPORT_LINK_DROP_CAUSES = ['graceful', 'ice-disconnected', 'ice-failed', 'unbound', 'stalled', 'silent'] as const;
export type BugReportLinkDropCause = (typeof BUG_REPORT_LINK_DROP_CAUSES)[number];

/** The rejoin statuses a session counts. */
export const BUG_REPORT_REJOIN_STATUSES = ['rejoining', 'rejoined', 'empty', 'offline', 'full'] as const;
export type BugReportRejoinStatus = (typeof BUG_REPORT_REJOIN_STATUSES)[number];

/** What link health calls degraded (`LinkDegradedKind`). */
export const BUG_REPORT_LINK_DEGRADED_KINDS = ['ping', 'buffer', 'rejoins', 'hash'] as const;
export type BugReportLinkDegradedKind = (typeof BUG_REPORT_LINK_DEGRADED_KINDS)[number];

/** Zosma's session state (`WorldSessionState['state']`). */
export const BUG_REPORT_WORLD_STATES = ['off', 'connecting', 'in', 'refused', 'lost'] as const;
export type BugReportWorldState = (typeof BUG_REPORT_WORLD_STATES)[number];

/** Every reason a refused or lost world can carry, and `restarting`. */
export const BUG_REPORT_WORLD_REASONS = [
    'auth',
    'full',
    'closed',
    'version',
    'banned',
    'moved',
    'abuse',
    'idle',
    'lost',
    'unavailable',
    'relay-restart',
    'restarting',
] as const;
export type BugReportWorldReason = (typeof BUG_REPORT_WORLD_REASONS)[number];

/** Where the player is (`PresenceLocation`), or `unknown`. */
export const BUG_REPORT_LOCATIONS = [...WORLD_PRESENCE_LOCATIONS, 'unknown'] as const;
export type BugReportLocation = (typeof BUG_REPORT_LOCATIONS)[number];

/** A turn engine's state (`EngineRoundDiagnostics['state']`); `idle` is built and not yet running. */
export const BUG_REPORT_ENGINE_STATES = ['idle', 'running', 'halted'] as const;
export type BugReportEngineState = (typeof BUG_REPORT_ENGINE_STATES)[number];

// ── Patterns ────────────────────────────────────────────────────────────────

/**
 * A peer as the event log names it: `P1`… in order of first sight, `me`, the
 * Zosma `relay`, a connection's counter before its peer is bound (`pc3`),
 * or `[peer]` / `[pc]` for one the client would not write down.
 */
export const BUG_REPORT_PEER_ALIAS = /^(?:P\d{1,6}|pc\d{1,6}|me|relay|\[peer\]|\[pc\])$/;
/** An attempt's connection, by the event log's counter (`pc3`), or `[pc]`. */
const CONNECTION_LABEL = /^(?:pc\d{1,6}|\[pc\])$/;
/** A teammate's alias alone. */
const MEMBER_ALIAS = /^P\d{1,6}$/;
/** The party's report tag (`party-report-tag.ts`): eight lowercase hex digits. */
export const BUG_REPORT_PARTY_TAG = /^[0-9a-f]{8}$/;
/** What a rejoin says: a status, or how the follow ended. */
export const BUG_REPORT_REJOIN_OUTCOME =
    /^(?:rejoining|rejoined|empty|offline|full|follow (?:dungeon|none|blocked:[a-z-]{1,32}))$/;
/** Why the Zosma row reads "unavailable" (`WORLD_UNAVAILABLE_CAUSE`). */
export const BUG_REPORT_WORLD_UNAVAILABLE =
    /^(?:directory-(?:timeout|parse|network|http-\d{3})|socket-lost|relay-restart|banned)$/;
/**
 * A message or event kind: an action name (`floorEvent`), a system event
 * (`link-drop`), an `mplog` tag or `other`. pmd-online adds kinds often, so
 * it is a shape, not a list: one identifier, no spaces, no text.
 */
const KIND = /^[A-Za-z][A-Za-z0-9_.:-]{0,47}$/;

// ── Scalars ─────────────────────────────────────────────────────────────────

/** A count or a duration in milliseconds: a non-negative safe integer. */
const CountSchema = z.int().min(0).max(Number.MAX_SAFE_INTEGER);
/** A measurement not taken is null, never zero. */
const MeasureSchema = CountSchema.nullable();
/** A floor, as the game shows it (`B12F`), to the same bound as the report's own `run.floor`. */
const FloorSchema = z.int().min(0).max(RUN_LOADOUT_LIMITS.maxFloor);
/** An instant, as `Date.prototype.toISOString` writes it. */
const InstantSchema = z.iso.datetime().max(32);
/** Messages per second, to two places. */
const RateSchema = z.number().min(0).max(1_000_000);

const AliasSchema = z.string().max(12).regex(BUG_REPORT_PEER_ALIAS);
const KindSchema = z.string().max(48).regex(KIND);
const RoundTextSchema = z.string().max(L.roundTextMaxChars);

const IceRouteSchema = z.enum(BUG_REPORT_ICE_ROUTES);
const CandidateTypeSchema = z.enum(BUG_REPORT_CANDIDATE_TYPES);
const RelayProtocolSchema = z.enum(BUG_REPORT_RELAY_PROTOCOLS);
const LogRoomSchema = z.enum(BUG_REPORT_LOG_ROOMS);
const DegradedKindsSchema = z.array(z.enum(BUG_REPORT_LINK_DEGRADED_KINDS)).max(BUG_REPORT_LINK_DEGRADED_KINDS.length);

// ── Links ───────────────────────────────────────────────────────────────────

/** The game ping over a whole session (`LinkPingStats`). */
const PingStatsSchema = z.strictObject({
    samples: CountSchema,
    minMs: MeasureSchema,
    medianMs: MeasureSchema,
    maxMs: MeasureSchema,
});

/** One link: the round trip the log measured, and the route it rides on. */
const LinkSchema = z.strictObject({
    room: LogRoomSchema,
    peer: AliasSchema,
    /** The last twelve pings; null for a link with a route and no ping yet. */
    samples: MeasureSchema,
    medianMs: MeasureSchema,
    jitterMs: MeasureSchema,
    /** Null for the Zosma relay, which is not a peer link. */
    route: IceRouteSchema.nullable(),
    /** Null when not relayed, or not read. */
    relayProtocol: RelayProtocolSchema.nullable(),
    /** The game ping over the whole session. */
    session: PingStatsSchema.nullable(),
});
export type BugReportConnectionLink = z.infer<typeof LinkSchema>;

/** The connectivity line (doc 52 §4). */
const ConnectivitySchema = z.strictObject({
    routes: z.array(z.strictObject({ peer: AliasSchema, route: IceRouteSchema })).max(L.connectionsMax),
    /** How each relayed link reached its TURN server, by the same key as `routes`. */
    relayProtocols: z
        .array(z.strictObject({ peer: AliasSchema, protocol: RelayProtocolSchema }))
        .max(L.connectionsMax)
        .optional(),
    /** The local candidate types gathered. */
    localCandidates: z.array(CandidateTypeSchema).max(BUG_REPORT_CANDIDATE_TYPES.length),
    /** Whether TURN credentials were present; null when not known. */
    turn: z.boolean().nullable(),
    /** Whether the last TURN fetch was made signed in; absent or null when none ran. */
    account: z.enum(BUG_REPORT_TURN_ACCOUNTS).nullable().optional(),
    /** The last rejoin's outcome (`BUG_REPORT_REJOIN_OUTCOME`), or null. */
    rejoin: z.string().max(64).regex(BUG_REPORT_REJOIN_OUTCOME).nullable(),
});
export type BugReportConnectivity = z.infer<typeof ConnectivitySchema>;

/** Upstream intent delivery on this floor (`FloorSyncService.intentDeliveryStats`). */
const IntentDeliverySchema = z.strictObject({
    pending: CountSchema,
    oldestAgeMs: CountSchema,
    maxTries: CountSchema,
    resends: CountSchema,
    giveUps: CountSchema,
    buffered: CountSchema,
});

/** The co-op turn clock: the round, how many it waits on, the longest wait. */
const TurnClockSchema = z.strictObject({
    round: CountSchema,
    waitingOn: CountSchema,
    waitedMs: CountSchema,
});

/** Link health: rates, send buffers, drops, rejoins and what is degraded. */
const HealthSchema = z.strictObject({
    /** Messages per second by room and kind over the last 30 s, the busiest first. */
    rates: z
        .array(z.strictObject({ room: LogRoomSchema, kind: KindSchema, sendPerS: RateSchema, recvPerS: RateSchema }))
        .max(L.rateKindsMax),
    /** Each data channel's send buffer, in bytes; `currentBytes` null for a link gone. */
    buffered: z
        .array(z.strictObject({ peer: AliasSchema, currentBytes: MeasureSchema, maxBytes: CountSchema }))
        .max(L.connectionsMax),
    /** Link drops this session, by cause. */
    drops: z.strictObject({
        graceful: CountSchema,
        'ice-disconnected': CountSchema,
        'ice-failed': CountSchema,
        unbound: CountSchema,
        stalled: CountSchema,
        /** Optional: a game tab opened before the cause existed does not send it. */
        silent: CountSchema.optional(),
    }),
    /** Rejoin statuses reached this session. */
    rejoins: z.strictObject({
        rejoining: CountSchema,
        rejoined: CountSchema,
        empty: CountSchema,
        offline: CountSchema,
        full: CountSchema,
    }),
    /** Session milliseconds of each rejoin status change, oldest first. */
    rejoinHistory: z
        .array(
            z.strictObject({
                t: CountSchema,
                state: z.union([z.literal('idle'), z.string().max(64).regex(BUG_REPORT_REJOIN_OUTCOME)]),
            }),
        )
        .max(L.rejoinHistoryMax),
    degraded: z.strictObject({ tripped: DegradedKindsSchema, active: DegradedKindsSchema }),
});
export type BugReportHealth = z.infer<typeof HealthSchema>;

/** Zosma: where the world side stands, why it reads unavailable, its last state changes. */
const WorldSchema = z.strictObject({
    state: z.enum(BUG_REPORT_WORLD_STATES),
    reason: z.enum(BUG_REPORT_WORLD_REASONS).nullable(),
    unavailable: z.string().max(32).regex(BUG_REPORT_WORLD_UNAVAILABLE).nullable(),
    /** Oldest first. */
    transitions: z
        .array(
            z.strictObject({
                at: InstantSchema.nullable(),
                state: z.enum(BUG_REPORT_WORLD_STATES),
                reason: z.enum(BUG_REPORT_WORLD_REASONS).nullable(),
            }),
        )
        .max(L.worldTransitionsMax),
});
export type BugReportWorld = z.infer<typeof WorldSchema>;

// ── Join attempts ───────────────────────────────────────────────────────────

const transition = <K extends BugReportTransitionKind, S extends readonly [string, ...string[]]>(kind: K, states: S) =>
    z.strictObject({
        /** Milliseconds after the attempt started; null when either time is unknown. */
        afterMs: MeasureSchema,
        kind: z.literal(kind),
        state: z.enum(states),
    });

/** One state change, its word checked against its own machine's. */
const TransitionSchema = z.discriminatedUnion('kind', [
    transition('signalling', BUG_REPORT_SIGNALLING_STATES),
    transition('gathering', BUG_REPORT_GATHERING_STATES),
    transition('ice', BUG_REPORT_ICE_STATES),
    transition('connection', BUG_REPORT_PEER_CONNECTION_STATES),
]);

const CandidateCountsSchema = z.strictObject({
    host: CountSchema,
    srflx: CountSchema,
    prflx: CountSchema,
    relay: CountSchema,
});

const AppliedCandidateCountsSchema = z.strictObject({
    host: CountSchema,
    mdns: CountSchema,
    srflx: CountSchema,
    prflx: CountSchema,
    relay: CountSchema,
});

/** One observed peer connection of an attempt. */
const AttemptConnectionSchema = z.strictObject({
    label: z.string().max(12).regex(CONNECTION_LABEL),
    role: z.enum(BUG_REPORT_CONNECTION_ROLES),
    /** The teammate's alias for a `member`; null otherwise. */
    peer: z.string().max(12).regex(MEMBER_ALIAS).nullable(),
    updatedAt: InstantSchema.nullable(),
    signalling: z.enum(BUG_REPORT_SIGNALLING_STATES),
    gathering: z.enum(BUG_REPORT_GATHERING_STATES),
    ice: z.enum(BUG_REPORT_ICE_STATES),
    connection: z.enum(BUG_REPORT_PEER_CONNECTION_STATES),
    /** Oldest first, the newest `transitionsMax` kept. */
    transitions: z.array(TransitionSchema).max(L.transitionsMax),
    localCandidates: CandidateCountsSchema,
    /** Null until a statistics read succeeded: unknown is not zero. */
    remoteCandidates: CandidateCountsSchema.nullable(),
    remoteAppliedCandidates: AppliedCandidateCountsSchema,
    stats: z.enum(BUG_REPORT_STATS_STATES),
    /** The selected candidate pair; null unless `stats` is `available`. */
    selected: z
        .strictObject({
            route: IceRouteSchema,
            local: CandidateTypeSchema.nullable(),
            remote: CandidateTypeSchema.nullable(),
            protocol: z.enum(BUG_REPORT_TRANSPORT_PROTOCOLS).nullable(),
            relayProtocol: RelayProtocolSchema.nullable(),
            iceRttMs: MeasureSchema,
        })
        .nullable(),
});
export type BugReportAttemptConnection = z.infer<typeof AttemptConnectionSchema>;

/** One party connection attempt (`exportJoinAttempts`); no room id, peer id or relay URL. */
const AttemptSchema = z.strictObject({
    ordinal: z.int().min(1).max(Number.MAX_SAFE_INTEGER),
    intent: z.enum(BUG_REPORT_ATTEMPT_INTENTS).nullable(),
    state: z.enum(BUG_REPORT_ATTEMPT_STATES),
    startedAt: InstantSchema.nullable(),
    endedAt: InstantSchema.nullable(),
    measuredAt: InstantSchema.nullable(),
    /** Each signalling socket's state; null when they could not be read. */
    sockets: z.array(z.enum(BUG_REPORT_RELAY_SOCKET_STATES)).max(L.connectionsMax).nullable(),
    /** How the TURN credential request ended; null when none had. */
    turn: z.enum(BUG_REPORT_TURN_OUTCOMES).nullable(),
    connectedPeers: CountSchema,
    failure: z.enum(BUG_REPORT_JOIN_FAILURES).nullable(),
    /** The attempt's start to its first connection's pairing; null when none paired. */
    signalingMs: MeasureSchema,
    /** False when this browser could not be watched: then no connections means nothing. */
    observerAvailable: z.boolean(),
    connections: z.array(AttemptConnectionSchema).max(L.connectionsMax),
});
export type BugReportAttempt = z.infer<typeof AttemptSchema>;

// ── The floor's round, and the event log ────────────────────────────────────

/**
 * The floor's round state (`FloorRoundDiagnostics`), as the party screen's
 * copy report carries it: every peer id already swapped for its event-log
 * alias, and the free text scrubbed.
 */
const RoundSchema = z.strictObject({
    floor: FloorSchema,
    /** The floor host's alias (not an id), or null. */
    hostId: AliasSchema.nullable(),
    hosting: z.boolean(),
    seq: CountSchema,
    /** The last `roundAdvanced` applied. */
    round: CountSchema,
    /** The turn engine's ledger, when a scene has one wired. */
    engine: z
        .strictObject({
            state: z.enum(BUG_REPORT_ENGINE_STATES),
            lastProcessedRound: CountSchema,
            activeRound: MeasureSchema,
            pendingRounds: z.array(CountSchema).max(L.pendingRoundsMax),
            /** Why the engine stopped taking rounds, or null. */
            roundGap: RoundTextSchema.nullable(),
        })
        .nullable(),
    /** Why the floor is desynced now, or null. */
    desync: RoundTextSchema.nullable(),
    /** The last desync's reason this floor, kept after a resync healed it. */
    lastDesync: RoundTextSchema.nullable(),
    /** What the last Unstuck on this floor found and did, id-free. */
    lastUnstuck: RoundTextSchema.nullable(),
    resyncing: z.boolean(),
    recovering: z.boolean(),
    handover: z.boolean(),
    turn: z.strictObject({
        open: z.boolean(),
        engaged: z.boolean(),
        spent: CountSchema,
        allowance: CountSchema,
        pendingSpends: CountSchema,
        catchingUp: z.boolean(),
        pendingEffects: CountSchema,
        pendingWork: CountSchema,
        /** The aliases the round is waiting on. */
        waitingOn: z.array(AliasSchema).max(L.waitingOnMax),
    }),
});
export type BugReportRound = z.infer<typeof RoundSchema>;

/** One event-log entry (`MpLogEntry`): closed words, an alias, numbers and times. */
const RecentEventSchema = z.strictObject({
    /** Milliseconds since the log's session began. */
    t: CountSchema,
    room: LogRoomSchema,
    dir: z.enum(BUG_REPORT_LOG_DIRS),
    kind: KindSchema,
    /** The envelope sequence of a floor or table message. */
    seq: CountSchema.optional(),
    /** The payload's JSON length; never the payload. */
    bytes: CountSchema.optional(),
    /** The other end; absent for a broadcast send. */
    peer: AliasSchema.optional(),
    /** Scrubbed (`scrubReportText`) before it is sent. */
    detail: z.string().max(L.eventDetailMaxChars).optional(),
    /** A folded heartbeat burst: how many messages the line stands for, over how long. */
    count: CountSchema.optional(),
    spanMs: CountSchema.optional(),
});
export type BugReportRecentEvent = z.infer<typeof RecentEventSchema>;

// ── The section ─────────────────────────────────────────────────────────────

/**
 * `BugReportDiagnostics.connection`: the player's multiplayer links when
 * the report was sent. Optional on the diagnostics, so a client from before
 * it still sends a valid report.
 */
export const BugReportConnectionSchema = z.strictObject({
    /** The party's report tag, the same on every member's report of one party; null when never held. */
    reportTag: z.string().max(8).regex(BUG_REPORT_PARTY_TAG).nullable(),
    party: z.strictObject({ active: z.boolean(), size: z.int().min(1).max(999) }),
    inWorld: z.boolean(),
    location: z.enum(BUG_REPORT_LOCATIONS),
    /** The dungeon floor, or null anywhere else. */
    floor: FloorSchema.nullable(),
    /** Whether this device referees the floor; null off a floor. */
    isHost: z.boolean().nullable(),
    links: z.array(LinkSchema).max(L.linksMax),
    hostChanges: CountSchema,
    desyncs: CountSchema,
    recoveries: CountSchema,
    connectivity: ConnectivitySchema,
    /** Upstream intent delivery; null off a floor. */
    intentDelivery: IntentDeliverySchema.nullable(),
    /** The co-op turn clock; null off a floor. */
    turnClock: TurnClockSchema.nullable(),
    health: HealthSchema,
    world: WorldSchema,
    /** The party join attempts kept, newest last. */
    attempts: z.array(AttemptSchema).max(L.attemptsMax),
    /** What the event log holds: counts only. */
    log: z.strictObject({
        entries: CountSchema,
        dropped: CountSchema,
        sessionMs: CountSchema,
        traffic: z.strictObject({
            party: z.strictObject({ send: CountSchema, recv: CountSchema }),
            world: z.strictObject({ send: CountSchema, recv: CountSchema }),
        }),
    }),
    /** The floor's round state; null off a floor. */
    round: RoundSchema.nullable(),
    /** The newest event-log entries, oldest first. */
    recentEvents: z.array(RecentEventSchema).max(L.recentEventsMax),
});
export type BugReportConnection = z.infer<typeof BugReportConnectionSchema>;
