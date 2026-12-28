// =====================================================================
// Solver extra: every fold in one left-aligned nest
// Used when input.singleNest is true ("Single left-aligned nest" on the page).
// =====================================================================

// The left end of every fold hangs past the first die, in the one open space at
// the left end of the rail. That makes the search much simpler than the usual
// one (nesting.js, stock.js), because each fold can slide on its own there:
// only the right ends are left to place. Going from the shortest fold to the
// longest, each right end is in the same gap as the one before or in a gap
// further right, and the last ones hang past the last die.
//
// So the rail is built one die at a time from the left. All that matters about
// the dies so far is which are used, how many folds have their right end placed,
// and where the last die may end: a range, because the gaps can stretch. Every
// range is exact, so no grid is needed.
//
// For a right end of fold f in a gap from p to q (measured from the first die):
//   p  <=  mostStart(f) = span - 2 * keep          (metal clear of both dies)
//   q  >=  leastEnd(f)  = span + 2 * keep - outerGap
//   q - p is between its minGap and maxGap
// and past the last die, which ends at p:
//   p  >=  leastLast(f) = span + thickness - 2 * maxGap
if (typeof module !== 'undefined') {
  var { placeDiesAndFolds } = require('./placement.js');
  var { checkLayout } = require('./check.js');
  var { SMALLEST_ANY_SIZE } = require('./any-size.js');
}

const SINGLE_NEST_PLANS = 60;   // plans with the fewest dies to compare for centring

