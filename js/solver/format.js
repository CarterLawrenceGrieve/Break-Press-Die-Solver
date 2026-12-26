// =====================================================================
// Solver part 2 of 8: showing lengths as text
// Used by the solver's messages and by the page.
// =====================================================================

// ---------------------------------------------------------------------
// Showing lengths
// ---------------------------------------------------------------------

// The page sets this to true to show fractions (to the nearest 1/64").
let showFractions = false;

// 12.75 becomes 12.75" or 12 3/4". Decimals are rounded to "places" digits.
function formatInches(value, places = 3) {
  if (showFractions) {
    const sign = value < 0 ? '-' : '';
    value = Math.abs(value);
    let whole = Math.floor(value);
    let numerator = Math.round((value - whole) * 64);
    if (numerator === 64) { whole++; numerator = 0; }
    let denominator = 64;
    while (numerator && numerator % 2 === 0) { numerator /= 2; denominator /= 2; }
    return (whole || numerator ? sign : '') + (numerator ? (whole ? whole + ' ' : '') + numerator + '/' + denominator : whole) + '"';
  }
  return Number(value.toFixed(places)).toString() + '"';
}

// Lengths inside the solver's messages. The solver writes each one with
// markLength(), and the page turns the marks into text with showLengths() when
// it shows the message, so a message can switch between fractions and decimals
// without solving again.
function markLength(value) {
  return `⟦${value}⟧`;
}
function showLengths(message) {
  return message.replace(/⟦([^⟧]*)⟧/g, (mark, value) => formatInches(Number(value), 4));
}

// Lets Node.js load this file for testing.
if (typeof module !== 'undefined') module.exports = { formatInches, markLength, showLengths };
