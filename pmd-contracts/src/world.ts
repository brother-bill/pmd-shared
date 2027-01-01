import { z } from 'zod';
import { utf8 } from './canonical-json';
import { BLOCK_LIMITS, FRIEND_LIMITS } from './friend-limits';
import { WorldGuildMarkSchema } from './guild-mark';
import { RANK_TIER_RP } from './register';

/**
 * The Zosma world wire (design doc 50, pmd-online `docs/design/50-zosma-world-server.md`).
 *
 * The ONE contract shared by `apps/pmd-world` (the relay) and pmd-online's
 * `WorldRoom` adapter. Every frame is one JSON text frame, validated here on
 * both ends.
 *
 * The relay simulates nothing (doc 50 §6). It reads the envelope — kind,
 * action, target, room — and a few payload fields: `name` and `pt` on
 * `presence` (it stamps the one and copies the other into the roster), `k` on
 * `chat` and, for free text, `t` (which it word-filters, audit WORLD-03), and
 * a `presence` record, which it projects onto
 * `WORLD_PRESENCE_KEYS` and holds each value of to
 * `WORLD_PRESENCE_VALUE_SCHEMAS` (audit WORLD-04). Everything else inside `d`
 * is opaque to it: a bounded record of scalars, validated for *content* by the
 * receiving client's unchanged `parse*` exactly as over P2P.
 *
 * The presence value schemas are a *shape* bound, not the content gate: they
 * stop a modified client using presence as a broadcast text channel around
 * the chat rules, and must accept everything an honest client sends (the
 * client's `parsePresence` stays the judge on receive). Anything else in `d`
 * — chat, emotes, the Stadium, the invite — gets no schema here.
 *
 * Envelopes use `z.object`, which strips unknown keys, on purpose: a newer
 * server adding an optional field must not break an older client. A change an
 * older peer cannot ignore bumps `WORLD_PROTOCOL_VERSION`, and the server
 * answers a `hello` outside `SUPPORTED_WORLD_PROTOCOL_VERSIONS` with
 * `refuse{version}` (doc 50 §12).
 *
 * The relay and the client deploy through different workflows, and a cached
 * tab outlives both, so an older client always meets a newer relay for a
 * while (audit LIB-32). Two rules keep that window from being an outage:
 *
 *  - A version bump ships in two steps: first a relay whose supported set
 *    holds both the old and the new version, then the client, then (once the
 *    old tabs have gone) a relay that drops the old one.
 *  - `parseWorldServerFrame` reads server frames leniently: one roster or
 *    peers entry, a tick delta or a refuse/bye reason the client does not
 *    know costs that entry or that word, never the whole frame. So adding a
 *    room, a refuse reason or a bye reason needs no version bump.
 *
 * A new frame kind (`report`, `cafe`, `card`, `notice`, Friends chat's
 * `friends`, `dm`, `dmRe` and `friendsOnline`, and the Guild channel's
 * `guild`, `guildRe` and `guildAround`) needs no bump either, and
 * ships relay first: a relay older than a client frame strikes it as
 * malformed, so the client sends one only once the relay that reads it is
 * deployed, while an older client's `parseWorldServerFrame` returns `null`
 * for a server frame whose `t` it does not know and so drops it.
 */

/**
 * `hello.v` the client sends, and the newest version the relay speaks. A
 * `hello.v` outside `SUPPORTED_WORLD_PROTOCOL_VERSIONS` is `refuse{version}`,
 * which the client shows as "Update to join Zosma".
 *
 * Still 1 after #1114's party additions: they are all optional or new, and no
 * world client had shipped when they landed (prod `worldUrl` was unset).
 *
 * 2 since doc 73 phase P (pmd-online `docs/design/73-continuous-coordinates.md`
 * §4): presence carries float `x`/`y`, a heading `hd` and an elevation `z`.
 * An older peer could ignore those (it keeps reading `dir`), so by the rule
 * above this needed no bump; the owner asked for one so that every peer in a
 * world draws headings. The relay and the client therefore deploy in the same
 * window: either one alone refused every player until the other landed,
 * which is why the relay now accepts a set (below).
 */
export const WORLD_PROTOCOL_VERSION = 2;

/**
 * Every `hello.v` the relay accepts (audit LIB-32), as
 * `SUPPORTED_SAVE_SCHEMA_VERSIONS` does for saves. It always holds
 * `WORLD_PROTOCOL_VERSION`. A bump to 3 first ships a relay with `[2, 3]`
 * (still speaking frames a version-2 client reads), then the client sending
 * 3, and only later a relay with `[3]`, so no deploy order refuses a player.
 * Version 1 is not here: the owner wanted every peer in a world to draw
 * headings (above), so a version-1 tab is refused until it reloads.
 */
export const SUPPORTED_WORLD_PROTOCOL_VERSIONS = [2] as const satisfies readonly number[];

/** Players per world (doc 50 §4) — the server's `WORLD_CAPACITY` default. */
export const WORLD_CAPACITY_DEFAULT = 50;

/**
 * The ceiling `WORLD_CAPACITY` may be configured to, and so the most peers one
 * frame can name. It is here so the list-shaped server frames are bounded too;
 * 50 is a social cap, not this one.
 */
export const WORLD_CAPACITY_MAX = 200;

/** Presence coalescing interval (doc 50 §5.2): one `tick` per room every 100 ms, 10 Hz. */
export const WORLD_TICK_MS = 100;

/**
 * Largest client→server frame, in UTF-8 bytes (doc 50 §10.1). Bigger is
 * dropped with a strike. It does not bound server→client frames: a `peers`
 * snapshot of a full room is ~50 whole presence records, far past 4 KB.
 *
 * One client frame may be larger: `friends`, up to
 * `WORLD_FRIENDS_FRAME_MAX_BYTES`, as it carries api-time's signed list of
 * the player's friends and blocks.
 */
export const WORLD_MAX_FRAME_BYTES = 4096;

/**
 * The transport's own ceiling on one frame, either way, in bytes: a frame
 * past it closes the socket (1009, "message too big"). It is well above
 * `WORLD_MAX_FRAME_BYTES` on purpose: a 5 KB frame is a strike the relay
 * counts, not a protocol error that drops the socket; this only stops a
 * client from making the server buffer megabytes.
 */
export const WORLD_SOCKET_MAX_PAYLOAD_BYTES = 64 * 1024;

/** A socket that has not sent a `hello` this long after it opened is answered `refuse{auth}` and closed. */
export const WORLD_HELLO_TIMEOUT_MS = 10_000;

/**
 * The close codes the relay ends a socket with. The frame before the close
 * (`refuse`, `bye`) is what a client acts on; these are for logs and
 * devtools. 1012 is the WebSocket "service restart" code, after `bye{restart}`.
 */
export const WORLD_CLOSE_CODES = {
    refused: 4000,
    bye: 4001,
    restart: 1012,
} as const;

/** The stars of Leo, Zosma first (doc 50 §4). The server's `WORLD_NAMES` default; fill order is list order. */
export const WORLD_NAMES_DEFAULT = [
    'Zosma',
    'Chertan',
    'Denebola',
    'Algieba',
    'Adhafera',
    'Rasalas',
] as const;

/**
 * The public town rooms (doc 50 §5.1). Each is a presence location, and the
 * server fans out only within one room. `dungeon` and `plot` are deliberately
 * absent: a player there is in no room, stays connected, and sends and
 * receives nothing. pmd-online's `world-contract.spec.ts` pins this list as a
 * subset of its `PRESENCE_LOCATIONS`.
 */
export const WORLD_TOWN_ROOMS = ['hub', 'north', 'south', 'club', 'restaurant'] as const;

/**
 * The region maps that are Zosma rooms (pmd-online doc 68 §5, doc 71 item 14):
 * pmd-online's ten `REGIONS` ids plus `evensong`. A closed list, so a region
 * room key or presence `placeKey` carries no free text. A new region ships
 * here and in a relay deploy before a client sends it.
 */
export const WORLD_REGION_IDS = [
    'the-hometown-wilds',
    'the-sealed-coast',
    'the-spine-of-the-sky',
    'the-riven-hours',
    'the-northern-reach',
    'the-lantern-marches',
    'the-riftfall-isles',
    'the-sunless-span',
    'the-hollow-crown',
    'the-worlds-edge',
    'evensong',
] as const;
export type WorldRegionId = (typeof WORLD_REGION_IDS)[number];

/** A region's room key: `region:<id>`, as pmd-online's `regionZoneId` spells a region map's `zoneId`. */
export type WorldRegionRoom = `region:${WorldRegionId}`;
export const WORLD_REGION_ROOMS: readonly WorldRegionRoom[] = WORLD_REGION_IDS.map(
    (id): WorldRegionRoom => `region:${id}`,
);

/**
 * Every public room, the town rooms first. The rule: a room is either a town
 * presence location (`WORLD_TOWN_ROOMS`), or `region:<id>` for a peer whose
 * presence `location` is `zone` and whose `zoneId` is that room
 * (`WORLD_REGION_ROOMS`). Any other `zone` (the guild hall) is in no room.
 */
export const WORLD_PUBLIC_ROOMS = [...WORLD_TOWN_ROOMS, ...WORLD_REGION_ROOMS] as const;
export const WorldRoomKeySchema = z.enum(WORLD_PUBLIC_ROOMS);
export type WorldRoomKey = z.infer<typeof WorldRoomKeySchema>;

/**
 * An away marker (doc 50 §5.1, #1114): the dungeon id a peer in no room is
 * running, e.g. `tiny-woods`, which the roster reads as "away — Tiny Woods".
 */
export const WORLD_AWAY_RE = /^[a-z0-9_-]{1,40}$/;
export const WorldAwaySchema = z.string().regex(WORLD_AWAY_RE);

/**
 * A party tag (doc 50 §7a.3, #1114): three hex digits, 12 bits of a hash of
 * the party code. Cosmetic, and too short to walk back to a joinable code;
 * nothing reads it for membership. The server reads it off presence only to
 * copy it into the roster.
 */
export const WORLD_PARTY_TAG_RE = /^[0-9a-f]{3}$/;
export const WorldPartyTagSchema = z.string().regex(WORLD_PARTY_TAG_RE);

/**
 * A town mega forme (`tm`, owner 2026-12-04): the dex forme suffix the
 * leader's held stone shows in town, or '' for the base forme. A closed set,
 * so presence carries no free text through it.
 */
export const WORLD_TOWN_MEGA_RE = /^(?:Mega(?:-[XY])?)?$/;

/**
 * A town forme (`tf`), by its dex suffix, or '' for none: the Primal or Origin
 * forme, Ogerpon's mask or the crowned form, the leader's held item shows in town (pmd-online
 * doc 109), or the form it is fused in (doc 113: Black and White Kyurem, Dusk
 * Mane and Dawn Wings Necrozma). A closed set, as `tm` is, and a key of its
 * own because `tm` may never widen: an older game refuses the whole record
 * with a `tm` it does not know, and drops a key it does not know. `tf` itself
 * may widen: every game that knows the key reads a word it does not know as
 * none. The relay takes a new word before any game sends it.
 */