// Returns { best, timedOut }, like findLayout() in solve.js: best is null, or the
// layout with the fewest dies and, among those looked at, the metal closest to centre.
function findSingleNest(setup, timeLimit) {
  const { folds, foldCount, dieSizes, quantityAvailable, maxGap, outerGap, bedLength, anySize } = setup;
  const EPSILON = 1e-9;
  const shortestFirst = folds.slice().reverse();
  const mostStart = shortestFirst.map(({ span, keep }) => Math.min(bedLength, span - 2 * keep));
  const leastEnd = shortestFirst.map(({ span, keep }) => span + 2 * keep - outerGap);
  const leastLast = shortestFirst.map(({ span, thickness }) => span + thickness - 2 * maxGap);
  // No die may go past this while folds "placed" and up still need their right end.
  const furthest = mostStart.map((_, placed) => Math.min(...mostStart.slice(placed)));
  const lastFrom = Math.max(...leastLast);

  // With any size, one die fills each stretch between two gaps.
  const sizes = anySize ? [{ low: SMALLEST_ANY_SIZE, high: Infinity }] : dieSizes.map(size => ({ low: size, high: size }));
  const stockLeft = anySize ? [Infinity] : quantityAvailable.slice();
  const smallest = Math.min(...sizes.map(size => size.low));

  // hops[placed] = the ways to put the next folds' right ends in one gap.
  const hops = shortestFirst.map((_, placed) => {
    const ways = [];
    const way = { next: placed, narrowest: 0, mostStart: Infinity, leastEnd: 0 };
    for (let f = placed; f < foldCount - 1; f++) {      // the longest is always past the last die
      way.next = f + 1;
      way.narrowest = Math.max(way.narrowest, shortestFirst[f].minGap);
      way.mostStart = Math.min(way.mostStart, mostStart[f]);
      way.leastEnd = Math.max(way.leastEnd, leastEnd[f]);
      if (way.narrowest > maxGap + EPSILON) break;
      ways.push({ ...way });
    }
    return ways;
  });

  // canFinish(n)[placed] = where the last die may end for exactly n more dies
  // to finish the rail, with no limit on the stock: a list of ranges. The search
  // below only looks at rails that pass this.
  const finishes = [shortestFirst.map((_, placed) => [[Math.max(...leastLast.slice(placed)), furthest[placed]]]
    .filter(([low, high]) => low <= high + EPSILON))];
  function canFinish(n) {
    while (finishes.length <= n) {
      const after = finishes[finishes.length - 1];
      finishes.push(shortestFirst.map((_, placed) => {
        const ranges = [];
        const add = (low, high) => { low = Math.max(0, low); if (low <= high + EPSILON) ranges.push([low, high]); };
        for (const size of sizes) {
          if (!anySize) for (const [low, high] of after[placed]) add(low - size.high - maxGap, Math.min(furthest[placed], high - size.low));
          for (const hop of hops[placed]) for (const [low, high] of after[hop.next]) {
            const from = Math.max(hop.leastEnd, low - size.high);
            const to = high - size.low;
            if (from <= to + EPSILON) add(from - maxGap, Math.min(furthest[placed], hop.mostStart, to - hop.narrowest));
          }
        }
        ranges.sort((a, b) => a[0] - b[0]);
        const merged = [];
        for (const range of ranges) {
          const last = merged[merged.length - 1];
          if (last && range[0] <= last[1] + EPSILON) last[1] = Math.max(last[1], range[1]);
          else merged.push(range);
        }
        return merged;
      }));
    }
    return finishes[n];
  }

  const deadline = Date.now() + timeLimit;
  let timedOut = false;

  // Calls onPlan(stretches) for rails of exactly dieCount dies, until it returns
  // false or "until" has passed. Each stretch is { sizes, placed }: the dies
  // between two gaps, and how many folds have their right end left of them.
  function search(dieCount, until, onPlan) {
    let steps = 0;
    let stopped = false;
    const failed = new Map();     // what is left to do -> the ranges it did not work from
    const stretches = [];

    // Is there enough length left in stock, and room for the dies still to come?
    function lengthsWork(low, high, left) {
      if (anySize) return true;
      let longest = 0;
      let shortest = 0;
      for (let i = 0, count = left; count > 0; i++) {
        if (i === sizes.length) return false;        // not enough dies
        const used = Math.min(count, stockLeft[i]);
        longest += used * sizes[i].low;
        count -= used;
      }
      for (let i = sizes.length - 1, count = left; count > 0; i--) {
        const used = Math.min(count, stockLeft[i]);
        shortest += used * sizes[i].low;
        count -= used;
      }
      return high + longest + left * maxGap >= lastFrom - EPSILON && low + shortest <= furthest[foldCount - 1] + EPSILON;
    }

    // The last die ends between low and high. Returns true when a rail was found.
    function extend(placed, low, high, left, lastSize) {
      high = Math.min(high, furthest[placed]);
      if (low > high + EPSILON) return false;
      if (!canFinish(left)[placed].some(range => range[0] <= high + EPSILON && range[1] >= low - EPSILON)) return false;
      if (left === 0) {
        if (!onPlan(stretches.map(stretch => ({ sizes: stretch.sizes.slice(), placed: stretch.placed })))) stopped = true;
        return true;
      }
      if (!lengthsWork(low, high, left)) return false;
      if ((++steps & 255) === 0 && Date.now() > until) { stopped = true; timedOut = true; }
      if (stopped) return false;
      const key = placed + '/' + left + '/' + lastSize + '/' + stockLeft.join();
      const before = failed.get(key);
      if (before && before.some(range => range[0] <= low + EPSILON && range[1] >= high - EPSILON)) return false;

      let found = false;
      const tryDie = (i, next, from, to) => {
        stockLeft[i]--;
        const isFound = extend(next, from + sizes[i].low, to + sizes[i].high, left - 1, i);
        stockLeft[i]++;
        found = isFound || found;
      };
      for (const hop of hops[placed]) {
        const start = Math.min(high, hop.mostStart);
        if (low > start + EPSILON) continue;
        const from = Math.max(low + hop.narrowest, hop.leastEnd);
        const to = start + maxGap;
        if (from > to + EPSILON) continue;
        for (let i = 0; i < sizes.length && !stopped; i++) {
          if (!stockLeft[i]) continue;
          stretches.push({ sizes: [sizes[i].low], placed: hop.next });
          tryDie(i, hop.next, from, to);
          stretches.pop();
        }
      }
      // Another die in the same stretch: largest first, so each set comes up once.
      if (!anySize) for (let i = lastSize; i < sizes.length && !stopped; i++) {
        if (!stockLeft[i]) continue;
        const stretch = stretches[stretches.length - 1];
        stretch.sizes.push(sizes[i].low);
        tryDie(i, placed, low, high + maxGap);
        stretch.sizes.pop();
      }
      if (!found && !stopped) {
        if (before) before.push([low, high]);
        else failed.set(key, [[low, high]]);
      }
      return found;
    }

    for (let i = 0; i < sizes.length && !stopped; i++) {
      if (!stockLeft[i]) continue;
      stockLeft[i]--;
      stretches.push({ sizes: [sizes[i].low], placed: 0 });
      extend(0, sizes[i].low, sizes[i].high, dieCount - 1, i);
      stretches.pop();
      stockLeft[i]++;
    }
  }

  // The stretches as a plan for placement.js: each fold sits in the next longer
  // one, and shares its left gap with it (and its right gap too, when there
  // are no dies between their right ends).
  function planOf(stretches, dieCount) {
    const parentOf = folds.map((_, f) => f - 1);
    const groupsOf = new Array(foldCount).fill(0);
    const sharesOf = folds.map((_, f) => (f ? 2 : 0));
    const sizesOf = folds.map(() => []);
    for (const { sizes: own, placed } of stretches) {
      const f = foldCount - 1 - placed;       // the shortest fold that goes over this stretch
      groupsOf[f] = 1;
      sizesOf[f] = anySize ? [] : own;
      if (f + 1 < foldCount) sharesOf[f + 1] = 1;
    }
    return { dieCount, parentOf, groupsOf, sharesOf, sizesOf };
  }

  let best = null;
  const mostDies = Math.min(Math.floor(Math.max(0, furthest[foldCount - 1]) / smallest + EPSILON), stockLeft.reduce((sum, quantity) => sum + quantity, 0));
  for (let dieCount = 1; dieCount <= mostDies && !best && Date.now() < deadline; dieCount++) {
    let plans = 0;
    // A count that takes long to rule out leaves time for the next ones.
    const until = Date.now() + (deadline - Date.now()) / 3;
    const timedOutBefore = timedOut;
    search(dieCount, until, stretches => {
      const plan = planOf(stretches, dieCount);
      const placed = placeDiesAndFolds(setup, plan);
      if (placed && (!best || placed.offCentre < best.offCentre - 1e-6) && !checkLayout(setup, placed).length) {
        best = { ...placed, dieCount, setups: 1, plan };
      }
      return ++plans < SINGLE_NEST_PLANS && Date.now() < until;
    });
    if (best) timedOut = timedOutBefore;   // cut short only while centring the metal
  }
  return { best, timedOut: timedOut || (!best && Date.now() >= deadline) };
}

