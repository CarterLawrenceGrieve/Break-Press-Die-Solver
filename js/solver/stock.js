// =====================================================================
// Solver part 5 of 8: staying within the dies in stock
// =====================================================================

// Used only when quantities were given. For one nesting it picks a set of
// dies for every fold, smallest folds first, without using more of a size
// than there are. Lengths are kept as ranges: once a fold's dies are picked,
// its inside and outside can be anything between two limits, because the
// gaps between dies and the end gaps can stretch (see nesting.js for what
// inside and outside mean).
//
// "onPlan({ dieCount, groupsOf, sharesOf, sizesOf })" is called for every complete
// pick; it returns the most dies the next one may use (so only better ones
// are looked for), or -1 to stop.
//
// With setup.anySize there is no stock to stay within, and one die of any
// length fills each group.
//
// A gap shared by several folds has one width, but the ranges of those folds
// are worked out separately, so now and then a pick cannot be positioned.
// With "wideShared" every shared gap at a fold's end is taken to be maxGap
// wide, which avoids that but misses layouts that need it narrower.
if (typeof module !== 'undefined') var { SMALLEST_ANY_SIZE } = require('./any-size.js');

function createStockSearch(setup, tables, outOfTime) {
  const { folds, foldCount, dieSizes, quantityAvailable, maxGap, outerGap, bedLength, unit, unitSteps, anySize } = setup;
  const { leastInRange, IMPOSSIBLE } = tables;
  const EPSILON = 1e-9;
  const MOST_SETS = 400;
  const smallestDie = dieSizes[dieSizes.length - 1];
  // No plan can use more dies than there are, so the search never goes past that.
  const diesInStock = anySize ? Infinity : quantityAvailable.reduce((sum, quantity) => sum + quantity, 0);

  // Every set of dies (up to MOST_SETS, fewest dies first) that can fill
  // some length from low to high in the given number of groups.
  const setCache = new Map();
  function dieSetsFor(low, high, groups) {
    const key = low.toFixed(5) + '/' + high.toFixed(5) + '/' + groups;
    if (setCache.has(key)) return setCache.get(key);
    const sets = [];
    const counts = dieSizes.map(() => 0);
    let firstCount = 0;
    const mostDies = Math.floor(high / smallestDie + EPSILON);
    for (let n = groups; n <= mostDies && sets.length < MOST_SETS && !outOfTime(); n++) {
      if (firstCount && n > firstCount + 4) break;
      const leastTotal = low - (n - groups) * maxGap;
      const choose = (sizeIndex, left, total) => {
        if (sets.length >= MOST_SETS) return;
        if (left === 0) {
          if (total >= leastTotal - EPSILON && total <= high + EPSILON) {
            sets.push({ counts: counts.slice(), dieCount: n, total, groups });
          }
          return;
        }
        if (sizeIndex === dieSizes.length) return;
        const size = dieSizes[sizeIndex];
        if (total + left * size < leastTotal - EPSILON) return;       // too short even with the longest left
        if (total + left * smallestDie > high + EPSILON) return;      // too long even with the shortest
        for (let count = Math.min(left, quantityAvailable[sizeIndex]); count >= 0; count--) {
          counts[sizeIndex] = count;
          choose(sizeIndex + 1, left - count, total + count * size);
        }
        counts[sizeIndex] = 0;
      };
      choose(0, n, 0);
      if (sets.length && !firstCount) firstCount = n;
    }
    setCache.set(key, sets);
    return sets;
  }

  return function searchNesting(nesting, mostDies, wideShared, onPlan) {
    const childrenOf = folds.map(() => []);
    nesting.parentOf.forEach((parent, f) => { if (parent >= 0) childrenOf[parent].push(f); });

    // A quick lower limit on each fold's own dies, whatever is inside it.
    const stillNeeded = new Array(foldCount + 1).fill(0);  // by folds 0 to f - 1
    for (let f = 0; f < foldCount; f++) {
      const fold = folds[f];
      const k = childrenOf[f].length;
      const low = fold.insideLow - childrenOf[f].reduce((sum, c) => sum + folds[c].outsideHigh, 0);
      const high = fold.insideHigh - childrenOf[f].reduce((sum, c) => sum + folds[c].outsideLow, 0) + (k ? (k + 1) * Math.ceil(outerGap / unit) : 0);
      const least = k && low <= 0 ? 0 : leastInRange(Math.max(0, low - 1) * unitSteps, (high + 1) * unitSteps);
      if (least >= IMPOSSIBLE) return;
      stillNeeded[f + 1] = stillNeeded[f] + least;
    }

    const stockLeft = quantityAvailable.slice();
    const picked = new Array(foldCount);
    const sharesOf = new Array(foldCount).fill(0);
    // ranges[f][s] = what fold f takes up when charged with s shared gaps:
    // its outside, its inside plus one end gap, or its inside.
    const ranges = new Array(foldCount);
    let steps = 0;
    let limit = Math.min(mostDies, diesInStock);

    const widestShared = f => (wideShared && nesting.parentOf[f] >= 0 ? maxGap : outerGap);

    // Records fold f's inside range and what it takes up. False if none fits.
    function setInside(f, low, high, sharedInside) {
      const fold = folds[f];
      // A gap shared with a larger fold may be an outside gap, which can be wider.
      const widest = widestShared(f);
      low = Math.max(low, fold.span + 2 * fold.keep - 2 * widest);
      high = Math.min(high, fold.span - 2 * fold.keep, bedLength);   // the ram has to hold all its dies
      if (low > high + EPSILON) return false;
      const least = fold.span + 2 * fold.keep;
      const wideEnds = wideShared ? Math.min(2, sharedInside) : 0;
      const fitsInside = fold.minGap <= maxGap + EPSILON; // else only outside gaps are wide enough
      ranges[f] = [
        [Math.max(least, low + (2 - wideEnds) * fold.minGap + wideEnds * maxGap), high + 2 * maxGap],
        [Math.max(least - widest, low + (wideEnds ? maxGap : fold.minGap)), high + maxGap],
        [low, high],
      ].map((range, share) => (share === 2 || fitsInside ? range : [0, -1]));  // [0, -1]: impossible
      return true;
    }

    // Every way of charging shared gaps to the smaller folds, with the range
    // of lengths they then take up together.
    function waysToShare(children) {
      let ways = [{ shares: [], low: 0, high: 0, count: 0 }];
      const mostEach = children.length <= 3 ? 2 : 1;
      for (const child of children) {
        ways = ways.flatMap(way => ranges[child].slice(0, mostEach + 1).map(([low, high], share) =>
          ({ shares: [...way.shares, share], low: way.low + low, high: way.high + high, count: way.count + share, possible: low <= high + EPSILON })))
          .filter(way => way.possible && way.count <= children.length + 1);
      }
      return ways;
    }

    function pickFor(f, diesSoFar) {
      if (++steps > 30000 || outOfTime() || diesSoFar + stillNeeded[f + 1] > limit) return;
      if (f < 0) {
        const sizesOf = picked.map(set => (set ? set.counts.flatMap((count, i) => new Array(count).fill(dieSizes[i])) : []));
        const next = onPlan({ dieCount: diesSoFar, groupsOf: picked.map(set => (set ? set.groups : 0)), sharesOf: sharesOf.slice(), sizesOf });
        limit = Math.min(next, diesInStock);
        return;
      }
      const fold = folds[f];
      const children = childrenOf[f];
      const k = children.length;
      const choices = [];
      for (const { shares, low, high, count } of waysToShare(children)) {
        const groups = k + 1 - count;
        if (groups === 0) { choices.push({ set: null, shares, low, high, dieCount: 0 }); continue; }
        const roomLow = fold.span + 2 * fold.keep - 2 * widestShared(f) - high;
        const roomHigh = Math.min(bedLength, fold.span - 2 * fold.keep) - low;
        if (roomHigh < 0) continue;
        if (anySize) {
          const least = groups * SMALLEST_ANY_SIZE;
          if (least <= roomHigh + EPSILON) choices.push({ set: { counts: [], groups }, shares, dieCount: groups, low: least + low, high: Infinity });
          continue;
        }
        for (const set of dieSetsFor(Math.max(0, roomLow), roomHigh, groups)) {
          choices.push({ set, shares, dieCount: set.dieCount, low: set.total + low, high: set.total + (set.dieCount - groups) * maxGap + high });
        }
      }
      choices.sort((a, b) => a.dieCount - b.dieCount);
      for (const { set, shares, dieCount, low, high } of choices) {
        if (diesSoFar + dieCount + stillNeeded[f] > limit) break;
        if (set && set.counts.some((count, i) => count > stockLeft[i])) continue; // not enough in stock
        if (!setInside(f, low, high, shares.reduce((sum, share) => sum + share, 0))) continue;
        if (set) set.counts.forEach((count, i) => { stockLeft[i] -= count; });
        picked[f] = set;
        children.forEach((child, c) => { sharesOf[child] = shares[c]; });
        pickFor(f - 1, diesSoFar + dieCount);
        if (set) set.counts.forEach((count, i) => { stockLeft[i] += count; });
      }
    }
    pickFor(foldCount - 1, 0);
  };
}

// Lets Node.js load this file for testing.
if (typeof module !== 'undefined') module.exports = { createStockSearch };