export const WORLD_TOWN_FORME_RE = /^(?:Primal|Origin|Wellspring|Hearthflame|Cornerstone|Crowned|Black|White|Dusk-Mane|Dawn-Wings)?$/;

/**
 * The presence projection (doc 50 §6, #1114): the only keys a world `state`
 * frame may carry. The world gets a *town* record, never the party one, so
 * party-only fields (`floor`, `hp`, `st`/`stg`, `atk`…`spd`, `rc`,
 * `homeOwner`, `homeRoom`) never reach strangers. The client sends only these
 * and fills the rest with `parsePresence`'s defaults on receive; the server
 * drops any other key.
 */
export const WORLD_PRESENCE_KEYS = [
    'name',
    'species',
    'badge',
    'rankTier',
    'accessories',
    'location',
    'x',
    'y',
    // Doc 73 §2.3: px above the ground the receiver stands the peer on, never
    // terrain height. Absent is on the ground; nothing sends it yet.
    'z',
    'dir',
    // Doc 73 §2.2: the heading, degrees clockwise from facing down, [0, 360).
    // Senders keep `dir` beside it, derived from it, for older peers.
    'hd',
    'mv',
    'inCutscene',
    'fs',
    // The angler's phase at the lake (pmd-online doc 108 §5): 0 not at the
    // lake, 1 at rest, 2 line out, 3 bite, 4 reeling, 5 landed, 6 missed.
    // Senders keep `fs` beside it: an older game refuses the whole record
    // when `fs` is over 2, but drops a key it does not know.
    'fl',
    // The species held up after a catch (doc 108 §5), only while `fl` is 5;
    // '' for an item or nothing. Always sent, because a merge never deletes a
    // key. A claim, not a proof: nothing may grant a reward from it.
    'fc',
    // Whether the held Pokémon is shiny (0/1): a claim, like `fc`.
    'fcs',
    'vf',
    // The leader's coat (0/1): a stranger's shiny is as public as its species.
    'shiny',
    // The body's look (pmd-online's altcolor-look.ts): alt n of SpriteCollab's
    // alternate colors, 0 = usual colors. As public as the coat, like
    // `shiny`; the receiver draws the usual colors for a species with no art
    // for that alt.
    'lk',
    // The leader's Spinda spot seed (pmd-online doc 94 §7): a 32-bit word,
    // 0 = none. A stranger's spot pattern is as public as its coat, like
    // `shiny`; the receiver draws it only on a Spinda.
    'sp',
    // The leader's gender: 0 none or not known, 1 male, 2 female
    // (SpriteCollab's own numbers). As public as the coat, like `shiny`; the
    // receiver draws a female from her own sheets where her species has any.
    'gd',
    // The forme its held stone shows in town ('' / 'Mega' / 'Mega-X' /
    // 'Mega-Y', owner 2026-12-04): as public as the coat.
    'tm',
    // The Primal or Origin forme, or the mask, its held item shows in town,
    // or the form it is fused in (`WORLD_TOWN_FORME_RE`, pmd-online docs 109
    // and 113): as public as the coat.
    'tf',
    'pt',
    // The Helper badge (0/1, #5812): a player who helps newer players, shown
    // on their card and in the roster. Owner-granted (owner 2026-12-08): the
    // ticket's `helper` claim says so, and a relay that reads it writes it
    // over this key, as `alias` overwrites `name`. A 1 grants nothing.
    'helper',
    // The guild mark by the player's name (`WORLD_GUILD_MARK_KEY`, pmd-online
    // doc 102 §4, idea 5): the ticket's `gm`, or '' for none. The relay
    // writes it as it writes `helper`; a client never sends it.
    'gm',
    // A region map's room (pmd-online doc 68 §5): `zoneId` is the room key
    // (`region:<id>`) and `placeKey` the region id, both '' outside a region.
    // Any other zone's (`guild-hall`) is dropped: it is in no room.
    'zoneId',
    'placeKey',
] as const;
export type WorldPresenceKey = (typeof WORLD_PRESENCE_KEYS)[number];

/**
 * The presence key, and the world ticket's claim, of a player's guild mark:
 * `WORLD_GUILD_MARK_RE`'s string, `''` for none. No mark reads the same
 * whether the player is in no guild or hides theirs.
 */
export const WORLD_GUILD_MARK_KEY = 'gm' satisfies WorldPresenceKey;

/**
 * Where a presence record says its peer is: pmd-online's `PresenceLocation`
 * (`PRESENCE_LOCATIONS`, from its scene registry). A superset of
 * `WORLD_TOWN_ROOMS`: `dungeon` and `plot` are in no room, but a peer's
 * record still carries them. `zone` is a room only with a region `zoneId`
 * (`WORLD_REGION_ROOMS`); any other zone is in none.
 */
export const WORLD_PRESENCE_LOCATIONS = [
    'hub',
    'dungeon',
    'zone',
    'plot',
    'north',
    'south',
    'club',
    'restaurant',
] as const;

/** The eight facings `dir` names: pmd-online's `DIR_ORDER`. */
export const WORLD_PRESENCE_DIRS = [
    'up',
    'up-right',
    'right',
    'down-right',
    'down',
    'down-left',
    'left',
    'up-left',
] as const;

/** Presence value bounds (audit WORLD-04). Each is at least the receiving client's own. */
export const WORLD_PRESENCE_LIMITS = {
    /** `x`, `y`, `z`: scene pixels or dungeon tiles, fractions allowed — pmd-online's `MAX_COORD`. */
    coordAbsMax: 100_000,
    /** A species name; the longest `@pkmn` name is 25. */
    speciesMaxChars: 32,
    /** A rank glyph — pmd-online's `MAX_BADGE_CHARS`, in UTF-16 units. */
    badgeMaxChars: 16,
    /** One accessory id (`straw-hat`). */
    accessoryIdMaxChars: 32,
    /**
     * Entries in `accessories`: a catalog id per worn slot, plus the nudge
     * tokens (`accessory-fit.ts`, at most `ACCESSORY_FIT_MAX_TOKENS`). Three
     * ids and five tokens are all 8.
     */
    accessoriesMax: 8,
} as const;

/**
 * A species as presence spells it: the leader's `@pkmn` name (`Mr. Mime`,
 * `Farfetch’d`, `Nidoran♀`, `Type: Null`, `Zygarde-10%`, `Flabébé` composed
 * or not), or `Unknown`. Letters, digits and that punctuation only: no
 * brackets, slashes, `@` or newlines, so not a URL or a sentence.
 */
export const WORLD_SPECIES_RE = new RegExp(
    `^[\\p{L}\\p{N}][\\p{L}\\p{M}\\p{N} %'’.:♀♂-]{0,${WORLD_PRESENCE_LIMITS.speciesMaxChars - 1}}$`,
    'u',
);

/**
 * A rank badge: one emoji glyph (`⚪`, `🥉` … `🏆`), with the joiners and
 * presentation selectors an emoji sequence may carry. No letters or digits.
 */
export const WORLD_BADGE_RE = /^(?:\p{Extended_Pictographic}|\p{Emoji_Modifier}|‍|️)+$/u;

const ACCESSORY_ID = `[a-z0-9][a-z0-9_-]{0,${WORLD_PRESENCE_LIMITS.accessoryIdMaxChars - 1}}`;

/**
 * `accessories`: `''`, or catalog ids joined with commas
 * (`straw-hat,gold-pendant`). A cosmetic nudge rides the same list as fit
 * tokens (`straw-hat,hat_2_-1_b_r15`, `accessory-fit.ts`), each shaped like an
 * id, so this pattern takes them unchanged and the relay needed no deploy.
 */
export const WORLD_ACCESSORIES_RE = new RegExp(
    `^(?:${ACCESSORY_ID}(?:,${ACCESSORY_ID}){0,${WORLD_PRESENCE_LIMITS.accessoriesMax - 1}})?$`,
);

const presenceCoord = z
    .number()
    .min(-WORLD_PRESENCE_LIMITS.coordAbsMax)
    .max(WORLD_PRESENCE_LIMITS.coordAbsMax);
const presenceBit = z.union([z.literal(0), z.literal(1)]);

/**
 * One schema per `WORLD_PRESENCE_KEYS` entry (audit WORLD-04): numbers for
 * positions and flags, enums for closed sets, patterns for ids. The relay
 * merges a value only if its key's schema accepts it; a value that fails is
 * dropped without a strike and the peer keeps the value it had, so an honest
 * client a version ahead loses one field, never its connection.
 *
 * That makes these the relay's half of a client change: a new location,
 * facing, rank tier or a species or accessory spelt outside these patterns
 * ships here and in a relay deploy *before* a client sends it. pmd-online's
 * `world-contract.spec.ts` is where they are held to `parsePresence`.
 *
 * `name` is listed for completeness; the relay never merges it (it stamps the
 * ticket's alias, doc 50 §9).
 */
export const WORLD_PRESENCE_VALUE_SCHEMAS = {
    name: z.string(),
    species: z.string().regex(WORLD_SPECIES_RE),
    // `.length`, UTF-16 units as the client counts them: zod's `max` does not.
    badge: z
        .string()
        .regex(WORLD_BADGE_RE)
        .refine(badge => badge.length <= WORLD_PRESENCE_LIMITS.badgeMaxChars),
    rankTier: z.number().int().min(1).max(RANK_TIER_RP.length),
    accessories: z.string().regex(WORLD_ACCESSORIES_RE),
    location: z.enum(WORLD_PRESENCE_LOCATIONS),
    x: presenceCoord,
    y: presenceCoord,
    z: presenceCoord,
    dir: z.enum(WORLD_PRESENCE_DIRS),
    // Degrees in [0, 360); 360 and fractions pass, as `parsePresence` lets them.
    hd: z.number().min(0).max(360),
    mv: presenceBit,
    inCutscene: presenceBit,
    // Never widen: an older game refuses a whole record with `fs` over 2.
    fs: z.number().int().min(0).max(2),
    fl: z.number().int().min(0).max(6),
    fc: z.union([z.literal(''), z.string().regex(WORLD_SPECIES_RE)]),
    fcs: presenceBit,
    vf: presenceBit,
    shiny: presenceBit,
    // pmd-online's ALTCOLOR_LOOK_MAX (9) bounds it, as `parsePresence` does.
    lk: z.number().int().min(0).max(9),
    sp: z.number().int().min(0).max(0xffffffff),
    gd: z.number().int().min(0).max(2),
    // Never widen: an older game refuses a whole record with a `tm` it does not know.
    tm: z.string().regex(WORLD_TOWN_MEGA_RE),
    tf: z.string().regex(WORLD_TOWN_FORME_RE),
    pt: WorldPartyTagSchema,
    helper: presenceBit,
    gm: WorldGuildMarkSchema,
    zoneId: z.union([z.literal(''), z.enum(WORLD_REGION_ROOMS)]),
    placeKey: z.union([z.literal(''), z.enum(WORLD_REGION_IDS)]),
} as const satisfies Record<WorldPresenceKey, z.ZodType>;

