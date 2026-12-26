// =====================================================================
// Solver part 6 of 8: a small linear program solver (simplex method)
// Used by placement.js to find exact positions. Knows nothing about dies.
// =====================================================================

// Finds x >= 0 with the smallest  cost . x  where each rule is
//   { terms: [[variable, factor], ...], kind: '<=' or '=', value }
// Returns the array x, or null when the rules cannot all be met.
function solveLinearProgram(variableCount, cost, rules) {
  const TINY = 1e-9;
  const rowCount = rules.length;
  const slackCount = rules.filter(rule => rule.kind === '<=').length;
  const width = variableCount + slackCount + rowCount + 1;  // + artificial variables + right-hand side
  const last = width - 1;
  const firstArtificial = variableCount + slackCount;
  const rows = [];
  const basis = [];
  let slack = variableCount;
  rules.forEach((rule, r) => {
    const row = new Float64Array(width);
    rule.terms.forEach(([variable, factor]) => { row[variable] += factor; });
    row[last] = rule.value;
    let basic = -1;
    if (rule.kind === '<=') { row[slack] = 1; if (rule.value >= 0) basic = slack; slack++; }
    if (row[last] < 0) for (let c = 0; c < width; c++) row[c] = -row[c];
    if (basic < 0) { row[firstArtificial + r] = 1; basic = firstArtificial + r; }
    rows.push(row);
    basis.push(basic);
  });

  // Most of a row is zeros, and subtracting those changes nothing. So each round
  // lists the pivot row's columns that are not 0, and only works on those. It
  // also leaves out the columns from columnLimit on, which are not used again.
  const filled = new Int32Array(width);
  function minimise(costs, columnLimit) {
    const reduced = new Float64Array(width);
    for (let c = 0; c < width; c++) reduced[c] = c < costs.length ? costs[c] : 0;
    rows.forEach((row, r) => {
      const basicCost = costs[basis[r]] || 0;
      if (basicCost) for (let c = 0; c < width; c++) reduced[c] -= basicCost * row[c];
    });
    for (let round = 0; round < 5000; round++) {
      // Steepest column at first; the lowest-numbered one later, which cannot loop for ever.
      let column = -1;
      let most = -TINY;
      for (let c = 0; c < columnLimit; c++) {
        if (reduced[c] < most) { column = c; if (round > 500) break; most = reduced[c]; }
      }
      if (column < 0) return true;
      let pivot = -1;
      let least = Infinity;
      for (let r = 0; r < rowCount; r++) {
        if (rows[r][column] <= TINY) continue;
        const ratio = rows[r][last] / rows[r][column];
        if (ratio < least - 1e-12 || (ratio < least + 1e-12 && basis[r] < basis[pivot])) { least = ratio; pivot = r; }
      }
      if (pivot < 0) return false;
      const pivotRow = rows[pivot];
      const factor = pivotRow[column];
      let filledCount = 0;
      for (let c = 0; c < width; c++) {
        if (pivotRow[c] === 0 || (c >= columnLimit && c !== last)) continue;
        pivotRow[c] /= factor;
        filled[filledCount++] = c;
      }
      for (let r = 0; r < rowCount; r++) {
        const amount = rows[r][column];
        if (r === pivot || Math.abs(amount) < 1e-13) continue;
        const row = rows[r];
        for (let i = 0; i < filledCount; i++) row[filled[i]] -= amount * pivotRow[filled[i]];
      }
      const amount = reduced[column];
      for (let i = 0; i < filledCount; i++) reduced[filled[i]] -= amount * pivotRow[filled[i]];
      basis[pivot] = column;
    }
    return false;
  }

  // First meet every rule, then make the cost as small as possible.
  const phaseOne = new Float64Array(width - 1);
  for (let c = firstArtificial; c < last; c++) phaseOne[c] = 1;
  minimise(phaseOne, last);
  let unmet = 0;
  basis.forEach((basic, r) => { if (basic >= firstArtificial) unmet += rows[r][last]; });
  if (unmet > 1e-7) return null;
  for (let r = 0; r < rowCount; r++) {
    if (basis[r] < firstArtificial) continue;
    // A leftover artificial variable at 0: swap it out, or drop the row.
    let column = -1;
    for (let c = 0; c < firstArtificial && column < 0; c++) if (Math.abs(rows[r][c]) > 1e-7) column = c;
    if (column < 0) { rows[r].fill(0); continue; }
    const factor = rows[r][column];
    for (let c = 0; c < width; c++) rows[r][c] /= factor;
    for (let other = 0; other < rowCount; other++) {
      const amount = rows[other][column];
      if (other === r || !amount) continue;
      for (let c = 0; c < width; c++) rows[other][c] -= amount * rows[r][c];
    }
    basis[r] = column;
  }
  minimise(cost, firstArtificial);
  const x = new Array(variableCount).fill(0);
  basis.forEach((basic, r) => { if (basic < variableCount) x[basic] = Math.max(0, rows[r][last]); });
  return x;
}

// Lets Node.js load this file for testing.
if (typeof module !== 'undefined') module.exports = { solveLinearProgram };
