// =====================================================================
// Solver part 4 of 7: choosing how the folds nest (step 7)
// =====================================================================

// "tables" comes from buildDieTables().
// Returns null when no nesting works, otherwise
//   { bestNesting: { dieCount, setups, parentOf },
//     workableNestings: Map of every workable nesting (limited stock only) }
function findBestNesting(setup, tables) {
  const { folds, foldCount, gridStep, gridSize, bedLength, allowSeparate, stockIsLimited, TOLERANCE } = setup;
  const { splitTable, MAX_STRETCHES, IMPOSSIBLE } = tables;

  // ----- Step 7: try every way of nesting the folds -------------------
  // Going from longest to shortest, each fold either sits inside a longer
  // fold that still has room, or sits on the bed by itself. With up to 9
  // different fold lengths every combination is tried; above that, only
  // the plain chain (each fold inside the next longer one).
  const parentOf = new Array(foldCount).fill(-1);          // -1 = on the bed
  const ownLengthLeft = folds.map(fold => fold.span);       // span not taken by smaller folds
  const childrenOf = folds.map(() => []);
  let bestNesting = null;
  let lengthOnBed = folds[0].span;
  let setupsOnBed = 1;

  // Total dies for the current nesting, ignoring stock limits.
  function diesForCurrentNesting() {
    let total = 0;
    for (let foldIndex = 0; foldIndex < foldCount; foldIndex++) {
      const stretchCount = Math.min(childrenOf[foldIndex].length + 1, MAX_STRETCHES);
      const lengthSteps = Math.round(ownLengthLeft[foldIndex] / gridStep);
      if (lengthSteps < 0 || lengthSteps >= gridSize) return IMPOSSIBLE;
      const count = splitTable(stretchCount)[lengthSteps];
      if (count >= IMPOSSIBLE) return IMPOSSIBLE;
      total += count;
    }
    return total;
  }

  // With limited stock every workable nesting is kept for step 8.
  // Nestings with the same set of leftover lengths behave the same, so
  // only one of each is kept.
  const workableNestings = new Map();

  function considerCurrentNesting() {
    const dieCount = diesForCurrentNesting();
    if (dieCount >= IMPOSSIBLE) return;
    if (stockIsLimited) {
      const key = setupsOnBed + ':' + ownLengthLeft.map(length => Math.round(length / gridStep)).sort((a, b) => a - b).join(',');
      const existing = workableNestings.get(key);
      if (!existing || dieCount < existing.dieCount) {
        workableNestings.set(key, { dieCount, setups: setupsOnBed, parentOf: parentOf.slice(), ownLengthLeft: ownLengthLeft.slice() });
      }
    }
    // Fewest dies first, then fewest separate setups (nest on a tie).
    if (!bestNesting || dieCount < bestNesting.dieCount || (dieCount === bestNesting.dieCount && setupsOnBed < bestNesting.setups)) {
      bestNesting = { dieCount, setups: setupsOnBed, parentOf: parentOf.slice() };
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
