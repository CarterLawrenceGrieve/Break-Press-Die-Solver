// =====================================================================
// Solver part 3 of 7: the fewest-dies tables (steps 5 and 6)
// For every stretch length, the fewest dies that can cover it, and the
// best way to split a fold's own length into several stretches.
// =====================================================================

// "setup" is the object solveLayout() builds once the inputs are checked:
//   { folds, foldCount, dieSizes, dieSizeSteps, smallestDieSteps,
//     quantityAvailable, stockIsLimited, gridStep, gridSize,
//     endGap, maxGap, endGapSteps, maxGapSteps, bedLength,
//     allowSeparate, allowEmptyStretches, TOLERANCE }
//
// Returns { fewestDies, diesForStretch, splitTable, stretchesOfSplit,
//           MAX_STRETCHES, IMPOSSIBLE } for the later steps.
function buildDieTables(setup) {
  const { dieSizes, dieSizeSteps, smallestDieSteps, gridSize, endGapSteps, maxGapSteps, allowEmptyStretches } = setup;

  // ----- Step 5: the fewest-dies table --------------------------------
  // A "stretch" is the distance between two neighbouring fold ends that
  // must be covered by dies. A stretch of length S can be covered by n
  // dies with total length D when
  //       D + endGap  <=  S  <=  D + n * maxGap
  // (the left side keeps half an end gap clear at each end; the right
  // side opens every gap to its widest).
  //
  // fewestDies[S] = smallest n that can cover a stretch of S grid steps
  //                 (-1 means it cannot be covered at all)
  // totalOfDies[S] = the total die length D used for that answer
  const fewestDies = new Int16Array(gridSize).fill(-1);
  const totalOfDies = new Int32Array(gridSize);
  fewestDies[0] = 0; // two fold ends at the same spot need no dies between them
  if (allowEmptyStretches) {
    for (let stretch = 1; stretch < gridSize && stretch <= maxGapSteps - endGapSteps; stretch++) {
      fewestDies[stretch] = 0;
      totalOfDies[stretch] = 0;
    }
  }

  // Like making change with coins: work out every total reachable with
  // 1 die, then 2 dies, then 3, and so on. lastDieUsed[n][total] remembers
  // which die size was added last, so the dies can be read back later.
  const lastDieUsed = [null];
  let reachableBefore = new Uint8Array(gridSize);
  reachableBefore[0] = 1;
  const maximumDieCount = Math.min(1500, Math.floor(gridSize / smallestDieSteps) + 2);
  const largestTotalAtOrBelow = new Int32Array(gridSize);

  // The split tables of step 6 are filled in the same loop (see there).
  // A stretch with no dies can be 0 long (two fold ends at one spot) or,
  // with allowEmptyStretches, up to maxGap - endGap.
  const MAX_STRETCHES = 4;
  const IMPOSSIBLE = 1e9;
  const longestEmptyStretch = allowEmptyStretches ? Math.max(0, maxGapSteps - endGapSteps) : 0;
  const fewestForSplit = [null, null];
  for (let stretchCount = 2; stretchCount <= MAX_STRETCHES; stretchCount++) {
    const table = new Int32Array(gridSize).fill(IMPOSSIBLE);
    // Every stretch empty: no dies at all.
    for (let total = 0; total < gridSize && total <= stretchCount * longestEmptyStretch; total++) table[total] = 0;
    fewestForSplit.push(table);
  }

  for (let dieCount = 1; dieCount <= maximumDieCount; dieCount++) {
    const lastDieForTotal = new Int8Array(gridSize).fill(-1);
    const reachableNow = new Uint8Array(gridSize);
    let anythingReachable = false;

    // Add one more die of every size to every total reachable before.
    for (let total = 0; total < gridSize; total++) {
      if (!reachableBefore[total]) continue;
      for (let sizeIndex = 0; sizeIndex < dieSizeSteps.length; sizeIndex++) {
        const newTotal = total + dieSizeSteps[sizeIndex];
        if (newTotal < gridSize && lastDieForTotal[newTotal] < 0) {
          lastDieForTotal[newTotal] = sizeIndex;
          reachableNow[newTotal] = 1;
          anythingReachable = true;
        }
      }
    }
    lastDieUsed.push(lastDieForTotal);
    if (!anythingReachable) break;

    // For quick lookups: the largest reachable total at or below each value.
    let largestSoFar = -1;
    for (let value = 0; value < gridSize; value++) {
      if (reachableNow[value]) largestSoFar = value;
      largestTotalAtOrBelow[value] = largestSoFar;
    }

    // Every stretch not yet solved: can it be covered with this many dies?
    // Use the largest total that still leaves room for the end gap, so
    // the gaps come out as small as possible.
    let stillUnsolved = 0;
    for (let stretch = endGapSteps; stretch < gridSize; stretch++) {
      if (fewestDies[stretch] >= 0) continue;
      const total = largestTotalAtOrBelow[stretch - endGapSteps];
      if (total >= 0 && total >= stretch - dieCount * maxGapSteps) {
        fewestDies[stretch] = dieCount;
        totalOfDies[stretch] = total;
      } else {
        stillUnsolved++;
      }
    }
    // Split tables: S split into k stretches, j of them empty, can be
    // covered by n dies of total D when
    //   n >= k - j   and   D + (k - j) * endGap  <=  S  <=  D + n * maxGap + j * longestEmptyStretch
    // (each stretch's own range adds up to this range, and the dies can be
    // shared out between the stretches in any way). As above, the largest
    // reachable total under the upper limit on D is the one to test.
    for (let stretchCount = 2; stretchCount <= MAX_STRETCHES; stretchCount++) {
      const table = fewestForSplit[stretchCount];
      for (let total = 0; total < gridSize; total++) {
        if (table[total] < IMPOSSIBLE) continue;
        let solved = false;
        for (let empty = Math.max(0, stretchCount - dieCount); empty < stretchCount && !solved; empty++) {
          const room = total - (stretchCount - empty) * endGapSteps;
          if (room < 0) continue;
          const dieTotal = largestTotalAtOrBelow[room];
          solved = dieTotal >= 0 && dieTotal >= total - dieCount * maxGapSteps - empty * longestEmptyStretch;
        }
        if (solved) table[total] = dieCount;
        else stillUnsolved++;
      }
    }
    reachableBefore = reachableNow;
    if (!stillUnsolved) break;
  }

  // Reads back which dies make up the answer for a stretch.
  function diesForStretch(stretch) {
    let dieCount = fewestDies[stretch];
    let total = totalOfDies[stretch];
    const sizes = [];
    while (dieCount > 0) {
      const sizeIndex = lastDieUsed[dieCount][total];
      sizes.push(dieSizes[sizeIndex]);
      total -= dieSizeSteps[sizeIndex];
      dieCount--;
    }
    return sizes;
  }

  // ----- Step 6: splitting a fold's own length into several stretches --
  // A fold with smaller folds inside it has its own length left over in
  // up to (number of smaller folds + 1) stretches: before, between and
  // after them. fewestForSplit[k][S] = fewest dies when S grid steps are
  // split into k stretches. It is capped at 4 stretches; any further
  // stretches have length 0, meaning folds touch and share a gap.
  // The tables for 2 to 4 stretches were filled in during step 5.
  const coverableStretches = [];
  for (let stretch = 0; stretch < gridSize; stretch++) if (fewestDies[stretch] >= 0) coverableStretches.push(stretch);
  fewestForSplit[1] = Int32Array.from(fewestDies, count => (count < 0 ? IMPOSSIBLE : count));

  function splitTable(stretchCount) {
    return fewestForSplit[stretchCount];
  }

  // The first stretch of the best split of "total" into k stretches: the
  // one that keeps the fewest dies, preferring an even split on ties.
  // Worked out only for the lengths the layout actually uses.
  function firstStretchOfSplit(stretchCount, total) {
    const fewerStretches = fewestForSplit[stretchCount - 1];
    let bestCount = IMPOSSIBLE;
    let bestFirst = 0;
    const evenShare = total / stretchCount;
    for (const first of coverableStretches) {
      if (first > total) break;
      const count = fewestDies[first] + fewerStretches[total - first];
      if (count < bestCount || (count === bestCount && Math.abs(first - evenShare) < Math.abs(bestFirst - evenShare))) {
        bestCount = count;
        bestFirst = first;
      }
    }
    return bestFirst;
  }

  // Reads back the stretch lengths (in grid steps) behind a split.
  function stretchesOfSplit(stretchCount, total) {
    const stretches = [];
    while (stretchCount > 1) {
      const first = firstStretchOfSplit(stretchCount, total);
      stretches.push(first);
      total -= first;
      stretchCount--;
    }
    stretches.push(total);
    return stretches;
  }

  return { fewestDies, diesForStretch, splitTable, stretchesOfSplit, MAX_STRETCHES, IMPOSSIBLE };
}

// Lets Node.js load this file for testing.
if (typeof module !== 'undefined') module.exports = { buildDieTables };
