// =====================================================================
// Solver part 5 of 7: staying within the dies in stock (step 8)
// =====================================================================

// ----- Step 8: stay within the dies in stock -------------------------
// Only when quantities were given. Each fold's own leftover length S is
// covered by a set of n dies (total D) shared over m stretches of dies
// (m is at most the number of stretches the fold has: one more than the
// smaller folds inside it). It fits when
//       D + m * endGap  <=  S  <=  D + m * endGap + (n - m) * maxGap
// (the gap at each fold end stays at exactly the end gap, so the fold end
// sits in its centre; the slack goes into the gaps between dies). A fold
// with widened end gaps (see nesting.js) must use every stretch.
// Nestings are tried fewest dies first, then fewest setups. Each is tried
// with the widenings found in step 7 and with none, and for each a search
// picks a set of dies for every fold without using more than are in stock.
//
// "workableNestings" comes from findBestNesting(). Returns
// { stockFail: true, timedOut } when nothing fits the stock, otherwise
//   { bestNesting: { dieCount, setups, parentOf, widening }, chosenDiesByFold }
// where each chosen die set has { sizes, total, stretchesInUse }.
function fitToStock(setup, tables, workableNestings) {
  const { folds, foldCount, dieSizes, quantityAvailable, gridStep, gridSize, endGap, maxGap } = setup;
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

  // How many stretches a die set of n dies (total D) can use to cover S:
  // the preferred count, or 0 if none works. With "useAll" it must be all
  // k; otherwise two when there are smaller folds (keeps the layout
  // balanced), else one, else the fewest that work.
  const fitsWith = (S, n, D, m) => n >= m && D + m * endGap <= S + 1e-9 && S <= D + m * endGap + (n - m) * maxGap + 1e-9;
  function stretchesToUse(S, n, D, k, useAll) {
    if (useAll) return fitsWith(S, n, D, k) ? k : 0;
    if (k >= 2 && fitsWith(S, n, D, 2)) return 2;
    for (let m = 1; m <= Math.min(k, n); m++) if (fitsWith(S, n, D, m)) return m;
    return 0;
  }

  // All die sets (up to 600) that can cover a leftover length, fewest
  // dies first, then longest total. Remembered for reuse.
  const dieSetCache = new Map();
  function dieSetsFor(leftover, stretchCount, useAll) {
    const cacheKey = leftover.toFixed(5) + '/' + stretchCount + '/' + useAll;
    if (dieSetCache.has(cacheKey)) return dieSetCache.get(cacheKey);
    const options = [];
    const noDies = () => dieSizes.map(() => 0);
    if (leftover < 1e-6) {
      if (!useAll) options.push({ sizes: [], countBySize: noDies(), dieCount: 0, total: 0, stretchesInUse: 0 });
    } else {
      const leftoverSteps = Math.round(leftover / gridStep);
      const fewestPossible = leftoverSteps < gridSize && fewestDies[leftoverSteps] > 0 ? fewestDies[leftoverSteps] : 1;
      const mostToTry = Math.max(fewestPossible, useAll ? stretchCount : 1) + 4;
      const countBySize = noDies();

      // Choose how many of each size, largest size first.
      function chooseCounts(sizeIndex, dieCount, total) {
        if (options.length >= 600 || outOfTime()) return;
        if (sizeIndex === dieSizes.length) {
          const stretchesInUse = dieCount > 0 ? stretchesToUse(leftover, dieCount, total, stretchCount, useAll) : 0;
          if (stretchesInUse) {
            const sizes = [];
            countBySize.forEach((count, i) => { for (let c = 0; c < count; c++) sizes.push(dieSizes[i]); });
            options.push({ sizes, countBySize: countBySize.slice(), dieCount, total, stretchesInUse });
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

  // Searches for die sets for one nesting with the given widenings.
  function tryNesting(nesting, widening) {
    const childrenOf = folds.map(() => []);
    nesting.parentOf.forEach((parent, foldIndex) => { if (parent >= 0) childrenOf[parent].push(foldIndex); });

    // Folds with the fewest options are decided first.
    const foldsToFill = folds.map((fold, foldIndex) => {
      const children = childrenOf[foldIndex];
      const leftover = fold.span - widening[foldIndex] * gridStep -
        children.reduce((sum, child) => sum + folds[child].span + widening[child] * gridStep, 0);
      const useAll = widening[foldIndex] > 0 || children.some(child => widening[child] > 0);
      return { foldIndex, options: dieSetsFor(Math.max(0, leftover), children.length + 1, useAll) };
    });
    if (foldsToFill.some(item => !item.options.length)) return;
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
      bestWithinStock = { dieCount: bestForThisNesting.dieCount, setups: nesting.setups, parentOf: nesting.parentOf, widening, byFold };
    }
  }

  const noWidening = new Array(foldCount).fill(0);
  for (const nesting of nestingsBestFirst) {
    // Stop once no remaining nesting can beat what we already have.
    if (bestWithinStock && (nesting.dieCount > bestWithinStock.dieCount ||
        (nesting.dieCount === bestWithinStock.dieCount && nesting.setups >= bestWithinStock.setups))) break;
    if (timedOut || Date.now() > deadline) { timedOut = true; break; }
    tryNesting(nesting, nesting.widening);
    if (nesting.widening.some(widening => widening > 0)) tryNesting(nesting, noWidening);
  }

  if (!bestWithinStock) return { stockFail: true, timedOut };
  return {
    bestNesting: { dieCount: bestWithinStock.dieCount, setups: bestWithinStock.setups, parentOf: bestWithinStock.parentOf, widening: bestWithinStock.widening },
    chosenDiesByFold: bestWithinStock.byFold,
  };
}

// Lets Node.js load this file for testing.
if (typeof module !== 'undefined') module.exports = { fitToStock };