/** Whether `value` is a valid presence value for `key` (audit WORLD-04). An unknown key is not. */
export function isWorldPresenceValue(key: string, value: unknown): boolean {
    if (!Object.prototype.hasOwnProperty.call(WORLD_PRESENCE_VALUE_SCHEMAS, key)) return false;
    return WORLD_PRESENCE_VALUE_SCHEMAS[key as WorldPresenceKey].safeParse(value).success;
}

/**
 * How the relay treats an action (doc 50 §5.2).
 *
 *  - `state` — latest wins per sender. Clients send changed keys (plus a full
 *    record each heartbeat), the server merges them and sends each room one
 *    `tick` of per-peer deltas every `WORLD_TICK_MS`.
 *  - `msg` — relayed at once to the sender's room (or one peer), never retained.
 */
export const WorldRelayKindSchema = z.enum(['state', 'msg']);
export type WorldRelayKind = z.infer<typeof WorldRelayKindSchema>;

/**
 * One allow-listed action: its relay kind and, for `targeted` ones, the rule
 * that it only ever goes to one peer. A targeted action sent without `to`,
 * or with a `to` outside the sender's world, is dropped with a strike, so
 * what it carries can never be broadcast, even by a modified client. Its
 * `to` may be anywhere in the sender's world, not just their room: the world
 * roster, where it starts, is world-wide.
 */
export interface WorldActionSpec {
    readonly kind: WorldRelayKind;
    readonly targeted?: true;
}

/**
 * The allow-list, and the phase gate (doc 50 §6): per phase, which actions may
 * ride the world, and how. Anything else is dropped client-side by `WorldRoom`
 * and, if it arrives anyway, dropped by the server with a strike — so
 * party-only traffic (`runStart`, `intent`, `tblIntent`, `whereReq`, …) never
 * leaves a browser in world mode. `rttProbe`/`rttReply` are O(n²) among 50 and
 * stay off; the world's RTT is the socket's own ping.
 *
 * `presence`, `chat` and `emote` are real `PartySessionService` action names.
 * `pInvite` / `pInviteRe` (#1114, doc 50 §7a.2) exist only on the world: the
 * party invite (`{ c: <share code>, v: 1 }`) and its answer (`{ r: 'accept' |
 * 'decline' | 'busy' | 'full' }`). Their payloads are opaque here like every
 * other; the receiving client parses them in pmd-online's `parse.ts`.
 *
 * `rhythm` is the Stadium's one action, the party's `RHYTHM_ACTIONS.message`
 * (the Stadium is the public `club` room). It is room-scoped, not targeted:
 * the coordinator's state and score updates go to the room, and clock
 * replies and hellos to one peer through `to`, which must be in the same
 * room. The relay simulates nothing: Stadium payloads are opaque here and
 * parsed by the client (`rhythm-protocol.ts`).
 *
 * Every name obeys Trystero's 12-byte cap, so it means the same on both
 * transports; pmd-online's `world-contract.spec.ts` pins these facts.
 */
export const WORLD_ACTIONS = {
    1: {
        presence: { kind: 'state' },
        chat: { kind: 'msg' },
        emote: { kind: 'msg' },
        pInvite: { kind: 'msg', targeted: true },
        pInviteRe: { kind: 'msg', targeted: true },
        rhythm: { kind: 'msg' },
    },
} as const satisfies Record<number, Record<string, WorldActionSpec>>;
export type WorldPhase = keyof typeof WORLD_ACTIONS;

/**
 * Chat payload kinds (`ChatPayload.k` in pmd-online's `chat-protocol.ts`):
 * `q` Quick Chat, `t` Team Talk (free text), `e` emote.
 */
export const WorldChatKindSchema = z.enum(['q', 't', 'e']);
export type WorldChatKind = z.infer<typeof WorldChatKindSchema>;

/**
 * What strangers may send each other: Quick Chat, emotes and free text (doc
 * 50 §10.4 B, phase 2b; owner 2026-10-21: chat must reach everyone in the
 * same room, "needs to feel like club penguin"). Was `q,e` only (decided
 * 2026-09-29: A). The server's `WORLD_CHAT_KINDS` default; it drops a `chat`
 * whose `k` is not listed, so `WORLD_CHAT_KINDS=q,e` turns free text back off
 * without a deploy of the client: **that is the kill switch** for free text
 * among strangers. pmd-online's `BALANCE.worldTeamTalk` is the client half.
 *
 * The relay holds a `t` line to `WORLD_CHAT_TEXT_MAX_CHARS` and runs it
 * through `filterChatText` (`chat-filter.ts`, the client's own list) before
 * it reaches anyone, and keeps a short-lived hash of it for `report` (audit
 * WORLD-03). Mute, the receive-side filter and the Team Talk switch stay on
 * the client.
 */
export const WORLD_CHAT_KINDS_DEFAULT = ['q', 'e', 't'] as const satisfies readonly WorldChatKind[];

/**
 * The longest free-text (`k: 't'`) line the server relays, in UTF-16 code
 * units — pmd-online's `BALANCE.chatMaxChars`, which the client already
 * enforces on send and on receive. A longer one is dropped, not cut.
 */
export const WORLD_CHAT_TEXT_MAX_CHARS = 140;

/** Trystero's action-name cap, which the world keeps so a name means the same on both transports. */
export const WORLD_ACTION_NAME_MAX_BYTES = 12;

/** Payload bounds. Presence is the widest record (~30 keys); these leave room without leaving it open. */
export const WORLD_PAYLOAD_LIMITS = {
    maxKeys: 64,
    maxKeyChars: 32,
    maxStringChars: 512,
} as const;

/** An action name: a short identifier, at most 12 UTF-8 bytes. */
export const WorldActionNameSchema = z
    .string()
    .regex(/^[A-Za-z][A-Za-z0-9]*$/)
    .refine(name => utf8(name).length <= WORLD_ACTION_NAME_MAX_BYTES, {
        error: `action names are at most ${WORLD_ACTION_NAME_MAX_BYTES} bytes`,
    });

/** A connection's peer id, assigned by the server in `welcome`. Never an account id (doc 50 §8). */
export const WorldPeerIdSchema = z.string().regex(/^[A-Za-z0-9_-]{1,32}$/);

/**
 * An account id as the relay's tokens carry it: api-time's user id, as a
 * string (a world ticket's `sub`). The world wire names one only between
 * mutual friends (Friends chat, doc 84), who already see each other's
 * `userId` on their player card, and between members of one guild (the Guild
 * channel, doc 102), who already see it on the guild's roster; a stranger's
 * never appears on it.
 */
export const WorldAccountIdSchema = z.string().min(1).max(64);

/** A world id as the directory lists it. `'auto'` is reserved by `hello.world`. */
export const WorldIdSchema = z.string().regex(/^[a-z][a-z0-9-]{0,31}$/);

/**
 * A payload `d`: a flat record of strings and finite numbers — the same
 * index-signature rule presence and chat already follow — bounded in keys and
 * length. No nesting, no booleans (flags ride as 0/1), no arrays.
 */
export const WorldPayloadSchema = z
    .record(
        z.string().min(1).max(WORLD_PAYLOAD_LIMITS.maxKeyChars),
        z.union([z.string().max(WORLD_PAYLOAD_LIMITS.maxStringChars), z.number()]),
    )
    .refine(d => Object.keys(d).length <= WORLD_PAYLOAD_LIMITS.maxKeys, {
        error: `a payload has at most ${WORLD_PAYLOAD_LIMITS.maxKeys} keys`,
    });
export type WorldPayload = z.infer<typeof WorldPayloadSchema>;

// ── Client → server ──────────────────────────────────────────────────────────

/**
 * Opens (or resumes) a session. Exactly one of `ticket` (api-time's 60 s world
 * ticket, doc 50 §8) or `resume` (the token from an earlier `welcome`). `v` is
 * any positive integer, not the literal, so the server can answer a mismatch
 * with `refuse{version}` instead of a malformed-frame strike.
 */
export const WorldHelloFrameSchema = z
    .object({
        t: z.literal('hello'),
        v: z.number().int().positive(),
        ticket: z.string().min(1).max(2048).optional(),
        resume: z.string().min(1).max(2048).optional(),
        world: z.union([z.literal('auto'), WorldIdSchema]),
        build: z.string().min(1).max(64),
    })
    .refine(hello => (hello.ticket === undefined) !== (hello.resume === undefined), {
        error: 'hello carries exactly one of ticket or resume',
    });

/**
 * The sender's presence location changed. `null` is `dungeon`/`plot`: no room
 * at all. With `key: null`, `away` is the dungeon being run (§5.1, #1114): the
 * peer stays in the world roster as away, keeps its seat and is never
 * idle-kicked. A plot sends no `away` and reads as "at home". `away` means
 * nothing beside a room key, and the server ignores it there.
 */
export const WorldRoomFrameSchema = z.object({
    t: z.literal('room'),
    key: WorldRoomKeySchema.nullable(),
    away: WorldAwaySchema.optional(),
});

/** A presence update: the changed keys, or the whole record with `full: 1` (the 3 s heartbeat). */
export const WorldStateFrameSchema = z.object({
    t: z.literal('state'),
    a: z.literal('presence'),
    d: WorldPayloadSchema,
    full: z.literal(1).optional(),
});

/** A message to the sender's room, or to one peer in it with `to`. */
export const WorldClientMsgFrameSchema = z.object({
    t: z.literal('msg'),
    a: WorldActionNameSchema,
    d: WorldPayloadSchema,
    to: WorldPeerIdSchema.optional(),
});

/**
 * A player reports a free-text line (audit WORLD-03), and names who said it
 * with exactly one of:
 *
 *  - `peer`: a line said in a room, the `from` of the `msg`;
 *  - `from`: a line a friend sent in a direct message (Friends chat, doc 84)
 *    or a guildmate said in the Guild channel (doc 102), the account id that
 *    is the `from` of the server's `dm` or `guild`. The relay tells the two
 *    apart by which of them carried the line.
 *
 * `line` is its `d.t` as received or as shown, since the relay trims and
 * filters both the same way before comparing. Never relayed and never
 * answered. The relay looks the line up among what that peer sent in the
 * last `WORLD_REPORT_WINDOW_MS` (with `from`: among what that account sent
 * the reporter in a `dm` or a `guild`) and logs the reporter's and the sender's account
 * ids and a hash of the line, never the line itself.
 *
 * A relay older than this frame strikes it as malformed, so the client sends
 * it only once the relay that reads it is deployed. No version bump: the
 * relay deploys first and an older client simply never sends one. The same
 * holds for `from`: a relay that predates it strikes a report carrying it
 * (it lacks `peer`), so the client reports a direct message only once the
 * relay that relays them is deployed, which it must be for there to be one.
 */