// Why the folds cannot share one left-aligned nest, with any number of dies. Every
// fold fits on its own. nameOf(fold) is its name in messages, and works(folds, ram)
// is true when those folds do fit in such a nest.
function explainSingleNest({ folds, foldCount, maxGap, sideClearance, anySize, bedLength }, nameOf, works) {
  const start = 'These breaks cannot all share one left-aligned nest. ';
  const punches = anySize ? 'punch' : 'combination of the listed punches';
  const advice = (anySize ? 'Try a wider' : 'Try adding a smaller punch size, a wider') + ' clearance gap maximum, or uncheck "Single left-aligned nest" so the breaks can be arranged other ways.';

  if (works(folds, 2 * bedLength)) {
    return start + `They would on a wider ram, but not with ${markLength(bedLength)}. ` + advice;
  }

  // A break whose right end cannot be between punches, under a longer break.
  const thick = folds.slice(1).find((fold, f) => fold.minGap > maxGap + 1e-7 && !works([folds[f], fold]));
  if (thick) {
    return start + `Break ${nameOf(thick)} needs a gap of ${markLength(thick.minGap)}, and the clearance gap maximum is ${markLength(maxGap)}. So its right end can only be past the last punch, and longer breaks need punches there. ` + advice;
  }

  // Two breaks that do not go together, closest in length first.
  for (let apart = 1; apart < foldCount; apart++) {
    for (let a = 0; a + apart < foldCount; a++) {
      const [longer, shorter] = [folds[a], folds[a + apart]];
      if (works([longer, shorter])) continue;
      const difference = longer.length - shorter.length;
      const tooFarToShare = difference > 2 * (maxGap - sideClearance - shorter.thickness) + 1e-7;
      return start + `With their left ends together, breaks ${nameOf(longer)} and ${nameOf(shorter)} end ${markLength(difference)} apart on the right. ` +
        (tooFarToShare ? `That is too far apart to share one gap, and no ${punches} fits between two separate gaps there. `
          : `No ${punches} leaves a gap there that both can share, or a gap for each. `) + advice;
    }
  }

  // The fewest breaks next to each other in length that do not go together.
  for (let count = 3; count <= foldCount; count++) {
    for (let a = 0; a + count <= foldCount; a++) {
      const run = folds.slice(a, a + count);
      if (works(run)) continue;
      return start + `Any two of them can, but not breaks ${run.map(nameOf).join(', ')} together: no ${punches} leaves a gap at every one of their right ends. ` + advice;
    }
  }
  return start + advice;
}

// Lets Node.js load this file for testing.
if (typeof module !== 'undefined') {
  var { markLength } = require('./format.js');
  module.exports = { findSingleNest, explainSingleNest };
}
