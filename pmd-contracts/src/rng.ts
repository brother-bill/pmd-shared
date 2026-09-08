/**
 * Deterministic seed/RNG helpers shared by the daily generators (board-gen,
 * daily-gen). Same algorithm on client and server: FNV-1a to seed, mulberry32
 * to draw. Never introduce Date.now()/locale calls anywhere downstream of
 * these — the whole point is that both sides reproduce identical output from
 * the same string seed.
 */

export function hashString(s: string): number {
    let h = 2166136261;
    for (let i = 0; i < s.length; i++) {
        h ^= s.charCodeAt(i);
        h = Math.imul(h, 16777619);
    }
    return h >>> 0;
}

export function mulberry32(seed: number): () => number {
    let a = seed;
    return () => {
        a |= 0;
        a = (a + 0x6d2b79f5) | 0;
        let t = Math.imul(a ^ (a >>> 15), 1 | a);
        t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
        return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
    };
}

export function pick<T>(rng: () => number, list: readonly T[]): T {
    return list[Math.floor(rng() * list.length)];
}
