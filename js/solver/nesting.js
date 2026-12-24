// =====================================================================
// Solver part 4 of 7: choosing how the folds nest (step 7)
// =====================================================================

// "tables" comes from buildDieTables().
// Returns null when no nesting works, otherwise
//   { bestNesting: { dieCount, setups, parentOf, widening },
//     workableNestings: Map of every workable nesting (limited stock only) }
//
// Widening the gaps at fold ends
// ------------------------------
// Each fold end is the centreline of the metal and must sit in the exact
// centre of its gap. Normally that gap is exactly the end gap, but it may
// be opened up (to at most maxGap), as long as it opens by the same amount
// on both sides. Opening the gaps at a smaller fold's two ends by a total
// of w uses up w of the room on both sides of them: the larger fold
// around it loses w, as if the smaller fold were w longer, and the smaller
// fold loses w of its own room, as if it were w shorter. The outside ends
// of a setup have no die beyond them, so there the fold only loses its own
// room. "widening[f]" is that total w for fold f, in grid steps (the gaps
// at its left and right ends open by floor(w/2) and the rest).
// A gap can only be opened where the fold end has a stretch of dies of its
// own on each side, so a fold whose gaps are opened, or that has an opened
// smaller fold inside it, must not have any stretch 0 long ("full" split).
function findBestNesting(setup, tables) {
  const { folds, foldCount, gridStep, gridSize, bedLength, allowSeparate, stockIsLimited, endGapSteps, maxGapSteps, TOLERANCE } = setup;
  const { splitTable, fullSplitTable, roughSplitTable, MAX_STRETCHES, IMPOSSIBLE } = tables;

  // ----- Step 7: try every way of nesting the folds -------------------
  // Going from longest to shortest, each fold either sits inside a longer
  // fold that still has room, or sits on the bed by itself. With up to 9
  // different fold lengths every combination is tried; above that, only
  // the plain chain (each fold inside the next longer one).
  const parentOf = new Array(foldCount).fill(-1);          // -1 = on the bed
  const ownLengthLeft = folds.map(fold => fold.span);       // span not taken by smaller folds
  const childrenOf = folds.map(() => []);
  // A fold's own room on the grid. When it falls between grid points it is
  // rounded down and the fold needs spare room (see die-tables.js).
  const stepsDown = length => Math.floor(length / gridStep + 1e-6);
  const needsSpare = length => Math.abs(length / gridStep - Math.round(length / gridStep)) > 1e-6;
  let bestNesting = null;
  let lengthOnBed = folds[0].span;
  let setupsOnBed = 1;

  // The widening amounts tried for each fold, in grid steps: from 0 up to
  // the most both ends can open (each end by at most (maxGap - endGap)/2),
  // in at most 8 equal steps.
  const mostWidening = 2 * Math.floor(Math.max(0, maxGapSteps - endGapSteps) / 2);
  const wideningStep = Math.max(1, Math.ceil(mostWidening / 8));
  const wideningValues = [];
  for (let widening = 0; widening <= mostWidening; widening += wideningStep) wideningValues.push(widening);

  // Total dies for the current nesting with no gaps widened ("table" =
  // splitTable), or a quick lower limit for any widening (roughSplitTable).
  function diesForCurrentNesting(tableFor) {
    let total = 0;
    for (let foldIndex = 0; foldIndex < foldCount; foldIndex++) {
      const stretchCount = Math.min(childrenOf[foldIndex].length + 1, MAX_STRETCHES);
      const lengthSteps = stepsDown(ownLengthLeft[foldIndex]);
      if (lengthSteps < 0 || lengthSteps >= gridSize) return IMPOSSIBLE;
      const count = tableFor(stretchCount, needsSpare(ownLengthLeft[foldIndex]))[lengthSteps];
      if (count >= IMPOSSIBLE) return IMPOSSIBLE;
      total += count;
    }
    return total;
  }

  // Fewest dies for the current nesting when each fold's end gaps may be
  // widened, worked out from the shortest folds up. For each fold and each
  // widening of its own ends, it keeps the fewest dies for that fold and
  // everything inside it. With "keepChoices", it also returns the widening
  // chosen for every fold.
  function diesWithWidening(keepChoices) {
    const fewestFor = new Array(foldCount);   // [fold][widening index] -> dies
    const picksFor = keepChoices ? new Array(foldCount) : null;
    for (let foldIndex = foldCount - 1; foldIndex >= 0; foldIndex--) {
      const children = childrenOf[foldIndex];
      // combined[s] = fewest dies inside the smaller folds when their
      // widenings add up to s widening steps; picks[s] = the choices.
      let combined = [0];
      let picks = keepChoices ? [[]] : null;
      for (const child of children) {
        const childFewest = fewestFor[child];
        const next = new Array(combined.length + wideningValues.length - 1).fill(IMPOSSIBLE);
        const nextPicks = keepChoices ? new Array(next.length) : null;
        for (let a = 0; a < combined.length; a++) {
          if (combined[a] >= IMPOSSIBLE) continue;
          for (let b = 0; b < wideningValues.length; b++) {
            const count = combined[a] + childFewest[b];
            if (count < next[a + b]) {
              next[a + b] = count;
              if (keepChoices) nextPicks[a + b] = picks[a].concat(b);
            }
          }
        }
        combined = next;
        picks = nextPicks;
      }

      const ownBase = stepsDown(ownLengthLeft[foldIndex]);
      const spare = needsSpare(ownLengthLeft[foldIndex]);
      const stretchCount = children.length + 1;
      const usualTable = splitTable(Math.min(stretchCount, MAX_STRETCHES), spare);
      const fullTable = stretchCount <= MAX_STRETCHES ? fullSplitTable(stretchCount, spare) : null;
      const fewest = new Array(wideningValues.length).fill(IMPOSSIBLE);
      const chosen = keepChoices ? new Array(wideningValues.length) : null;
      for (let own = 0; own < wideningValues.length; own++) {
        for (let inside = 0; inside < combined.length; inside++) {
          if (combined[inside] >= IMPOSSIBLE) continue;
          const lengthSteps = ownBase - wideningValues[own] - inside * wideningStep;
          if (lengthSteps < 0) break;
          const widened = own > 0 || inside > 0;
          const table = widened ? fullTable : usualTable;
          if (!table || lengthSteps >= gridSize) continue;
          const count = table[lengthSteps] + combined[inside];
          if (count < fewest[own]) {
            fewest[own] = count;
            if (keepChoices) chosen[own] = picks[inside];
          }
        }
      }
      fewestFor[foldIndex] = fewest;
      if (keepChoices) picksFor[foldIndex] = chosen;
    }

    // Folds on the bed choose their own widening freely.
    let total = 0;
    const widening = keepChoices ? new Array(foldCount).fill(0) : null;
    const assign = (foldIndex, choice) => {
      widening[foldIndex] = wideningValues[choice];
      childrenOf[foldIndex].forEach((child, c) => assign(child, picksFor[foldIndex][choice][c]));
    };
    for (let foldIndex = 0; foldIndex < foldCount; foldIndex++) {
      if (parentOf[foldIndex] >= 0) continue;
      let bestChoice = -1;
      fewestFor[foldIndex].forEach((count, choice) => {
        if (count < IMPOSSIBLE && (bestChoice < 0 || count < fewestFor[foldIndex][bestChoice])) bestChoice = choice;
      });
      if (bestChoice < 0) return { dieCount: IMPOSSIBLE };
      total += fewestFor[foldIndex][bestChoice];
      if (keepChoices) assign(foldIndex, bestChoice);
    }
    return { dieCount: total, widening };
  }

  // With limited stock every workable nesting is kept for step 8.
  // Nestings with the same leftover lengths behave the same, so only one
  // of each is kept.
  const workableNestings = new Map();
  const beatsBest = (dieCount, setups) => !bestNesting || dieCount < bestNesting.dieCount ||
    (dieCount === bestNesting.dieCount && setups < bestNesting.setups);

  function considerCurrentNesting() {
    const lowest = diesForCurrentNesting(roughSplitTable);
    if (lowest >= IMPOSSIBLE) return;
    if (!stockIsLimited && !beatsBest(lowest, setupsOnBed)) return;

    // No widening needed when the quick lower limit is already reached.
    const plain = diesForCurrentNesting(splitTable);
    const result = plain === lowest
      ? { dieCount: plain, widening: new Array(foldCount).fill(0) }
      : diesWithWidening(true);
    const dieCount = result.dieCount;
    if (dieCount >= IMPOSSIBLE) return;

    if (stockIsLimited) {
      const leftovers = folds.map((fold, f) => stepsDown(ownLengthLeft[f]) - result.widening[f] -
        childrenOf[f].reduce((sum, child) => sum + result.widening[child], 0));
      const key = setupsOnBed + ':' + leftovers.map((steps, f) => steps + '/' + childrenOf[f].length + '/' + (result.widening[f] > 0 || childrenOf[f].some(child => result.widening[child] > 0) ? 'w' : '') + '/' + ownLengthLeft[f].toFixed(5))
        .sort().join(',');
      const existing = workableNestings.get(key);
      if (!existing || dieCount < existing.dieCount) {
        workableNestings.set(key, { dieCount, setups: setupsOnBed, parentOf: parentOf.slice(), widening: result.widening });
      }
    }
    if (beatsBest(dieCount, setupsOnBed)) {
      bestNesting = { dieCount, setups: setupsOnBed, parentOf: parentOf.slice(), widening: result.widening };
    }
  }

  const tryEveryNesting = foldCount <= 9;

  function placeFold(foldIndex) {
    if (foldIndex === foldCount) {
      considerCurrentNesting();
      return;
    }
    const fold = folds[foldIndex];

    // Option A: inside one of the longer folds.
    const possibleParents = tryEveryNesting ? [...Array(foldIndex).keys()].reverse() : [foldIndex - 1];
    for (const parent of possibleParents) {
      if (ownLengthLeft[parent] + TOLERANCE < fold.span) continue; // no room left in it
      ownLengthLeft[parent] -= fold.span;
      childrenOf[parent].push(foldIndex);
      parentOf[foldIndex] = parent;
      placeFold(foldIndex + 1);
      childrenOf[parent].pop();
      ownLengthLeft[parent] += fold.span;
    }

    // Option B: on the bed by itself, if allowed and there is room.
    if (allowSeparate && lengthOnBed + fold.span <= bedLength + TOLERANCE) {
      parentOf[foldIndex] = -1;
      lengthOnBed += fold.span;
      setupsOnBed++;
      placeFold(foldIndex + 1);
      setupsOnBed--;
      lengthOnBed -= fold.span;
    }
  }

  placeFold(1); // the longest fold always sits on the bed
  if (!bestNesting) return null;
  return { bestNesting, workableNestings };
}

// Lets Node.js load this file for testing.
if (typeof module !== 'undefined') module.exports = { findBestNesting };
