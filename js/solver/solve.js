// =====================================================================
// Press brake die layout solver: the main entry point, solveLayout()
//
// Given fold lengths (and optionally the metal thickness of each), the
// dies in stock, the end-of-fold gap, the maximum gap allowed under a fold
// and the press brake length, this finds one row of dies (with gaps) where:
//   * fold lengths are outside lengths, so the centreline of the metal at
//     each end is half the thickness in from the end: a fold of length X
//     and thickness T has its two centrelines X - T apart (X apart when
//     T is 0),
//   * each end's centreline is in the exact centre of its own gap, and
//     that gap is the end-of-fold gap wide (so the dies on each side are
//     half an end gap away); only gaps between dies take up slack,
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
//   folds:         [fold lengths, or { length, thickness } objects],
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

  // Each fold as { length, thickness }; a plain number has no thickness.
  const typedFolds = input.folds.map(fold => (typeof fold === 'number' ? { length: fold, thickness: 0 } : { length: fold.length, thickness: fold.thickness || 0 }));
  const nameOf = fold => formatInches(fold.length) + (fold.thickness ? ' @ ' + formatInches(fold.thickness) : '');
  const thicknessErrors = [];
  for (const fold of typedFolds) {
    const message = fold.thickness < 0
      ? `Metal thickness on break ${nameOf(fold)} cannot be negative.`
      : fold.thickness >= endGap - TOLERANCE
        ? `Metal thickness on break ${nameOf(fold)} must be less than the clearance gap minimum (${formatInches(endGap)}).`
        : fold.thickness >= fold.length
          ? `Metal thickness on break ${nameOf(fold)} must be less than the break length.`
          : null;
    if (message && !thicknessErrors.includes(message)) thicknessErrors.push(message);
  }
  if (thicknessErrors.length) return { ok: false, errors: thicknessErrors };

  // --- Step 2: list each different fold once, longest first -----------
  // Folds with the same length and thickness use the same span of dies, so
  // they are merged and counted. "folds[0]" is always the longest fold.
  // "length" is the fold as typed (its outside length). "span" is the
  // distance between the centrelines of the metal at its two ends, which
  // are the centres of its two end gaps:
  //       span = length - thickness
  // Everything that places dies and folds works with the span.
  const folds = [];
  const byLongestSpan = typedFolds.slice().sort((a, b) => (b.length - b.thickness) - (a.length - a.thickness) || b.length - a.length);
  for (const { length, thickness } of byLongestSpan) {
    const same = folds.find(fold => Math.abs(fold.length - length) < 1e-6 && Math.abs(fold.thickness - thickness) < 1e-6);
    if (same) same.count++;
    else folds.push({ length, thickness, span: length - thickness, count: 1 });
  }
  const foldCount = folds.length;

  const tooLong = folds.filter(fold => fold.span > bedLength + TOLERANCE);
  if (tooLong.length) {
    return { ok: false, errors: [`Break ${nameOf(tooLong[0])} (${formatInches(tooLong[0].span)} between its gap centers) is longer than the ram (${formatInches(bedLength)}).`] };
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
  // fold, die, thickness and gap: every length the solver works with is a
  // sum or difference of those inputs. So the step becomes the largest one
  // that divides them all (1/8" for inputs typed in 1/8", 0.05" for 0.3
  // and 0.55, 0.0025" for a thickness of 0.06 with lengths in 1/16"), as
  // long as the tables stay a sensible size (40000 steps).
  // Thicknesses such as 0.0598 (16 gauge) can need a much finer step. Then
  // the step only has to divide the fold lengths, dies and gaps, so just
  // the room between gap centres falls between grid points. That room is
  // rounded down, and the dies chosen for each fold must be able to
  // stretch one step further ("spareSteps"), which covers the difference.
  // 1/16000" is the finest unit tried: it holds 1/128" and 0.001" exactly.
  const FINEST_UNIT = 16000;
  const greatestCommonDivisor = (a, b) => (b ? greatestCommonDivisor(b, a % b) : a);
  const commonStepOf = values => {
    const steps = values.map(value => value * FINEST_UNIT);
    if (!steps.every(step => Math.abs(step - Math.round(step)) < 1e-6)) return null;
    return steps.map(Math.round).reduce(greatestCommonDivisor) / FINEST_UNIT;
  };
  const usable = step => step && (step >= gridStep || longestFold / step <= 40000);
  const exactStep = commonStepOf([...folds.map(fold => fold.length), ...folds.map(fold => fold.thickness), ...dieSizes, endGap, maxGap]);
  const stepWithoutThickness = commonStepOf([...folds.map(fold => fold.length), ...dieSizes, endGap, maxGap]);
  let spareSteps = 1;
  if (usable(exactStep)) {
    gridStep = exactStep;
    spareSteps = 0;
  } else if (usable(stepWithoutThickness)) {
    gridStep = stepWithoutThickness;
  }
  const gridSize = Math.ceil(longestFold / gridStep + TOLERANCE) + 2; // number of grid positions
  // Gaps are rounded the safe way: the end gap up, the max gap down.
  const endGapSteps = Math.ceil(endGap / gridStep - 1e-6);
  const maxGapSteps = Math.floor(maxGap / gridStep + 1e-6);
  const dieSizeSteps = dieSizes.map(size => Math.max(1, Math.round(size / gridStep)));
  const smallestDieSteps = Math.min(...dieSizeSteps);

  // The real work, steps 5 to 10. The tables do not depend on the stock,
  // so they are built once and also used to explain a failure.
  const setup = {
    folds, foldCount, dieSizes, dieSizeSteps, smallestDieSteps,
    quantityAvailable, stockIsLimited, gridStep, gridSize,
    endGap, maxGap, endGapSteps, maxGapSteps, bedLength, spareSteps,
    allowSeparate, TOLERANCE,
  };
  const tables = buildDieTables(setup);                   // steps 5-6

  function findLayout(useStock) {
    const thisSetup = useStock ? setup : { ...setup, stockIsLimited: false, quantityAvailable: dieSizes.map(() => Infinity) };
    const nesting = findBestNesting(thisSetup, tables);   // step 7
    if (!nesting) return null;
    let bestNesting = nesting.bestNesting;
    let chosenDiesByFold = null;

    if (thisSetup.stockIsLimited) {                       // step 8
      const fitted = fitToStock(thisSetup, tables, nesting.workableNestings);
      if (fitted.stockFail) return fitted;
      bestNesting = fitted.bestNesting;
      chosenDiesByFold = fitted.chosenDiesByFold;
    }

    const placed = placeDiesAndFolds(thisSetup, tables, bestNesting, chosenDiesByFold);  // step 9
    const problems = checkLayout(thisSetup, placed);                                      // step 10

    return { dieCount: bestNesting.dieCount, placedDies: placed.placedDies, placedFolds: placed.placedFolds, parentOf: placed.parentOfFold, problems };
  }

  // --- Run it ------------------------------------------------------------
  const result = findLayout(true);

  // Not enough stock: say which sizes run short in the unlimited best layout.
  if (result && result.stockFail) {
    const unlimited = findLayout(false);
    const messages = [result.timedOut
      ? 'No layout within the punches in stock was found in the time allowed. The stock may be too tight for these breaks.'
      : 'No layout fits the punches in stock.'];
    if (unlimited && !unlimited.problems.length) {
      const countBySize = {};
      unlimited.placedDies.forEach(die => { countBySize[die.size] = (countBySize[die.size] || 0) + 1; });
      const shortSizes = Object.keys(countBySize).map(Number)
        .filter(size => countBySize[size] > (stockBySize.get(size) ?? Infinity))
        .sort((a, b) => b - a);
      const shortList = shortSizes.map(size => countBySize[size] + ' × ' + formatInches(size) + ' (you have ' + stockBySize.get(size) + ')').join(', ');
      messages.push(`With unlimited punches the best layout uses ${unlimited.placedDies.length} punches` + (shortSizes.length ? `, including ${shortList}.` : '.') +
        ' Add more punches of those sizes, add another size, or change the breaks.');
    }
    return { ok: false, errors: messages };
  }

  // No layout at all: find out whether one fold is impossible on its own
  // (with any number of dies), straight from the tables. On its own a
  // fold's end gaps may be widened, as in step 7.
  if (!result) {
    const reasons = [];
    const { splitTable, fullSplitTable, IMPOSSIBLE } = tables;
    const mostWidening = 2 * Math.floor(Math.max(0, maxGapSteps - endGapSteps) / 2);
    const wideningStep = Math.max(1, Math.ceil(mostWidening / 8));
    const foldWorksAlone = fold => {
      const steps = Math.floor(fold.span / gridStep + 1e-6);
      const spare = Math.abs(fold.span / gridStep - Math.round(fold.span / gridStep)) > 1e-6;
      if (splitTable(1, spare)[steps] < IMPOSSIBLE) return true;
      for (let widening = wideningStep; widening <= mostWidening && widening <= steps; widening += wideningStep) {
        if (fullSplitTable(1, spare)[steps - widening] < IMPOSSIBLE) return true;
      }
      return false;
    };
    const impossibleFolds = folds.filter(fold => !foldWorksAlone(fold));
    if (impossibleFolds.length) {
      reasons.push(`No combination of the listed punches fits break ${impossibleFolds.map(nameOf).join(', ')}. Its metal centerlines must sit in the centers of its end gaps, each gap at least ${formatInches(endGap)} and at most ${formatInches(maxGap)} wide, with gaps between punches no wider than ${formatInches(maxGap)}. Try adding a smaller punch size.`);
    } else if (input.isInnerCheck) {
      reasons.push('These breaks cannot all be fitted together.');
    } else {
      reasons.push(explainWhyBreaksDoNotFit());
    }
    return { ok: false, errors: reasons };
  }

  // Every break works on its own, but not all together: try to say why.
  // This only runs after a failure, so it may take a little time.
  function explainWhyBreaksDoNotFit() {
    // (a) Breaks that must each be a setup of their own. A break sits inside
    // a longer one only if each of its ends either lands exactly on the
    // longer break's end (sharing that gap) or far enough in for punches to
    // fit between: at least one punch plus the clearance gap minimum. The two
    // ends' offsets add up to the difference in spans, so a difference that
    // is more than 0 but less than that can never nest, however many breaks
    // sit in between. A break that cannot nest inside any longer break must
    // sit directly on the ram, and those breaks side by side take up the sum
    // of their spans.
    const smallestStretch = endGap + Math.min(...dieSizes);
    const tooClose = difference => difference > TOLERANCE && difference < smallestStretch - TOLERANCE;
    const onTheirOwn = [];  // [{ fold, closest: the nearest longer break, or null for the longest }]
    folds.forEach((fold, position) => {
      const longer = folds.filter((other, otherPosition) => otherPosition !== position && other.span >= fold.span - TOLERANCE &&
        (other.span > fold.span + TOLERANCE || otherPosition < position));
      if (longer.every(other => tooClose(other.span - fold.span))) {
        const closest = longer.reduce((best, other) => (!best || other.span < best.span ? other : best), null);
        onTheirOwn.push({ fold, closest });
      }
    });
    const widthNeeded = onTheirOwn.reduce((sum, { fold }) => sum + fold.span, 0);
    if (onTheirOwn.length > 1 && widthNeeded > bedLength + TOLERANCE) {
      const names = onTheirOwn.map(({ fold }) => nameOf(fold));
      const listed = names.length === 2 ? names.join(' and ') : names.slice(0, -1).join(', ') + ' and ' + names[names.length - 1];
      const closeness = onTheirOwn.filter(({ closest }) => closest).map(({ fold, closest }) =>
        `${nameOf(fold)} is only ${formatInches(closest.span - fold.span)} shorter between gap centers than ${nameOf(closest)}`);
      return `Breaks ${listed} cannot nest inside each other, and side by side they need ${formatInches(widthNeeded)} of ram (between gap centers), but the ram is ${formatInches(bedLength)}. ` +
        `${closeness.join('; ')}. A nested break's ends must either share the larger break's gaps exactly or sit at least ${formatInches(smallestStretch)} in (the smallest punch plus the clearance gap minimum). ` +
        `Use a ram at least ${formatInches(widthNeeded)} wide, or change one of these lengths.`;
    }

    // (b) Add the breaks one at a time, longest first, until they stop
    // fitting, to name the break that tips it over. Punch stock is left out:
    // this failure is about the lengths, not the stock. Capped in time.
    const deadline = Date.now() + 3000;
    const expanded = fold => Array.from({ length: fold.count }, () => ({ length: fold.length, thickness: fold.thickness }));
    for (let count = 2; count <= foldCount && Date.now() < deadline; count++) {
      const attempt = solveLayout({ folds: folds.slice(0, count).flatMap(expanded), dies: dieSizes, endGap, maxGap, bedLength, allowSeparate, isInnerCheck: true });
      if (!attempt.ok) {
        const before = folds.slice(0, count - 1).map(nameOf);
        const breaker = nameOf(folds[count - 1]);
        return `${before.length === 1 ? 'Break ' + before[0] + ' fits on its own' : 'Breaks ' + before.join(', ') + ' fit on the ram together'}, but adding ${breaker} makes it impossible to nest and fit them with the listed punches. ` +
          `Try changing ${breaker}, adding smaller punch sizes, or a wider ram.`;
      }
    }

    // (c) Nothing more specific found.
    return 'These breaks cannot all be nested and fitted on the ram with the listed punches. Try adding smaller punch sizes or a wider ram.';
  }

  // The layout broke a rule (the final check found a problem).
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
      length: folds[placed.foldIndex].length,  // as typed (outside length)
      thickness: folds[placed.foldIndex].thickness,  // metal thickness (0 if none)
      span: folds[placed.foldIndex].span,      // metal centreline to centreline = gap centre to gap centre
      count: folds[placed.foldIndex].count,  // how many folds have this length
      start: placed.start,                    // left metal centreline = centre of the left end gap
      end: placed.end,                        // right metal centreline = centre of the right end gap
      parentLength: result.parentOf[placed.foldIndex] < 0 ? null : folds[result.parentOf[placed.foldIndex]].length,
      parentThickness: result.parentOf[placed.foldIndex] < 0 ? null : folds[result.parentOf[placed.foldIndex]].thickness,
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
