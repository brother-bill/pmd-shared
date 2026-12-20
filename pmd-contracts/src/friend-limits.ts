/**
 * The friends and blocks bounds (doc 19 §4; Friends chat, doc 84). Their own
 * module so the world wire (`world.ts`), which bounds the friends token by
 * them, can read them without importing `friends.ts`, which imports the
 * world wire. `friends.ts` re-exports both; import them from there.
 */
export const FRIEND_LIMITS = {
    maxFriends: 100,
    maxPendingOutgoing: 20,
} as const;

/** How many accounts one account may block (`PUT /pmd/friends/blocks/...` answers `block-limit` past it). */
export const BLOCK_LIMITS = {
    maxBlocked: 200,
} as const;
