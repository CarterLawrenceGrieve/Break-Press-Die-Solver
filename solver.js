// =====================================================================
// Press brake die layout solver
//
// Given fold lengths, the dies in stock, the end-of-fold gap, the maximum
// gap allowed under a fold and the press brake length, this finds one row
// of dies (with gaps) where:
//   * every fold end sits inside a gap, at least half the end-of-fold gap
//     clear of the dies on each side,
//   * each fold is measured from the centres of its end gaps, so a fold of
//     length X with end-of-fold gap Y takes up Y/2 + X + Y/2 on the bed
//     (its dies run across X, with half an end gap beyond each side),
//   * no gap under a fold is wider than the maximum gap,
//   * smaller folds nest inside larger ones (or sit side by side on the bed
//     if that is allowed), and
//   * the total number of dies is as small as possible.
//
// All lengths are in inches. This file has no page code in it, so it can be
// run and tested on its own (for example with Node.js).
// =====================================================================


// ---------------------------------------------------------------------
// Reading what the user typed
// ---------------------------------------------------------------------

// Turns one length such as "12", "12.5", "3/4", "12 3/4", "12-3/4" or 12"
// into a number of inches. Returns NaN when the text is not a length.
function parseLength(text) {
  text = String(text).trim().replace(/["”″]|in(ches)?$/gi, '').trim();
  if (!text) return NaN;

  // Whole number plus a fraction, such as "12 3/4" or "12-3/4"
  let match = text.match(/^(\d+(?:\.\d+)?)[\s-]+(\d+)\/(\d+)$/);
  if (match) return Number(match[1]) + Number(match[2]) / Number(match[3]);

  // A fraction on its own, such as "3/4"
  match = text.match(/^(\d+)\/(\d+)$/);
  if (match) return Number(match[1]) / Number(match[2]);

  // A plain decimal number, such as "12" or "12.5"
  return /^\d*\.?\d+$/.test(text) ? Number(text) : NaN;
}

// Reads the list of fold lengths. Items are separated by commas, semicolons,
// tabs or new lines. "12 x 2" means two folds of 12 inches.
// Returns { values: [lengths...], unreadable: [items that could not be read] }.
function parseFoldList(text) {
  const values = [];
  const unreadable = [];
  for (const piece of String(text).split(/[,;\n\t]+/)) {
    const item = piece.trim();
    if (!item) continue;

    let lengthText = item;
    let repeat = 1;
    const repeatMatch = item.match(/^(.*?)\s*[x×]\s*(\d+)$/i);
    if (repeatMatch) {
      lengthText = repeatMatch[1];
      repeat = Number(repeatMatch[2]);
    }

    const length = parseLength(lengthText);
    if (isFinite(length) && length > 0) {
      for (let i = 0; i < repeat; i++) values.push(length);
    } else {
      unreadable.push(item);
    }
  }
  return { values, unreadable };
}

// Reads the dies in stock. Each item is "size x quantity", such as "4 x 3".
// A size with no quantity counts as unlimited (Infinity). The same size
// listed twice has its quantities added together.
// Returns { stock: [{ size, quantity }...], unreadable: [...] }.
function parseDieStock(text) {
  const quantityBySize = new Map();
  const unreadable = [];
  for (const piece of String(text).split(/[,;\n\t]+/)) {
    const item = piece.trim();
    if (!item) continue;

    let sizeText = item;
    let quantity = Infinity;
    const quantityMatch = item.match(/^(.*?)\s*[x×*]\s*(\d+)$/i);
    if (quantityMatch) {
      sizeText = quantityMatch[1];
      quantity = Number(quantityMatch[2]);
    }

    const size = parseLength(sizeText);
    if (!(isFinite(size) && size > 0)) {
      unreadable.push(item);
      continue;
    }
    const sizeKey = Number(size.toFixed(6)); // so 0.5 and 1/2 count as the same size
    if (quantity > 0) quantityBySize.set(sizeKey, (quantityBySize.get(sizeKey) || 0) + quantity);
  }
  const stock = [...quantityBySize].map(([size, quantity]) => ({ size, quantity }));
  return { stock, unreadable };
}


// ---------------------------------------------------------------------
// The solver
// ---------------------------------------------------------------------

// input = {
//   folds:         [fold lengths],
//   stock:         [{ size, quantity }]   (or dies: [sizes], all unlimited),
//   endGap:        end-of-fold gap,
//   maxGap:        largest gap allowed under a fold,
//   bedLength:     press brake length,
//   allowSeparate: true to let folds sit side by side on the bed
// }
//
// Returns either { ok: false, errors: [messages] } or a finished layout,
// described at the bottom of this function.
function solveLayout(input) {
  if (input.stock) input = { ...input, dies: input.stock.map(die => die.size) };

  const TOLERANCE = 1e-7;
  const endGap = input.endGap;
  const maxGap = input.maxGap;
  const bedLength = input.bedLength;
  const allowSeparate = input.allowSeparate !== false;

  // --- Step 1: check the inputs ---------------------------------------
  const inputErrors = [];
  if (!(endGap > 0)) inputErrors.push('End-of-fold gap must be more than 0.');
  if (!(maxGap >= endGap)) inputErrors.push('Max gap within a fold must be at least the end-of-fold gap.');
  if (!(bedLength > 0)) inputErrors.push('Press brake length must be more than 0.');
  if (!input.folds.length) inputErrors.push('Enter at least one fold length.');
  if (!input.dies.length) inputErrors.push('Enter at least one die size.');
  if (inputErrors.length) return { ok: false, errors: inputErrors };

  // --- Step 2: list each different fold length once, longest first ---
  // Folds of the same length use the same span of dies, so they are merged
  // and counted. "folds[0]" is always the longest fold.
  // "length" is the fold as typed. "span" is the room it takes on the bed,
  // from the centre of one end gap to the centre of the other:
  //       span = endGap/2 + length + endGap/2
  // Everything that places dies and folds works with the span.
  const folds = [];
  for (const length of [...input.folds].sort((a, b) => b - a)) {
    const previous = folds[folds.length - 1];
    if (previous && Math.abs(previous.length - length) < 1e-6) previous.count++;
    else folds.push({ length, span: length + endGap, count: 1 });
  }
  const foldCount = folds.length;

  const tooLong = folds.filter(fold => fold.span > bedLength + TOLERANCE);
  if (tooLong.length) {
    return { ok: false, errors: [`Fold ${formatInches(tooLong[0].length)} plus its end gaps (${formatInches(tooLong[0].span)}) is longer than the press brake (${formatInches(bedLength)}).`] };
  }

  // --- Step 3: die sizes (largest first) and how many of each we have --
  const dieSizes = [...new Set(input.dies.map(size => Number(size.toFixed(6))))].sort((a, b) => b - a);
  const stockBySize = new Map((input.stock || []).map(die => [Number(die.size.toFixed(6)), die.quantity]));
  const quantityAvailable = dieSizes.map(size => (stockBySize.has(size) ? stockBySize.get(size) : Infinity));
  const stockIsLimited = quantityAvailable.some(quantity => isFinite(quantity));

  // --- Step 4: pick a measuring grid ------------------------------------
  // The fewest-dies table below works in whole grid steps. The step is
  // 1/128" unless the longest fold is so long that the table would get too
  // big, in which case it grows to 1/64", 1/32" and so on.
  const longestFold = folds[0].span;
  let gridStep = 1 / 128;
  for (const candidateStep of [1 / 128, 1 / 64, 1 / 32, 1 / 16, 1 / 8, 1 / 4]) {
    gridStep = candidateStep;
    if (longestFold / candidateStep <= 6000) break;
  }
  const gridSize = Math.ceil(longestFold / gridStep + TOLERANCE) + 2; // number of grid positions
  // Gaps are rounded the safe way: the end gap up, the max gap down.
  const endGapSteps = Math.ceil(endGap / gridStep - 1e-6);
  const maxGapSteps = Math.floor(maxGap / gridStep + 1e-6);
  const dieSizeSteps = dieSizes.map(size => Math.max(1, Math.round(size / gridStep)));
  const smallestDieSteps = Math.min(...dieSizeSteps);

  // The real work. "allowEmptyStretches" lets two fold ends share one gap
  // with no die between them, when they are close enough together. If that
  // leads to a layout that fails the final check, it is run again without.
  function findLayout(allowEmptyStretches) {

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
    const MAX_STRETCHES = 4;
    const fewestForSplit = [null];
    const firstStretchOfSplit = [null];
    const coverableStretches = [];
    for (let stretch = 0; stretch < gridSize; stretch++) if (fewestDies[stretch] >= 0) coverableStretches.push(stretch);
    const IMPOSSIBLE = 1e9;
    fewestForSplit[1] = Int32Array.from(fewestDies, count => (count < 0 ? IMPOSSIBLE : count));

    // Built only when first needed, from the table with one stretch fewer.
    function splitTable(stretchCount) {
      if (fewestForSplit[stretchCount]) return fewestForSplit[stretchCount];
      const fewerStretches = splitTable(stretchCount - 1);
      const table = new Int32Array(gridSize).fill(IMPOSSIBLE);
      const firstStretch = new Int32Array(gridSize);
      for (let total = 0; total < gridSize; total++) {
        let bestCount = IMPOSSIBLE;
        let bestFirst = 0;
        const evenShare = total / stretchCount; // on ties, prefer an even split
        for (const first of coverableStretches) {
          if (first > total) break;
          const count = fewestDies[first] + fewerStretches[total - first];
          if (count < bestCount || (count === bestCount && Math.abs(first - evenShare) < Math.abs(bestFirst - evenShare))) {
            bestCount = count;
            bestFirst = first;
          }
        }
        table[total] = bestCount;
        firstStretch[total] = bestFirst;
      }
      fewestForSplit[stretchCount] = table;
      firstStretchOfSplit[stretchCount] = firstStretch;
      return table;
    }

    // Reads back the stretch lengths (in grid steps) behind a split.
    function stretchesOfSplit(stretchCount, total) {
      const stretches = [];
      while (stretchCount > 1) {
        splitTable(stretchCount);
        const first = firstStretchOfSplit[stretchCount][total];
        stretches.push(first);
        total -= first;
        stretchCount--;
      }
      stretches.push(total);
      return stretches;
    }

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

    // ----- Step 8: stay within the dies in stock -------------------------
    // Only when quantities were given. Each fold's own leftover length S
    // needs a set of dies with D + endGap <= S <= D + n * maxGap (the
    // stretches can share out the slack, so only the totals matter).
    // Nestings are tried cheapest first, and for each one a search picks a
    // set of dies for every fold without using more than are in stock.
    let chosenDiesByFold = null;
    if (stockIsLimited) {
      const deadline = Date.now() + 4000; // give up after about 4 seconds
      let callCount = 0;
      let timedOut = false;
      function outOfTime() {
        if ((++callCount & 1023) === 0 && Date.now() > deadline) timedOut = true;
        return timedOut;
      }

      // Quick check: all the stock laid end to end, with every gap at its
      // widest, must at least reach across the longest fold.
      const totalStockLength = dieSizes.reduce((sum, size, i) => sum + (isFinite(quantityAvailable[i]) ? size * quantityAvailable[i] : 1e9), 0);
      const totalStockCount = quantityAvailable.reduce((sum, quantity) => sum + quantity, 0);
      if (totalStockLength + totalStockCount * maxGap < folds[0].span) return { stockFail: true };

      // All die sets (up to 600) that can cover a leftover length, fewest
      // dies first, then longest total. Remembered for reuse.
      const dieSetCache = new Map();
      function dieSetsFor(leftover) {
        const cacheKey = leftover.toFixed(5);
        if (dieSetCache.has(cacheKey)) return dieSetCache.get(cacheKey);
        const options = [];
        const noDies = () => dieSizes.map(() => 0);
        if (leftover < 1e-6) {
          options.push({ sizes: [], countBySize: noDies(), dieCount: 0, total: 0 });
        } else {
          if (allowEmptyStretches && leftover <= maxGap - endGap + 1e-9) {
            options.push({ sizes: [], countBySize: noDies(), dieCount: 0, total: 0, empty: true });
          }
          const leftoverSteps = Math.round(leftover / gridStep);
          const fewestPossible = leftoverSteps < gridSize && fewestDies[leftoverSteps] > 0 ? fewestDies[leftoverSteps] : 1;
          const mostToTry = fewestPossible + 4;
          const countBySize = noDies();

          // Choose how many of each size, largest size first.
          function chooseCounts(sizeIndex, dieCount, total) {
            if (options.length >= 600 || outOfTime()) return;
            if (sizeIndex === dieSizes.length) {
              const fits = dieCount > 0 && total <= leftover - endGap + 1e-9 && total >= leftover - dieCount * maxGap - 1e-9;
              if (fits) {
                const sizes = [];
                countBySize.forEach((count, i) => { for (let c = 0; c < count; c++) sizes.push(dieSizes[i]); });
                options.push({ sizes, countBySize: countBySize.slice(), dieCount, total });
              }
              return;
            }
            const mostOfThisSize = Math.min(
              quantityAvailable[sizeIndex],
              mostToTry - dieCount,
              Math.floor((leftover - endGap - total) / dieSizes[sizeIndex] + 1e-9)
            );
            for (let count = mostOfThisSize; count >= 0; count--) {
              countBySize[sizeIndex] = count;
              chooseCounts(sizeIndex + 1, dieCount + count, total + count * dieSizes[sizeIndex]);
            }
            countBySize[sizeIndex] = 0;
          }
          chooseCounts(0, 0, 0);
        }
        options.sort((a, b) => a.dieCount - b.dieCount || b.total - a.total);
        dieSetCache.set(cacheKey, options);
        return options;
      }

      const nestingsCheapestFirst = [...workableNestings.values()].sort((a, b) => a.dieCount - b.dieCount || a.setups - b.setups);
      let bestWithinStock = null;

      for (const nesting of nestingsCheapestFirst) {
        // Stop once no remaining nesting can beat what we already have.
        if (bestWithinStock && (nesting.dieCount > bestWithinStock.dieCount ||
            (nesting.dieCount === bestWithinStock.dieCount && nesting.setups >= bestWithinStock.setups))) break;
        if (timedOut || Date.now() > deadline) { timedOut = true; break; }

        // Folds with the fewest options are decided first.
        const foldsToFill = nesting.ownLengthLeft.map((leftover, foldIndex) => ({ foldIndex, options: dieSetsFor(Math.max(0, leftover)) }));
        if (foldsToFill.some(item => !item.options.length)) continue;
        foldsToFill.sort((a, b) => a.options.length - b.options.length);

        // fewestStillNeeded[j] = dies needed by folds j onward if stock were unlimited
        const fewestStillNeeded = new Array(foldsToFill.length + 1).fill(0);
        for (let j = foldsToFill.length - 1; j >= 0; j--) fewestStillNeeded[j] = fewestStillNeeded[j + 1] + foldsToFill[j].options[0].dieCount;

        const stockLeft = quantityAvailable.slice();
        const picked = [];
        let bestForThisNesting = null;
        let searchSteps = 0;
        const mostDiesAllowed = bestWithinStock ? bestWithinStock.dieCount - (nesting.setups < bestWithinStock.setups ? 0 : 1) : IMPOSSIBLE;

        function pickDieSets(j, diesSoFar) {
          if (++searchSteps > 200000 || outOfTime()) return;
          const limit = bestForThisNesting ? bestForThisNesting.dieCount - 1 : mostDiesAllowed;
          if (diesSoFar + fewestStillNeeded[j] > limit) return; // cannot beat the best
          if (j === foldsToFill.length) {
            bestForThisNesting = { dieCount: diesSoFar, picked: picked.slice() };
            return;
          }
          for (const option of foldsToFill[j].options) {
            const currentLimit = bestForThisNesting ? bestForThisNesting.dieCount - 1 : mostDiesAllowed;
            if (diesSoFar + option.dieCount + fewestStillNeeded[j + 1] > currentLimit) break;
            if (option.countBySize.some((count, i) => count > stockLeft[i])) continue; // not enough in stock
            option.countBySize.forEach((count, i) => { stockLeft[i] -= count; });
            picked[j] = option;
            pickDieSets(j + 1, diesSoFar + option.dieCount);
            option.countBySize.forEach((count, i) => { stockLeft[i] += count; });
          }
        }
        pickDieSets(0, 0);

        if (bestForThisNesting) {
          const byFold = [];
          foldsToFill.forEach((item, j) => { byFold[item.foldIndex] = bestForThisNesting.picked[j]; });
          bestWithinStock = { dieCount: bestForThisNesting.dieCount, setups: nesting.setups, parentOf: nesting.parentOf, byFold };
        }
      }

      if (!bestWithinStock) return { stockFail: true, timedOut };
      bestNesting = { dieCount: bestWithinStock.dieCount, setups: bestWithinStock.setups, parentOf: bestWithinStock.parentOf };
      chosenDiesByFold = bestWithinStock.byFold;
    }

    // ----- Step 9: turn the plan into exact positions --------------------
    const parentOfFold = bestNesting.parentOf;
    const childrenOfFold = folds.map(() => []);
    parentOfFold.forEach((parent, foldIndex) => { if (parent >= 0) childrenOfFold[parent].push(foldIndex); });
    const placedDies = [];   // { size, start, end }
    const placedFolds = [];  // { foldIndex, start, end }
    let roundingProblem = false;

    // Lays out one fold starting at "start", then the smaller folds inside it.
    // Its stretches ("slots") go before, between and after the smaller folds.
    function layOutFold(foldIndex, start) {
      const children = childrenOfFold[foldIndex];
      const stretchCount = Math.min(children.length + 1, MAX_STRETCHES);
      const ownLength = folds[foldIndex].span - children.reduce((sum, child) => sum + folds[child].span, 0);

      const slots = [];
      for (let j = 0; j <= children.length; j++) slots.push({ sizes: [], startingLength: 0, empty: false });

      if (chosenDiesByFold) {
        // Limited stock: one die set per fold. When there are smaller folds
        // and room for it, split the dies between the first and last slot
        // so the layout stays balanced.
        const chosen = chosenDiesByFold[foldIndex];
        const sizes = chosen.sizes.slice().sort((a, b) => b - a);
        if (chosen.empty) {
          slots[0] = { sizes: [], startingLength: ownLength, empty: true };
        } else if (children.length >= 1 && sizes.length >= 2 && chosen.total + 2 * endGap <= ownLength + 1e-9) {
          const left = [];
          const right = [];
          let leftTotal = 0;
          let rightTotal = 0;
          for (const size of sizes) {
            if (leftTotal <= rightTotal) { left.push(size); leftTotal += size; }
            else { right.push(size); rightTotal += size; }
          }
          slots[0] = { sizes: left, startingLength: 0 };
          slots[children.length] = { sizes: right, startingLength: 0 };
        } else {
          slots[0] = { sizes, startingLength: 0 };
        }
      } else {
        // Unlimited stock: use the split found in step 6. The last stretch
        // goes in the last slot; any unused slots stay at length 0.
        const stretches = stretchesOfSplit(stretchCount, Math.round(ownLength / gridStep));
        stretches.forEach((stretchSteps, j) => {
          const sizes = stretchSteps ? diesForStretch(stretchSteps) : [];
          const slotIndex = j === stretches.length - 1 ? children.length : j;
          slots[slotIndex] = { sizes, startingLength: stretchSteps * gridStep, empty: stretchSteps > 0 && !sizes.length };
        });
      }

      // Each slot can be anywhere from its shortest to its longest length.
      const slotRanges = slots.map(slot => {
        const total = slot.sizes.reduce((sum, size) => sum + size, 0);
        const dieCount = slot.sizes.length;
        const shortest = dieCount ? total + endGap : 0;
        const longest = dieCount ? total + dieCount * maxGap : (slot.empty ? maxGap - endGap : 0);
        const length = Math.min(longest, Math.max(shortest, slot.startingLength));
        return { sizes: slot.sizes, total, dieCount, shortest, longest, length };
      });

      // Adjust the slot lengths so they add up exactly to the fold's own
      // length (the grid rounded them slightly).
      let difference = ownLength - slotRanges.reduce((sum, slot) => sum + slot.length, 0);
      for (const slot of slotRanges) {
        if (Math.abs(difference) < 1e-9) break;
        const room = difference > 0 ? slot.longest - slot.length : slot.shortest - slot.length;
        const change = difference > 0 ? Math.min(difference, room) : Math.max(difference, room);
        slot.length += change;
        difference -= change;
      }
      if (Math.abs(difference) > 1e-6) roundingProblem = true;

      placedFolds.push({ foldIndex, start, end: start + folds[foldIndex].span });

      // Walk left to right: a slot of dies, then a smaller fold, and so on.
      let position = start;
      slotRanges.forEach((slot, j) => {
        if (slot.dieCount) {
          const sizes = [...slot.sizes].sort((a, b) => b - a);
          // Spare room, after half an end gap at each end of the slot.
          let spare = slot.length - slot.total - endGap;
          // Share it evenly over the gaps between dies (each at most maxGap)...
          const gapsBetween = new Array(slot.dieCount - 1).fill(0);
          if (slot.dieCount > 1) {
            const eachGap = Math.min(maxGap, spare / (slot.dieCount - 1));
            gapsBetween.fill(eachGap);
            spare -= eachGap * (slot.dieCount - 1);
          }
          // ...and anything still left goes half to each end.
          const endClearance = endGap / 2 + Math.max(0, spare / 2);
          let dieStart = position + endClearance;
          sizes.forEach((size, d) => {
            placedDies.push({ size, start: dieStart, end: dieStart + size });
            dieStart += size + (d < gapsBetween.length ? gapsBetween[d] : 0);
          });
        }
        position += slot.length;
        if (j < children.length) {
          layOutFold(children[j], position);
          position += folds[children[j]].span;
        }
      });
    }

    // Folds on the bed by themselves are spaced up to 2" apart, and the
    // whole setup is centred on the bed.
    const foldsOnBed = [...parentOfFold.keys()].filter(foldIndex => parentOfFold[foldIndex] < 0);
    const lengthOfFoldsOnBed = foldsOnBed.reduce((sum, foldIndex) => sum + folds[foldIndex].span, 0);
    const freeRoom = bedLength - lengthOfFoldsOnBed;
    const spacing = foldsOnBed.length > 1 ? Math.min(2, freeRoom / (foldsOnBed.length + 1)) : 0;
    let nextStart = (freeRoom - spacing * (foldsOnBed.length - 1)) / 2;
    for (const foldIndex of foldsOnBed) {
      layOutFold(foldIndex, nextStart);
      nextStart += folds[foldIndex].span + spacing;
    }
    placedDies.sort((a, b) => a.start - b.start);
    placedFolds.sort((a, b) => a.foldIndex - b.foldIndex);

    // ----- Step 10: check every rule on the finished layout ---------------
    // This does not trust the steps above: it measures the result directly.
    const problems = [];
    const CHECK_TOLERANCE = 1e-6;
    for (let d = 1; d < placedDies.length; d++) {
      if (placedDies[d].start < placedDies[d - 1].end - CHECK_TOLERANCE) problems.push('Dies overlap at ' + formatInches(placedDies[d].start));
    }
    for (const fold of placedFolds) {
      const name = formatInches(folds[fold.foldIndex].length);
      // Each end is at least half an end gap away from every die.
      for (const endPoint of [fold.start, fold.end]) {
        for (const die of placedDies) {
          const distance = Math.max(die.start - endPoint, endPoint - die.end);
          if (distance < endGap / 2 - CHECK_TOLERANCE) problems.push(`Fold ${name} end at ${formatInches(endPoint)} is not in a gap`);
        }
      }
      const diesUnderFold = placedDies.filter(die => die.start >= fold.start - CHECK_TOLERANCE && die.end <= fold.end + CHECK_TOLERANCE);
      if (!diesUnderFold.length) { problems.push(`Fold ${name} has no dies`); continue; }
      // No more than half a max gap of unsupported metal at each end.
      const firstDie = diesUnderFold[0];
      const lastDie = diesUnderFold[diesUnderFold.length - 1];
      if (firstDie.start - fold.start > maxGap / 2 + CHECK_TOLERANCE || fold.end - lastDie.end > maxGap / 2 + CHECK_TOLERANCE) {
        problems.push(`Fold ${name} end overhang too long`);
      }
      // No gap under the fold wider than the max gap.
      for (let d = 1; d < diesUnderFold.length; d++) {
        const gap = diesUnderFold[d].start - diesUnderFold[d - 1].end;
        if (gap > maxGap + CHECK_TOLERANCE) problems.push(`Gap of ${formatInches(gap)} inside fold ${name}`);
      }
    }
    if (placedDies.length && (placedDies[0].start < -CHECK_TOLERANCE || placedDies[placedDies.length - 1].end > bedLength + CHECK_TOLERANCE)) {
      problems.push('Dies run off the bed');
    }
    if (roundingProblem) problems.push('Could not convert to exact sizes');
    dieSizes.forEach((size, i) => {
      const used = placedDies.filter(die => Math.abs(die.size - size) < 1e-9).length;
      if (used > quantityAvailable[i]) problems.push('Uses more ' + formatInches(size) + ' dies than in stock');
    });

    return { dieCount: bestNesting.dieCount, placedDies, placedFolds, parentOf: parentOfFold, problems };
  }

  // --- Run it, retrying without shared gaps if the first try fails ------
  let result = findLayout(true);
  if (result && (result.stockFail || result.problems.length)) {
    const retry = findLayout(false);
    if (retry && !retry.stockFail && !retry.problems.length) result = retry;
  }

  // Not enough stock: say which sizes run short in the unlimited best layout.
  if (result && result.stockFail) {
    const unlimited = solveLayout({ ...input, stock: (input.stock || []).map(die => ({ size: die.size, quantity: Infinity })) });
    const messages = [result.timedOut
      ? 'No layout within the dies in stock was found in the time allowed. The stock may be too tight for these folds.'
      : 'No layout fits the dies in stock.'];
    if (unlimited.ok) {
      const shortSizes = Object.keys(unlimited.countBySize).map(Number)
        .filter(size => unlimited.countBySize[size] > (stockBySize.get(size) ?? Infinity))
        .sort((a, b) => b - a);
      const shortList = shortSizes.map(size => unlimited.countBySize[size] + ' × ' + formatInches(size) + ' (you have ' + stockBySize.get(size) + ')').join(', ');
      messages.push(`With unlimited dies the best layout uses ${unlimited.totalDies} dies` + (shortSizes.length ? `, including ${shortList}.` : '.') +
        ' Add more dies of those sizes, add another size, or change the folds.');
    }
    return { ok: false, errors: messages };
  }

  // No layout at all: find out whether one fold is impossible on its own.
  if (!result) {
    const reasons = [];
    const foldWorksAlone = length => solveLayout({ folds: [length], dies: input.dies, endGap, maxGap, bedLength: Math.max(bedLength, length + endGap), allowSeparate: true, isInnerCheck: true }).ok;
    const impossibleFolds = input.isInnerCheck ? [] : folds.filter(fold => !foldWorksAlone(fold.length));
    if (!input.isInnerCheck && impossibleFolds.length) {
      reasons.push(`No combination of the listed dies fits fold ${impossibleFolds.map(fold => formatInches(fold.length)).join(', ')}: its dies must total no more than the fold length, and no less than the fold length plus ${formatInches(endGap)} minus ${formatInches(maxGap)} per die. Try adding a smaller die size.`);
    } else {
      reasons.push('These folds cannot all be nested and fitted on the bed with the listed dies. Try adding smaller die sizes, a longer bed, or allowing separate setups.');
    }
    return { ok: false, errors: reasons };
  }

  // Both tries broke a rule. This happens when three or more fold ends would
  // have to crowd into one gap, which makes that gap too wide.
  if (result.problems.length) {
    return { ok: false, errors: ['These folds cannot all be nested with the listed dies without a gap wider than the max gap (' + result.problems[0] + '). Try adding smaller die sizes, a longer bed, or allowing separate setups.'] };
  }

  // --- The finished layout ------------------------------------------------
  // sequence: dies and the gaps between them, left to right
  const placedDies = result.placedDies;
  const sequence = [];
  placedDies.forEach((die, d) => {
    if (d > 0) sequence.push({ type: 'gap', start: placedDies[d - 1].end, end: die.start });
    sequence.push({ type: 'die', ...die });
  });
  const countBySize = {};
  placedDies.forEach(die => { countBySize[die.size] = (countBySize[die.size] || 0) + 1; });

  return {
    ok: true,
    stockIsLimited,
    stock: dieSizes.map((size, i) => ({ size, quantity: quantityAvailable[i] })),
    dies: placedDies,               // [{ size, start, end }] left to right
    sequence,                       // dies and gaps, left to right
    folds: result.placedFolds.map(placed => ({
      length: folds[placed.foldIndex].length,  // as typed
      span: folds[placed.foldIndex].span,      // end gap centre to end gap centre
      count: folds[placed.foldIndex].count,  // how many folds have this length
      start: placed.start,                    // centre of the left end gap
      end: placed.end,                        // centre of the right end gap
      parentLength: result.parentOf[placed.foldIndex] < 0 ? null : folds[result.parentOf[placed.foldIndex]].length,
      index: placed.foldIndex,
      parentIndex: result.parentOf[placed.foldIndex],  // -1 = on the bed
    })),
    countBySize,                    // { size: number of dies used }
    totalDies: placedDies.length,
    endGap,
    maxGap,
    bedLength,
  };
}


// ---------------------------------------------------------------------
// Showing lengths
// ---------------------------------------------------------------------

// The page sets this to true to show fractions (to the nearest 1/64").
let showFractions = false;

// 12.75 becomes 12.75" or 12 3/4".
function formatInches(value) {
  if (showFractions) {
    const sign = value < 0 ? '-' : '';
    value = Math.abs(value);
    let whole = Math.floor(value);
    let numerator = Math.round((value - whole) * 64);
    if (numerator === 64) { whole++; numerator = 0; }
    let denominator = 64;
    while (numerator && numerator % 2 === 0) { numerator /= 2; denominator /= 2; }
    return sign + (numerator ? (whole ? whole + ' ' : '') + numerator + '/' + denominator : whole) + '"';
  }
  return Number(value.toFixed(3)).toString() + '"';
}

// Lets Node.js load this file for testing.
if (typeof module !== 'undefined') module.exports = { solveLayout, parseDieStock, parseFoldList, parseLength, formatInches };
