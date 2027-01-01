import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import {
    BUG_REPORT_CONNECTION_LIMITS,
    BUG_REPORT_LINK_DROP_CAUSES,
    BUG_REPORT_LOCATIONS,
    BUG_REPORT_TURN_OUTCOMES,
    BugReportConnectionSchema,
    BugReportDiagnosticsSchema,
    BugReportRequestSchema,
    WORLD_PRESENCE_LOCATIONS,
    pmdSchemas,
} from '../src';
import type { BugReportConnection, BugReportDiagnostics } from '../src';

/** The bug report's connection section (#6942): pmd-online's anonymised issue summary, the round and the event log's tail. */

const L = BUG_REPORT_CONNECTION_LIMITS;
const AT = '2026-12-17T10:00:00.000Z';

const DIAGNOSTICS: BugReportDiagnostics = {
    build: { version: '1.42.0', revision: '54ac3ea' },
    screen: { scene: 'dungeon', location: 'floor' },
    run: { dungeonId: 'tiny-woods', floor: 3, runId: 'run-1', itemsCarried: 12, inParty: true },
    sync: { signedIn: true, lastUploadAt: AT, pendingLocalChanges: false },
    errors: [],
    device: {
        browser: 'Firefox 133',
        os: 'Windows',
        formFactor: 'desktop',
        touch: false,
        viewport: { w: 1920, h: 1080 },
        dpr: 1,
        language: 'en',
    },
};

/** Every field filled and every list non-empty, so the walks below reach all of it. */
const CONNECTION: BugReportConnection = {
    reportTag: '0a1b2c3d',
    party: { active: true, size: 3 },
    inWorld: false,
    location: 'dungeon',
    floor: 4,
    isHost: false,
    links: [
        {
            room: 'party',
            peer: 'P1',
            samples: 12,
            medianMs: 48,
            jitterMs: 6,
            route: 'relayed',
            relayProtocol: 'tcp',
            session: { samples: 240, minMs: 31, medianMs: 50, maxMs: 410 },
        },
    ],
    hostChanges: 1,
    desyncs: 0,
    recoveries: 0,
    connectivity: {
        routes: [{ peer: 'pc3', route: 'direct-nat' }],
        relayProtocols: [{ peer: 'P1', protocol: 'tcp' }],
        localCandidates: ['host', 'srflx', 'relay'],
        turn: true,
        account: 'signed-in',
        rejoin: 'follow blocked:dungeon-full',
    },
    intentDelivery: { pending: 1, oldestAgeMs: 220, maxTries: 2, resends: 3, giveUps: 0, buffered: 0 },
    turnClock: { round: 41, waitingOn: 1, waitedMs: 1800 },
    health: {
        rates: [{ room: 'party', kind: 'floorEvent', sendPerS: 0.5, recvPerS: 1.25 }],
        buffered: [{ peer: 'P1', currentBytes: 0, maxBytes: 4096 }],
        drops: { graceful: 0, 'ice-disconnected': 1, 'ice-failed': 0, unbound: 0, stalled: 0 },
        rejoins: { rejoining: 1, rejoined: 1, empty: 0, offline: 0, full: 0 },
        rejoinHistory: [{ t: 61_000, state: 'rejoining' }],
        degraded: { tripped: ['ping'], active: ['ping'] },
    },
    world: {
        state: 'lost',
        reason: 'relay-restart',
        unavailable: 'relay-restart',
        transitions: [{ at: AT, state: 'lost', reason: 'relay-restart' }],
    },
    attempts: [
        {
            ordinal: 2,
            intent: 'join',
            state: 'ended',
            startedAt: AT,
            endedAt: AT,
            measuredAt: AT,
            sockets: ['open'],
            turn: 'ok',
            connectedPeers: 2,
            failure: null,
            signalingMs: 900,
            observerAvailable: true,
            connections: [
                {
                    label: 'pc3',
                    role: 'member',
                    peer: 'P1',
                    updatedAt: AT,
                    signalling: 'stable',
                    gathering: 'complete',
                    ice: 'connected',
                    connection: 'connected',
                    transitions: [{ afterMs: 120, kind: 'ice', state: 'checking' }],
                    localCandidates: { host: 1, srflx: 1, prflx: 0, relay: 1 },
                    remoteCandidates: { host: 0, srflx: 1, prflx: 0, relay: 1 },
                    remoteAppliedCandidates: { host: 0, mdns: 1, srflx: 1, prflx: 0, relay: 1 },
                    stats: 'available',
                    selected: { route: 'relayed', local: 'relay', remote: 'srflx', protocol: 'udp', relayProtocol: 'tcp', iceRttMs: 61 },
                },
            ],
        },
    ],
    log: {
        entries: 412,
        dropped: 0,
        sessionMs: 600_000,
        traffic: { party: { send: 900, recv: 1100 }, world: { send: 0, recv: 0 } },
    },
    round: {
        floor: 4,
        hostId: 'P2',
        hosting: false,
        seq: 88,
        round: 41,
        engine: { state: 'running', lastProcessedRound: 40, activeRound: 41, pendingRounds: [42], roundGap: 'waiting for snapshot' },
        desync: 'hash mismatch at round 39',
        lastDesync: 'hash mismatch at round 39',
        lastUnstuck: 'buf=none prompt=closed engine=running last=40 active=41 queued=0 round=41 gate=closed spent=1/1',
        resyncing: false,
        recovering: false,
        handover: false,
        turn: {
            open: false,
            engaged: true,
            spent: 1,
            allowance: 1,
            pendingSpends: 0,
            catchingUp: false,
            pendingEffects: 0,
            pendingWork: 0,
            waitingOn: ['P2'],
        },
    },
    recentEvents: [
        { t: 59_000, room: 'party', dir: 'recv', kind: 'floorEvent', seq: 41, bytes: 312, peer: 'P2', detail: 'roundAdvanced', count: 1, spanMs: 0 },
    ],
};

