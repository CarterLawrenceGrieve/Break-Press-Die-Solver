// =====================================================================
// Solver part 3 of 8: the fewest-dies tables
// For every length of die-covered room, the fewest dies that can fill it.
// =====================================================================

// The dies that belong to one fold (not to a smaller fold inside it) sit in
// one or more groups, separated by the smaller folds. Within a group the
// gaps between dies can be anything from 0 to maxGap. So n dies of total
// length D, shared over m groups (at least one die each), can fill a total
// length R when
//       D  <=  R  <=  D + (n - m) * maxGap
//
// fewest[m][R] = the smallest such n, for R in grid steps (IMPOSSIBLE = none)
//
// "setup" is the object solveLayout() builds once the inputs are checked.
// Returns { fewest, diesFor, leastInRange, MOST_GROUPS, IMPOSSIBLE }.
function buildDieTables(setup) {
  const { dieSizes, dieSizeSteps, gridSize, maxGapSteps, foldCount } = setup;
  const IMPOSSIBLE = 1e9;
  const MOST_GROUPS = Math.min(6, foldCount);  // k smaller folds leave at most k + 1 groups
  const smallestDieSteps = Math.min(...dieSizeSteps);

  const fewest = [null];
  for (let m = 1; m <= MOST_GROUPS; m++) fewest.push(new Int32Array(gridSize).fill(IMPOSSIBLE));

  // Like making change with coins: every total reachable with 1 die, then
  // 2 dies, and so on. lastDieUsed[n][total] remembers which die size was
  // added last, so the dies can be read back later.
  const lastDieUsed = [null];
  let reachableBefore = new Uint8Array(gridSize);
  reachableBefore[0] = 1;
  const largestTotalAtOrBelow = new Int32Array(gridSize);
  const mostDies = Math.min(1500, Math.floor(gridSize / smallestDieSteps) + 1);
  let solvedAll = false;
  for (let n = 1; n <= mostDies && !solvedAll; n++) {
    const lastDie = new Int8Array(gridSize).fill(-1);
    const reachable = new Uint8Array(gridSize);
    for (let total = 0; total < gridSize; total++) {
      if (!reachableBefore[total]) continue;
      for (let i = 0; i < dieSizeSteps.length; i++) {
        const next = total + dieSizeSteps[i];
        if (next < gridSize && lastDie[next] < 0) { lastDie[next] = i; reachable[next] = 1; }
      }
    }
    lastDieUsed.push(lastDie);
    let largest = -1;
    for (let total = 0; total < gridSize; total++) {
      if (reachable[total]) largest = total;
      largestTotalAtOrBelow[total] = largest;
    }
    solvedAll = true;
    for (let m = 1; m <= Math.min(n, MOST_GROUPS); m++) {
      const table = fewest[m];
      const slack = (n - m) * maxGapSteps;
      for (let room = n * smallestDieSteps; room < gridSize; room++) {
        if (table[room] < IMPOSSIBLE) continue;
        const total = largestTotalAtOrBelow[room];
        if (total >= 0 && total >= room - slack) table[room] = n;
        else solvedAll = false;
      }
    }
    if (n < MOST_GROUPS) solvedAll = false;
    reachableBefore = reachable;
  }

  // The dies behind fewest[m][room] (the longest total that fits, so the
  // gaps stay as small as possible).
  function diesFor(m, room) {
    let n = fewest[m][room];
    const shortest = Math.max(0, room - (n - m) * maxGapSteps);
    let total = room;
    while (total >= shortest && lastDieUsed[n][total] < 0) total--;
    const sizes = [];
    while (n > 0) {
      const i = lastDieUsed[n][total];
      sizes.push(dieSizes[i]);
      total -= dieSizeSteps[i];
      n--;
    }
    return sizes;
  }

  // The smallest value of fewest[1] anywhere in a range of lengths, looked
  // up quickly: levels[j][R] covers R to R + 2^j - 1.
  const levels = [fewest[1]];
  for (let width = 1; width * 2 <= gridSize; width *= 2) {
    const below = levels[levels.length - 1];
    const level = new Int32Array(gridSize).fill(IMPOSSIBLE);
    for (let r = 0; r + width < gridSize; r++) level[r] = Math.min(below[r], below[r + width]);
    levels.push(level);
  }
  function leastInRange(low, high) {
    low = Math.max(0, low);
    high = Math.min(gridSize - 1, high);
    if (high < low) return IMPOSSIBLE;
    const j = 31 - Math.clz32(high - low + 1);
    return Math.min(levels[j][low], levels[j][high - (1 << j) + 1]);
  }

  return { fewest, diesFor, leastInRange, MOST_GROUPS, IMPOSSIBLE };
}

// Lets Node.js load this file for testing.
if (typeof module !== 'undefined') module.exports = { buildDieTables };
