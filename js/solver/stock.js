// =====================================================================
// Solver part 5 of 7: staying within the dies in stock (step 8)
// =====================================================================

// ----- Step 8: stay within the dies in stock -------------------------
// Only when quantities were given. Each fold's own leftover length S
// needs a set of dies with D + endGap <= S <= D + n * maxGap (the
// stretches can share out the slack, so only the totals matter).
// Nestings are tried fewest dies first, then fewest setups, and for each one a search picks a
// set of dies for every fold without using more than are in stock.
//
// "workableNestings" comes from findBestNesting(). Returns
// { stockFail: true, timedOut } when nothing fits the stock, otherwise
//   { bestNesting: { dieCount, setups, parentOf }, chosenDiesByFold }
function fitToStock(setup, tables, workableNestings) {
  const { folds, dieSizes, quantityAvailable, gridStep, gridSize, endGap, maxGap, allowEmptyStretches } = setup;
  const { fewestDies, IMPOSSIBLE } = tables;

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

  // Fewest dies first, then fewest separate setups (nest on a tie).
  const nestingsBestFirst = [...workableNestings.values()].sort((a, b) => a.dieCount - b.dieCount || a.setups - b.setups);
  let bestWithinStock = null;

  for (const nesting of nestingsBestFirst) {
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
  return {
    bestNesting: { dieCount: bestWithinStock.dieCount, setups: bestWithinStock.setups, parentOf: bestWithinStock.parentOf },
    chosenDiesByFold: bestWithinStock.byFold,
  };
}

// Lets Node.js load this file for testing.
if (typeof module !== 'undefined') module.exports = { fitToStock };