const clone = <T>(value: T): T => structuredClone(value);
const ok = (connection: unknown): boolean => BugReportConnectionSchema.safeParse(connection).success;

type Path = (string | number)[];

/** Every place in `value` the predicate holds, as paths from the root (the root itself included). */
function paths(value: unknown, match: (node: unknown) => boolean, at: Path = []): Path[] {
    const found = match(value) ? [at] : [];
    if (Array.isArray(value)) return [...found, ...value.flatMap((item, i) => paths(item, match, [...at, i]))];
    if (typeof value === 'object' && value !== null) {
        return [...found, ...Object.entries(value).flatMap(([key, item]) => paths(item, match, [...at, key]))];
    }
    return found;
}

/** A copy of `root` with the node at `path` replaced by `edit(node)`. */
function edited(root: unknown, path: Path, edit: (node: unknown) => unknown): unknown {
    if (path.length === 0) return edit(clone(root));
    const copy = clone(root) as Record<string | number, unknown>;
    let node = copy;
    for (const key of path.slice(0, -1)) node = node[key] as Record<string | number, unknown>;
    const last = path[path.length - 1];
    node[last] = edit(node[last]);
    return copy;
}

const isPlainObject = (node: unknown): boolean => typeof node === 'object' && node !== null && !Array.isArray(node);
const pathName = (path: Path): string => path.map(key => (typeof key === 'number' ? '[]' : key)).join('.');

/** Each list in the section and its cap, by its path with every index written `[]`. */
const ARRAY_CAPS: Record<string, number> = {
    links: L.linksMax,
    'connectivity.routes': L.connectionsMax,
    'connectivity.relayProtocols': L.connectionsMax,
    'connectivity.localCandidates': 4,
    'health.rates': L.rateKindsMax,
    'health.buffered': L.connectionsMax,
    'health.rejoinHistory': L.rejoinHistoryMax,
    'health.degraded.tripped': 4,
    'health.degraded.active': 4,
    'world.transitions': L.worldTransitionsMax,
    attempts: L.attemptsMax,
    'attempts.[].sockets': L.connectionsMax,
    'attempts.[].connections': L.connectionsMax,
    'attempts.[].connections.[].transitions': L.transitionsMax,
    'round.engine.pendingRounds': L.pendingRoundsMax,
    'round.turn.waitingOn': L.waitingOnMax,
    recentEvents: L.recentEventsMax,
};

