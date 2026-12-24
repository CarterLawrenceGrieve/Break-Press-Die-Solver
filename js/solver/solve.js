// =====================================================================
// Press brake die layout solver: the main entry point, solveLayout()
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
// All lengths are in inches. The solver is spread over these files, which
// index.html loads in this order (this one last):
//   parse.js       reading what the user typed
//   format.js      showing lengths as text
//   die-tables.js  steps 5-6: the fewest-dies tables
//   nesting.js     step 7: choosing how the folds nest
//   stock.js       step 8: staying within the dies in stock
//   placement.js   step 9: exact positions
//   check.js       step 10: checking every rule
// None of them has page code, so they can be run and tested on their own
// with Node.js: require('./js/solver/solve.js') gives the whole solver.
// =====================================================================

if (typeof module !== 'undefined') {
  var { parseLength, parseFoldList, parseDieStock } = require('./parse.js');
  var { formatInches } = require('./format.js');
  var { buildDieTables } = require('./die-tables.js');
  var { findBestNesting } = require('./nesting.js');
  var { fitToStock } = require('./stock.js');
  var { placeDiesAndFolds } = require('./placement.js');
  var { checkLayout } = require('./check.js');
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
  if (!(endGap > 0)) inputErrors.push('Clearance gap minimum must be more than 0.');
  if (!(maxGap >= endGap)) inputErrors.push('Clearance gap maximum must be at least the clearance gap minimum.');
  if (!(bedLength > 0)) inputErrors.push('Total ram width must be more than 0.');
  if (!input.folds.length) inputErrors.push('Enter at least one break length.');
  if (!input.dies.length) inputErrors.push('Enter at least one punch size.');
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
    return { ok: false, errors: [`Break ${formatInches(tooLong[0].length)} plus its clearance gaps (${formatInches(tooLong[0].span)}) is longer than the ram (${formatInches(bedLength)}).`] };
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
  // A coarser grid gives exactly the same answers when it divides every
  // fold, die and gap: every length the solver works with is a sum or
  // difference of those inputs. So the step grows to the largest one that
  // divides them all (1/8" for inputs typed in 1/8", 0.05" for 0.3 and
  // 0.55), which makes the tables below much smaller and the solver much
  // faster. 1/16000" is the finest unit tried: it holds both 1/128" and
  // 0.001" exactly.
  const FINEST_UNIT = 16000;
  const inputSteps = [...folds.map(fold => fold.length), ...dieSizes, endGap, maxGap].map(value => value * FINEST_UNIT);
  if (inputSteps.every(steps => Math.abs(steps - Math.round(steps)) < 1e-6)) {
    const greatestCommonDivisor = (a, b) => (b ? greatestCommonDivisor(b, a % b) : a);
    const commonStep = inputSteps.map(Math.round).reduce(greatestCommonDivisor) / FINEST_UNIT;
    if (commonStep > gridStep) gridStep = commonStep;
  }
  const gridSize = Math.ceil(longestFold / gridStep + TOLERANCE) + 2; // number of grid positions
  // Gaps are rounded the safe way: the end gap up, the max gap down.
  const endGapSteps = Math.ceil(endGap / gridStep - 1e-6);
  const maxGapSteps = Math.floor(maxGap / gridStep + 1e-6);
  const dieSizeSteps = dieSizes.map(size => Math.max(1, Math.round(size / gridStep)));
  const smallestDieSteps = Math.min(...dieSizeSteps);

  // The real work, steps 5 to 10. "allowEmptyStretches" lets two fold ends
  // share one gap with no die between them, when they are close enough
  // together. If that leads to a layout that fails the final check, it is
  // run again without.
  function findLayout(allowEmptyStretches) {
    const setup = {
      folds, foldCount, dieSizes, dieSizeSteps, smallestDieSteps,
      quantityAvailable, stockIsLimited, gridStep, gridSize,
      endGap, maxGap, endGapSteps, maxGapSteps, bedLength,
      allowSeparate, allowEmptyStretches, TOLERANCE,
    };
    const tables = buildDieTables(setup);                 // steps 5-6

    const nesting = findBestNesting(setup, tables);       // step 7
    if (!nesting) return null;
    let bestNesting = nesting.bestNesting;
    let chosenDiesByFold = null;

    if (stockIsLimited) {                                 // step 8
      const fitted = fitToStock(setup, tables, nesting.workableNestings);
      if (fitted.stockFail) return fitted;
      bestNesting = fitted.bestNesting;
      chosenDiesByFold = fitted.chosenDiesByFold;
    }

    const placed = placeDiesAndFolds(setup, tables, bestNesting, chosenDiesByFold);  // step 9
    const problems = checkLayout(setup, placed);                                      // step 10

    return { dieCount: bestNesting.dieCount, placedDies: placed.placedDies, placedFolds: placed.placedFolds, parentOf: placed.parentOfFold, problems };
  }

  // --- Run it, retrying without shared gaps if the first try fails ------
  let result = findLayout(true);
  // A stock search that ran out of time is not retried: the retry searches
  // fewer layouts, so it would only use up the same time again.
  if (result && !result.timedOut && (result.stockFail || result.problems.length)) {
    const retry = findLayout(false);
    if (retry && !retry.stockFail && !retry.problems.length) result = retry;
  }

  // Not enough stock: say which sizes run short in the unlimited best layout.
  if (result && result.stockFail) {
    const unlimited = solveLayout({ ...input, stock: (input.stock || []).map(die => ({ size: die.size, quantity: Infinity })) });
    const messages = [result.timedOut
      ? 'No layout within the punches in stock was found in the time allowed. The stock may be too tight for these breaks.'
      : 'No layout fits the punches in stock.'];
    if (unlimited.ok) {
      const shortSizes = Object.keys(unlimited.countBySize).map(Number)
        .filter(size => unlimited.countBySize[size] > (stockBySize.get(size) ?? Infinity))
        .sort((a, b) => b - a);
      const shortList = shortSizes.map(size => unlimited.countBySize[size] + ' × ' + formatInches(size) + ' (you have ' + stockBySize.get(size) + ')').join(', ');
      messages.push(`With unlimited punches the best layout uses ${unlimited.totalDies} punches` + (shortSizes.length ? `, including ${shortList}.` : '.') +
        ' Add more punches of those sizes, add another size, or change the breaks.');
    }
    return { ok: false, errors: messages };
  }

  // No layout at all: find out whether one fold is impossible on its own.
  if (!result) {
    const reasons = [];
    const foldWorksAlone = length => solveLayout({ folds: [length], dies: input.dies, endGap, maxGap, bedLength: Math.max(bedLength, length + endGap), allowSeparate: true, isInnerCheck: true }).ok;
    const impossibleFolds = input.isInnerCheck ? [] : folds.filter(fold => !foldWorksAlone(fold.length));
    if (!input.isInnerCheck && impossibleFolds.length) {
      reasons.push(`No combination of the listed punches fits break ${impossibleFolds.map(fold => formatInches(fold.length)).join(', ')}: its punches must total no more than the break length, and no less than the break length plus ${formatInches(endGap)} minus ${formatInches(maxGap)} per punch. Try adding a smaller punch size.`);
    } else {
      reasons.push('These breaks cannot all be nested and fitted on the ram with the listed punches. Try adding smaller punch sizes or a wider ram.');
    }
    return { ok: false, errors: reasons };
  }

  // Both tries broke a rule. This happens when three or more fold ends would
  // have to crowd into one gap, which makes that gap too wide.
  if (result.problems.length) {
    return { ok: false, errors: ['These breaks cannot all be nested with the listed punches without a gap wider than the clearance gap maximum (' + result.problems[0] + '). Try adding smaller punch sizes or a wider ram.'] };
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

// Lets Node.js load the whole solver for testing.
if (typeof module !== 'undefined') module.exports = { solveLayout, parseDieStock, parseFoldList, parseLength, formatInches };
