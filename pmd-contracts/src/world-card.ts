import { z } from 'zod';
import { PlayerCardSchema } from './home';
import { RegisterOriginSchema } from './register';
import { WorldCardTokenSchema } from './world';

/**
 * `POST /pmd/players/world-card` (#4541, the hub player card): a world
 * stranger's card, reached through the card token the relay mints in answer
 * to a `card` frame (`WorldCardTokenClaimsSchema` in `world.ts`), since a
 * stranger carries no account id (doc 50 §8). POST, so the token never sits
 * in a URL or an access log.
 *
 * Its own file rather than `world.ts`, which is the relay's wire: this is an
 * api-time route the relay never sees.
 */

/**
 * A player's public numbers, beside their card. Every field is `null` when
 * the server cannot say: a player who has never synced, or a save that does
 * not carry it. Like the card, a read-only projection, never a table.
 */
export const PlayerProfileStatsSchema = z.object({
    /** The party leader's level; `null` with no party leader. */
    leaderLevel: z.number().int().min(1).max(100).nullable(),
    /** Dungeons cleared, all time. */
    dungeonsCleared: z.number().int().nonnegative().nullable(),
    /** Pokémon in the Guild Register. */
    registered: z.number().int().nonnegative().nullable(),
    /** When the account was created, ISO 8601. */
    joinedAt: z.iso.datetime().nullable(),
});
export type PlayerProfileStats = z.infer<typeof PlayerProfileStatsSchema>;

/** The body: the card token from the relay's `card` frame, as received. */
export const WorldPlayerCardRequestSchema = z.object({
    token: WorldCardTokenSchema,
});
export type WorldPlayerCardRequest = z.infer<typeof WorldPlayerCardRequestSchema>;

/**
 * Where the caller stands with the card's player: themself, a mutual friend,
 * a pending request either way (`incoming`: theirs to the caller), or none.
 */
export const WORLD_PLAYER_RELATIONS = ['self', 'friend', 'incoming', 'outgoing', 'none'] as const;
export const WorldPlayerRelationSchema = z.enum(WORLD_PLAYER_RELATIONS);
export type WorldPlayerRelation = z.infer<typeof WorldPlayerRelationSchema>;

/**
 * The Guild Register row of the Pokémon the player walks as in town: their
 * Town look when the save names one still on its roster, else their party
 * leader, as their latest synced save has it. Only the two fields the card
 * shows beside the figure: its species, so the client can tell whether the
 * body it drew is still that Pokémon (a presence newer than the last sync
 * may not be), and where the register says it came from (a Pokémon caught
 * in Cobblemon arrives with `origin: 'minecraft'`, one from brobot with
 * `'brobot'`). Never the row's id.
 */
export const WorldPlayerWalkerSchema = z.object({
    species: z.string().min(1).max(40),
    origin: RegisterOriginSchema,
});
export type WorldPlayerWalker = z.infer<typeof WorldPlayerWalkerSchema>;

/**
 * The answer. `card` is the player card without `userId`: the account id of
 * a stranger never reaches the client. `requestId` is the pending request's
 * id (`FriendRequest.id`) when `relation` is `incoming` or `outgoing`, so the
 * card can accept or decline it; it is never there otherwise.
 */
export const WorldPlayerCardResponseSchema = z
    .object({
        card: PlayerCardSchema.omit({ userId: true }),
        stats: PlayerProfileStatsSchema,
        relation: WorldPlayerRelationSchema,
        requestId: z.number().int().positive().optional(),
        /**
         * The walking Pokémon's register row (`WorldPlayerWalkerSchema`);
         * `null` when it is not registered, or there is no save to say who
         * walks. Optional: an api-time from before it answers without it,
         * which the card reads as "no mark", never as a guess.
         */
        walker: WorldPlayerWalkerSchema.nullable().optional(),
    })
    .refine(
        response =>
            response.requestId === undefined || response.relation === 'incoming' || response.relation === 'outgoing',
        { error: 'requestId is only for a pending request (incoming or outgoing)' },
    );
export type WorldPlayerCardResponse = z.infer<typeof WorldPlayerCardResponseSchema>;