/** The free-text strings, each with its bound. */
const TEXT_CAPS: Record<string, number> = {
    'round.engine.roundGap': L.roundTextMaxChars,
    'round.desync': L.roundTextMaxChars,
    'round.lastDesync': L.roundTextMaxChars,
    'round.lastUnstuck': L.roundTextMaxChars,
    'recentEvents.[].detail': L.eventDetailMaxChars,
};

async function runTests(): Promise<void> {
    await describe('the bug report\'s connection section', async () => {
        await it('parses a full section, as it is, in the body', () => {
            assert.deepEqual(BugReportConnectionSchema.parse(CONNECTION), CONNECTION);
            const body = { kind: 'bug', text: 'my teammate froze', diagnostics: { ...DIAGNOSTICS, connection: CONNECTION } };
            assert.deepEqual(BugReportRequestSchema.parse(body), body);
        });

        await it('parses a section off a floor, out of a party, with nothing measured', () => {
            const town: BugReportConnection = {
                ...clone(CONNECTION),
                reportTag: null,
                party: { active: false, size: 1 },
                inWorld: true,
                location: 'hub',
                floor: null,
                isHost: null,
                links: [{ room: 'world', peer: 'relay', samples: null, medianMs: null, jitterMs: null, route: null, relayProtocol: null, session: null }],
                connectivity: { routes: [], localCandidates: [], turn: null, rejoin: null },
                intentDelivery: null,
                turnClock: null,
                world: { state: 'in', reason: null, unavailable: null, transitions: [] },
                attempts: [],
                round: null,
                recentEvents: [{ t: 0, room: 'world', dir: 'sys', kind: 'report-tag' }],
            };
            assert.deepEqual(BugReportConnectionSchema.parse(town), town);
            const attempt = clone(CONNECTION.attempts[0]);
            const pooled = { ...attempt.connections[0], role: 'pooled', peer: null, label: '[pc]', remoteCandidates: null, stats: 'pending', selected: null };
            const current = { ...attempt, intent: null, state: 'current', endedAt: null, sockets: null, turn: null, failure: 'pairing', signalingMs: null, connections: [pooled] };
            assert.equal(ok({ ...CONNECTION, attempts: [current] }), true);
            const round = { ...clone(CONNECTION.round), hostId: null, engine: null, desync: null, lastDesync: null, lastUnstuck: null };
            assert.equal(ok({ ...CONNECTION, round }), true);
        });

        await it('leaves the section out of a body that has none, or null', () => {
            assert.equal(BugReportDiagnosticsSchema.safeParse(DIAGNOSTICS).success, true);
            assert.equal('connection' in BugReportDiagnosticsSchema.parse(DIAGNOSTICS), false);
            assert.equal(BugReportRequestSchema.safeParse({ kind: 'bug', diagnostics: DIAGNOSTICS }).success, true);
            assert.equal(BugReportDiagnosticsSchema.safeParse({ ...DIAGNOSTICS, connection: null }).success, true);
        });

        await it('refuses an unknown key on every object in it, the section itself included', () => {
            const objects = paths(CONNECTION, isPlainObject);
            assert.ok(objects.length > 30, `walked ${objects.length} objects`);
            for (const path of objects) {
                const extra = edited(CONNECTION, path, node => ({ ...(node as object), peerId: 'a1b2c3' }));
                assert.equal(ok(extra), false, `an extra key at ${pathName(path) || '(the section)'} was taken`);
            }
            const diagnostics = { ...DIAGNOSTICS, connection: { ...CONNECTION, roomId: 'abc' } };
            assert.equal(BugReportDiagnosticsSchema.safeParse(diagnostics).success, false);
        });

        await it('caps every list: at its cap it parses, one past it is refused', () => {
            const arrays = paths(CONNECTION, Array.isArray);
            assert.deepEqual([...new Set(arrays.map(pathName))].sort(), Object.keys(ARRAY_CAPS).sort());
            for (const path of arrays) {
                const cap = ARRAY_CAPS[pathName(path)];
                const fill = (length: number) => (node: unknown) => Array.from({ length }, () => clone((node as unknown[])[0]));
                assert.equal(ok(edited(CONNECTION, path, fill(cap))), true, `${pathName(path)} at ${cap}`);
                assert.equal(ok(edited(CONNECTION, path, fill(cap + 1))), false, `${pathName(path)} at ${cap + 1}`);
            }
            assert.equal(L.attemptsMax, 4);
            assert.equal(L.recentEventsMax, 30);
            assert.equal(L.rateKindsMax, 40);
        });

        await it('bounds every string: a long one anywhere is refused, free text at its bound parses', () => {
            const strings = paths(CONNECTION, node => typeof node === 'string');
            assert.ok(strings.length > 40, `walked ${strings.length} strings`);
            for (const path of strings) {
                const long = edited(CONNECTION, path, node => `${String(node)}${'x'.repeat(L.roundTextMaxChars + 1)}`);
                assert.equal(ok(long), false, `a long string at ${pathName(path)} was taken`);
            }
            for (const path of strings.filter(path => pathName(path) in TEXT_CAPS)) {
                const cap = TEXT_CAPS[pathName(path)];
                assert.equal(ok(edited(CONNECTION, path, () => 'r'.repeat(cap))), true, `${pathName(path)} at ${cap}`);
                assert.equal(ok(edited(CONNECTION, path, () => 'r'.repeat(cap + 1))), false, `${pathName(path)} at ${cap + 1}`);
            }
        });

        await it('takes closed words and aliases only', () => {
            const refused = (path: Path, value: unknown) => ok(edited(CONNECTION, path, () => value));
            assert.equal(refused(['links', 0, 'route'], 'turn'), false);
            assert.equal(refused(['links', 0, 'peer'], 'a1b2c3d4-peer-id'), false);
            assert.equal(refused(['links', 0, 'peer'], 'Ash'), false);
            assert.equal(refused(['round', 'turn', 'waitingOn', 0], '3f9a0c11'), false);
            assert.equal(refused(['round', 'hostId'], 'peer-7'), false);
            assert.equal(refused(['attempts', 0, 'connections', 0, 'peer'], 'me'), false);
            assert.equal(refused(['attempts', 0, 'connections', 0, 'label'], 'P1'), false);
            assert.equal(refused(['reportTag'], 'ABCDEF12'), false);
            assert.equal(refused(['reportTag'], '0a1b2c'), false);
            assert.equal(refused(['connectivity', 'rejoin'], 'follow wss://relay.example'), false);
            assert.equal(refused(['world', 'unavailable'], 'directory-http-5xx'), false);
            assert.equal(refused(['world', 'reason'], 'kicked'), false);
            assert.equal(refused(['location'], 'office'), false);
            assert.equal(refused(['recentEvents', 0, 'kind'], 'chat said hi'), false);
            assert.equal(refused(['recentEvents', 0, 'dir'], 'up'), false);
            assert.equal(refused(['health', 'rejoinHistory', 0, 'state'], 'gone'), false);
            // A transition's word is its own machine's.
            assert.equal(refused(['attempts', 0, 'connections', 0, 'transitions', 0], { afterMs: 1, kind: 'ice', state: 'stable' }), false);
            assert.equal(refused(['attempts', 0, 'connections', 0, 'transitions', 0], { afterMs: 1, kind: 'signalling', state: 'stable' }), true);
            assert.equal(refused(['attempts', 0, 'connections', 0, 'transitions', 0], { afterMs: null, kind: 'gathering', state: 'unknown' }), true);
            assert.deepEqual(BUG_REPORT_LOCATIONS, [...WORLD_PRESENCE_LOCATIONS, 'unknown']);
            for (const peer of ['P1', 'P123456', 'me', 'relay', 'pc12', '[peer]', '[pc]']) {
                assert.equal(refused(['links', 0, 'peer'], peer), true, peer);
            }
        });

        await it('takes each way a TURN request ends, the online-play notice not accepted included', () => {
            const turn = (value: unknown) => ok(edited(CONNECTION, ['attempts', 0, 'turn'], () => value));
            assert.deepEqual(BUG_REPORT_TURN_OUTCOMES, ['ok', 'unconfigured', 'signed-out', 'consent-required', 'timeout', 'error']);
            for (const outcome of BUG_REPORT_TURN_OUTCOMES) assert.equal(turn(outcome), true, outcome);
            assert.equal(turn(null), true);
            assert.equal(turn('online_consent_required'), false);
        });

        await it('counts a drop by every cause, a silent link with or without its key, and by no other', () => {
            const before = CONNECTION.health.drops;
            const drops = (value: unknown) => ok(edited(CONNECTION, ['health', 'drops'], () => value));
            // A game tab opened before the cause existed sends no `silent`, and it stays absent.
            assert.equal('silent' in before, false);
            assert.deepEqual(BugReportConnectionSchema.parse(CONNECTION).health.drops, before);
            const withSilent = { ...clone(CONNECTION), health: { ...clone(CONNECTION.health), drops: { ...before, silent: 2 } } };
            assert.deepEqual(BugReportConnectionSchema.parse(withSilent), withSilent);
            for (const count of [-1, 1.5, '2', null]) assert.equal(drops({ ...before, silent: count }), false, String(count));
            assert.equal(drops({ ...before, quiet: 1 }), false);
            assert.equal(drops({ ...before, silent: 1, quiet: 1 }), false);
            // Only `silent` may be missing, and the counts are the cause list's words.
            for (const cause of Object.keys(before)) {
                const without = Object.fromEntries(Object.entries(before).filter(([key]) => key !== cause));
                assert.equal(drops({ ...without, silent: 1 }), false, `${cause} missing`);
            }
            assert.deepEqual(Object.keys(withSilent.health.drops).sort(), [...BUG_REPORT_LINK_DROP_CAUSES].sort());
        });

        await it('takes counts and measurements only as non-negative integers', () => {
            const value = (path: Path, next: unknown) => ok(edited(CONNECTION, path, () => next));
            assert.equal(value(['hostChanges'], -1), false);
            assert.equal(value(['links', 0, 'medianMs'], 48.5), false);
            assert.equal(value(['log', 'sessionMs'], Number.POSITIVE_INFINITY), false);
            assert.equal(value(['party', 'size'], 0), false);
            assert.equal(value(['party', 'size'], 1000), false);
            for (const path of [['floor'], ['round', 'floor']]) {
                assert.equal(value(path, 100_000), true, pathName(path));
                assert.equal(value(path, 100_001), false, pathName(path));
            }
            assert.equal(value(['attempts', 0, 'ordinal'], 0), false);
            assert.equal(value(['health', 'rates', 0, 'sendPerS'], -0.5), false);
            assert.equal(value(['health', 'rates', 0, 'sendPerS'], 0.25), true);
            assert.equal(value(['attempts', 0, 'startedAt'], 1765965600000), false);
        });

        await it('takes a report from Pit floor 1,500 with its floor and its connection section', () => {
            const connection = { ...CONNECTION, floor: 1500, round: { ...CONNECTION.round, floor: 1500 } };
            const report = {
                kind: 'bug',
                diagnostics: { ...DIAGNOSTICS, run: { ...DIAGNOSTICS.run, dungeonId: 'the-pit', floor: 1500 }, connection },
            };
            assert.deepEqual(BugReportRequestSchema.parse(report), report);
        });

        await it('is a component of the PMD document', () => {
            assert.equal(pmdSchemas.PmdBugReportConnection, BugReportConnectionSchema);
        });
    });
}

runTests().catch((error: unknown) => {
    console.error(error);
    process.exitCode = 1;
});
