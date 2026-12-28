// =====================================================================
// Solver part 4 of 8: choosing how the folds nest
// =====================================================================

// How a fold is measured
// ----------------------
// Everything is measured between die edges, not between metal centrelines.
// For each fold:
//   inside  = from the first die edge inside its left gap to the last die
//             edge inside its right gap (all the dies and gaps under it)
//   outside = the same, plus the full width of its two end gaps
// The metal may sit anywhere in its gaps that leaves "sideClearance"
// (1/16") between the metal and the die on each side. Its centreline is then
// at least  keep = sideClearance + thickness / 2  from each die, so a fold
// with centrelines "span" apart fits exactly when
//   inside  <=  span - 2 * keep
//   outside >=  span + 2 * keep
//   each end gap is between max(endGap, 2 * keep) and maxGap wide.
// It can sit in the exact centre of both gaps when inside + outside is
// 2 * span; the difference from that is how far off centre it is.
//
// A fold's inside is made of its own groups of dies, and the smaller folds
// nested in it. With k smaller folds there are k + 1 places for a group:
// before, between and after them. A place may be empty: then the two fold
// ends on either side of it share one gap (each keeping its own clearance).
// A shared gap is counted once, by charging it to one of the smaller folds
// next to it: that fold then takes up less of the larger one. So a smaller
// fold takes up its outside when it is charged with no shared gap, its inside
// plus one end gap ("one-sided") when charged with one, and only its inside
// when charged with both. With s gaps shared, k + 1 - s groups are left.
//
// The gaps at the outside ends of a setup have no die beyond them. There the
// metal may reach up to maxGap past the last die, measured to its outer face,
// with no clearance needed beyond it. That is the same as a gap with a die
// "sideClearance" further out, so an outside gap may be up to
//   outerGap = maxGap + sideClearance
// wide. A smaller fold can share it, and then has the same extra room.
//
// The ram only has to hold the dies: the outside gaps at the two ends of the
// whole rail hang past the first and last die and use up none of it.

// The least ram that these folds need side by side, each in its own setup,
// from the first die to the last: their spans, less the furthest the metal
// can reach past the dies at the two ends.
function leastRamFor(folds, maxGap) {
  const halves = folds.map(fold => (fold.thickness || 0) / 2).sort((a, b) => a - b);
  const reach = 2 * maxGap - halves[0] - (halves.length > 1 ? halves[1] : halves[0]);
  return folds.reduce((sum, fold) => sum + fold.length - (fold.thickness || 0), 0) - reach;
}

