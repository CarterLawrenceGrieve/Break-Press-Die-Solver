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
//   * each end sits in a gap between dies, with at least "sideClearance"
//     (1/16") between the metal and the die on each side. So the centreline
//     is at least 1/16" + T/2 from each die. It is put in the centre of the
//     gap where possible and moved off centre only when that saves dies or
//     makes a layout possible,
//   * that gap is between the end-of-fold gap and the maximum gap wide, and
//     never narrower than T + 1/8". Ends of different folds may share a gap
//     when each keeps its own clearance,
//   * at the outside ends of a setup, the metal reaches no more than the
//     maximum gap past the last die (measured to its outer face),
//   * no gap under a fold is wider than the maximum gap,
//   * smaller folds nest inside larger ones (or sit side by side on the bed), and
//   * the total number of dies is as small as possible.
//
// All lengths are in inches. The solver is spread over these files, which
// index.html loads in this order (setups.js comes after this one):
//   parse.js           reading what the user typed
//   format.js          showing lengths as text
//   die-tables.js      the fewest-dies tables
//   nesting.js         choosing how the folds nest
//   stock.js           staying within the dies in stock
//   linear-program.js  the arithmetic behind the exact positions
//   placement.js       exact positions
//   check.js           checking every rule
//   setups.js          keeping *** groups apart, and the simpler layouts
// None of them has page code, so they can be run and tested on their own
// with Node.js: require('./js/solver/solve.js') gives the whole solver.
// =====================================================================

if (typeof module !== 'undefined') {
  var { parseLength, parseFoldList, parseDieStock } = require('./parse.js');
  var { formatInches, markLength, showLengths } = require('./format.js');
  var { buildDieTables } = require('./die-tables.js');
  var { listNestings, fewestDiesForNesting } = require('./nesting.js');
  var { createStockSearch } = require('./stock.js');
  var { placeDiesAndFolds } = require('./placement.js');
  var { checkLayout } = require('./check.js');
}

// The least room between the metal and the die on each side of it.
const SIDE_CLEARANCE = 1 / 16;

