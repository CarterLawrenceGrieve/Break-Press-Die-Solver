// =====================================================================
// Solver part 7 of 7: checking every rule on the finished layout (step 10)
// =====================================================================

// In Node.js (for testing) the other solver files are loaded here; in the
// browser they are already loaded by the <script> tags in index.html.
if (typeof module !== 'undefined') var { formatInches } = require('./format.js');

// "placed" comes from placeDiesAndFolds(). Returns a list of problems
// (empty when the layout is good).
function checkLayout(setup, placed) {
  const { folds, dieSizes, quantityAvailable, endGap, maxGap, bedLength } = setup;
  const { placedDies, placedFolds, roundingProblem } = placed;

  // ----- Step 10: check every rule on the finished layout ---------------
  // This does not trust the steps above: it measures the result directly.
  const problems = [];
  const CHECK_TOLERANCE = 1e-6;
  for (let d = 1; d < placedDies.length; d++) {
    if (placedDies[d].start < placedDies[d - 1].end - CHECK_TOLERANCE) problems.push('Punches overlap at ' + formatInches(placedDies[d].start));
  }
  const nameOf = foldIndex => formatInches(folds[foldIndex].length) +
    (folds[foldIndex].thickness ? ' @ ' + formatInches(folds[foldIndex].thickness) : '');
  for (const fold of placedFolds) {
    const name = nameOf(fold.foldIndex);
    // Each end (the centreline of the metal) is at least half an end gap
    // away from every die.
    for (const endPoint of [fold.start, fold.end]) {
      for (const die of placedDies) {
        const distance = Math.max(die.start - endPoint, endPoint - die.end);
        if (distance < endGap / 2 - CHECK_TOLERANCE) problems.push(`Break ${name} end at ${formatInches(endPoint)} is not in a clearance gap`);
      }
    }
    const diesUnderFold = placedDies.filter(die => die.start >= fold.start - CHECK_TOLERANCE && die.end <= fold.end + CHECK_TOLERANCE);
    if (!diesUnderFold.length) { problems.push(`Break ${name} has no punches`); continue; }
    // No more than half a max gap of unsupported metal at each end.
    const firstDie = diesUnderFold[0];
    const lastDie = diesUnderFold[diesUnderFold.length - 1];
    if (firstDie.start - fold.start > maxGap / 2 + CHECK_TOLERANCE || fold.end - lastDie.end > maxGap / 2 + CHECK_TOLERANCE) {
      problems.push(`Break ${name} end overhang too long`);
    }
    // No gap under the fold wider than the max gap.
    for (let d = 1; d < diesUnderFold.length; d++) {
      const gap = diesUnderFold[d].start - diesUnderFold[d - 1].end;
      if (gap > maxGap + CHECK_TOLERANCE) problems.push(`Gap of ${formatInches(gap)} inside break ${name}`);
    }
  }
  // Each fold end that has folds reaching it from both sides (it is inside
  // a larger fold, or two folds meet there) is the centreline of the metal
  // and must be in the exact centre of its gap, which is no wider than the
  // max gap. Ends on the outside of a setup have no die of their own setup
  // beyond them and only need the clearance checked above.
  const coveredOnLeft = position => placedFolds.some(fold => fold.start < position - CHECK_TOLERANCE && fold.end > position - CHECK_TOLERANCE);
  const coveredOnRight = position => placedFolds.some(fold => fold.start < position + CHECK_TOLERANCE && fold.end > position + CHECK_TOLERANCE);
  const checkedEnds = new Set();
  for (const fold of placedFolds) {
    for (const endPoint of [fold.start, fold.end]) {
      const key = endPoint.toFixed(5);
      if (checkedEnds.has(key)) continue;
      checkedEnds.add(key);
      if (!coveredOnLeft(endPoint) || !coveredOnRight(endPoint)) continue;
      const leftEdge = Math.max(-Infinity, ...placedDies.filter(die => die.end <= endPoint + CHECK_TOLERANCE).map(die => die.end));
      const rightEdge = Math.min(Infinity, ...placedDies.filter(die => die.start >= endPoint - CHECK_TOLERANCE).map(die => die.start));
      if (!isFinite(leftEdge) || !isFinite(rightEdge)) continue;
      if (Math.abs((endPoint - leftEdge) - (rightEdge - endPoint)) > CHECK_TOLERANCE) {
        problems.push(`Break ${nameOf(fold.foldIndex)} end at ${formatInches(endPoint)} is not in the centre of its gap`);
      }
      if (rightEdge - leftEdge > maxGap + CHECK_TOLERANCE) {
        problems.push(`Gap of ${formatInches(rightEdge - leftEdge)} at ${formatInches(endPoint)} is wider than the clearance gap maximum`);
      }
    }
  }
  if (placedDies.length && (placedDies[0].start < -CHECK_TOLERANCE || placedDies[placedDies.length - 1].end > bedLength + CHECK_TOLERANCE)) {
    problems.push('Punches run off the ram');
  }
  if (roundingProblem) problems.push('Could not convert to exact sizes');
  dieSizes.forEach((size, i) => {
    const used = placedDies.filter(die => Math.abs(die.size - size) < 1e-9).length;
    if (used > quantityAvailable[i]) problems.push('Uses more ' + formatInches(size) + ' punches than in stock');
  });
  return problems;
}

// Lets Node.js load this file for testing.
if (typeof module !== 'undefined') module.exports = { checkLayout };
