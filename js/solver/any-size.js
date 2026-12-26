// =====================================================================
// Solver extra: planning with punches of any size
// Used when input.anySize is true ("Any punches, any size" on the page).
// =====================================================================

// With punches of any size, one punch fills any room between two gaps. So each
// group of dies is a single die, and the dies are counted by counting groups.
// The search is the usual one (nesting.js, stock.js); this file supplies its
// sizes. placement.js works out how long each die is.

// These two are "var" because other solver files name them again for Node.js,
// which a browser does not allow with "const".
var SMALLEST_ANY_SIZE = 1 / 4;   // no die is shorter than this,
var PREFERRED_ANY_SIZE = 1;      // and this or longer is preferred when it costs no dies

// Stands in for buildDieTables() in die-tables.js: m groups take m dies, in
// any room that holds m of the smallest.
function anySizeTables({ gridStep, gridSize, foldCount }) {
  const IMPOSSIBLE = 1e9;
  const MOST_GROUPS = foldCount;   // k smaller folds leave at most k + 1 groups
  const smallestSteps = Math.ceil(SMALLEST_ANY_SIZE / gridStep - 1e-6);
  const fewest = [null];
  for (let m = 1; m <= MOST_GROUPS; m++) {
    fewest.push(new Int32Array(gridSize).fill(IMPOSSIBLE).fill(m, Math.min(gridSize, m * smallestSteps)));
  }
  return {
    fewest, MOST_GROUPS, IMPOSSIBLE,
    leastInRange: (low, high) => (high >= Math.max(low, smallestSteps) ? 1 : IMPOSSIBLE),
    diesFor: () => [],             // the sizes are only known once the dies are placed
  };
}

// Sizes close to an exact one that are easier to work with, best first: to the
// nearest 1/16", or if the gaps cannot take that up, 1/32", 1/64" or 0.001".
function roundSizesNear(exact) {
  return [16, 32, 64, 1000].flatMap(perInch => {
    const nearest = Math.round(exact * perInch);
    const other = nearest > exact * perInch ? nearest - 1 : nearest + 1;
    return [nearest / perInch, other / perInch];
  }).filter(size => size >= SMALLEST_ANY_SIZE);
}