// input = {
//   folds:         [fold lengths, or { length, thickness, group } objects];
//                  folds in different groups never nest in each other,
//   stock:         [{ size, quantity }]   (or dies: [sizes], all unlimited),
//   endGap:        end-of-fold gap (the narrowest a gap at a fold end may be),
//   maxGap:        largest gap allowed under a fold,
//   bedLength:     press brake length,
//   sideClearance: least room each side of the metal (1/16" when left out),
//   maxLevels:     most folds stacked inside each other (no limit when left out),
//   timeLimit:     most time to search, in ms (4000 when left out)
// }
//
// Returns either { ok: false, errors: [messages] }, where showLengths() in
// format.js turns each message into text, or a finished layout,
// described at the bottom of this function.
function solveLayout(input) {
  if (input.stock) input = { ...input, dies: input.stock.map(die => die.size) };

  const TOLERANCE = 1e-7;
  const { endGap, maxGap, bedLength } = input;
  const sideClearance = input.sideClearance ?? SIDE_CLEARANCE;

  // --- Step 1: check the inputs ---------------------------------------
  const inputErrors = [];
  if (!(endGap > 0)) inputErrors.push('Clearance gap minimum must be more than 0.');
  if (!(maxGap >= endGap)) inputErrors.push('Clearance gap maximum must be at least the clearance gap minimum.');
  if (!(bedLength > 0)) inputErrors.push('Total ram width must be more than 0.');
  if (!input.folds.length) inputErrors.push('Enter at least one break length.');
  if (!input.dies.length) inputErrors.push('Enter at least one punch size.');
  if (inputErrors.length) return { ok: false, errors: inputErrors };

  // Each fold as { length, thickness }; a plain number has no thickness.
  const typedFolds = input.folds.map(fold => (typeof fold === 'number' ? { length: fold, thickness: 0, group: 0 } : { length: fold.length, thickness: fold.thickness || 0, group: fold.group || 0 }));
  const nameOf = fold => markLength(fold.length) + (fold.thickness ? ' @ ' + markLength(fold.thickness) : '');
  const foldErrors = [];
  for (const fold of typedFolds) {
    const roomNeeded = fold.thickness + sideClearance;  // past the last die of a setup
    const message = fold.thickness < 0
      ? `Metal thickness on break ${nameOf(fold)} cannot be negative.`
      : roomNeeded > maxGap + TOLERANCE
        ? `Break ${nameOf(fold)} needs at least ${markLength(roomNeeded)} past the last punch (the metal plus ${markLength(sideClearance)}), but the clearance gap maximum is ${markLength(maxGap)}.`
        : fold.thickness >= fold.length
          ? `Metal thickness on break ${nameOf(fold)} must be less than the break length.`
          : null;
    if (message && !foldErrors.includes(message)) foldErrors.push(message);
  }
  if (foldErrors.length) return { ok: false, errors: foldErrors };

  // --- Step 2: list each different fold once, longest first -----------
  // Folds of one group with the same length and thickness use the same span of dies, so
  // they are merged and counted.
  //   length  the fold as typed (its outside length)
  //   span    between the centrelines of the metal at its two ends
  //   keep    the least distance from a centreline to a die
  //   minGap  the narrowest gap its ends fit in
  const folds = [];
  for (const { length, thickness, group } of typedFolds.slice().sort((a, b) => b.length - a.length || a.thickness - b.thickness)) {
    const same = folds.find(fold => Math.abs(fold.length - length) < 1e-6 && Math.abs(fold.thickness - thickness) < 1e-6 && fold.group === group);
    if (same) { same.count++; continue; }
    const keep = sideClearance + thickness / 2;
    folds.push({ length, thickness, group, span: length - thickness, keep, minGap: Math.max(endGap, 2 * keep), count: 1 });
  }
  const foldCount = folds.length;

  const tooLong = folds.find(fold => fold.span > bedLength + TOLERANCE);
  if (tooLong) {
    return { ok: false, errors: [`Break ${nameOf(tooLong)} (${markLength(tooLong.span)} between its metal centerlines) is longer than the ram (${markLength(bedLength)}).`] };
  }

  // --- Step 3: die sizes (largest first) and how many of each we have --
  const dieSizes = [...new Set(input.dies.map(size => Number(size.toFixed(6))))].sort((a, b) => b - a);
  const stockBySize = new Map((input.stock || []).map(die => [Number(die.size.toFixed(6)), die.quantity]));
  const quantityAvailable = dieSizes.map(size => (stockBySize.has(size) ? stockBySize.get(size) : Infinity));

  // --- Step 4: pick a measuring grid ------------------------------------
  // The search works between die edges, so its grid only has to suit the
  // dies and gaps. Fold lengths and thicknesses are just limits, and can be
  // anything. Distances are tried every "unit" (about 1/64", more when the
  // gaps are wide); the fewest-dies tables use steps of gridStep, which is
  // finer when the die sizes need it. The exact positions are worked out
  // afterwards without any grid.
  // 1/16000" is the finest step tried: it holds 1/128" and 0.001" exactly.
  const FINEST_STEP = 16000;
  const greatestCommonDivisor = (a, b) => (b ? greatestCommonDivisor(b, a % b) : a);
  const commonStepOf = values => {
    const steps = values.map(value => value * FINEST_STEP);
    if (!steps.every(step => Math.abs(step - Math.round(step)) < 1e-6)) return null;
    return steps.map(Math.round).reduce(greatestCommonDivisor) / FINEST_STEP;
  };
  const longestFold = folds[0].length;
  let unit = 1 / 64;
  while (2 * maxGap / unit > 48) unit *= 2;
  const usable = step => step && longestFold / step <= 40000;
  const commonStep = [commonStepOf([...dieSizes, endGap, maxGap]), commonStepOf(dieSizes)].find(usable) || unit;
  let gridStep;
  if (commonStep >= unit) {
    unit = commonStep / Math.ceil(commonStep / unit - 1e-9);
    gridStep = unit;
  } else {
    gridStep = commonStep;
    unit = gridStep * Math.floor(unit / gridStep + 1e-9);
  }
  const unitSteps = Math.round(unit / gridStep);
  const maxGapUnits = Math.floor(maxGap / unit + 1e-6);
  const outerGap = maxGap + sideClearance;  // widest gap at the outside of a setup, see nesting.js
  for (const fold of folds) {
    // The range its inside and outside can have (see nesting.js), in units.
    fold.insideHigh = Math.floor((fold.span - 2 * fold.keep) / unit + 1e-6);
    fold.outsideLow = Math.ceil((fold.span + 2 * fold.keep) / unit - 1e-6);
    fold.oneSidedLow = Math.ceil((fold.span + 2 * fold.keep - outerGap) / unit - 1e-6);
    fold.insideLow = Math.ceil((fold.span + 2 * fold.keep - 2 * outerGap) / unit - 1e-6);
    fold.outsideHigh = fold.insideHigh + 2 * maxGapUnits;
    fold.minGapUnits = Math.ceil(fold.minGap / unit - 1e-6);
  }
  const setup = {
    folds, foldCount, dieSizes, quantityAvailable, endGap, maxGap, bedLength, sideClearance, TOLERANCE,
    gridStep, unit, unitSteps, maxGapUnits, outerGap, maxLevels: input.maxLevels,
    minGapUnits: Math.ceil(endGap / unit - 1e-6),
    maxGapSteps: Math.floor(maxGap / gridStep + 1e-6),
    dieSizeSteps: dieSizes.map(size => Math.max(1, Math.round(size / gridStep))),
    gridSize: Math.ceil((longestFold + outerGap) / gridStep) + 2 * unitSteps,
  };

  // --- Step 5: find the best layout ---------------------------------------
  const tables = buildDieTables(setup);
  const nestingLists = listNestings(setup, tables);

  // Goes through each list of nestings, best first, and keeps the layout with the
  // fewest dies, then the fewest setups, then the metal closest to centre.
  // Returns { best, timedOut }.
  function findLayout(useStock) {
    const thisSetup = useStock ? setup : { ...setup, quantityAvailable: dieSizes.map(() => Infinity) };
    let deadline = Date.now() + (input.timeLimit || 4000); // give up after about 4 seconds
    let calls = 0;
    let timedOut = false;
    const outOfTime = () => {
      if (!timedOut && (++calls & 255) === 0 && Date.now() > deadline) timedOut = true;
      return timedOut;
    };
    const searchNesting = createStockSearch(thisSetup, tables, outOfTime);
    const CENTRED = 1e-6;
    let best = null;
    let triesForCentre = 0;
    let triedOthers = false;

    // The most dies a plan with this many setups may use and still be better.
    const mostDies = setups => {
      if (!best) return Infinity;
      const tieHelps = setups < best.setups || (setups === best.setups && best.offCentre > CENTRED && triesForCentre < 60);
      return best.dieCount - (tieHelps ? 0 : 1);
    };
    const withinStock = sizesOf => dieSizes.every((size, i) =>
      sizesOf.reduce((sum, sizes) => sum + sizes.filter(other => other === size).length, 0) <= thisSetup.quantityAvailable[i]);
    // Works out the positions of a plan and keeps it if it is the best yet.
    function consider(nesting, plan) {
      if (best && plan.dieCount === best.dieCount && nesting.setups === best.setups) triesForCentre++;
      const placed = placeDiesAndFolds(thisSetup, { parentOf: nesting.parentOf, ...plan });
      if (!placed) return false;
      const better = !best || plan.dieCount < best.dieCount || (plan.dieCount === best.dieCount &&
        (nesting.setups < best.setups || (nesting.setups === best.setups && placed.offCentre < best.offCentre - CENTRED)));
      if (better && !checkLayout(thisSetup, placed).length) {
        best = { ...placed, dieCount: plan.dieCount, setups: nesting.setups };
        triesForCentre = 0;
      }
      return true;
    }

    for (const list of nestingLists) for (const nesting of list) {
      if (list !== nestingLists[0] && !triedOthers) {
        // The plain chains are done: a little more time for the other nestings.
        triedOthers = true;
        timedOut = false;
        deadline = Date.now() + 1500;
      }
      if (best && nesting.lowest > best.dieCount) break;
      if (nesting.lowest > mostDies(nesting.setups)) continue;
      calls = 255; // look at the clock for every nesting
      if (outOfTime()) break;
      const plan = fewestDiesForNesting(thisSetup, tables, nesting);
      if (plan && plan.dieCount > mostDies(nesting.setups)) continue;
      if (plan && withinStock(plan.sizesOf) && consider(nesting, plan)) continue;
      // The plan needs dies that are not in stock, or did not work exactly.
      for (const wideShared of [false, true]) {
        let failures = 0;
        searchNesting(nesting, mostDies(nesting.setups), wideShared, other => {
          if (!consider(nesting, other)) failures++;
          return failures >= 30 ? -1 : mostDies(nesting.setups);
        });
        if (failures < 30) break;
      }
    }
    return { best, timedOut };
  }
  const { best: result, timedOut } = findLayout(true);

  // --- Step 6: no layout: say why -----------------------------------------
  if (!result) {
    if (input.isInnerCheck) return { ok: false, timedOut, errors: ['These breaks cannot all be fitted together.'] };
    const stockIsLimited = quantityAvailable.some(quantity => isFinite(quantity));
    const unlimited = stockIsLimited ? findLayout(false).best : null;
    return { ok: false, errors: unlimited ? explainShortStock(unlimited) : [explainWhyBreaksDoNotFit()] };
  }

  // It works with unlimited dies: say which sizes run short.
  function explainShortStock(unlimited) {
    const messages = [timedOut
      ? 'No layout within the punches in stock was found in the time allowed. The stock may be too tight for these breaks.'
      : 'No layout fits the punches in stock.'];
    const countBySize = {};
    unlimited.placedDies.forEach(die => { countBySize[die.size] = (countBySize[die.size] || 0) + 1; });
    const shortSizes = Object.keys(countBySize).map(Number)
      .filter(size => countBySize[size] > (stockBySize.get(size) ?? Infinity))
      .sort((a, b) => b - a);
    const shortList = shortSizes.map(size => countBySize[size] + ' × ' + markLength(size) + ' (you have ' + stockBySize.get(size) + ')').join(', ');
    messages.push(`With unlimited punches the best layout uses ${unlimited.placedDies.length} punches` + (shortSizes.length ? `, including ${shortList}.` : '.') +
      ' Add more punches of those sizes, add another size, or change the breaks.');
    return messages;
  }

  function explainWhyBreaksDoNotFit() {
    // This only runs after a failure, so it may take a little time.
    const deadline = Date.now() + 3000;
    const expanded = fold => Array.from({ length: fold.count }, () => ({ length: fold.length, thickness: fold.thickness }));
    const works = (someFolds, ram = bedLength) => solveLayout({
      folds: someFolds.flatMap(expanded), dies: dieSizes, endGap, maxGap, bedLength: ram, sideClearance, isInnerCheck: true,
    }).ok;

    // (a) A break that is impossible on its own, with any number of dies.
    const impossible = folds.filter(fold => !works([fold]));
    if (impossible.length) {
      return `No combination of the listed punches fits break ${impossible.map(nameOf).join(', ')}. Each end needs at least ${markLength(sideClearance)} between the metal and the last punch and can reach at most ${markLength(maxGap)} past it, with gaps between punches no wider than ${markLength(maxGap)}. Try adding a smaller punch size.`;
    }

    // (b) A break too thick for a gap between punches.
    const thick = folds.filter(fold => fold.minGap > maxGap + TOLERANCE);
    if (thick.length) {
      return `Break ${thick.map(nameOf).join(', ')} is too thick for a gap between punches (it needs ${markLength(Math.max(...thick.map(fold => fold.minGap)))}, and the clearance gap maximum is ${markLength(maxGap)}), so its ends can only be at the outside of a setup. ` +
        'These breaks cannot be arranged that way. Try a wider clearance gap maximum, or bend it in a separate setup.';
    }

    // (c) Two breaks that cannot nest, and do not fit side by side.
    for (let a = 0; a < foldCount; a++) {
      for (let b = a + 1; b < foldCount && Date.now() < deadline; b++) {
        const widthNeeded = folds[a].span + folds[b].span;
        if (widthNeeded <= bedLength + TOLERANCE || works([folds[a], folds[b]])) continue;
        return `Breaks ${nameOf(folds[a])} and ${nameOf(folds[b])} cannot nest with the listed punches, and side by side they need at least ${markLength(widthNeeded)} of ram, but the ram is ${markLength(bedLength)}. ` +
          `Their lengths are ${markLength(folds[a].length - folds[b].length)} apart: too much for their ends to share gaps, or too little for a punch to fit between them. ` +
          'Try a smaller punch size, a wider clearance gap maximum, a wider ram, or change one of these lengths.';
      }
    }

    // (d) Add the breaks one at a time, longest first, until they stop
    // fitting, to name the break that tips it over.
    for (let count = 2; count <= foldCount && Date.now() < deadline; count++) {
      if (works(folds.slice(0, count))) continue;
      const before = folds.slice(0, count - 1).map(nameOf);
      const breaker = nameOf(folds[count - 1]);
      return `${before.length === 1 ? 'Break ' + before[0] + ' fits on its own' : 'Breaks ' + before.join(', ') + ' fit on the ram together'}, but adding ${breaker} makes it impossible to nest and fit them with the listed punches. ` +
        `Try changing ${breaker}, adding smaller punch sizes, or a wider ram.`;
    }
    return 'These breaks cannot all be nested and fitted on the ram with the listed punches. Try adding smaller punch sizes or a wider ram.';
  }

  // --- Step 7: the finished layout ----------------------------------------
  // sequence: dies and the gaps between them, left to right
  const { placedDies, parentOfFold } = result;
  const sequence = [];
  placedDies.forEach((die, d) => {
    if (d > 0) sequence.push({ type: 'gap', start: placedDies[d - 1].end, end: die.start });
    sequence.push({ type: 'die', ...die });
  });
  const countBySize = {};
  placedDies.forEach(die => { countBySize[die.size] = (countBySize[die.size] || 0) + 1; });
  // How far a metal centreline is right (+) or left (-) of the centre of its
  // gap; 0 at the outside of a setup, where no die is close on the far side.
  const offCentreAt = position => {
    const gap = sequence.find(item => item.type === 'gap' && item.start <= position && item.end >= position);
    if (!gap || gap.end - gap.start > maxGap + 1e-6) return 0;
    const off = position - (gap.start + gap.end) / 2;
    return Math.abs(off) < 1e-6 ? 0 : off;
  };

  return {
    ok: true,
    stock: dieSizes.map((size, i) => ({ size, quantity: quantityAvailable[i] })),
    dies: placedDies,               // [{ size, start, end }] left to right
    sequence,                       // dies and gaps, left to right
    folds: result.placedFolds.map(({ foldIndex, start, end }) => {
      const { length, thickness, span, count } = folds[foldIndex];
      const parent = folds[parentOfFold[foldIndex]];   // undefined on the bed
      return {
        length,                     // as typed (outside length)
        thickness,                  // metal thickness (0 if none)
        span,                       // metal centreline to metal centreline
        count,                      // how many folds have this length
        start,                      // left metal centreline
        end,                        // right metal centreline
        startOffCentre: offCentreAt(start),  // how far each is from the centre of its gap
        endOffCentre: offCentreAt(end),
        parentLength: parent ? parent.length : null,
        parentThickness: parent ? parent.thickness : null,
        index: foldIndex,
        parentIndex: parentOfFold[foldIndex],  // -1 = on the bed
      };
    }),
    countBySize,                    // { size: number of dies used }
    totalDies: placedDies.length,
    endGap,
    maxGap,
    bedLength,
    sideClearance,
  };
}

// Lets Node.js load the whole solver for testing.
if (typeof module !== 'undefined') module.exports = { solveLayout, parseDieStock, parseFoldList, parseLength, formatInches, showLengths };
