import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import type { z } from 'zod';
import {
    CreateListingSchema,
    EvSpreadSchema,
    GameVersionSchema,
    ParcelSideSchema,
    PutHomeRequestSchema,
    STAT_LIMITS,
    WIKI_COMMENT_ERRORS,
    WORLD_ACTION_NAME_MAX_BYTES,
    WORLD_CAPACITY_MAX,
    WORLD_PAYLOAD_LIMITS,
    WikiCommentBodySchema,
    WithdrawSchema,
    WorldActionNameSchema,
    WorldHelloFrameSchema,
    WorldPayloadSchema,
    WorldTickFrameSchema,
    WorldTicketClaimsSchema,
} from '../src';

/**
 * The zod 4 spellings (`{ error }` for `{ message }`, `z.uuid()` for
 * `z.string().uuid()`, `z.strictObject` for `.strict()`) validate exactly as
 * the zod 3 ones did. This covers the rewritten refinements no other spec
 * reaches: each accepts its edge, refuses one past it, and refuses with the
 * same message it always carried.
 */

const UUID = '3f2b8c1e-9a4d-4e6b-8c2f-1d7a5e9b0c34';

/** The messages a refusal carries; `[]` when the value parses. */
function messages(schema: z.ZodType, value: unknown): string[] {
    const result = schema.safeParse(value);
    return result.success ? [] : result.error.issues.map(issue => issue.message);
}

function keyed(count: number): Record<string, number> {
    return Object.fromEntries(Array.from({ length: count }, (_, i) => [`k${i}`, i]));
}