// Lists every way of nesting the folds that is not hopeless, with a quick
// lower limit on its dies, best first. Going from longest to shortest, each
// fold sits inside a longer fold or on the ram. Folds in different groups
// (typed above and below a ***) never nest in each other.
//
// n folds can nest in up to n factorial ways. Up to 362,880 ways (9 folds, or
// more when *** splits them into groups) are all listed. Above that, first
// the plain chains (each fold inside the next longer one, or on the ram), then
// as many others as LISTING_TIME allows.
//
// setup.maxLevels, when given, is the most folds that may be stacked inside
// each other (1 = nothing nested). The simpler layouts use it (see setups.js).
// Returns one or two lists of { parentOf, setups, lowest }: every nesting, or
// the plain chains and then the others. A list that ran out of time is marked
// "incomplete".
const LISTING_TIME = 2000; // ms
function listNestings(setup, tables) {
  const { foldCount, bedLength, unit, unitSteps, endGap, maxGap, outerGap, TOLERANCE } = setup;
  // Rounded the generous way here, so that no nesting is ruled out by rounding.
  const minGapUnits = Math.floor(endGap / unit + 1e-6);
  const maxGapUnits = Math.ceil(maxGap / unit - 1e-6);
  const outerGapUnits = Math.ceil(outerGap / unit - 1e-6);
  // Spans on the ram may add up to this much: see leastRamFor().
  const mostOnBed = bedLength + 2 * maxGap - Math.min(...setup.folds.map(fold => fold.thickness));
  const folds = setup.folds.map(({ span, keep }) => {
    const insideHigh = Math.ceil(Math.min(bedLength, span - 2 * keep) / unit - 1e-6);
    const outsideLow = Math.floor((span + 2 * keep) / unit + 1e-6);
    return { span, insideHigh, outsideLow, insideLow: Math.max(0, outsideLow - 2 * outerGapUnits), outsideHigh: insideHigh + 2 * maxGapUnits };
  });
  const { leastInRange, MOST_GROUPS, IMPOSSIBLE } = tables;
  const parentOf = new Array(foldCount).fill(-1);
  const childCount = new Array(foldCount).fill(0);
  const childrenInsideLow = new Array(foldCount).fill(0);
  const childrenOutsideLow = new Array(foldCount).fill(0);
  const childrenOutsideHigh = new Array(foldCount).fill(0);
  const levelOf = new Array(foldCount).fill(1);
  const maxLevels = setup.maxLevels || Infinity;
  const groupOf = setup.folds.map(fold => fold.group || 0);
  let lengthOnBed = 0;
  let setups = 0;

  function lowestFor(f) {
    const k = childCount[f];
    const low = folds[f].insideLow - childrenOutsideHigh[f];
    const high = folds[f].insideHigh - childrenOutsideLow[f];
    let best = IMPOSSIBLE;
    for (let groups = k ? 0 : 1; groups <= Math.min(k + 1, MOST_GROUPS); groups++) {
      const shared = k + 1 - groups;   // each makes the smaller folds take up one gap less
      const from = low + shared * maxGapUnits;
      const to = high + shared * outerGapUnits;
      if (to < 0) continue;
      const count = groups === 0 ? (from <= 0 ? 0 : IMPOSSIBLE) : Math.max(groups, leastInRange(from * unitSteps, to * unitSteps));
      if (count < best) best = count;
    }
    return best;
  }

  // Kept by lower limit and number of setups. There can be hundreds of
  // thousands, and only the best are ever looked at, so each list has a limit.
  const MOST_ALIKE = 20000;
  let kept = new Map();
  function keep(lowest) {
    if (lowest >= IMPOSSIBLE) return;
    const key = lowest * 256 + setups;
    if (!kept.has(key)) kept.set(key, []);
    const alike = kept.get(key);
    if (alike.length < MOST_ALIKE) alike.push({ parentOf: Int8Array.from(parentOf), setups, lowest });
  }

  // lows[i] = lowestFor(i) with the smaller folds placed in it so far, and
  // "total" is their sum. Only the fold that gets a new one inside it changes.
  const emptyLows = folds.map((_, f) => lowestFor(f));
  const lows = new Array(foldCount).fill(0);
  let chainsOnly = false;
  let deadline = Infinity;
  let calls = 0;
  let outOfTime = false;
  function placeFold(f, total) {
    if (f === foldCount) { keep(total); return; }
    if ((++calls & 1023) === 0 && Date.now() > deadline) outOfTime = true;
    if (outOfTime) return;
    lows[f] = emptyLows[f];
    const fold = folds[f];
    let sameGroup = 0;
    for (let parent = f - 1; parent >= 0; parent--) {
      if (groupOf[parent] !== groupOf[f]) continue;
      if (chainsOnly && ++sameGroup > 1) break;
      if (levelOf[parent] >= maxLevels) continue;
      const insideNeeded = childrenInsideLow[parent] + fold.insideLow + childCount[parent] * minGapUnits;
      if (insideNeeded > folds[parent].insideHigh) continue; // no room left in it
      parentOf[f] = parent;
      levelOf[f] = levelOf[parent] + 1;
      childCount[parent]++;
      childrenInsideLow[parent] += fold.insideLow;
      childrenOutsideLow[parent] += fold.outsideLow;
      childrenOutsideHigh[parent] += fold.outsideHigh;
      const before = lows[parent];
      lows[parent] = lowestFor(parent);
      placeFold(f + 1, total - before + lows[parent] + emptyLows[f]);
      lows[parent] = before;
      lows[f] = emptyLows[f];
      childCount[parent]--;
      childrenInsideLow[parent] -= fold.insideLow;
      childrenOutsideLow[parent] -= fold.outsideLow;
      childrenOutsideHigh[parent] -= fold.outsideHigh;
    }
    if (lengthOnBed + fold.span <= mostOnBed + TOLERANCE) {
      parentOf[f] = -1;
      levelOf[f] = 1;
      lengthOnBed += fold.span;
      setups++;
      placeFold(f + 1, total + emptyLows[f]);
      setups--;
      lengthOnBed -= fold.span;
    }
  }
  const ways = groupOf.reduce((product, group, f) => product * groupOf.slice(0, f + 1).filter(other => other === group).length, 1);
  const listThem = () => {
    kept = new Map();
    placeFold(0, 0);
    return [...kept.keys()].sort((a, b) => a - b).flatMap(key => kept.get(key));
  };
  if (ways <= 362880) return [listThem()];   // 9 factorial
  chainsOnly = true;
  const chains = listThem();
  chainsOnly = false;
  deadline = Date.now() + (setup.listingTime || LISTING_TIME);
  const others = listThem();
  others.incomplete = outOfTime;
  return [chains, others];
}