export const WorldReportFrameSchema = z
    .object({
        t: z.literal('report'),
        peer: WorldPeerIdSchema.optional(),
        from: WorldAccountIdSchema.optional(),
        line: z.string().min(1).max(WORLD_CHAT_TEXT_MAX_CHARS),
    })
    .refine(report => (report.peer === undefined) !== (report.from === undefined), {
        error: 'a report names exactly one of peer (a room line) or from (a direct message or a Guild line)',
    });
export type WorldReportFrame = z.infer<typeof WorldReportFrameSchema>;

/**
 * How long after a line was sent a report of it can still be matched. The
 * relay keeps only a hash of each `t` line, in memory, for this long; past
 * it a report is still logged, as unmatched.
 */
export const WORLD_REPORT_WINDOW_MS = 10 * 60_000;

// ── Player cards (#4541) ─────────────────────────────────────────────────────

/**
 * Asks for a short-lived token that opens `peer`'s player card (#4541, the
 * hub player card). A stranger in a world carries no account id (doc 50 §8):
 * only the relay knows which account a peer id is, so it mints a card token
 * (`WorldCardTokenClaimsSchema`) naming the peer's account and the
 * requester's, and the client trades it with api-time for the card
 * (`POST /pmd/players/world-card`) or a friend request
 * (`POST /pmd/friends/world`). The account id itself never reaches the
 * client.
 *
 * Answered with `card` (`WorldCardServerFrameSchema`) to the requester alone;
 * never relayed. Deploy order as `report` (header): relay first, then the
 * client sends it. No `WORLD_PROTOCOL_VERSION` bump: an older client never
 * sends one, and drops the unknown `t` of the answer.
 */
export const WorldCardClientFrameSchema = z.object({
    t: z.literal('card'),
    peer: WorldPeerIdSchema,
});

/** The longest card token a frame or request body carries; a real one is a few hundred bytes. */
export const WORLD_CARD_TOKEN_MAX_CHARS = 2048;

/** A card token as the wire and api-time's bodies carry it: opaque to the client. */
export const WorldCardTokenSchema = z.string().min(1).max(WORLD_CARD_TOKEN_MAX_CHARS);

// ── The café (#4189) ─────────────────────────────────────────────────────────

/**
 * The café (#4189; the head-chef design in pmd-online's café doc): one player
 * at a time runs the `restaurant` room as its head chef, names it, sets its
 * menu and theme, takes up to three crew and cooks the orders visitors place.
 *
 * Unlike every other frame here, the relay *holds state* for it: who the head
 * chef is, the waitlist, the settings, the crew and the open orders, and it
 * runs the timers in `CAFE_TIMING_MS`. It still simulates no cooking: an
 * order's progress is whatever the head chef or crew say it is (`orderState`),
 * and the crew cook together over their own P2P room (`code`), not the relay.
 *
 * Compatibility, by the rules in the header (no `WORLD_PROTOCOL_VERSION`
 * bump): the server frame is a new `t`, which an older client's
 * `parseWorldServerFrame` returns `null` for and so drops. The client frame is
 * a new `t` too, which a relay older than it strikes as malformed, so — as
 * with `report` — the client sends café frames only once a relay that reads
 * them is deployed; an older client simply never sends one.
 */

/** The one room the café is in. */
export const CAFE_ROOM = 'restaurant' satisfies WorldRoomKey;

/** Café bounds. The relay refuses past them; the frames below are bounded by them too. */
export const CAFE_LIMITS = {
    /** The café's name, in UTF-16 code units. */
    nameMaxChars: 24,
    /** Dishes on the menu. */
    menuMax: 6,
    /** The crew, the head chef included: the head chef plus 3. */
    crewMax: 4,
    /** Players queued to be head chef next. */
    waitlistMax: 20,
    /** Open (not yet served) orders across the café. */
    ordersMax: 12,
    /** Open orders one visitor may have at once. */
    ordersPerVisitor: 1,
} as const;

/** Café timers, in milliseconds. The relay runs every one of them. */
export const CAFE_TIMING_MS = {
    /** A vacant café's `claiming` window: who volunteers in it may take it. */
    claimWindow: 5_000,
    /** How long the head of the waitlist has to `accept` the café once offered it. */
    offer: 15_000,
    /** How long a head chef who dropped keeps the café (`grace`) before it passes on. */
    disconnectGrace: 20_000,
    /** A head chef with no activity this long is sent `prompt`. */
    idle: 120_000,
    /** How long a prompted head chef has to answer `active` before the café passes on. */
    idlePrompt: 30_000,
    /** How long one head chef's tenure lasts. */
    tenure: 900_000,
    /** Last orders: how long before the tenure ends it is called (`lastOrdersAt`). */
    lastOrders: 120_000,
    /** The relay counts a head chef's activity toward `idle` at most this often. */
    activityMinInterval: 10_000,
    /** Every open order is cancelled once the café has had no head chef this long (a handover inside it keeps them). */
    cheflessOrderExpiry: 60_000,
} as const;

/** A dish id on the menu (`berry-tart`), shaped like an accessory id. */
export const CAFE_DISH_RE = new RegExp(`^${ACCESSORY_ID}$`);
export const CafeDishIdSchema = z.string().regex(CAFE_DISH_RE);

/** A café theme id (`seaside`), shaped like an accessory id. */
export const CAFE_THEME_RE = new RegExp(`^${ACCESSORY_ID}$`);
export const CafeThemeIdSchema = z.string().regex(CAFE_THEME_RE);

/** An order's id, assigned by the relay when the order is placed. */
export const CafeOrderIdSchema = z.string().regex(/^[A-Za-z0-9_-]{1,16}$/);

/**
 * The café's name: free text every visitor reads, so bounded and on one line
 * (no control characters). The relay word-filters it as it does a `t` chat
 * line, and a visitor can `report` it.
 */
export const CafeNameSchema = z
    .string()
    .min(1)
    .max(CAFE_LIMITS.nameMaxChars)
    .regex(/^[^\p{Cc}]+$/u);

/** What the head chef sets: the name, the menu (distinct dishes), the theme, and whether orders are open. */
export const CafeSettingsSchema = z.object({
    name: CafeNameSchema,
    menu: z
        .array(CafeDishIdSchema)
        .max(CAFE_LIMITS.menuMax)
        .refine(menu => new Set(menu).size === menu.length, { error: 'a menu lists each dish once' }),
    theme: CafeThemeIdSchema,
    open: presenceBit,
});
export type CafeSettings = z.infer<typeof CafeSettingsSchema>;

/**
 * A café nobody has set up: what it shows before its first head chef
 * changes anything, and what the relay resets it to whenever it goes
 * `vacant`. Closed, so nobody orders from an empty kitchen.
 */
export const CAFE_DEFAULT_SETTINGS: Readonly<CafeSettings> = Object.freeze({
    name: "Spinda's Café",
    menu: [],
    theme: 'classic',
    open: 0,
});

/** Where an order is. The relay places it; the head chef or crew move it on with `orderState`. */
export const CAFE_ORDER_STATES = ['placed', 'cooking', 'ready', 'served'] as const;
export const CafeOrderStateSchema = z.enum(CAFE_ORDER_STATES);
export type CafeOrderState = z.infer<typeof CafeOrderStateSchema>;

const cafeOp = <Op extends string, Shape extends z.ZodRawShape>(op: Op, shape: Shape) =>
    z.object({ t: z.literal('cafe'), op: z.literal(op), ...shape });

/**
 * A café request, `{ t: 'cafe', op, ... }`. Who may send which op is the
 * relay's rule, not the schema's:
 *
 *  - `volunteer` / `withdraw`: offer to run the café (a claim, or a place on
 *    the waitlist), or take that back.
 *  - `accept` / `decline`: answer an `offer` of the café.
 *  - `active`: the head chef answers `prompt`, or is otherwise still there.
 *  - `settings`: the head chef sets the whole of `CafeSettingsSchema`.
 *  - `crew`: `request` to join the crew and `leave` it carry no `peer`; the
 *    head chef's `accept` (of a request) and `remove` name the `peer`.
 *  - `order` a dish from the menu; `cancel` one's own order.
 *  - `orderState`: the head chef or crew move an order on.
 *  - `report` the café's name (`kind: 'name'`), logged as a chat `report` is.
 *
 * A relay that does not know an op strikes the frame as malformed, so a new op
 * follows the same deploy order as the frame itself.
 */
export const WorldCafeClientFrameSchema = z.discriminatedUnion('op', [
    cafeOp('volunteer', {}),
    cafeOp('withdraw', {}),
    cafeOp('accept', {}),
    cafeOp('decline', {}),
    cafeOp('active', {}),
    cafeOp('settings', CafeSettingsSchema.shape),
    cafeOp('crew', {
        action: z.enum(['request', 'leave', 'accept', 'remove']),
        peer: WorldPeerIdSchema.optional(),
    }).refine(crew => (crew.peer !== undefined) === (crew.action === 'accept' || crew.action === 'remove'), {
        error: 'crew accept and remove name a peer; request and leave do not',
    }),
    cafeOp('order', { dish: CafeDishIdSchema }),
    cafeOp('cancel', { order: CafeOrderIdSchema }),
    cafeOp('orderState', { order: CafeOrderIdSchema, st: z.enum(['cooking', 'ready', 'served']) }),
    cafeOp('report', { kind: z.literal('name') }),
]);
export type WorldCafeClientFrame = z.infer<typeof WorldCafeClientFrameSchema>;

// ── Friends chat (doc 84) ────────────────────────────────────────────────────

/**
 * Friends chat (parent #7144; owner 2026-12-19): direct messages between
 * mutual friends, live through the relay, with no history kept anywhere, off
 * until the player turns it on, and whether a friend is online shown only to
 * their mutual friends.
 *
 * The relay has no HTTP client and no api-time credential, so it cannot ask
 * who is whose friend. api-time answers that in a friends token
 * (`WorldFriendsTokenClaimsSchema`), which the client fetches
 * (`POST /pmd/world/friends-token`) and hands the relay in a `friends`
 * frame. A direct message is a frame of its own, `dm`, routed by account id
 * across every world the relay holds, not a `msg` action: a targeted action
 * (`WORLD_ACTIONS`, `targeted`) only ever reaches the sender's own world.
 *
 * Who reaches whom, all on the relay: a `dm` from A reaches B only while
 *
 *  - both are connected and have each sent a `friends` frame with a token
 *    still live and `open: 1`;
 *  - each lists the other in their token's `fr` (so a friendship one side
 *    has ended stops at that side's next token);
 *  - neither lists the other in their token's `bl`.
 *
 * Anything else is `dmRe { r: 'unreachable' }` to A, the same answer as B
 * being offline, so A never learns that B turned messages off or blocked
 * them. `friendsOnline` is the same rule seen from the other end: the
 * friends a `dm` would reach right now, and nobody else, so a player with
 * `open: 0` sees no friend online and is seen online by none.
 *
 * Account ids (`WorldAccountIdSchema`) ride these frames and the Guild
 * channel's, and only these: between mutual friends, who already see each
 * other's `userId` on their player card. A stranger's account id is never on
 * the wire.
 *
 * Deploy order as `report` and `card` (header): every frame here is a new
 * `t`, so a relay deploys first, then a client sends them; an older client
 * never sends one, and drops the unknown `t` of the server's. No
 * `WORLD_PROTOCOL_VERSION` bump.
 */

