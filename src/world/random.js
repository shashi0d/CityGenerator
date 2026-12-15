/**
 * Deterministic hashing / RNG helpers.
 *
 * Everything in the streamed world is derived from (seed, coordinates), so a
 * block that is unloaded and later rebuilt comes back identical.
 */

/** Hash two integers + seed to a float in [0, 1). */
export function hash2(a, b, seed = 0) {
    let h = (seed | 0) ^ Math.imul(a | 0, 0x27d4eb2d) ^ Math.imul(b | 0, 0x165667b1);
    h = Math.imul(h ^ (h >>> 15), 0x85ebca6b);
    h = Math.imul(h ^ (h >>> 13), 0xc2b2ae35);
    h ^= h >>> 16;
    return (h >>> 0) / 4294967296;
}

/** Integer seed derived from a few integers. */
export function seedOf(a, b, seed = 0) {
    return Math.floor(hash2(a, b, seed) * 4294967296) | 0;
}

/** mulberry32 — small, fast, seedable PRNG. Returns () => [0, 1). */
export function mulberry32(seed) {
    let s = seed | 0;
    return function rand() {
        s = (s + 0x6d2b79f5) | 0;
        let t = Math.imul(s ^ (s >>> 15), 1 | s);
        t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
        return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
    };
}

export function pick(rand, arr) {
    return arr.length ? arr[Math.floor(rand() * arr.length)] : null;
}
