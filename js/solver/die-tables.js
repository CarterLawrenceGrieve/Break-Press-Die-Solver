// =====================================================================
// Solver part 3 of 7: the fewest-dies tables (steps 5 and 6)
// For every stretch length, the fewest dies that can cover it, and the
// best way to split a fold's own length into several stretches.
// =====================================================================

// "setup" is the object solveLayout() builds once the inputs are checked:
//   { folds, foldCount, dieSizes, dieSizeSteps, smallestDieSteps,
//     quantityAvailable, stockIsLimited, gridStep, gridSize, spareSteps,
//     endGap, maxGap, endGapSteps, maxGapSteps, bedLength,
//     allowSeparate, TOLERANCE }
//
// Returns { fewestDies, diesForStretch, splitTable, fullSplitTable,
//           roughSplitTable, stretchesOfSplit, MAX_STRETCHES, IMPOSSIBLE }
// for the later steps.
function buildDieTables(setup) {
  const { dieSizes, dieSizeSteps, smallestDieSteps, gridSize, endGapSteps, maxGapSteps } = setup;
  const spareSteps = setup.spareSteps || 0;

  // ----- Step 5: the fewest-dies table --------------------------------
  // A "stretch" is the distance between two neighbouring fold ends that
  // must be covered by dies. Fold ends are the centrelines of the metal,
  // and each one sits in the exact centre of its gap, so the gap at a fold
  // end is kept at exactly the end gap (half on each side). Only the gaps
  // between the dies of a stretch take up slack, so a stretch of length S
  // can be covered by n dies with total length D when
  //       D + endGap  <=  S  <=  D + endGap + (n - 1) * maxGap
  //
  // fewestDies[S] = smallest n that can cover a stretch of S grid steps
  //                 (-1 means it cannot be covered at all)
  // totalOfDies[S] = the total die length D used for that answer
  //
  // Spare room: when the grid cannot hold a fold's room exactly (see
  // solve.js), that room is rounded down to the grid, so the real room is
  // up to one step more. Then the dies of that fold must be able to
  // stretch at least one step further than the rounded room, and its room
  // cannot be left empty. Tables with names ending in "Spare" (and the
  // ones looked up with spare = 1) require that; the others do not. They
  // are only built when setup.spareSteps is 1 (the grid is not exact).
  const fewestDies = new Int16Array(gridSize).fill(-1);
  const totalOfDies = new Int32Array(gridSize);
  fewestDies[0] = 0; // two fold ends at the same spot share one gap, no dies between
  const fewestDiesSpare = spareSteps ? new Int16Array(gridSize).fill(-1) : fewestDies;
  const totalOfDiesSpare = spareSteps ? new Int32Array(gridSize) : totalOfDies;

  // Like making change with coins: work out every total reachable with
  // 1 die, then 2 dies, then 3, and so on. lastDieUsed[n][total] remembers
  // which die size was added last, so the dies can be read back later.
  const lastDieUsed = [null];
  let reachableBefore = new Uint8Array(gridSize);
  reachableBefore[0] = 1;
  const maximumDieCount = Math.min(1500, Math.floor(gridSize / smallestDieSteps) + 2);
  const largestTotalAtOrBelow = new Int32Array(gridSize);

  // The split tables of step 6 are filled in the same loop (see there).
  // A stretch with no dies must be 0 long: two fold ends at one spot.
  //   splitTables[spare][k]  some stretches may be 0 long
  //   fullTables[spare][k]   every stretch has dies (needed when the gaps at
  //                          the fold's ends are widened, see nesting.js)
  //   roughSplit[k]          a quick lower limit: as if every end gap could
  //                          widen freely (used only to skip hopeless cases)
  const MAX_STRETCHES = 4;
  const IMPOSSIBLE = 1e9;
  const newTable = () => new Int32Array(gridSize).fill(IMPOSSIBLE);
  const makeSplitTables = spare => {
    const tables = [null, null];
    for (let stretchCount = 2; stretchCount <= MAX_STRETCHES; stretchCount++) {
      const table = newTable();
      if (!spare) table[0] = 0; // every stretch empty: all the fold ends at one spot
      tables.push(table);
    }
    return tables;
  };
  const makeFullTables = () => {
    const tables = [null, null];
    for (let stretchCount = 2; stretchCount <= MAX_STRETCHES; stretchCount++) tables.push(newTable());
    return tables;
  };
  const splitTables = [makeSplitTables(0)];
  const fullTables = [makeFullTables()];
  splitTables.push(spareSteps ? makeSplitTables(1) : splitTables[0]);
  fullTables.push(spareSteps ? makeFullTables() : fullTables[0]);
  const roughSplit = [null];
  for (let stretchCount = 1; stretchCount <= MAX_STRETCHES; stretchCount++) {
    const rough = newTable();
    rough[0] = 0;
    roughSplit.push(rough);
  }

  // Lengths still to solve, for each table (see the loop below).
  const unsolvedLists = [];
  const addList = (kind, stretchCount, spare, table, first) => {
    const list = new Int32Array(Math.max(0, gridSize - first));
    for (let total = first; total < gridSize; total++) list[total - first] = total;
    unsolvedLists.push({ kind, stretchCount, spare, table, list, length: list.length });
  };
  for (const spare of spareSteps ? [0, spareSteps] : [0]) {
    const s = spare ? 1 : 0;
    addList('single', 1, spare, null, endGapSteps);
    for (let stretchCount = 2; stretchCount <= MAX_STRETCHES; stretchCount++) {
      addList('split', stretchCount, spare, splitTables[s][stretchCount], 1);
      addList('full', stretchCount, spare, fullTables[s][stretchCount], 1);
    }
  }
  for (let stretchCount = 1; stretchCount <= MAX_STRETCHES; stretchCount++) addList('rough', stretchCount, 0, roughSplit[stretchCount], 1);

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
    // Split tables: S split into k stretches, j of them empty (0 long), can
    // be covered by n dies of total D when, with m = k - j stretches in use,
    //   n >= m   and   D + m * endGap  <=  S  <=  D + m * endGap + (n - m) * maxGap - spare
    // (each stretch's own range adds up to this range, and the dies can be
    // shared out between the stretches in any way). As above, the largest
    // reachable total under the upper limit on D is the one to test.
    // The full table allows only m = k. The rough table lets every end gap
    // open to maxGap:  D + m * endGap  <=  S  <=  D + n * maxGap.
    // Each table keeps a list of the lengths it has not solved yet. A length
    // is dropped once solved, or once even the smallest dies are too many
    // for it (n dies are at least n smallest dies long).
    let stillUnsolved = 0;
    const stillPossibleLater = total => total - endGapSteps >= (dieCount + 1) * smallestDieSteps;
    for (const task of unsolvedLists) {
      const { list, kind, stretchCount, spare, table } = task;
      let kept = 0;
      for (let i = 0; i < task.length; i++) {
        const total = list[i];
        let solved = false;
        if (kind === 'single') {
          const dieTotal = largestTotalAtOrBelow[total - endGapSteps];
          if (dieTotal >= 0 && dieTotal >= total - endGapSteps - (dieCount - 1) * maxGapSteps + spare) {
            (spare ? fewestDiesSpare : fewestDies)[total] = dieCount;
            (spare ? totalOfDiesSpare : totalOfDies)[total] = dieTotal;
            solved = true;
          }
        } else if (kind === 'full') {
          if (dieCount >= stretchCount) {
            const room = total - stretchCount * endGapSteps;
            const dieTotal = room >= 0 ? largestTotalAtOrBelow[room] : -1;
            solved = dieTotal >= 0 && dieTotal >= room - (dieCount - stretchCount) * maxGapSteps + spare;
          }
        } else {
          for (let empty = Math.max(0, stretchCount - dieCount); empty < stretchCount && !solved; empty++) {
            const inUse = stretchCount - empty;
            const room = total - inUse * endGapSteps;
            if (room < 0) continue;
            const dieTotal = largestTotalAtOrBelow[room];
            const smallestAllowed = kind === 'rough' ? total - dieCount * maxGapSteps : room - (dieCount - inUse) * maxGapSteps + spare;
            solved = dieTotal >= 0 && dieTotal >= smallestAllowed;
          }
        }
        if (solved) {
          if (kind !== 'single') table[total] = dieCount;
        } else if (stillPossibleLater(total)) {
          list[kept++] = total;
        }
      }
      task.length = kept;
      stillUnsolved += kept;
    }
    reachableBefore = reachableNow;
    if (!stillUnsolved) break;
  }

  // Reads back which dies make up the answer for a stretch.
  function diesForStretch(stretch, spare) {
    let dieCount = (spare ? fewestDiesSpare : fewestDies)[stretch];
    let total = (spare ? totalOfDiesSpare : totalOfDies)[stretch];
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
  // after them. splitTables[spare][k][S] = fewest dies when S grid steps
  // are split into k stretches. It is capped at 4 stretches; any further
  // stretches have length 0, meaning folds touch and share a gap.
  // The tables for 2 to 4 stretches were filled in during step 5.
  const asTable = (counts, full) => Int32Array.from(counts, (count, total) => (count < 0 || (full && total === 0) ? IMPOSSIBLE : count));
  splitTables[0][1] = asTable(fewestDies, false);
  fullTables[0][1] = asTable(fewestDies, true);
  if (spareSteps) {
    splitTables[1][1] = asTable(fewestDiesSpare, false);
    fullTables[1][1] = asTable(fewestDiesSpare, true);
  }
  const singleCounts = [splitTables[0][1], splitTables[1][1]];
  const coverableStretches = [];
  for (let stretch = 0; stretch < gridSize; stretch++) if (fewestDies[stretch] >= 0) coverableStretches.push(stretch);

  // The tables the search uses, with or without the spare room.
  const splitTable = (stretchCount, spare) => splitTables[spare && spareSteps ? 1 : 0][stretchCount];
  const fullSplitTable = (stretchCount, spare) => fullTables[spare && spareSteps ? 1 : 0][stretchCount];
  const roughSplitTable = stretchCount => roughSplit[stretchCount];

  // The first stretch of the best split of "total" into k stretches: the
  // one that keeps the fewest dies, preferring an even split on ties.
  // "full" means no stretch may be 0 long. With "spare", the split must
  // have the spare room somewhere: either in this first stretch or in the
  // rest. Worked out only for the lengths the layout actually uses.
  // Returns { first, firstSpare, restSpare }.
  function firstStretchOfSplit(stretchCount, total, full, spare) {
    const tablesFor = full ? fullTables : splitTables;
    const options = spare ? [[1, 0], [0, 1]] : [[0, 0]];
    let best = null;
    const evenShare = total / stretchCount;
    for (const first of coverableStretches) {
      if (first > total) break;
      if (full && first === 0) continue;
      for (const [firstSpare, restSpare] of options) {
        const count = singleCounts[firstSpare][first] + tablesFor[restSpare][stretchCount - 1][total - first];
        if (!best || count < best.count || (count === best.count && Math.abs(first - evenShare) < Math.abs(best.first - evenShare))) {
          best = { count, first, firstSpare, restSpare };
        }
      }
    }
    return best;
  }

  // Reads back the stretches behind a split, as [{ steps, spare }], where
  // "spare" marks the stretch that keeps the spare room.
  function stretchesOfSplit(stretchCount, total, full, needsSpare) {
    const stretches = [];
    let spare = needsSpare && spareSteps ? 1 : 0;
    while (stretchCount > 1) {
      const { first, firstSpare, restSpare } = firstStretchOfSplit(stretchCount, total, full, spare);
      stretches.push({ steps: first, spare: firstSpare });
      total -= first;
      spare = restSpare;
      stretchCount--;
    }
    stretches.push({ steps: total, spare });
    return stretches;
  }

  return { fewestDies, diesForStretch, splitTable, fullSplitTable, roughSplitTable, stretchesOfSplit, MAX_STRETCHES, IMPOSSIBLE };
}

// Lets Node.js load this file for testing.
if (typeof module !== 'undefined') module.exports = { buildDieTables };
