// =====================================================================
// Solver part 7 of 8: turning the plan into exact positions
// =====================================================================

// In Node.js (for testing) the other solver files are loaded here; in the
// browser they are already loaded by the <script> tags in index.html.
if (typeof module !== 'undefined') {
  var { solveLinearProgram } = require('./linear-program.js');
  var { roundSizesNear, SMALLEST_ANY_SIZE, PREFERRED_ANY_SIZE } = require('./any-size.js');
}

// "plan" is { parentOf, groupsOf, sharesOf, sizesOf }: how the folds nest, the
// dies each fold has of its own and in how many groups, and how many shared
// gaps each fold is charged with (see nesting.js). This finds the exact
// position of every die and fold, with the metal centrelines as close to the
// centres of their gaps as these dies allow (adding up how far off centre
// every end is, so as few ends as possible are moved), then with the end
// gaps as narrow as possible. Each setup is turned so that the gap used by the
// most breaks is on its left.
// With setup.singleNest every fold shares the gap at the left end instead.
// Returns null when the plan does not work, otherwise
//   { placedDies, placedFolds, parentOfFold, offCentre }.
//
// With setup.anySize every group is one die, and its size is worked out here
// too (sizesOf is not used). It is rounded when setup.roundSizes is true.
// offCentre then also counts how much dies are shorter than the preferred size.
function placeDiesAndFolds(setup, plan) {
  const { folds, endGap, maxGap, outerGap, bedLength, anySize, singleNest } = setup;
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
      const ownSizes = anySize ? own.map(() => SMALLEST_ANY_SIZE) : sizesOf[f];   // any size: the least it can be
      ownSizes.slice().sort((a, b) => b - a).forEach((size, d) => {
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
  // "reach" is only given when the ram is tight. It asks the row's longest fold
  // to hang further past its outer dies, on the sides given, so that the dies
  // take up less ram: { left, right, least } for at least that much in all, or
  // { left, right } for as much as possible.
  // With anySize, "fixedSizes[g]" is the size of the die in group g once it is
  // settled; until then it is whatever suits the gaps best.
  function solveRow({ groups, ends }, reach, fixedSizes = []) {
    const gapCount = groups.length + 1;
    const narrowest = new Array(gapCount).fill(endGap);
    for (const { fold, left, right } of ends) {
      for (const gap of [left, right]) narrowest[gap] = Math.max(narrowest[gap], 2 * folds[fold].keep);
    }
    const widest = narrowest.map((_, gap) => (gap === 0 || gap === gapCount - 1 ? outerGap : maxGap));
    if (narrowest.some((width, gap) => width > widest[gap] + 1e-9)) return null;
    // Variables: how much each gap is wider than its narrowest, how much
    // each group stretches (with anySize, how much longer its die is than the
    // smallest), for each fold end how far it is from the closest it may be to
    // the die on its left, and how far off centre, and with anySize how much
    // shorter than the preferred size each die is.
    const wider = gap => gap;
    const stretch = group => gapCount + group;
    const firstEnd = gapCount + groups.length;
    const tooShort = group => firstEnd + 4 * ends.length + group;
    const variableCount = firstEnd + 4 * ends.length + (anySize ? groups.length : 0);
    const cost = new Array(variableCount).fill(0);
    const rules = [];
    for (let gap = 0; gap < gapCount; gap++) {
      cost[wider(gap)] = 0.01;
      rules.push({ terms: [[wider(gap), 1]], kind: '<=', value: Math.max(0, widest[gap] - narrowest[gap]) });
    }
    const totals = groups.map(sizes => sizes.reduce((sum, size) => sum + size, 0));
    groups.forEach((sizes, g) => {
      if (!anySize) { rules.push({ terms: [[stretch(g), 1]], kind: '<=', value: (sizes.length - 1) * maxGap }); return; }
      if (fixedSizes[g]) rules.push({ terms: [[stretch(g), 1]], kind: '=', value: fixedSizes[g] - totals[g] });
      rules.push({ terms: [[stretch(g), -1], [tooShort(g), -1]], kind: '<=', value: totals[g] - PREFERRED_ANY_SIZE });
      cost[tooShort(g)] = 1;
    });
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
    if (reach) {
      const root = ends.length - 1;       // the longest fold is laid out last
      const { keep } = folds[ends[root].fold];
      const terms = [];                   // minus how far it reaches, without the fixed part
      let fixed = 0;
      if (reach.left) { terms.push([wider(0), -1], [firstEnd + 4 * root, 1]); fixed += narrowest[0] - keep; }
      if (reach.right) { terms.push([firstEnd + 4 * root + 2, -1]); fixed += keep; }
      if (reach.least !== undefined) rules.push({ terms, kind: '<=', value: fixed - reach.least });
      else terms.forEach(([variable, factor]) => { cost[variable] += 100 * factor; });
    }
    const x = solveLinearProgram(variableCount, cost, rules);
    if (!x) return null;

    const dies = [];
    const gapStart = [0];
    groups.forEach((sizes, g) => {
      let position = gapStart[g] + narrowest[g] + x[wider(g)];
      const between = sizes.length > 1 ? x[stretch(g)] / (sizes.length - 1) : 0;
      const placedSizes = anySize ? [fixedSizes[g] || sizes[0] + x[stretch(g)]] : sizes;
      placedSizes.forEach((size, d) => {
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
    if (anySize) groups.forEach((sizes, g) => { offCentre += x[tooShort(g)]; });
    const longest = placed[placed.length - 1];
    return {
      root: longest.foldIndex, dies, folds: placed, offCentre,
      left: Math.min(...placed.map(fold => fold.start)),
      right: Math.max(...placed.map(fold => fold.end)),
      reachLeft: dies[0].start - longest.start,   // how far the longest fold hangs past the dies
      reachRight: longest.end - dies[dies.length - 1].end,
    };
  }

  // The same, with each die in turn (any size) set to a round size near its
  // exact one. The gaps, and the dies not settled yet, take up the difference.
  function solveRowRounded(row, reach) {
    let solved = solveRow(row, reach);
    if (!solved || !setup.roundSizes) return solved;
    const fixedSizes = [];
    row.groups.forEach((sizes, g) => {
      for (const size of roundSizesNear(solved.dies[g].size)) {
        fixedSizes[g] = size;
        const rounded = solveRow(row, reach, fixedSizes);
        if (rounded) { solved = rounded; return; }
      }
      fixedSizes[g] = undefined;   // no round size works here: keep it exact
    });
    return solved;
  }

  // Tries the possible arrangements (up to 16), and keeps the best centred, or
  // with a "reach" that has no "least", the one that reaches furthest.
  function bestRow(root, reach) {
    let arrangements = [singleNest ? childrenOf.map(children => children.length) : {}];
    if (!singleNest) (function addChoices(f) {
      const choices = childrenOf[f].filter(child => sharesOf[child] === 1).length;
      if (choices) {
        arrangements = arrangements.flatMap(chosen =>
          Array.from({ length: choices + 1 }, (_, onLeft) => ({ ...chosen, [f]: onLeft }))).slice(0, 16);
      }
      childrenOf[f].forEach(addChoices);
    })(root);
    const furthest = reach && reach.least === undefined;
    const reachOf = row => (furthest ? (reach.left ? row.reachLeft : 0) + (reach.right ? row.reachRight : 0) : 0);
    let best = null;
    for (const onLeftOf of arrangements) {
      const row = solveRowRounded(buildRow(root, onLeftOf), reach);
      const further = row && best ? reachOf(row) - reachOf(best) : 0;
      if (row && (!best || further > 1e-7 || (further > -1e-7 && row.offCentre < best.offCentre - 1e-7))) best = row;
      if (best && !furthest && best.offCentre < 1e-7) break;
    }
    return best;
  }

  // --- The rows side by side on the ram -----------------------------------
  // How close together rows can go, in this order: "closest" is the least room
  // between the metal of each and the next, and "rail" is then the length from
  // the first die to the last. When two setups are close, the dies on either
  // side must also clear the other setup's metal.
  const firstDieOf = row => row.dies[0].start;
  const lastDieOf = row => row.dies[row.dies.length - 1].end;
  function packRows(rows) {
    const closest = rows.slice(1).map((row, r) => {
      const before = rows[r];
      const lastDie = lastDieOf(before);
      const firstDie = firstDieOf(row);
      let least = Math.max(0, endGap - (firstDie - row.left) - (before.right - lastDie));
      for (const fold of before.folds) least = Math.max(least, folds[fold.foldIndex].keep - (firstDie - row.left) - (before.right - fold.end));
      for (const fold of row.folds) least = Math.max(least, folds[fold.foldIndex].keep - (fold.start - row.left) - (before.right - lastDie));
      return least;
    });
    const last = rows[rows.length - 1];
    const rail = rows.reduce((sum, row) => sum + row.right - row.left, 0) + closest.reduce((sum, least) => sum + least, 0)
      - (firstDieOf(rows[0]) - rows[0].left) - (last.right - lastDieOf(last));
    return { rows, closest, rail };
  }
  const fits = packed => packed.rail <= bedLength + 1e-7;

  // The dies come out longer than the ram: lets the metal reach further past
  // the first and last die, which shortens the rail. Returns null if that is
  // not enough.
  function packTightly(packed) {
    const { rows } = packed;
    const tooMuch = packed.rail - bedLength;
    if (tooMuch > 2 * maxGap) return null;
    if (rows.length === 1) {
      const [row] = rows;
      const shorter = bestRow(row.root, { left: true, right: true, least: row.reachLeft + row.reachRight + tooMuch });
      const result = shorter && packRows([shorter]);
      return result && fits(result) ? result : null;
    }
    // Only the first and last rows can help, so find the two that help most,
    // keeping the setups of each group together.
    const furthest = rows.map(row => ({ left: bestRow(row.root, { left: true }), right: bestRow(row.root, { right: true }) }));
    if (furthest.some(({ left, right }) => !left || !right)) return null;
    const groupOf = r => folds[rows[r].root].group || 0;
    const inOrder = rows.map((_, r) => r);
    let best = null;
    for (const first of inOrder) for (const last of inOrder.slice().reverse()) {
      if (first === last) continue;
      const rank = r => (groupOf(r) === groupOf(first) ? 0 : groupOf(r) === groupOf(last) ? 2 : 1);
      const middle = inOrder.filter(r => r !== first && r !== last).sort((a, b) => rank(a) - rank(b) || a - b);
      const order = [first, ...middle, last];
      const groupChanges = order.filter((r, place) => place > 0 && groupOf(r) !== groupOf(order[place - 1])).length;
      if (groupChanges !== new Set(order.map(groupOf)).size - 1) continue;
      const result = packRows(order.map(r => (r === first ? furthest[r].left : r === last ? furthest[r].right : rows[r])));
      if (!best || result.rail < best.rail - 1e-7) best = { ...result, order };
    }
    if (!best || !fits(best)) return null;

    // No further than needed, if that works out, so the metal stays closer to centre.
    const { order } = best;
    const plain = packRows(order.map(r => rows[r]));
    if (fits(plain)) return plain;
    const share = Math.min(1, (plain.rail - bedLength) / (plain.rail - best.rail));
    const first = rows[order[0]];
    const last = rows[order[order.length - 1]];
    const between = (from, to) => from + (to - from) * share;
    const firstRow = bestRow(first.root, { left: true, least: between(first.reachLeft, best.rows[0].reachLeft) - 1e-9 });
    const lastRow = bestRow(last.root, { right: true, least: between(last.reachRight, best.rows[best.rows.length - 1].reachRight) - 1e-9 });
    if (firstRow && lastRow) {
      const gentler = packRows(best.rows.map((row, place) => (place === 0 ? firstRow : place === best.rows.length - 1 ? lastRow : row)));
      if (fits(gentler)) return gentler;
    }
    return best;
  }

  // --- The busiest gap on the left ----------------------------------------
  // True when the gap that the most break ends sit in is nearer the right end
  // of a row than the left. When gaps tie, the ones nearest each end count.
  function isBusiestOnRight(row) {
    const gaps = new Map();   // number of dies to its left -> its breaks and middle
    for (const { foldIndex, start, end } of row.folds) {
      for (const position of [start, end]) {
        const place = row.dies.filter(die => die.end <= position).length;
        if (!gaps.has(place)) {
          const from = place > 0 ? row.dies[place - 1].end : row.left;
          const to = place < row.dies.length ? row.dies[place].start : row.right;
          gaps.set(place, { breaks: 0, middle: (from + to) / 2 });
        }
        gaps.get(place).breaks += folds[foldIndex].count;
      }
    }
    const most = Math.max(...[...gaps.values()].map(gap => gap.breaks));
    const middles = [...gaps.values()].filter(gap => gap.breaks === most).map(gap => gap.middle);
    return row.right - Math.max(...middles) < Math.min(...middles) - row.left - 1e-6;
  }

  // The same row the other way round. Every rule is the same in both directions.
  const mirrored = row => ({
    ...row,
    dies: row.dies.map(({ size, start, end }) => ({ size, start: -end, end: -start })).reverse(),
    folds: row.folds.map(({ foldIndex, start, end }) => ({ foldIndex, start: -end, end: -start })),
    left: -row.right,
    right: -row.left,
    reachLeft: row.reachRight,
    reachRight: row.reachLeft,
  });

  // Mirrors each row that has its busiest gap on the right. That can make a
  // tight rail of several rows longer, because different ends then hang past it
  // or meet. If it no longer fits, as many are mirrored as do fit, also trying
  // the rows in the opposite order when no *** groups set the order.
  function busiestOnLeft(packed) {
    const onRight = rows => rows.filter(isBusiestOnRight).length;
    if (!onRight(packed.rows)) return packed;
    const all = packRows(packed.rows.map(row => (isBusiestOnRight(row) ? mirrored(row) : row)));
    if (fits(all)) return all;
    const starts = [packed];
    if (new Set(packed.rows.map(row => folds[row.root].group || 0)).size === 1) {
      starts.push(packRows(packed.rows.map(mirrored).reverse()));   // the whole rail turned round
    }
    let best = packed;
    for (let current of starts) {
      for (let r = 0; r < current.rows.length; r++) {
        if (!isBusiestOnRight(current.rows[r])) continue;
        const turned = packRows(current.rows.map((row, other) => (other === r ? mirrored(row) : row)));
        if (fits(turned)) current = turned;
      }
      if (onRight(current.rows) < onRight(best.rows)) best = current;
    }
    return best;
  }

  // Longest first, with the setups of each group (see ***) kept together.
  const onRam = folds.map((_, f) => f).filter(f => parentOf[f] < 0)
    .sort((a, b) => (folds[a].group || 0) - (folds[b].group || 0) || a - b);
  const plainRows = [];
  for (const f of onRam) {
    const row = bestRow(f);
    if (!row) return null;
    plainRows.push(row);
  }
  let packed = packRows(plainRows);
  if (!fits(packed)) packed = packTightly(packed);
  if (!packed) return null;
  if (!singleNest) packed = busiestOnLeft(packed);

  // Separate setups are spaced up to 2" apart, and the first die starts at 0".
  const { rows, closest, rail } = packed;
  const extra = rows.length > 1 ? Math.min(2, Math.max(0, bedLength - rail) / rows.length) : 0;
  const placedDies = [];
  const placedFolds = [];
  let position = rows[0].left - firstDieOf(rows[0]);
  rows.forEach((row, r) => {
    const shift = r ? position - row.left : -firstDieOf(row);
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
