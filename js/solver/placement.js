// =====================================================================
// Solver part 7 of 8: turning the plan into exact positions
// =====================================================================

// In Node.js (for testing) the other solver files are loaded here; in the
// browser they are already loaded by the <script> tags in index.html.
if (typeof module !== 'undefined') var { solveLinearProgram } = require('./linear-program.js');

// "plan" is { parentOf, groupsOf, sharesOf, sizesOf }: how the folds nest, the
// dies each fold has of its own and in how many groups, and how many shared
// gaps each fold is charged with (see nesting.js). This finds the exact
// position of every die and fold, with the metal centrelines as close to the
// centres of their gaps as these dies allow (adding up how far off centre
// every end is, so as few ends as possible are moved), then with the end
// gaps as narrow as possible.
// Returns null when the plan does not work, otherwise
//   { placedDies, placedFolds, parentOfFold, offCentre }.
function placeDiesAndFolds(setup, plan) {
  const { folds, endGap, maxGap, outerGap, bedLength } = setup;
  const { parentOf, groupsOf, sharesOf, sizesOf } = plan;
  const childrenOf = folds.map(() => []);
  parentOf.forEach((parent, f) => { if (parent >= 0) childrenOf[parent].push(f); });

  // --- The row of gaps and die groups for one fold on the ram -----------
  // Gap 0 is at the fold's left end, the last gap at its right end, and
  // group g sits between gaps g and g + 1.
  //
  // The smaller folds inside a fold are put in an order where every shared gap
  // is next to the fold charged with it. Smaller fold c has place c on its
  // left and c + 1 on its right. First come "onLeft" folds charged with one
  // gap, on their left; then those charged with two, with uncharged ones
  // between them; then the rest, charged with the gap on their right.
  function arrange(f, onLeft) {
    const withShares = count => childrenOf[f].filter(child => sharesOf[child] === count);
    const [none, one, two] = [withShares(0), withShares(1), withShares(2)];
    const order = one.slice(0, onLeft);
    const empty = order.map((child, c) => c);
    two.forEach((child, t) => {
      if (t > 0 && none.length) order.push(none.shift());
      empty.push(order.length, order.length + 1);
      order.push(child);
    });
    order.push(...none);
    one.slice(onLeft).forEach(child => { order.push(child); empty.push(order.length); });
    return { order, empty };
  }

  // "onLeftOf[f]" is the number to use for "onLeft" above.
  function buildRow(root, onLeftOf) {
    const groups = [];                  // [sizes]
    const ends = [];                    // { fold, left: gap number, right: gap number }
    function layOut(f, left) {          // returns the gap number of its right end
      const { order: children, empty } = arrange(f, onLeftOf[f] || 0);
      const groupCount = groupsOf[f];
      const own = Array.from({ length: groupCount }, () => ({ sizes: [], total: 0 }));
      sizesOf[f].slice().sort((a, b) => b - a).forEach((size, d) => {
        // Largest first: one die to every group, then to the shortest group.
        const group = d < groupCount ? own[d] : own.reduce((least, g) => (g.total < least.total ? g : least));
        group.sizes.push(size);
        group.total += size;
      });
      let next = 0;
      let gap = left;
      for (let place = 0; place <= children.length; place++) {
        if (!empty.includes(place)) { groups.push(own[next++].sizes); gap++; }
        if (place < children.length) gap = layOut(children[place], gap);
      }
      ends.push({ fold: f, left, right: gap });
      return gap;
    }
    layOut(root, 0);
    return { groups, ends };
  }

  // --- Exact positions for that row --------------------------------------
  function solveRow({ groups, ends }) {
    const gapCount = groups.length + 1;
    const narrowest = new Array(gapCount).fill(endGap);
    for (const { fold, left, right } of ends) {
      for (const gap of [left, right]) narrowest[gap] = Math.max(narrowest[gap], 2 * folds[fold].keep);
    }
    const widest = narrowest.map((_, gap) => (gap === 0 || gap === gapCount - 1 ? outerGap : maxGap));
    if (narrowest.some((width, gap) => width > widest[gap] + 1e-9)) return null;
    // Variables: how much each gap is wider than its narrowest, how much
    // each group stretches, and for each fold end how far it is from the
    // closest it may be to the die on its left, and how far off centre.
    const wider = gap => gap;
    const stretch = group => gapCount + group;
    const firstEnd = gapCount + groups.length;
    const variableCount = firstEnd + 4 * ends.length;
    const cost = new Array(variableCount).fill(0);
    const rules = [];
    for (let gap = 0; gap < gapCount; gap++) {
      cost[wider(gap)] = 0.01;
      rules.push({ terms: [[wider(gap), 1]], kind: '<=', value: Math.max(0, widest[gap] - narrowest[gap]) });
    }
    const totals = groups.map(sizes => sizes.reduce((sum, size) => sum + size, 0));
    groups.forEach((sizes, g) => rules.push({ terms: [[stretch(g), 1]], kind: '<=', value: (sizes.length - 1) * maxGap }));
    ends.forEach(({ fold, left, right }, e) => {
      const { keep, span } = folds[fold];
      [left, right].forEach((gap, side) => {
        const from = firstEnd + 4 * e + 2 * side;
        const off = from + 1;
        cost[off] = 1;
        rules.push({ terms: [[from, 1], [wider(gap), -1]], kind: '<=', value: Math.max(0, narrowest[gap] - 2 * keep) });
        // off >= | keep + from - width / 2 |
        const middle = narrowest[gap] / 2 - keep;
        rules.push({ terms: [[from, 1], [wider(gap), -0.5], [off, -1]], kind: '<=', value: middle });
        rules.push({ terms: [[from, -1], [wider(gap), 0.5], [off, -1]], kind: '<=', value: -middle });
      });
      // Left end to right end is exactly the fold's span.
      const terms = [[firstEnd + 4 * e, -1], [firstEnd + 4 * e + 2, 1]];
      let fixed = 0;
      for (let g = left; g < right; g++) {
        terms.push([wider(g), 1], [stretch(g), 1]);
        fixed += narrowest[g] + totals[g];
      }
      rules.push({ terms, kind: '=', value: span - fixed });
    });
    const x = solveLinearProgram(variableCount, cost, rules);
    if (!x) return null;

    const dies = [];
    const gapStart = [0];
    groups.forEach((sizes, g) => {
      let position = gapStart[g] + narrowest[g] + x[wider(g)];
      const between = sizes.length > 1 ? x[stretch(g)] / (sizes.length - 1) : 0;
      sizes.forEach((size, d) => {
        dies.push({ size, start: position, end: position + size });
        position += size + (d < sizes.length - 1 ? between : 0);
      });
      gapStart.push(position);
    });
    let offCentre = 0;
    const placed = ends.map(({ fold, left }, e) => {
      const start = gapStart[left] + folds[fold].keep + x[firstEnd + 4 * e];
      offCentre += x[firstEnd + 4 * e + 1] + x[firstEnd + 4 * e + 3];
      return { foldIndex: fold, start, end: start + folds[fold].span };
    });
    return { dies, folds: placed, offCentre };
  }

  // Tries the possible arrangements (up to 16), and keeps the best centred.
  function bestRow(root) {
    let arrangements = [{}];
    (function addChoices(f) {
      const choices = childrenOf[f].filter(child => sharesOf[child] === 1).length;
      if (choices) {
        arrangements = arrangements.flatMap(chosen =>
          Array.from({ length: choices + 1 }, (_, onLeft) => ({ ...chosen, [f]: onLeft }))).slice(0, 16);
      }
      childrenOf[f].forEach(addChoices);
    })(root);
    let best = null;
    for (const onLeftOf of arrangements) {
      const row = solveRow(buildRow(root, onLeftOf));
      if (row && (!best || row.offCentre < best.offCentre - 1e-7)) best = row;
      if (best && best.offCentre < 1e-7) break;
    }
    return best;
  }

  const rows = [];
  // Longest first, with the setups of each group (see ***) kept together.
  const onRam = folds.map((_, f) => f).filter(f => parentOf[f] < 0)
    .sort((a, b) => (folds[a].group || 0) - (folds[b].group || 0) || a - b);
  for (const f of onRam) {
    const row = bestRow(f);
    if (!row) return null;
    const left = Math.min(...row.folds.map(fold => fold.start));
    const right = Math.max(...row.folds.map(fold => fold.end));
    rows.push({ ...row, left, right });
  }

  // Folds on the ram by themselves are spaced up to 2" apart, and the setup
  // starts at the left end of the ram (0"). When two setups are close, the
  // dies on either side must also clear the other setup's metal.
  const free = bedLength - rows.reduce((sum, row) => sum + row.right - row.left, 0);
  if (free < -1e-7) return null;
  const closest = rows.slice(1).map((row, r) => {
    const before = rows[r];
    const lastDie = before.dies[before.dies.length - 1].end;
    const firstDie = row.dies[0].start;
    let least = Math.max(0, endGap - (firstDie - row.left) - (before.right - lastDie));
    for (const fold of before.folds) least = Math.max(least, folds[fold.foldIndex].keep - (firstDie - row.left) - (before.right - fold.end));
    for (const fold of row.folds) least = Math.max(least, folds[fold.foldIndex].keep - (fold.start - row.left) - (before.right - lastDie));
    return least;
  });
  const spare = free - closest.reduce((sum, least) => sum + least, 0);
  if (spare < -1e-7) return null;
  const extra = rows.length > 1 ? Math.min(2, Math.max(0, spare) / rows.length) : 0;
  const placedDies = [];
  const placedFolds = [];
  let position = 0;
  rows.forEach((row, r) => {
    const shift = position - row.left;
    row.dies.forEach(die => placedDies.push({ size: die.size, start: die.start + shift, end: die.end + shift }));
    row.folds.forEach(fold => placedFolds.push({ foldIndex: fold.foldIndex, start: fold.start + shift, end: fold.end + shift }));
    position += row.right - row.left + (r < closest.length ? closest[r] + extra : 0);
  });
  placedDies.sort((a, b) => a.start - b.start);
  placedFolds.sort((a, b) => a.foldIndex - b.foldIndex);
  return { placedDies, placedFolds, parentOfFold: Array.from(parentOf), offCentre: rows.reduce((sum, row) => sum + row.offCentre, 0) };
}

// Lets Node.js load this file for testing.
if (typeof module !== 'undefined') module.exports = { placeDiesAndFolds };