// Finding the best nestings without going through all of them, which takes too
// long with many folds. This works on sets of folds instead, small sets first:
//   trees[set]    ways to nest the whole set inside its longest fold
//   roots[set]    the same, when that longest fold is on the ram
//   forests[set]  ways to put the whole set next to each other in a longer fold
//   rails[set]    ways to put the whole set on the ram
// A set is a number with bit f on when fold f is in it. Of ways that are no
// better than another in dies or lengths, one is kept. See nesting.js for what
// "inside" and "shares" mean; every length is a range from low to high.
//
// A gap shared by several folds has one width, but each fold's range is worked
// out separately. So by itself this gives a true lower limit on the dies, with
// a plan that now and then cannot be positioned. With "wideShared", shared gaps
// are taken to be maxGap wide: those plans work, but may take a die more.
//
// Returns a list of { parentOf, setups, lowest, plan }, fewest dies first. It is
// empty when there are none, or when they take too long to find.
const SET_SEARCH_TIME = 1500;   // ms
const WAYS_KEPT = 6;
function bestAnySizeNesting({ folds, foldCount, maxGap, outerGap, bedLength, maxLevels }, wideShared) {
  if (maxLevels || foldCount > 20) return [];
  const EPSILON = 1e-9;
  // A few ways for each set are enough for a good plan, and quick. The lower
  // limit needs them all.
  const mostWays = wideShared ? WAYS_KEPT : Infinity;
  const deadline = Date.now() + SET_SEARCH_TIME;
  const all = (1 << foldCount) - 1;
  const longestIn = set => 31 - Math.clz32(set & -set);   // folds are sorted longest first
  const mostOnBed = bedLength + 2 * maxGap - Math.min(...folds.map(fold => fold.thickness));
  const longestInside = folds[0].span;
  const trees = new Array(all + 1);
  const roots = new Array(all + 1);
  const forests = new Array(all + 1);
  const rails = new Array(all + 1);
  forests[0] = [{ wide: 0, dies: 0, groups: 1, low: 0, high: 0 }];   // groups: how many the longer fold needs of its own
  rails[0] = [{ dies: 0, setups: 0, span: 0 }];

  function addIfBetter(ways, way, atLeastAsGood) {
    if (ways.some(other => atLeastAsGood(other, way))) return;
    for (let i = ways.length - 1; i >= 0; i--) if (atLeastAsGood(way, ways[i])) ways.splice(i, 1);
    ways.push(way);
    if (ways.length <= mostWays) return;
    const total = other => other.dies + Math.max(0, other.groups || 0);
    ways.splice(ways.indexOf(ways.reduce((worst, other) => (total(other) >= total(worst) ? other : worst))), 1);
  }
  // "wide" is how many of a fold's end gaps count as maxGap wide.
  const roomier = (a, b) => a.groups === b.groups && a.dies <= b.dies && a.low <= b.low + EPSILON && a.high >= b.high - EPSILON && a.wide <= b.wide;
  const shorter = (a, b) => (a.dies < b.dies || (a.dies === b.dies && a.setups <= b.setups)) && a.span <= b.span + EPSILON;

  // Every way of nesting folds in the longest one of the set.
  function treesFor(set, outerGap) {
    const root = longestIn(set);
    const { span, keep, minGap } = folds[root];
    const least = span + 2 * keep;
    const lowest = least - 2 * outerGap;
    const highest = Math.min(bedLength, span - 2 * keep);
    const ways = [];
    for (const inner of forests[set & (set - 1)]) {
      if (inner.groups < 0) continue;
      const low = Math.max(lowest, inner.low + inner.groups * SMALLEST_ANY_SIZE);
      const high = inner.groups ? highest : Math.min(highest, inner.high);
      if (low > high + EPSILON) continue;
      addIfBetter(ways, { root, inner, dies: inner.dies + inner.groups, groups: 0, low, high, wide: inner.wide }, roomier);
    }
    // What it takes up in a longer fold, with 0, 1 or 2 of its end gaps shared.
    for (const way of ways) {
      way.takesUp = [{ low: way.low, high: way.high, shares: 2 }];
      if (minGap > maxGap + EPSILON) continue;
      way.takesUp.push(
        { low: Math.max(least - outerGap, way.low + (way.wide ? maxGap : minGap)), high: way.high + maxGap, shares: 1 },
        { low: Math.max(least, way.low + (2 - way.wide) * minGap + way.wide * maxGap), high: way.high + 2 * maxGap, shares: 0 });
    }
    return ways;
  }

  for (let set = 1; set <= all; set++) {
    if (Date.now() > deadline) return [];
    const first = set & -set;
    const others = set ^ first;
    const group = folds[longestIn(set)].group;
    const sameGroup = folds.every((fold, f) => !(set >> f & 1) || fold.group === group);
    trees[set] = sameGroup ? treesFor(set, wideShared ? maxGap : outerGap) : [];
    roots[set] = !sameGroup ? [] : wideShared ? treesFor(set, outerGap) : trees[set];
    forests[set] = [];
    rails[set] = [];
    // Split the set: the longest fold with "nested" inside it, and the rest beside it.
    for (let nested = others; ; nested = (nested - 1) & others) {
      const rest = others ^ nested;
      const treeWays = trees[first | nested];
      if (treeWays.length) {
        if (sameGroup && !(set & 1)) {
          for (const tree of treeWays) for (const { low, high, shares } of tree.takesUp) for (const beside of forests[rest]) {
            if (low + beside.low > longestInside) continue;
            addIfBetter(forests[set], {
              tree, beside, shares, wide: wideShared ? Math.min(2, beside.wide + shares) : 0, dies: tree.dies + beside.dies, groups: beside.groups + 1 - shares, low: low + beside.low, high: high + beside.high,
            }, roomier);
          }
        }
      }
      if (roots[first | nested].length) {
        const tree = roots[first | nested].reduce((best, way) => (way.dies < best.dies ? way : best));
        for (const beside of rails[rest]) {
          const span = folds[tree.root].span + beside.span;
          if (span > mostOnBed + EPSILON) continue;
          addIfBetter(rails[set], { tree, beside, dies: tree.dies + beside.dies, setups: beside.setups + 1, span }, shorter);
        }
      }
      if (!nested) break;
    }
  }

  // Read the choices back.
  return rails[all].sort((a, b) => a.dies - b.dies || a.setups - b.setups).map(rail => {
    const parentOf = new Array(foldCount).fill(-1);
    const groupsOf = new Array(foldCount).fill(0);
    const sharesOf = new Array(foldCount).fill(0);
    (function readTrees(way, parent) {
      for (; way.tree; way = way.beside) {
        const { root, inner } = way.tree;
        parentOf[root] = parent;
        sharesOf[root] = way.shares || 0;
        groupsOf[root] = inner.groups;
        readTrees(inner, root);
      }
    })(rail, -1);
    return { parentOf, setups: rail.setups, lowest: rail.dies, plan: { dieCount: rail.dies, groupsOf, sharesOf } };
  });
}

// The nestings to try first, fewest dies first. "proven" is true when the first
// plan that should work has as few dies as the lower limit, so that there is
// nothing better to look for.
function anySizeNestings(setup) {
  const limit = bestAnySizeNesting(setup, false);
  // With no answer from the first, the second has none either, or would run out of time too.
  const wide = limit.length ? bestAnySizeNesting(setup, true) : [];
  return {
    list: [...limit, ...wide].sort((a, b) => a.lowest - b.lowest || a.setups - b.setups),
    proven: limit.length > 0 && wide.length > 0 && limit[0].lowest === wide[0].lowest,
  };
}

// Lets Node.js load this file for testing.
if (typeof module !== 'undefined') module.exports = { anySizeTables, anySizeNestings, bestAnySizeNesting, roundSizesNear, SMALLEST_ANY_SIZE, PREFERRED_ANY_SIZE };
