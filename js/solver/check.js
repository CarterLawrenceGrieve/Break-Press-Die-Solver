// =====================================================================
// Solver part 8 of 8: checking every rule on the finished layout
// =====================================================================

// In Node.js (for testing) the other solver files are loaded here; in the
// browser they are already loaded by the <script> tags in index.html.
if (typeof module !== 'undefined') var { formatInches } = require('./format.js');

// "placed" comes from placeDiesAndFolds(). Returns a list of problems
// (empty when the layout is good). This does not trust the steps before it:
// it measures the finished positions directly.
function checkLayout(setup, placed) {
  const { folds, dieSizes, quantityAvailable, endGap, maxGap, bedLength, sideClearance, singleNest } = setup;
  const { placedDies, placedFolds } = placed;
  const problems = [];
  const TOLERANCE = 1e-6;

  for (let d = 1; d < placedDies.length; d++) {
    if (placedDies[d].start < placedDies[d - 1].end - TOLERANCE) problems.push('Punches overlap at ' + formatInches(placedDies[d].start));
  }
  for (const { foldIndex, start, end } of placedFolds) {
    const { length, thickness } = folds[foldIndex];
    const name = formatInches(length) + (thickness ? ' @ ' + formatInches(thickness) : '');
    const keep = sideClearance + thickness / 2;
    if (Math.abs(end - start - (length - thickness)) > TOLERANCE) problems.push(`Break ${name} has the wrong length`);
    for (const endPoint of [start, end]) {
      // Every punch is at least the side clearance from the metal.
      for (const die of placedDies) {
        if (Math.max(die.start - endPoint, endPoint - die.end) < keep - TOLERANCE) {
          problems.push(`Break ${name} end at ${formatInches(endPoint)} is less than ${formatInches(sideClearance)} from a punch`);
        }
      }
      // The gap the end is in is at least the clearance gap minimum.
      const before = placedDies.filter(die => die.end <= endPoint);
      const after = placedDies.filter(die => die.start >= endPoint);
      if (before.length && after.length && after[0].start - before[before.length - 1].end < endGap - TOLERANCE) {
        problems.push(`The gap at ${formatInches(endPoint)} is narrower than the clearance gap minimum`);
      }
    }
    // Under the break: no gap wider than the maximum, and at the ends the
    // outer face of the metal is no further than that past the last punch.
    const under = placedDies.filter(die => die.start >= start && die.end <= end);
    if (!under.length) { problems.push(`Break ${name} has no punches`); continue; }
    if (under[0].start - start + thickness / 2 > maxGap + TOLERANCE || end - under[under.length - 1].end + thickness / 2 > maxGap + TOLERANCE) {
      problems.push(`Break ${name} end overhang too long`);
    }
    for (let d = 1; d < under.length; d++) {
      const gap = under[d].start - under[d - 1].end;
      if (gap > maxGap + TOLERANCE) problems.push(`Gap of ${formatInches(gap)} inside break ${name}`);
    }
  }
  if (singleNest && placedFolds.some(fold => fold.start > placedDies[0].start)) problems.push('A break does not start left of the first punch');
  // The rail starts at the first punch (0") and the ram has to hold it up to
  // the last one. Metal may hang past either end (its limit is checked above).
  if (placedDies.length && Math.abs(placedDies[0].start) > TOLERANCE) problems.push('The first punch is not at 0"');
  if (placedDies.length && placedDies[placedDies.length - 1].end > bedLength + TOLERANCE) problems.push('Punches run off the ram');
  dieSizes.forEach((size, i) => {
    const used = placedDies.filter(die => Math.abs(die.size - size) < 1e-9).length;
    if (used > quantityAvailable[i]) problems.push('Uses more ' + formatInches(size) + ' punches than in stock');
  });
  return problems;
}

// Lets Node.js load this file for testing.
if (typeof module !== 'undefined') module.exports = { checkLayout };