/** A friends token's `aud`: never `pmd-world` or `pmd-card`, so it passes as neither a world ticket nor a card token. */
export const WORLD_FRIENDS_TOKEN_AUDIENCE = 'pmd-world-friends';

/** The longest a friends token lives, `exp - iat`, in seconds: the client fetches a new one before then. */
export const WORLD_FRIENDS_TOKEN_TTL_S = 900;

/**
 * The longest friends token a frame or response carries. It lists up to
 * `FRIEND_LIMITS.maxFriends` + `BLOCK_LIMITS.maxBlocked` account ids, so a
 * full one is several times a card token; the specs hold the largest the
 * claims allow to fit.
 */
export const WORLD_FRIENDS_TOKEN_MAX_CHARS = 32 * 1024;

/**
 * The largest `friends` frame, in UTF-8 bytes: the one client frame allowed
 * past `WORLD_MAX_FRAME_BYTES` (a full token does not fit in it), and still
 * well under `WORLD_SOCKET_MAX_PAYLOAD_BYTES`. A relay checks a frame
 * against `WORLD_MAX_FRAME_BYTES` before it parses it; past that, only a
 * `friends` frame within this bound is not an oversize strike.
 */
export const WORLD_FRIENDS_FRAME_MAX_BYTES = WORLD_FRIENDS_TOKEN_MAX_CHARS + 256;

/** A friends token as the wire and api-time's answer carry it: opaque to the client. */
export const WorldFriendsTokenSchema = z.string().min(1).max(WORLD_FRIENDS_TOKEN_MAX_CHARS);

/**
 * The player's friends token and their own "Friends can message me" switch
 * (`open`, off by default). Sent once the player is seated, again with each
 * new token (before the last one's `exp`), and again whenever the switch or
 * their friends change (the client fetches a new token first). Each one
 * replaces the last. The relay holds the claims only while the token is
 * live and its `sub` is the session's own (a world ticket's `sub`);
 * otherwise it drops the frame, and the player is unreachable until a good
 * one. It answers with `friendsOnline`.
 *
 * `guild` is the player's own Guild channel switch (doc 102), off by default
 * and apart from `open`: a player may have either without the other. Absent
 * reads as 0. A relay older than the channel strips it, so it is always safe
 * to send; with it at 1, a relay that has the channel answers `guildAround`.
 */
export const WorldFriendsClientFrameSchema = z.object({
    t: z.literal('friends'),
    token: WorldFriendsTokenSchema,
    open: presenceBit,
    guild: presenceBit.optional(),
});
export type WorldFriendsClientFrame = z.infer<typeof WorldFriendsClientFrameSchema>;

/** What a direct message may carry: Quick Chat and free text (`WorldChatKind` `q` and `t`), never an emote. */
export const WORLD_DM_KINDS = ['q', 't'] as const satisfies readonly WorldChatKind[];

/**
 * A direct message's payload: a chat payload (`ChatPayload` in pmd-online's
 * `chat-protocol.ts`) of a `WORLD_DM_KINDS` kind. Free text (`k: 't'`) is a
 * string `t` within `WORLD_CHAT_TEXT_MAX_CHARS`, which the relay word-filters
 * (`filterChatText`) as it does a room's, and keeps a hash of for `report`;
 * the rest of `d` is opaque to it, as in a `chat`.
 */
export const WorldDmPayloadSchema = WorldPayloadSchema.refine(
    d => {
        if (d['k'] === 'q') return true;
        if (d['k'] !== 't') return false;
        const text = d['t'];
        return typeof text === 'string' && text.length <= WORLD_CHAT_TEXT_MAX_CHARS;
    },
    { error: `a direct message is Quick Chat (k: q) or free text (k: t) of at most ${WORLD_CHAT_TEXT_MAX_CHARS} characters` },
);

/**
 * A direct message to the friend whose account id is `to`, wherever they
 * are: any room, away, or another world. Delivered as the server's `dm`, or
 * answered `dmRe` when it cannot be (the rules in this section's header).
 * Never kept: a friend who is not there when it is sent never sees it.
 */
export const WorldDmClientFrameSchema = z.object({
    t: z.literal('dm'),
    to: WorldAccountIdSchema,
    d: WorldDmPayloadSchema,
});
export type WorldDmClientFrame = z.infer<typeof WorldDmClientFrameSchema>;

// ── The Guild channel (doc 102) ──────────────────────────────────────────────

/**
 * The Guild channel, and who is around (pmd-online doc 102 §4, idea 3; owner
 * 2026-12-24): a line to every guildmate who is in Zosma, whichever world or
 * room they are in, or out in a dungeon. Built on Friends chat: live through
 * the relay, no history kept anywhere, and off until the player turns it on.
 *
 * Which guild a player is in is api-time's to say, in the same friends token
 * (`WorldFriendsTokenClaimsSchema`, `g`), and their switch is the `friends`
 * frame's `guild`. So a player who left or was removed stops hearing the
 * guild when their token ends, `WORLD_FRIENDS_TOKEN_TTL_S` at the latest, and
 * at once when their client sends the next one.
 *
 * Who hears whom, all on the relay: a `guild` line from A reaches B only while
 *
 *  - both are connected and have each sent a `friends` frame with a token
 *    still live and `guild: 1`;
 *  - both tokens name the same guild (`g`);
 *  - neither lists the other in their token's `bl`.
 *
 * `guildAround` is the same rule seen from the other end: the guildmates a
 * line would reach right now, each with a word for where they are. A player
 * with the channel off sees nobody and is seen by nobody, and a guildmate who
 * is missing may be offline, have it off or be blocked either way: the player
 * is never told which, nor when anyone was last here.
 *
 * Deploy order as Friends chat's. `guild` is a new `t`, which a relay older
 * than it strikes as malformed, so a client sends one only on a connection
 * that has had a `guildAround`.
 */

/**
 * The most guildmates one `guildAround` names: twice `GUILD_LIMITS.maxMembers`
 * (the specs hold it there). The relay knows a guild by its members' tokens,
 * so for one token's life it may hold someone who has left beside whoever
 * took their place.
 */
export const WORLD_GUILD_AROUND_MAX = 60;

/**
 * Where a guildmate is, as a word and never more exactly than this:
 *
 *  - `square`: the town square (the `hub` room);
 *  - `town`: another town room;
 *  - `out`: exploring, on a region map or in a dungeon;
 *  - `around`: in no room (at home or in the guild hall, which the relay
 *    cannot tell apart).
 */
export const WORLD_GUILD_PLACES = ['square', 'town', 'out', 'around'] as const;
export const WorldGuildPlaceSchema = z.enum(WORLD_GUILD_PLACES);
export type WorldGuildPlace = z.infer<typeof WorldGuildPlaceSchema>;

/**
 * A line to the player's guild, with a direct message's payload and its
 * rules (`WorldDmPayloadSchema`): Quick Chat or free text, never an emote.
 * It names no guild: the relay sends it to the one the sender's token names.
 * Delivered as the server's `guild`, or answered `guildRe` when it reached
 * nobody. Never kept: a guildmate who is not there when it is said never
 * sees it.
 */
export const WorldGuildClientFrameSchema = z.object({
    t: z.literal('guild'),
    d: WorldDmPayloadSchema,
});
export type WorldGuildClientFrame = z.infer<typeof WorldGuildClientFrameSchema>;

export const WorldClientFrameSchema = z.discriminatedUnion('t', [
    WorldHelloFrameSchema,
    WorldRoomFrameSchema,
    WorldStateFrameSchema,
    WorldClientMsgFrameSchema,
    WorldReportFrameSchema,
    WorldCafeClientFrameSchema,
    WorldCardClientFrameSchema,
    WorldFriendsClientFrameSchema,
    WorldDmClientFrameSchema,
    WorldGuildClientFrameSchema,
]);
export type WorldClientFrame = z.infer<typeof WorldClientFrameSchema>;

// ── Server → client ──────────────────────────────────────────────────────────

/**
 * The session is open. `self` is this connection's peer id; `resume` is valid
 * for 10 min, and never past 12 h from the ticket its chain started with.
 */
export const WorldWelcomeFrameSchema = z.object({
    t: z.literal('welcome'),
    self: WorldPeerIdSchema,
    world: z.object({
        id: WorldIdSchema,
        name: z.string().min(1).max(32),
        capacity: z.number().int().positive().max(WORLD_CAPACITY_MAX),
    }),
    resume: z.string().min(1).max(2048),
});

export const WorldRefuseReasonSchema = z.enum(['auth', 'full', 'closed', 'version', 'banned']);
export type WorldRefuseReason = z.infer<typeof WorldRefuseReasonSchema>;

/** `hello` was not accepted; the socket closes after it. */
export const WorldRefuseFrameSchema = z.object({
    t: z.literal('refuse'),
    reason: WorldRefuseReasonSchema,
});

/** One peer's full presence record in a `peers.join`. */
export const WorldPeerEntrySchema = z.object({ id: WorldPeerIdSchema, d: WorldPayloadSchema });

/**
 * Room membership. After a `room` frame the server sends the new room's full
 * records once (`join`, with everyone from the old room in `leave`); after
 * that, a single arrival or departure. `room` is `null` when the player has
 * gone to no room, which is a `leave` of everyone and nothing else.
 */
export const WorldPeersFrameSchema = z.object({
    t: z.literal('peers'),
    room: WorldRoomKeySchema.nullable(),
    join: z.array(WorldPeerEntrySchema).max(WORLD_CAPACITY_MAX),
    leave: z.array(WorldPeerIdSchema).max(WORLD_CAPACITY_MAX),
});

/** One coalesced presence tick: each peer's changed keys since the last tick. */
export const WorldTickFrameSchema = z.object({
    t: z.literal('tick'),
    s: z
        .record(WorldPeerIdSchema, WorldPayloadSchema)
        .refine(s => Object.keys(s).length <= WORLD_CAPACITY_MAX, {
            error: `a tick names at most ${WORLD_CAPACITY_MAX} peers`,
        }),
});

/** A relayed message, stamped by the server with its sender. */
export const WorldServerMsgFrameSchema = z.object({
    t: z.literal('msg'),
    a: WorldActionNameSchema,
    d: WorldPayloadSchema,
    from: WorldPeerIdSchema,
});