void describe('zod 4 spellings keep their validation', () => {
    void it('bounds the EV total, with its message', () => {
        const evs = { hp: 252, atk: 252, def: 6, spa: 0, spd: 0, spe: 0 };
        assert.deepEqual(messages(EvSpreadSchema, evs), []);
        assert.deepEqual(messages(EvSpreadSchema, { ...evs, spe: 1 }), [
            `EVs total at most ${STAT_LIMITS.evTotalMax}`,
        ]);
    });

    void it('pairs a listing kind with its id, and a pokemon listing with one pokemon', () => {
        const item = { kind: 'item', itemId: 'oran_berry', qty: 3, priceEach: 10 };
        const pokemon = { kind: 'pokemon', pokemonId: UUID, priceEach: 10 };
        assert.deepEqual(messages(CreateListingSchema, item), []);
        assert.deepEqual(messages(CreateListingSchema, pokemon), []);
        assert.deepEqual(messages(CreateListingSchema, { ...item, pokemonId: UUID }), [
            'item listings name an itemId; pokemon listings name a pokemonId',
        ]);
        assert.deepEqual(messages(CreateListingSchema, { ...pokemon, qty: 2 }), [
            'a pokemon listing is exactly one pokemon',
        ]);
    });

    void it('withdraws exactly the fields its kind needs, with its message', () => {
        assert.deepEqual(messages(WithdrawSchema, { kind: 'item', itemId: 'oran_berry', qty: 1 }), []);
        assert.deepEqual(messages(WithdrawSchema, { kind: 'pokemon', pokemonId: UUID }), []);
        assert.deepEqual(messages(WithdrawSchema, { kind: 'poke', poke: 5 }), []);
        for (const input of [{ kind: 'item', itemId: 'oran_berry' }, { kind: 'pokemon' }, { kind: 'poke' }]) {
            assert.deepEqual(messages(WithdrawSchema, input), ['withdraw names exactly the fields its kind needs']);
        }
    });

    void it('takes a uuid where a register row is named, and nothing else', () => {
        assert.equal(WithdrawSchema.safeParse({ kind: 'pokemon', pokemonId: UUID }).success, true);
        assert.equal(ParcelSideSchema.safeParse({ pokemonIds: [UUID] }).success, true);
        for (const id of ['not-a-uuid', UUID.slice(1), `${UUID}0`, '']) {
            assert.equal(WithdrawSchema.safeParse({ kind: 'pokemon', pokemonId: id }).success, false, id);
            assert.equal(ParcelSideSchema.safeParse({ pokemonIds: [id] }).success, false, id);
        }
    });

    void it('refuses HTML in a wiki comment with its error code', () => {
        assert.deepEqual(messages(WikiCommentBodySchema, 'Eevee <3'), []);
        assert.deepEqual(messages(WikiCommentBodySchema, '<b>Eevee</b>'), [WIKI_COMMENT_ERRORS.html]);
    });

    void it('reads a game version as a dated build or dev, with its error code', () => {
        for (const version of ['2026.11.15+abc1234', 'dev']) {
            assert.deepEqual(messages(GameVersionSchema, version), [], version);
        }
        for (const version of ['2026.11.15', '2026.11.15+abc123', 'v1.0.0', 'DEV']) {
            assert.deepEqual(messages(GameVersionSchema, version), ['game_version_invalid'], version);
        }
    });

    void it('keeps a visitor home resident to its two fields', () => {
        const snapshot = {
            tier: 1, visibility: 'public',
            rooms: [{ id: 'main', w: 8, h: 6, placed: [] }],
            residents: [{ species: 'Bidoof', shiny: false }], teamName: 'Team Bidoof',
            leaderSpecies: 'Bidoof', badge: '', rankTier: 1, updatedAt: '',
        };
        assert.equal(PutHomeRequestSchema.safeParse(snapshot).success, true);
        const extra = { ...snapshot, residents: [{ species: 'Bidoof', shiny: false, nickname: 'Bob' }] };
        assert.equal(PutHomeRequestSchema.safeParse(extra).success, false);
    });

    void describe('the world wire', () => {
        void it('bounds an action name in bytes, with its message', () => {
            assert.deepEqual(messages(WorldActionNameSchema, 'a'.repeat(WORLD_ACTION_NAME_MAX_BYTES)), []);
            assert.deepEqual(messages(WorldActionNameSchema, 'a'.repeat(WORLD_ACTION_NAME_MAX_BYTES + 1)), [
                `action names are at most ${WORLD_ACTION_NAME_MAX_BYTES} bytes`,
            ]);
        });

        void it('bounds a payload in keys, with its message', () => {
            assert.deepEqual(messages(WorldPayloadSchema, keyed(WORLD_PAYLOAD_LIMITS.maxKeys)), []);
            assert.deepEqual(messages(WorldPayloadSchema, keyed(WORLD_PAYLOAD_LIMITS.maxKeys + 1)), [
                `a payload has at most ${WORLD_PAYLOAD_LIMITS.maxKeys} keys`,
            ]);
        });

        void it('opens a session with exactly one of ticket or resume, with its message', () => {
            const hello = { t: 'hello', v: 2, world: 'auto', build: 'dev' };
            assert.deepEqual(messages(WorldHelloFrameSchema, { ...hello, ticket: 't' }), []);
            assert.deepEqual(messages(WorldHelloFrameSchema, { ...hello, resume: 'r' }), []);
            for (const frame of [hello, { ...hello, ticket: 't', resume: 'r' }]) {
                assert.deepEqual(messages(WorldHelloFrameSchema, frame), [
                    'hello carries exactly one of ticket or resume',
                ]);
            }
        });

        void it('bounds a tick in peers, with its message', () => {
            const peers = (count: number) =>
                Object.fromEntries(Array.from({ length: count }, (_, i) => [`p${i}`, { x: i }]));
            assert.deepEqual(messages(WorldTickFrameSchema, { t: 'tick', s: peers(WORLD_CAPACITY_MAX) }), []);
            assert.deepEqual(messages(WorldTickFrameSchema, { t: 'tick', s: peers(WORLD_CAPACITY_MAX + 1) }), [
                `a tick names at most ${WORLD_CAPACITY_MAX} peers`,
            ]);
        });

        void it('refuses a ticket that expires at or before it was issued, with its message', () => {
            const claims = { sub: 'account-1', alias: 'Brave Pichu', aud: 'pmd-world', iat: 1_700_000_000, jti: 'abcdefgh1234' };
            assert.deepEqual(messages(WorldTicketClaimsSchema, { ...claims, exp: claims.iat + 1 }), []);
            for (const exp of [claims.iat, claims.iat - 1]) {
                assert.deepEqual(messages(WorldTicketClaimsSchema, { ...claims, exp }), ['exp must be after iat']);
            }
        });
    });
});