// The fewest dies for one nesting, with unlimited stock, working from the
// shortest folds up. For every fold it finds the fewest dies in it and
// everything inside it, for each inside and each outside length it could
// have. A very small amount is added per inch off centre, so of two plans
// with the same dies the better centred one wins.
// Returns null, or { dieCount, groupsOf, sharesOf, sizesOf }: for each fold its
// number of groups, the shared gaps charged to it (0 to 2) and its own dies.
function fewestDiesForNesting(setup, tables, nesting) {
  const { folds, foldCount, unit, unitSteps, gridSize, maxGapUnits } = setup;
  const { fewest, diesFor, MOST_GROUPS, IMPOSSIBLE } = tables;
  const OFF_CENTRE_COST = 1e-4;
  const childrenOf = folds.map(() => []);
  nesting.parentOf.forEach((parent, f) => { if (parent >= 0) childrenOf[parent].push(f); });
  const plans = new Array(foldCount);
  if (folds.some(fold => fold.insideHigh < fold.insideLow)) return null; // too tight for the grid
  let bedCost = 0;
  const bedChoice = [];

  for (let f = foldCount - 1; f >= 0; f--) {
    const fold = folds[f];
    const children = childrenOf[f];
    const k = children.length;

    // sums[s][x] = fewest dies in the smaller folds when they are charged
    // with s shared gaps and take up lengths that add up to sumLow - s * maxGapUnits + x.
    // picks remembers the choice for each fold: its shares and its length.
    let sums = [[0]];
    let sumLow = 0;                       // with no shares; each share takes off maxGapUnits
    const picks = [];
    for (const child of children) {
      const takesUp = [plans[child].outside, plans[child].oneSided, plans[child].inside];
      const width = plans[child].inside.length;
      const next = [];
      const pick = [];
      for (let s = 0; s <= Math.min(k + 1, sums.length + 1); s++) {
        next.push(new Float64Array(sums[0].length + width - 1).fill(IMPOSSIBLE));
        pick.push(new Int32Array(next[s].length));
      }
      sums.forEach((before, s) => takesUp.forEach((costs, share) => {
        if (s + share >= next.length) return;
        const target = next[s + share];
        const chosen = pick[s + share];
        for (let a = 0; a < before.length; a++) {
          if (before[a] >= IMPOSSIBLE) continue;
          for (let b = 0; b < width; b++) {
            const cost = before[a] + costs[b];
            if (cost < target[a + b]) { target[a + b] = cost; chosen[a + b] = b * 3 + share; }
          }
        }
      }));
      sums = next;
      sumLow += folds[child].insideLow + 2 * maxGapUnits;
      picks.push(pick);
    }

    // The inside of this fold: its own groups, plus the smaller folds.
    const inside = new Array(fold.insideHigh - fold.insideLow + 1).fill(IMPOSSIBLE);
    const choice = new Array(inside.length).fill(null);
    for (let shares = 0; shares < sums.length; shares++) {
      const groups = k + 1 - shares;
      if (groups > MOST_GROUPS || (k === 0 && shares)) continue;
      const low = sumLow - shares * maxGapUnits;
      const costs = sums[shares];
      for (let i = Math.max(0, -fold.insideLow); i < inside.length; i++) {
        for (let x = 0; x < costs.length; x++) {
          if (costs[x] >= inside[i]) continue;
          const room = (fold.insideLow + i - low - x) * unitSteps;
          if (room < 0 || room >= gridSize) continue;
          const own = groups === 0 ? (room === 0 ? 0 : IMPOSSIBLE) : fewest[groups][room];
          if (own + costs[x] < inside[i]) {
            inside[i] = own + costs[x];
            choice[i] = { groups, shares, room, x };
          }
        }
      }
    }

    // One-sided: the inside plus one end gap, when the other is shared.
    const oneSided = new Array(inside.length).fill(IMPOSSIBLE);
    const insideForOne = new Array(inside.length).fill(-1);
    for (let o = 0; o < oneSided.length; o++) {
      for (let i = 0; i < inside.length; i++) {
        const gap = o + maxGapUnits - i;     // it starts at insideLow + maxGapUnits
        if (fold.insideLow + maxGapUnits + o < fold.oneSidedLow) continue;
        if (gap >= fold.minGapUnits && gap <= maxGapUnits && inside[i] < oneSided[o]) { oneSided[o] = inside[i]; insideForOne[o] = i; }
      }
    }

    // The outside: the inside plus two end gaps. It starts at insideLow + 2 * maxGapUnits.
    const outside = new Array(inside.length).fill(IMPOSSIBLE);
    const insideFor = new Array(outside.length).fill(-1);
    for (let o = 0; o < outside.length; o++) {
      const outsideLength = fold.insideLow + 2 * maxGapUnits + o;
      if (outsideLength < fold.outsideLow) continue;
      for (let i = 0; i < inside.length; i++) {
        if (inside[i] >= IMPOSSIBLE) continue;
        const insideLength = fold.insideLow + i;
        const gaps = outsideLength - insideLength;
        if (gaps < 2 * fold.minGapUnits || gaps > 2 * maxGapUnits) continue;
        const cost = inside[i] + OFF_CENTRE_COST * Math.abs((outsideLength + insideLength) * unit - 2 * fold.span);
        if (cost < outside[o]) { outside[o] = cost; insideFor[o] = i; }
      }
    }
    plans[f] = { inside, choice, outside, insideFor, oneSided, insideForOne, picks };

    if (nesting.parentOf[f] < 0) {
      let best = IMPOSSIBLE;
      let bestInside = -1;
      for (let i = 0; i < inside.length; i++) {
        // Counted as centred when its end gaps could be centred ones inside a setup.
        const gap = fold.span - (fold.insideLow + i) * unit;
        const off = Math.max(0, fold.minGapUnits * unit - gap, gap - maxGapUnits * unit);
        const cost = inside[i] + OFF_CENTRE_COST * off;
        if (cost < best) { best = cost; bestInside = i; }
      }
      if (bestInside < 0) return null;
      bedCost += best;
      bedChoice.push([f, bestInside]);
    }
  }

  // Read back the choices, from the longest folds down.
  const groupsOf = new Array(foldCount).fill(0);
  const sharesOf = new Array(foldCount).fill(0);
  const sizesOf = folds.map(() => []);
  function readBack(f, i) {
    const { choice, picks } = plans[f];
    const { groups, shares, room, x } = choice[i];
    groupsOf[f] = groups;
    if (groups > 0) sizesOf[f] = diesFor(groups, room);
    let left = x;
    let sharesLeft = shares;
    for (let c = childrenOf[f].length - 1; c >= 0; c--) {
      const child = childrenOf[f][c];
      const picked = picks[c][sharesLeft][left];
      const share = picked % 3;
      const length = (picked - share) / 3;
      left -= length;
      sharesLeft -= share;
      sharesOf[child] = share;
      readBack(child, share === 2 ? length : share === 1 ? plans[child].insideForOne[length] : plans[child].insideFor[length]);
    }
  }
  bedChoice.forEach(([f, i]) => readBack(f, i));
  return { dieCount: Math.floor(bedCost + 1e-9), groupsOf, sharesOf, sizesOf };
}

// Lets Node.js load this file for testing.
if (typeof module !== 'undefined') module.exports = { leastRamFor, listNestings, fewestDiesForNesting };