/**
 * The world roster (§7a.2, #1114): everyone in this world, whichever room they
 * are in. World-wide, not per room. A `full: 1` snapshot follows `welcome`;
 * after that, deltas coalesced onto the tick: `set` adds or replaces whole
 * entries, `drop` removes peers who left the world. `room: null` is a peer in
 * no room — away in a dungeon when it has `away`, at home when it has not.
 * `pt` is the party tag from the peer's world presence, absent when solo.
 * `helper: 1` is the peer's owner-granted Helper badge (presence `helper`,
 * #5812; owner 2026-12-08), copied the same way and absent when the owner has
 * not granted it, so the roster can mark helpers in every room, not only the
 * one we stand in. Relay-stamped once the relay reads the ticket's `helper`
 * claim: then it is the claim, never what the client sent. An older client's
 * `z.object` strips it, so it needs no version bump.
 * `alias` is the ticket's: the chosen name or the pseudonym (§9); an account
 * id never appears here.
 *
 * `room` may be a region room (`region:<id>`, `WORLD_REGION_ROOMS`) with no
 * protocol bump. `peers`, `roster` and `recent` parse `room` with
 * `WorldRoomKeySchema`, so a client built before region rooms drops a whole
 * frame that names one (a roster delta, a region's `peers` or `recent`) until
 * it reloads; it never enters a region room itself, so it loses only the
 * roster rows of peers in regions, and only until that reload.
 */
export const WorldRosterEntrySchema = z.object({
    id: WorldPeerIdSchema,
    alias: z.string().min(1).max(64),
    room: WorldRoomKeySchema.nullable(),
    away: WorldAwaySchema.optional(),
    pt: WorldPartyTagSchema.optional(),
    helper: z.literal(1).optional(),
});
export type WorldRosterEntry = z.infer<typeof WorldRosterEntrySchema>;

export const WorldRosterFrameSchema = z.object({
    t: z.literal('roster'),
    full: z.literal(1).optional(),
    set: z.array(WorldRosterEntrySchema).max(WORLD_CAPACITY_MAX),
    drop: z.array(WorldPeerIdSchema).max(WORLD_CAPACITY_MAX),
});

export const WorldByeReasonSchema = z.enum(['restart', 'moved', 'abuse', 'idle']);
export type WorldByeReason = z.infer<typeof WorldByeReasonSchema>;

/**
 * The server is ending the session. `restart` means reconnect with `resume`;
 * `moved` means another tab took over. `idle` is only ever sent to a peer in a
 * public room: an away peer (`room { key: null, away }`) is never idle-kicked,
 * because a run can last an hour and its party must find its seats on return
 * (§5.1, #1114).
 */
export const WorldByeFrameSchema = z.object({
    t: z.literal('bye'),
    reason: WorldByeReasonSchema,
});

/** What a notice is about. Only `restart` so far. */
export const WORLD_NOTICE_KINDS = ['restart'] as const;

/** The longest notice the relay gives (and its `WORLD_RESTART_NOTICE_MS` allows). */
export const WORLD_RESTART_NOTICE_MAX_MS = 120_000;

/**
 * The restart notice: before a deploy's SIGTERM ends every session, the relay
 * tells each seated player that Zosma restarts in `ms` milliseconds and keeps
 * relaying until then, so the game can say so in town ("Zosma restarts in 30
 * seconds; you will be reconnected") instead of the world simply vanishing.
 * Then `bye{restart}` and close code 1012, as before, and the client resumes
 * on its own. A player seated during the notice gets one with the time left.
 *
 * `ms` is relative, not a time of day: the player's clock is not the pod's.
 *
 * A new `t`, so no version bump: a client older than this frame reads it
 * as `null` (`parseWorldServerFrame`) and drops it.
 */
export const WorldNoticeFrameSchema = z.object({
    t: z.literal('notice'),
    kind: z.enum(WORLD_NOTICE_KINDS),
    /** Milliseconds until the relay ends the session with `bye{restart}`. */
    ms: z.number().int().nonnegative().max(WORLD_RESTART_NOTICE_MAX_MS),
});
export type WorldNoticeFrame = z.infer<typeof WorldNoticeFrameSchema>;

/**
 * How many of a room's latest chat lines the relay keeps for whoever comes
 * in next (owner 2026-12-10, Discord sync, epic #84): enough to pick up the
 * thread after a join or a dropped connection, not a history.
 */
export const WORLD_RECENT_CHAT_MAX = 20;

/**
 * A kept line older than this is not replayed: ten minutes, the same window
 * a `report` can still match a line in (`WORLD_REPORT_WINDOW_MS`), so every
 * replayed free-text line can be reported.
 */
export const WORLD_RECENT_CHAT_MAX_AGE_MS = WORLD_REPORT_WINDOW_MS;

/**
 * One replayed line: the `chat` payload `d` exactly as the room heard it
 * (free text already through the relay's word filter), its sender's peer id
 * and pseudonym (the sender may have left, so the roster may no longer name
 * them), and how long ago the relay relayed it, in milliseconds. Relative,
 * as `notice.ms` is: the player's clock is not the pod's.
 */
export const WorldRecentLineSchema = z.object({
    from: WorldPeerIdSchema,
    alias: z.string().min(1).max(64),
    d: WorldPayloadSchema,
    ago: z.number().int().nonnegative().max(WORLD_RECENT_CHAT_MAX_AGE_MS),
});
export type WorldRecentLine = z.infer<typeof WorldRecentLineSchema>;

/**
 * The room's recent chat, to a player entering it (a join, a resume after a
 * dropped socket, a walk into another room), straight after that room's
 * `peers` snapshot: at most `WORLD_RECENT_CHAT_MAX` lines, oldest first,
 * none older than `WORLD_RECENT_CHAT_MAX_AGE_MS`. Only lines said to the
 * whole room are kept: never a `to`-addressed message, an emote action or
 * a targeted invite. Not sent when the room has nothing to replay.
 *
 * The client shows them as earlier lines (no bubble, no unread count), and
 * a line it already holds (the sender's `seq` again, after a reconnect) is
 * not shown twice.
 *
 * Memory only: a relay restart starts every room empty. A new `t`, so no
 * version bump: a client older than this frame reads it as `null`
 * (`parseWorldServerFrame`) and drops it.
 */
export const WorldRecentFrameSchema = z.object({
    t: z.literal('recent'),
    room: WorldRoomKeySchema,
    lines: z.array(WorldRecentLineSchema).max(WORLD_RECENT_CHAT_MAX),
});
export type WorldRecentFrame = z.infer<typeof WorldRecentFrameSchema>;

/**
 * Where the café is in its hand-over (#4189):
 *
 *  - `vacant` — no head chef, and nobody waiting;
 *  - `claiming` — a `CAFE_TIMING_MS.claimWindow` in which a volunteer may take it;
 *  - `offering` — offered to the head of the waitlist, until `offer.until`;
 *  - `held` — a head chef is running it;
 *  - `grace` — the head chef dropped, and has `disconnectGrace` to come back.
 */
export const CAFE_STATUSES = ['vacant', 'claiming', 'offering', 'held', 'grace'] as const;
export const CafeStatusSchema = z.enum(CAFE_STATUSES);
export type CafeStatus = z.infer<typeof CafeStatusSchema>;

/** A time on the relay's clock, epoch milliseconds. */
const cafeTime = z.number().int().nonnegative();

/** The head chef: their peer id, when they took the café and, once set, when their tenure and last orders fall. */
export const CafeHeadChefSchema = z.object({
    peer: WorldPeerIdSchema,
    since: cafeTime,
    tenureEndsAt: cafeTime.optional(),
    lastOrdersAt: cafeTime.optional(),
});

/** One open order: its id, the visitor who placed it, the dish and where it is. */
export const CafeOrderSchema = z.object({
    id: CafeOrderIdSchema,
    from: WorldPeerIdSchema,
    dish: CafeDishIdSchema,
    st: CafeOrderStateSchema,
});
export type CafeOrder = z.infer<typeof CafeOrderSchema>;

/**
 * The café's state (#4189), to everyone in `CAFE_ROOM`. Every frame carries
 * the whole of it (it is a few hundred bytes); `full: 1` marks the one sent on
 * entering the room, the rest follow a change. `chef` is `null` while there is
 * no head chef; `crew` lists the head chef too, so it holds at most
 * `CAFE_LIMITS.crewMax`.
 *
 * Three fields go to one audience only, and the relay leaves them out of
 * everyone else's copy: `prompt` (the idle prompt: answer `active` by `until`)
 * and `requests` (who asked to join the crew, for `crew accept`) to the head
 * chef, and `code` (the crew's P2P room code) to crew members.
 */
export const WorldCafeServerFrameSchema = z.object({
    t: z.literal('cafe'),
    full: z.literal(1).optional(),
    status: CafeStatusSchema,
    chef: CafeHeadChefSchema.nullable(),
    claimUntil: cafeTime.optional(),
    offer: z.object({ peer: WorldPeerIdSchema, until: cafeTime }).optional(),
    waitlist: z.array(WorldPeerIdSchema).max(CAFE_LIMITS.waitlistMax),
    settings: CafeSettingsSchema,
    crew: z.array(WorldPeerIdSchema).max(CAFE_LIMITS.crewMax),
    orders: z.array(CafeOrderSchema).max(CAFE_LIMITS.ordersMax),
    prompt: z.object({ until: cafeTime }).optional(),
    requests: z.array(WorldPeerIdSchema).max(CAFE_LIMITS.waitlistMax).optional(),
    code: z.string().regex(/^[A-Za-z0-9_-]{1,64}$/).optional(),
});
export type WorldCafeServerFrame = z.infer<typeof WorldCafeServerFrameSchema>;

/**
 * The answer to a client `card` (#4541), to the requester alone. `token` is a
 * card token for `peer` (`WorldCardTokenClaimsSchema`), live for at most
 * `WORLD_CARD_TOKEN_TTL_S`; `null` when `peer` is not in the requester's
 * world or not in their room, so there is no card to open.
 */
export const WorldCardServerFrameSchema = z.object({
    t: z.literal('card'),
    peer: WorldPeerIdSchema,
    token: WorldCardTokenSchema.nullable(),
});
export type WorldCardServerFrame = z.infer<typeof WorldCardServerFrameSchema>;

/**
 * A direct message from the friend whose account id is `from` (Friends chat,
 * doc 84), to this player alone. `d` is as its sender's `dm` had it, free
 * text through the relay's word filter. A line in it is reported with
 * `report { from }`.
 */
export const WorldDmServerFrameSchema = z.object({
    t: z.literal('dm'),
    from: WorldAccountIdSchema,
    d: WorldDmPayloadSchema,
});
export type WorldDmServerFrame = z.infer<typeof WorldDmServerFrameSchema>;

/**
 * Why a `dm` was not delivered. One reason only, on purpose: a friend who
 * is offline, has messages off or has blocked the sender all read the same,
 * so the sender learns nothing the friend did not choose to show.
 */
export const WORLD_DM_REFUSALS = ['unreachable'] as const;
export const WorldDmRefusalSchema = z.enum(WORLD_DM_REFUSALS);
export type WorldDmRefusal = z.infer<typeof WorldDmRefusalSchema>;

/**
 * A `dm` to `to` was not delivered (`r`, `WORLD_DM_REFUSALS`), to its sender
 * alone. Nothing answers a delivered one.
 */
export const WorldDmReplyFrameSchema = z.object({
    t: z.literal('dmRe'),
    to: WorldAccountIdSchema,
    r: WorldDmRefusalSchema,
});
export type WorldDmReplyFrame = z.infer<typeof WorldDmReplyFrameSchema>;

