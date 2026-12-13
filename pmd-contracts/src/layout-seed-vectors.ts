/**
 * The layout-seed test vectors: the source of truth.
 *
 * Every value here is a literal, computed once with `node:crypto` and frozen:
 * nothing in this file hashes. `test/layout-seed.spec.ts` reproduces each one
 * from `masterSecret` with `layoutSaltMessage`, `layoutSeedMessage` and
 * `layoutSeedFromDigest` (`./layout-seed.ts`), and api-time's
 * `LayoutSeedService` spec derives the same numbers with its own HMAC: change
 * one only together with the other.
 *
 * Three generator versions (15, 16 and the ceiling, 255) and five inputs per
 * domain. The public seeds include 0, 2^31 (negative as `| 0`) and 2^32 − 1;
 * the day keys a spring-forward Sunday, a year boundary and a leap day; the
 * week keys a 53rd week and the week after it.
 *
 * The secret is test-only and unusable in production.
 */
import type { LayoutSeedDomain } from './layout-seed';

/** One layout seed: the version, the domain and its input, and what they derive. */
export type LayoutSeedVector =
    | { generator: number; domain: 'expedition'; input: number; layoutSeed: number }
    | { generator: number; domain: Exclude<LayoutSeedDomain, 'expedition'>; input: string; layoutSeed: number };

export interface LayoutSeedVectors {
    /** The master secret; the HMAC key is its UTF-8 bytes. */
    masterSecret: string;
    /** `salt_V` for each version, lowercase hex of the 32-byte digest (the next HMAC's key is the raw bytes). */
    salts: readonly { generator: number; salt: string }[];
    /** `layoutSeedFromDigest(HMAC(salt_V, layoutSeedMessage(domain, input)))`. */
    seeds: readonly LayoutSeedVector[];
}

export const LAYOUT_SEED_VECTORS: LayoutSeedVectors = {
    masterSecret: 'test-only-layout-salt-secret',
    salts: [
        { generator: 15, salt: '403e2d6f44b198bdc40b614fd5006299beb5284cb3d0bf107d8578132551723b' },
        { generator: 16, salt: '92394a247c59357211c6bfad2094d8be4db5a4b316f207a5cd5bb8e1a332e93a' },
        { generator: 255, salt: 'a9e1736d8d3c08e76856b28bdd5e7936b23bdeec27937854e41b3c2488ed938f' },
    ],
    seeds: [
        { generator: 15, domain: 'expedition', input: 0, layoutSeed: 3285923094 },
        { generator: 15, domain: 'expedition', input: 1, layoutSeed: 493575929 },
        { generator: 15, domain: 'expedition', input: 123456789, layoutSeed: 2604782042 },
        { generator: 15, domain: 'expedition', input: 2147483648, layoutSeed: 1295710947 },
        { generator: 15, domain: 'expedition', input: 4294967295, layoutSeed: 3251842431 },
        { generator: 15, domain: 'daily', input: '2026-03-08', layoutSeed: 861192345 },
        { generator: 15, domain: 'daily', input: '2026-12-14', layoutSeed: 1469352999 },
        { generator: 15, domain: 'daily', input: '2026-12-31', layoutSeed: 2242252083 },
        { generator: 15, domain: 'daily', input: '2027-01-01', layoutSeed: 2331947852 },
        { generator: 15, domain: 'daily', input: '2028-02-29', layoutSeed: 2868641223 },
        { generator: 15, domain: 'weekly', input: '2026-W51', layoutSeed: 3905146753 },
        { generator: 15, domain: 'weekly', input: '2026-W53', layoutSeed: 827071589 },
        { generator: 15, domain: 'weekly', input: '2027-W01', layoutSeed: 1561427052 },
        { generator: 15, domain: 'weekly', input: '2027-W52', layoutSeed: 3403468034 },
        { generator: 15, domain: 'weekly', input: '2028-W09', layoutSeed: 466921469 },
        { generator: 16, domain: 'expedition', input: 0, layoutSeed: 3827517767 },
        { generator: 16, domain: 'expedition', input: 1, layoutSeed: 2428451536 },
        { generator: 16, domain: 'expedition', input: 123456789, layoutSeed: 1216857445 },
        { generator: 16, domain: 'expedition', input: 2147483648, layoutSeed: 2845408500 },
        { generator: 16, domain: 'expedition', input: 4294967295, layoutSeed: 2478934766 },
        { generator: 16, domain: 'daily', input: '2026-03-08', layoutSeed: 198981393 },
        { generator: 16, domain: 'daily', input: '2026-12-14', layoutSeed: 621587341 },
        { generator: 16, domain: 'daily', input: '2026-12-31', layoutSeed: 2328758147 },
        { generator: 16, domain: 'daily', input: '2027-01-01', layoutSeed: 2234125977 },
        { generator: 16, domain: 'daily', input: '2028-02-29', layoutSeed: 2075830482 },
        { generator: 16, domain: 'weekly', input: '2026-W51', layoutSeed: 3984817798 },
        { generator: 16, domain: 'weekly', input: '2026-W53', layoutSeed: 3576937392 },
        { generator: 16, domain: 'weekly', input: '2027-W01', layoutSeed: 655404807 },
        { generator: 16, domain: 'weekly', input: '2027-W52', layoutSeed: 2704225910 },
        { generator: 16, domain: 'weekly', input: '2028-W09', layoutSeed: 2673282140 },
        { generator: 255, domain: 'expedition', input: 0, layoutSeed: 1898559807 },
        { generator: 255, domain: 'expedition', input: 1, layoutSeed: 1316642430 },
        { generator: 255, domain: 'expedition', input: 123456789, layoutSeed: 1666810922 },
        { generator: 255, domain: 'expedition', input: 2147483648, layoutSeed: 2821947365 },
        { generator: 255, domain: 'expedition', input: 4294967295, layoutSeed: 2378349067 },
        { generator: 255, domain: 'daily', input: '2026-03-08', layoutSeed: 4052813573 },
        { generator: 255, domain: 'daily', input: '2026-12-14', layoutSeed: 3982621939 },
        { generator: 255, domain: 'daily', input: '2026-12-31', layoutSeed: 3826219688 },
        { generator: 255, domain: 'daily', input: '2027-01-01', layoutSeed: 226566743 },
        { generator: 255, domain: 'daily', input: '2028-02-29', layoutSeed: 1120169217 },
        { generator: 255, domain: 'weekly', input: '2026-W51', layoutSeed: 4245935286 },
        { generator: 255, domain: 'weekly', input: '2026-W53', layoutSeed: 2526763013 },
        { generator: 255, domain: 'weekly', input: '2027-W01', layoutSeed: 2415956599 },
        { generator: 255, domain: 'weekly', input: '2027-W52', layoutSeed: 1293054330 },
        { generator: 255, domain: 'weekly', input: '2028-W09', layoutSeed: 26957448 },
    ],
};
