// rng.js — deterministic seeded RNG for The Cartographer's Atlas.
//
// mulberry32 core + a string hash so any seed (number, date string, plate id)
// maps to a stable stream. Same seed -> same stream, on every machine, which
// is what makes Daily plates and campaign replays identical for everyone.
//
// Usage:
//   const rng = createRng('plate-1:2026-12-16');
//   rng()              -> float in [0, 1)
//   rng.range(2, 5)    -> float in [2, 5)
//   rng.int(1, 6)      -> integer in [1, 6]  (both ends inclusive)
//   rng.pick(array)    -> one element
//   rng.shuffle(array) -> NEW shuffled array (input untouched)
//   rng.weightedPick({ ship: 3, whale: 1 })        -> 'ship' (mostly)
//   rng.weightedPick([['ship', 3], ['whale', 1]])  -> same
//   rng.weightedPick([{ value: 'ship', weight: 3 }]) -> 'ship'
//   rng.chance(0.25)   -> boolean
//   rng.sign()         -> -1 or 1
//   rng.fork('label')  -> independent child stream derived from this seed

/**
 * Hash a string to a uint32. FNV-1a with a final avalanche mix so that
 * near-identical seeds ('plate-1' vs 'plate-2', consecutive dates) land in
 * unrelated parts of the stream instead of producing lookalike plates.
 */
export function hashString(str) {
  const s = String(str);
  let h = 0x811c9dc5; // FNV offset basis
  for (let i = 0; i < s.length; i++) {
    h ^= s.charCodeAt(i);
    h = Math.imul(h, 0x01000193); // FNV prime
  }
  // MurmurHash3-style finalizer: avalanche the low bits FNV leaves correlated.
  h ^= h >>> 16;
  h = Math.imul(h, 0x85ebca6b);
  h ^= h >>> 13;
  h = Math.imul(h, 0xc2b2ae35);
  h ^= h >>> 16;
  return h >>> 0;
}

/** mulberry32: tiny, fast, good-enough distribution for placement/sampling. */
export function mulberry32(seed) {
  let a = seed >>> 0;
  return function next() {
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/**
 * Create a seeded RNG. Accepts a number (used directly as the uint32 state)
 * or a string (hashed). Returns a callable rng() with helper methods.
 */
export function createRng(seed) {
  const seedText = typeof seed === 'string' ? seed : null;
  const seedInt = typeof seed === 'number' && Number.isFinite(seed)
    ? Math.floor(seed) >>> 0
    : hashString(seed == null ? 'atlas' : seed);
  const next = mulberry32(seedInt);

  function rng() {
    return next();
  }

  rng.seed = seedInt;

  /** Float in [min, max). */
  rng.range = (min, max) => min + next() * (max - min);

  /** Integer in [min, max], both ends inclusive. */
  rng.int = (min, max) => min + Math.floor(next() * (max - min + 1));

  /** True with probability p. */
  rng.chance = (p) => next() < p;

  /** -1 or 1 with equal probability. */
  rng.sign = () => (next() < 0.5 ? -1 : 1);

  /** One element of a non-empty array. */
  rng.pick = (arr) => arr[Math.floor(next() * arr.length)];

  /** Shuffled copy of arr (Fisher-Yates); the input is not mutated. */
  rng.shuffle = (arr) => {
    const out = arr.slice();
    for (let i = out.length - 1; i > 0; i--) {
      const j = Math.floor(next() * (i + 1));
      const tmp = out[i];
      out[i] = out[j];
      out[j] = tmp;
    }
    return out;
  };

  /**
   * Weighted choice. Accepts:
   *   { key: weight, ... }            -> returns a key
   *   [[value, weight], ...]          -> returns a value
   *   [{ value, weight }, ...]        -> returns a value
   * Non-positive weights are ignored; if every weight is non-positive the
   * first entry is returned (never undefined for non-empty input).
   */
  rng.weightedPick = (entries) => {
    let pairs;
    if (Array.isArray(entries)) {
      pairs = entries.map((e) =>
        Array.isArray(e) ? [e[0], e[1]] : [e.value, e.weight]);
    } else {
      pairs = Object.entries(entries);
    }
    let total = 0;
    for (const [, w] of pairs) if (w > 0) total += w;
    if (total <= 0) return pairs.length ? pairs[0][0] : undefined;
    let roll = next() * total;
    for (const [value, w] of pairs) {
      if (!(w > 0)) continue;
      roll -= w;
      if (roll < 0) return value;
    }
    // Floating-point tail: fall back to the last positive-weight entry.
    for (let i = pairs.length - 1; i >= 0; i--) {
      if (pairs[i][1] > 0) return pairs[i][0];
    }
    return pairs[0][0];
  };

  /**
   * Independent child stream, e.g. rng.fork('island') vs rng.fork('diffs'),
   * so adding draws in one subsystem does not reshuffle the others.
   */
  rng.fork = (label) =>
    createRng(`${seedText != null ? seedText : seedInt}:${label}`);

  return rng;
}

export default createRng;