/**
 * The friends this player could message right now (the rules in the Friends
 * chat header), by account id: the whole list each time it changes, after
 * every `friends` frame, and never more than `FRIEND_LIMITS.maxFriends`.
 * Empty while the player's own `open` is 0. Never sent to anyone who has not
 * sent a `friends` frame.
 */
export const WorldFriendsOnlineFrameSchema = z.object({
    t: z.literal('friendsOnline'),
    ids: z
        .array(WorldAccountIdSchema)
        .max(FRIEND_LIMITS.maxFriends)
        .refine(ids => new Set(ids).size === ids.length, { error: 'friendsOnline names each friend once' }),
});
export type WorldFriendsOnlineFrame = z.infer<typeof WorldFriendsOnlineFrameSchema>;

/**
 * A line in the Guild channel (doc 102) from the guildmate whose account id
 * is `from`, to each guildmate it reaches. `d` is as its sender's `guild` had
 * it, free text through the relay's word filter. A line in it is reported
 * with `report { from }`. The client names the sender from the guild's
 * roster, and reads the roster again when it does not know them.
 */
export const WorldGuildServerFrameSchema = z.object({
    t: z.literal('guild'),
    from: WorldAccountIdSchema,
    d: WorldDmPayloadSchema,
});
export type WorldGuildServerFrame = z.infer<typeof WorldGuildServerFrameSchema>;

/** Why a `guild` line was not delivered. One reason only, for `WORLD_DM_REFUSALS`' reason. */
export const WORLD_GUILD_REFUSALS = ['unheard'] as const;
export const WorldGuildRefusalSchema = z.enum(WORLD_GUILD_REFUSALS);
export type WorldGuildRefusal = z.infer<typeof WorldGuildRefusalSchema>;

/**
 * A `guild` line reached nobody (`r`), to its sender alone: no guildmate is
 * around, or the sender has the channel off, is in no guild or holds no live
 * token. Nothing answers a line at least one guildmate heard, and nothing
 * says how many did.
 */
export const WorldGuildReplyFrameSchema = z.object({
    t: z.literal('guildRe'),
    r: WorldGuildRefusalSchema,
});
export type WorldGuildReplyFrame = z.infer<typeof WorldGuildReplyFrameSchema>;

/** A guildmate who is around, and the word for where. */
export const WorldGuildMateSchema = z.object({
    id: WorldAccountIdSchema,
    at: WorldGuildPlaceSchema,
});
export type WorldGuildMate = z.infer<typeof WorldGuildMateSchema>;

/**
 * The guildmates a `guild` line would reach right now, by account id and
 * without the player themself: the whole list each time it or a word in it
 * changes, coalesced onto the tick, and after every `friends` frame with
 * `guild: 1` (empty when the player is in no guild). Never sent to anyone who
 * has not turned the channel on; empty once, when it goes off.
 */
export const WorldGuildAroundFrameSchema = z.object({
    t: z.literal('guildAround'),
    mates: z
        .array(WorldGuildMateSchema)
        .max(WORLD_GUILD_AROUND_MAX)
        .refine(mates => new Set(mates.map(mate => mate.id)).size === mates.length, {
            error: 'guildAround names each guildmate once',
        }),
});
export type WorldGuildAroundFrame = z.infer<typeof WorldGuildAroundFrameSchema>;

export const WorldServerFrameSchema = z.discriminatedUnion('t', [
    WorldWelcomeFrameSchema,
    WorldRefuseFrameSchema,
    WorldPeersFrameSchema,
    WorldTickFrameSchema,
    WorldServerMsgFrameSchema,
    WorldRosterFrameSchema,
    WorldByeFrameSchema,
    WorldNoticeFrameSchema,
    WorldCafeServerFrameSchema,
    WorldCardServerFrameSchema,
    WorldRecentFrameSchema,
    WorldDmServerFrameSchema,
    WorldDmReplyFrameSchema,
    WorldFriendsOnlineFrameSchema,
    WorldGuildServerFrameSchema,
    WorldGuildReplyFrameSchema,
    WorldGuildAroundFrameSchema,
]);
export type WorldServerFrame = z.infer<typeof WorldServerFrameSchema>;

/**
 * Decode one client→server text frame, or `null` for anything the server
 * should drop with a strike: over `WORLD_MAX_FRAME_BYTES` (a `friends` frame:
 * over `WORLD_FRIENDS_FRAME_MAX_BYTES`), not JSON, or not a frame. The byte
 * check comes first so a frame past the larger bound is never parsed, and
 * one between the two bounds is read as a `friends` frame or not at all.
 */
export function parseWorldClientFrame(text: string): WorldClientFrame | null {
    const bytes = utf8(text).length;
    if (bytes > WORLD_FRIENDS_FRAME_MAX_BYTES) return null;
    const schema = bytes > WORLD_MAX_FRAME_BYTES ? WorldFriendsClientFrameSchema : WorldClientFrameSchema;
    const result = schema.safeParse(parseJson(text));
    return result.success ? result.data : null;
}

/**
 * What a client reads a refuse or bye reason it does not know as (audit
 * LIB-32). The relay is newer than the client whenever it sends one, so:
 *
 *  - an unknown refusal reads as `version`, "Update to join Zosma": a reload
 *    brings the build that understands it, and asks nothing else of the
 *    player;
 *  - an unknown bye reads as `moved`: the session ends and the client does
 *    not reconnect by itself (as after another tab took over), rather than
 *    `restart`, which would reconnect into whatever the server just ended,
 *    possibly in a loop. The player can join again from the Zosma row.
 */
export const WORLD_UNKNOWN_REFUSE_REASON = 'version' satisfies WorldRefuseReason;
export const WORLD_UNKNOWN_BYE_REASON = 'moved' satisfies WorldByeReason;

/**
 * Decode one server→client text frame, or `null` if it is not one.
 *
 * Lenient where a newer relay can say something an older client does not
 * know (audit LIB-32), so one unknown value costs that value, not the frame:
 *
 *  - `refuse`/`bye`: an unknown reason becomes `WORLD_UNKNOWN_REFUSE_REASON`
 *    / `WORLD_UNKNOWN_BYE_REASON`.
 *  - `roster.set` / `peers.join`: an entry that does not parse (a room this
 *    build has never heard of, say) is not kept. If its `id` is readable the
 *    peer moves to `roster.drop` / `peers.leave`, so the client forgets it
 *    rather than keep a stale record; it comes back with its next readable
 *    entry. An unreadable id in `drop`/`leave` is skipped.
 *  - `tick.s`: an unreadable peer id or delta is skipped; the other peers'
 *    deltas apply.
 *  - `recent.lines`: a line that does not parse is skipped; the rest show.
 *  - `dmRe`: an unknown reason becomes `unreachable`, the only one there is.
 *  - `guildRe`: likewise `unheard`.
 *  - `guildAround`: a place this build has no word for becomes `around`.
 *
 * Everything else is as strict as before: an unknown `t`, a `peers.room`
 * (the relay only ever answers the room the client asked for), `welcome`,
 * `msg` and the array bounds still drop the frame.
 */
export function parseWorldServerFrame(text: string): WorldServerFrame | null {
    const raw = parseJson(text);
    const strict = WorldServerFrameSchema.safeParse(raw);
    if (strict.success) return strict.data;
    const result = WorldServerFrameSchema.safeParse(lenientServerFrame(raw));
    return result.success ? result.data : null;
}

/** `raw` with the values `parseWorldServerFrame` forgives replaced or removed; anything else untouched. */
function lenientServerFrame(raw: unknown): unknown {
    if (!isPlainRecord(raw)) return raw;
    switch (raw['t']) {
        case 'refuse':
            return WorldRefuseReasonSchema.safeParse(raw['reason']).success
                ? raw
                : { ...raw, reason: WORLD_UNKNOWN_REFUSE_REASON };
        case 'bye':
            return WorldByeReasonSchema.safeParse(raw['reason']).success
                ? raw
                : { ...raw, reason: WORLD_UNKNOWN_BYE_REASON };
        case 'dmRe':
            return WorldDmRefusalSchema.safeParse(raw['r']).success ? raw : { ...raw, r: 'unreachable' };
        case 'guildRe':
            return WorldGuildRefusalSchema.safeParse(raw['r']).success ? raw : { ...raw, r: 'unheard' };
        case 'guildAround': {
            const mates = raw['mates'];
            if (!Array.isArray(mates)) return raw;
            return {
                ...raw,
                mates: mates.map((mate: unknown) =>
                    isPlainRecord(mate) && !WorldGuildPlaceSchema.safeParse(mate['at']).success
                        ? { ...mate, at: 'around' }
                        : mate,
                ),
            };
        }
        case 'roster': {
            const { kept, gone } = splitEntries(raw['set'], WorldRosterEntrySchema);
            return { ...raw, set: kept, drop: withIds(raw['drop'], gone) };
        }
        case 'peers': {
            const { kept, gone } = splitEntries(raw['join'], WorldPeerEntrySchema);
            return { ...raw, join: kept, leave: withIds(raw['leave'], gone) };
        }
        case 'recent': {
            const lines = raw['lines'];
            if (!Array.isArray(lines)) return raw;
            return { ...raw, lines: lines.filter(line => WorldRecentLineSchema.safeParse(line).success) };
        }
        case 'tick': {
            const s = raw['s'];
            if (!isPlainRecord(s)) return raw;
            const kept: Record<string, unknown> = {};
            for (const [id, delta] of Object.entries(s)) {
                if (WorldPeerIdSchema.safeParse(id).success && WorldPayloadSchema.safeParse(delta).success) {
                    kept[id] = delta;
                }
            }
            return { ...raw, s: kept };
        }
        default:
            return raw;
    }
}

/**
 * The entries of `list` that parse, and the readable ids of those that do not.
 * Not an array: left as it is, for the strict parse to refuse.
 */
function splitEntries(list: unknown, schema: z.ZodType): { kept: unknown; gone: string[] } {
    if (!Array.isArray(list)) return { kept: list, gone: [] };
    const kept: unknown[] = [];
    const gone: string[] = [];
    for (const entry of list) {
        if (schema.safeParse(entry).success) {
            kept.push(entry);
            continue;
        }
        const id = isPlainRecord(entry) ? WorldPeerIdSchema.safeParse(entry['id']) : null;
        if (id?.success) gone.push(id.data);
    }
    return { kept, gone };
}

/**
 * The readable peer ids in `list`, then `gone`. Not an array: left as it is,
 * for the strict parse to refuse.
 */
function withIds(list: unknown, gone: readonly string[]): unknown {
    if (!Array.isArray(list)) return list;
    return [...new Set([...list.filter(id => WorldPeerIdSchema.safeParse(id).success), ...gone])];
}

