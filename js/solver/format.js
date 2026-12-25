// =====================================================================
// Solver part 2 of 8: showing lengths as text
// Used by the solver's messages and by the page.
// =====================================================================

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
if (typeof module !== 'undefined') module.exports = { formatInches };
