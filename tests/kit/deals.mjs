// deals.mjs - how many deals a whole game may hold, for the kit's tests. Kit file: never edited in a game.
//
// A game whose length is fixed gives support.dealsPerGame(n) in tests/game-support.mjs. A game whose length is not
// fixed (one that ends when a player has won a set number of deals, say) also gives support.dealsRange(n) => [min, max],
// and every kit test that counts deals then accepts any count in that range (kit 2.1). Without dealsRange the range is
// [dealsPerGame(n), dealsPerGame(n)], so every check is exactly the equality it was before.
//
// A switch may change the length of a game: smoke.mjs, which plays every switch, passes the whole rules object as a second
// argument to dealsPerGame and dealsRange (kit 2.2.1). Every other suite plays the standard rules and passes none, so a game
// must read a missing `rules` as the standard ones.
//
//   dealsRange(n)    [min, max]
//   minDeals(n)      the fewest deals a whole game at n players may hold (the lower bounds of the browser suites)
//   dealsOk(n, k)    k is an integer within the range
//   dealsText(n)     '4', or '3 to 5', for check names
//   dealsProblem(s)  why a support-like object's deal counts are wrong, or null (ui-node and options.mjs check it)

import * as support from '../game-support.mjs';

/** The range of deals of a whole game at `n` players, read from a support-like object; `rules` as in the header. */
export function rangeOf(s, n, rules) {
  if (typeof s.dealsRange === 'function') {
    const r = s.dealsRange(n, rules);
    return [r[0], r[1]];
  }
  const d = s.dealsPerGame(n, rules);
  return [d, d];
}

export const dealsRange = (n, rules) => rangeOf(support, n, rules);
export const minDeals = (n) => dealsRange(n)[0];
export const dealsOk = (n, k, rules) => Number.isInteger(k) && k >= dealsRange(n, rules)[0] && k <= dealsRange(n, rules)[1];
export function dealsText(n) {
  const [a, b] = dealsRange(n);
  return a === b ? `${a}` : `${a} to ${b}`;
}

/**
 * Why `s`'s deal counts are wrong at the player counts `counts`, or null. dealsPerGame is required unless dealsRange
 * is given; a range is two integers, 1 <= min <= max; when both are given dealsPerGame(n) lies inside the range.
 */
export function dealsProblem(s, counts) {
  const hasRange = typeof s.dealsRange === 'function';
  const hasFixed = typeof s.dealsPerGame === 'function';
  if (!hasRange && !hasFixed) return 'tests/game-support.mjs must export dealsPerGame(n) (or dealsRange(n) for a game of variable length)';
  for (const n of counts) {
    let r;
    try { r = hasRange ? s.dealsRange(n) : null; } catch (e) { return `dealsRange(${n}) threw: ${e.message}`; }
    if (hasRange && !(Array.isArray(r) && r.length === 2 && Number.isInteger(r[0]) && Number.isInteger(r[1]) && r[0] >= 1 && r[0] <= r[1])) {
      return `dealsRange(${n}) is ${JSON.stringify(r)} but must be [min, max]: two integers, 1 <= min <= max`;
    }
    if (hasFixed) {
      let d;
      try { d = s.dealsPerGame(n); } catch (e) { return `dealsPerGame(${n}) threw: ${e.message}`; }
      if (!Number.isInteger(d) || d < 1) return `dealsPerGame(${n}) is ${JSON.stringify(d)} but must be a positive integer`;
      if (hasRange && (d < r[0] || d > r[1])) return `dealsPerGame(${n}) is ${d}, outside dealsRange(${n}) ${JSON.stringify(r)}`;
    }
  }
  return null;
}