function isPlainRecord(value: unknown): value is Record<string, unknown> {
    return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function parseJson(text: string): unknown {
    try {
        return JSON.parse(text);
    } catch {
        return undefined;
    }
}

// ── Auth and directory ───────────────────────────────────────────────────────

/**
 * The claims of api-time's world ticket (doc 50 §8): an HS256 JWT signed with
 * `PMD_WORLD_TICKET_SECRET`, never `JWT_ACCESS_SECRET`. `alias` is the
 * player's chosen name (`player-name.ts`) or, with none chosen, their
 * pseudonym, which the server writes over `presence.name` (doc 50 §9);
 * `sub` never leaves the world server. `jti` is a random id, unique per
 * ticket; the world server refuses a second `hello` carrying the same one.
 */
export const WorldTicketClaimsSchema = z
    .object({
        sub: WorldAccountIdSchema,
        alias: z.string().min(1).max(64),
        aud: z.literal('pmd-world'),
        iat: z.number().int().nonnegative(),
        exp: z.number().int().nonnegative(),
        // The ticket's own id (audits LIB-31, WORLD-05): the world server
        // admits each one once. api-time mints 128 random bits, base64url.
        // Required: a ticket without one is refused, since it could not be
        // replay-checked.
        jti: z.string().min(8).max(64),
        // The account's creation time, unix seconds, for the café's rules
        // (#4189). Optional, so a ticket from an api-time that does not mint
        // it, and a relay that does not read it, are unaffected.
        ca: z.number().int().nonnegative().optional(),
        // The owner-granted Helper flag (owner 2026-12-08). api-time adds
        // `helper: 1` only for an account the owner granted Helper, and the
        // relay writes it over presence `helper`, the way `alias` overwrites
        // `name`, so a client cannot claim the badge itself. Optional, so a
        // ticket from an api-time that does not mint it, and a relay that
        // does not read it, are unaffected.
        helper: z.literal(1).optional(),
        // The mark of the guild the player is in (`WORLD_GUILD_MARK_KEY`),
        // which the relay writes over presence `gm` as it does `helper`.
        // api-time leaves it out both for a player in no guild and for one
        // who hides their mark. Optional, as `helper` is.
        gm: WorldGuildMarkSchema.optional(),
    })
    .refine(claims => claims.exp > claims.iat, { error: 'exp must be after iat' });
export type WorldTicketClaims = z.infer<typeof WorldTicketClaimsSchema>;

/**
 * How far the world server's clock may be from api-time's when it checks a
 * ticket's `iat` and `exp` (api-time in the US, the relay in the EU, both
 * NTP-synced): a ticket is live while `iat - leeway <= now < exp + leeway`,
 * in unix seconds. The same leeway holds for the relay's own resume tokens.
 */
export const WORLD_TICKET_CLOCK_LEEWAY_S = 10;

/** A card token's `aud`: never `pmd-world`, so it can never pass as a world ticket, nor a ticket as one. */
export const WORLD_CARD_TOKEN_AUDIENCE = 'pmd-card';

/** The longest a card token lives, `exp - iat`, in seconds. */
export const WORLD_CARD_TOKEN_TTL_S = 60;

/**
 * The claims of a card token (#4541): an HS256 JWT the relay mints in answer
 * to a `card` frame and api-time verifies, signed with
 * `PMD_WORLD_TICKET_SECRET`, the key the two already share for world tickets
 * (the audience keeps the two kinds apart). `sub` is the account whose card
 * it opens and `by` the account that asked (api-time refuses it from any
 * other session), both account ids as strings, as a ticket's `sub` is. It
 * is live while `iat - WORLD_TICKET_CLOCK_LEEWAY_S <= now < exp +
 * WORLD_TICKET_CLOCK_LEEWAY_S`, and `exp - iat` is at most
 * `WORLD_CARD_TOKEN_TTL_S`. `jti` is a random id, unique per token, for
 * logs. A token is not single-use: while it is live, the card it opened may
 * send a friend request with it too.
 */
export const WorldCardTokenClaimsSchema = z
    .object({
        aud: z.literal(WORLD_CARD_TOKEN_AUDIENCE),
        sub: z.string().min(1).max(64),
        by: z.string().min(1).max(64),
        iat: z.number().int().nonnegative(),
        exp: z.number().int().nonnegative(),
        jti: z.string().min(8).max(64),
    })
    .refine(claims => claims.exp > claims.iat, { error: 'exp must be after iat' })
    .refine(claims => claims.exp - claims.iat <= WORLD_CARD_TOKEN_TTL_S, {
        error: `a card token lives at most ${WORLD_CARD_TOKEN_TTL_S} s`,
    });
export type WorldCardTokenClaims = z.infer<typeof WorldCardTokenClaimsSchema>;

/**
 * The claims of a friends token (Friends chat, doc 84): an HS256 JWT
 * api-time mints (`POST /pmd/world/friends-token`) and the relay verifies,
 * signed with `PMD_WORLD_TICKET_SECRET` as a world ticket is, its
 * `aud` (`WORLD_FRIENDS_TOKEN_AUDIENCE`) keeping it apart from both a ticket
 * and a card token. The client hands it over in a `friends` frame.
 *
 *  - `sub`: the account it speaks for, as a ticket's `sub`; the relay holds
 *    it only from the session whose ticket had the same `sub`.
 *  - `fr`: that account's mutual friends' account ids when it was minted.
 *  - `bl`: the accounts it has blocked (`GET /pmd/friends/blocks`). A block
 *    ends a friendship, so the two lists never share an id. It holds in the
 *    Guild channel too, where the two need not have been friends.
 *  - `g`: the guild it is in (doc 102), as its id in a string; absent when it
 *    is in none. The relay only compares it, for the Guild channel. Optional,
 *    so a token from an api-time that does not mint it, and a relay that does
 *    not read it, are unaffected.
 *
 * Live as a card token is, `iat - WORLD_TICKET_CLOCK_LEEWAY_S <= now <
 * exp + WORLD_TICKET_CLOCK_LEEWAY_S`, and `exp - iat` is at most
 * `WORLD_FRIENDS_TOKEN_TTL_S`. Not single-use: the client may hand the same
 * token to the relay again (after a resume, say) while it is live.
 *
 * A JWT's claims are readable by whoever holds it, so the player's own
 * client can read `bl`, the ids of the accounts they blocked: it reveals
 * those ids to the one account that blocked them, never to anyone else, as
 * `GET /pmd/friends/blocks` does.
 */
export const WorldFriendsTokenClaimsSchema = z
    .object({
        aud: z.literal(WORLD_FRIENDS_TOKEN_AUDIENCE),
        sub: WorldAccountIdSchema,
        fr: z.array(WorldAccountIdSchema).max(FRIEND_LIMITS.maxFriends),
        bl: z.array(WorldAccountIdSchema).max(BLOCK_LIMITS.maxBlocked),
        g: z.string().min(1).max(32).optional(),
        iat: z.number().int().nonnegative(),
        exp: z.number().int().nonnegative(),
    })
    .refine(claims => claims.exp > claims.iat, { error: 'exp must be after iat' })
    .refine(claims => claims.exp - claims.iat <= WORLD_FRIENDS_TOKEN_TTL_S, {
        error: `a friends token lives at most ${WORLD_FRIENDS_TOKEN_TTL_S} s`,
    })
    .refine(
        claims => {
            const listed = [claims.sub, ...claims.fr, ...claims.bl];
            return new Set(listed).size === listed.length;
        },
        { error: 'fr and bl name each account once, never sub, and never the same account in both' },
    );
export type WorldFriendsTokenClaims = z.infer<typeof WorldFriendsTokenClaimsSchema>;

/** A guild mark token's `aud`: it passes as no other token, nor any other as it. */
export const WORLD_GUILD_MARK_TOKEN_AUDIENCE = 'pmd-world-guild-mark';

/** The longest a guild mark token lives, `exp - iat`, in seconds. */
export const WORLD_GUILD_MARK_TOKEN_TTL_S = 60;

/**
 * The claims of a guild mark token: an HS256 JWT api-time signs with
 * `PMD_WORLD_TICKET_SECRET` and posts to the relay (`POST /guild-marks`) when
 * a guild's tag or emblem changes, so players already in town wear the new
 * mark without a new ticket.
 *
 *  - `g`: the guild, as its id in a string.
 *  - `gm`: its mark now (`WORLD_GUILD_MARK_RE`), naming that same guild; `''`
 *    when the guild is gone.
 *
 * It changes the mark of a player who wears that guild's and of nobody else,
 * so it never says who is in the guild or who hides their mark. Live as a
 * card token is, with at most `WORLD_GUILD_MARK_TOKEN_TTL_S` to live.
 */
export const WorldGuildMarkTokenClaimsSchema = z
    .object({
        aud: z.literal(WORLD_GUILD_MARK_TOKEN_AUDIENCE),
        g: z.string().regex(/^[1-9]\d{0,9}$/),
        gm: WorldGuildMarkSchema,
        iat: z.number().int().nonnegative(),
        exp: z.number().int().nonnegative(),
    })
    .refine(claims => claims.exp > claims.iat, { error: 'exp must be after iat' })
    .refine(claims => claims.exp - claims.iat <= WORLD_GUILD_MARK_TOKEN_TTL_S, {
        error: `a guild mark token lives at most ${WORLD_GUILD_MARK_TOKEN_TTL_S} s`,
    })
    .refine(claims => claims.gm === '' || claims.gm.startsWith(`${claims.g}:`), {
        error: 'gm must be the mark of the guild g names',
    });
export type WorldGuildMarkTokenClaims = z.infer<typeof WorldGuildMarkTokenClaimsSchema>;

/** One row of the public `GET /worlds` (doc 50 §4): "Zosma 23/50". */
export const WorldDirectoryEntrySchema = z.object({
    id: WorldIdSchema.meta({ description: 'The world\'s id, its name in lower case: what `hello.world` names.' }),
    name: z.string().min(1).max(32).meta({ description: 'Its name, a star of Leo (`Zosma`).' }),
    population: z.number().int().nonnegative().meta({ description: 'Seats held, away players included.' }),
    capacity: z.number().int().positive().max(WORLD_CAPACITY_MAX).meta({ description: 'Seats in all (`WORLD_CAPACITY`).' }),
    open: z.boolean().meta({ description: '`false` while the relay refuses every `hello` with `closed` (`WORLD_OPEN`).' }),
});
export type WorldDirectoryEntry = z.infer<typeof WorldDirectoryEntrySchema>;

/** The whole `GET /worlds` body. */
export const WorldDirectorySchema = z.array(WorldDirectoryEntrySchema);
export type WorldDirectory = z.infer<typeof WorldDirectorySchema>;

/**
 * The public `GET /population` body (doc 50 §14): how many players hold a
 * seat across every world, how many worlds are listed, and when the server
 * counted them. Aggregates only: no names, aliases or ids.
 */
export const WorldPopulationSchema = z.object({
    inWorlds: z.number().int().nonnegative().meta({ description: 'Seats held across every world, away players included.' }),
    worlds: z.number().int().nonnegative().meta({ description: 'How many worlds `GET /worlds` lists.' }),
    at: z.iso.datetime().meta({ description: 'When they were counted.' }),
});
export type WorldPopulation = z.infer<typeof WorldPopulationSchema>;
