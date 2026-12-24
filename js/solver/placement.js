// =====================================================================
// Solver part 6 of 7: turning the plan into exact positions (step 9)
// =====================================================================

// "bestNesting" comes from findBestNesting() or fitToStock();
// "chosenDiesByFold" is null unless the stock is limited.
// Returns { placedDies, placedFolds, parentOfFold, roundingProblem }.
//
// Positions: a fold's start and end are the centrelines of the metal at
// its ends, which are the centres of its end gaps. Each fold end's gap is
// the end gap wide, opened up ("widened") by the same amount on both sides
// where that helps (see nesting.js). Widening a fold's ends by w in total
// moves its own dies w/2 further in at each end, and the dies of the
// larger fold around it w/2 further out, so each gap stays centred.
//
// Steps 5 to 8 work on a grid, which cannot always hold every length
// exactly (a thickness of 0.06" with lengths in 1/16" needs a 0.0025"
// grid). So this step keeps the dies and the nesting chosen there, but
// works out the widenings again with exact numbers.
function placeDiesAndFolds(setup, tables, bestNesting, chosenDiesByFold) {
  const { folds, gridStep, endGap, maxGap, bedLength } = setup;
  const { diesForStretch, stretchesOfSplit, MAX_STRETCHES } = tables;

  // ----- Step 9: turn the plan into exact positions --------------------
  const parentOfFold = bestNesting.parentOf;
  const childrenOfFold = folds.map(() => []);
  parentOfFold.forEach((parent, foldIndex) => { if (parent >= 0) childrenOfFold[parent].push(foldIndex); });
  const gridWidening = bestNesting.widening || folds.map(() => 0);
  const stepsDown = length => Math.floor(length / gridStep + 1e-6);
  const placedDies = [];   // { size, start, end }
  const placedFolds = [];  // { foldIndex, start, end }
  let roundingProblem = false;

  // --- 9a: the dies in each stretch ("slot") of each fold ---------------
  // A fold's slots go before, between and after the smaller folds inside
  // it. Unused slots have no dies and are 0 long (fold ends meet there).
  const slotsOf = folds.map((fold, foldIndex) => {
    const children = childrenOfFold[foldIndex];
    const slots = [];
    for (let j = 0; j <= children.length; j++) slots.push({ sizes: [], startingLength: 0 });

    if (chosenDiesByFold) {
      // Limited stock: one die set per fold, shared out over the number of
      // slots step 8 chose (largest dies first; every slot gets one, then
      // each goes to the slot with the least so far). One slot is the
      // first; two are the first and last (so the layout stays balanced);
      // all of them when the gaps are widened.
      const chosen = chosenDiesByFold[foldIndex];
      const sizes = chosen.sizes.slice().sort((a, b) => b - a);
      const inUse = chosen.stretchesInUse || 0;
      if (inUse) {
        const slotIndexes = [];
        for (let j = 0; j < inUse - 1; j++) slotIndexes.push(j);
        slotIndexes.push(children.length);
        const groups = slotIndexes.map(() => ({ sizes: [], total: 0 }));
        sizes.forEach((size, d) => {
          const group = d < groups.length ? groups[d] : groups.reduce((least, g) => (g.total < least.total ? g : least));
          group.sizes.push(size);
          group.total += size;
        });
        slotIndexes.forEach((slotIndex, g) => { slots[slotIndex] = { sizes: groups[g].sizes, startingLength: 0 }; });
      }
    } else {
      // Unlimited stock: use the split found in step 6 for the leftover
      // length on the grid (rounded down, as in step 7). The last stretch
      // goes in the last slot.
      const widened = gridWidening[foldIndex] > 0 || children.some(child => gridWidening[child] > 0);
      const stretchCount = widened ? children.length + 1 : Math.min(children.length + 1, MAX_STRETCHES);
      const room = fold.span - children.reduce((sum, child) => sum + folds[child].span, 0);
      const leftoverSteps = stepsDown(room) - gridWidening[foldIndex] - children.reduce((sum, child) => sum + gridWidening[child], 0);
      const needsSpare = Math.abs(room / gridStep - Math.round(room / gridStep)) > 1e-6;
      const stretches = stretchesOfSplit(stretchCount, leftoverSteps, widened, needsSpare);
      stretches.forEach(({ steps, spare }, j) => {
        const sizes = steps ? diesForStretch(steps, spare) : [];
        const slotIndex = j === stretches.length - 1 ? children.length : j;
        slots[slotIndex] = { sizes, startingLength: steps * gridStep };
      });
    }

    // Each slot can be anywhere from its shortest to its longest length:
    // half an end gap at each of its ends, and only the gaps between its
    // dies stretch, up to maxGap each.
    return slots.map(slot => {
      const total = slot.sizes.reduce((sum, size) => sum + size, 0);
      const dieCount = slot.sizes.length;
      const shortest = dieCount ? total + endGap : 0;
      const longest = dieCount ? total + endGap + (dieCount - 1) * maxGap : 0;
      return { sizes: slot.sizes, total, dieCount, shortest, longest, startingLength: slot.startingLength };
    });
  });

  // --- 9b: exact widenings ----------------------------------------------
  // With widening w of its own ends and W of the smaller folds' ends, a
  // fold's own room is  span - sum of smaller spans - w - W,  and it must
  // lie between the shortest and longest totals of its slots. So w + W
  // must be in [lowest, highest] below. Going from the smallest folds up,
  // range[f] is every widening of fold f's ends that works for f and all
  // the folds inside it. A fold's ends can only be widened when it and the
  // fold around it have dies in every slot (so each widened gap has a slot
  // of dies on each side); each end opens at most (maxGap - endGap)/2.
  const mostWidening = Math.max(0, maxGap - endGap);
  const isFull = foldIndex => slotsOf[foldIndex].every(slot => slot.dieCount > 0);
  const canWiden = foldIndex => isFull(foldIndex) && (parentOfFold[foldIndex] < 0 || isFull(parentOfFold[foldIndex]));
  const lowest = [];
  const highest = [];
  const range = [];
  for (let foldIndex = folds.length - 1; foldIndex >= 0; foldIndex--) {
    const children = childrenOfFold[foldIndex];
    const baseRoom = folds[foldIndex].span - children.reduce((sum, child) => sum + folds[child].span, 0);
    const shortestTotal = slotsOf[foldIndex].reduce((sum, slot) => sum + slot.shortest, 0);
    const longestTotal = slotsOf[foldIndex].reduce((sum, slot) => sum + slot.longest, 0);
    lowest[foldIndex] = baseRoom - longestTotal;
    highest[foldIndex] = baseRoom - shortestTotal;
    const childrenLow = children.reduce((sum, child) => sum + range[child][0], 0);
    const childrenHigh = children.reduce((sum, child) => sum + range[child][1], 0);
    const allowed = canWiden(foldIndex) ? mostWidening : 0;
    range[foldIndex] = [Math.max(0, lowest[foldIndex] - childrenHigh), Math.min(allowed, highest[foldIndex] - childrenLow)];
  }

  // Going back down: each fold takes the widening closest to the one
  // found on the grid that still works, then shares out what is left over
  // among the smaller folds inside it.
  const widening = folds.map(() => 0);
  const clamp = (value, [low, high]) => Math.min(high, Math.max(low, value));
  function chooseWidening(foldIndex, wanted) {
    widening[foldIndex] = wanted;
    const children = childrenOfFold[foldIndex];
    if (!children.length) return;
    const childrenLow = children.reduce((sum, child) => sum + range[child][0], 0);
    const childrenHigh = children.reduce((sum, child) => sum + range[child][1], 0);
    const target = clamp(children.reduce((sum, child) => sum + gridWidening[child] * gridStep, 0),
      [Math.max(childrenLow, lowest[foldIndex] - wanted), Math.min(childrenHigh, highest[foldIndex] - wanted)]);
    const shares = children.map(child => clamp(gridWidening[child] * gridStep, range[child]));
    let difference = target - shares.reduce((sum, share) => sum + share, 0);
    children.forEach((child, c) => {
      const change = clamp(difference, [range[child][0] - shares[c], range[child][1] - shares[c]]);
      shares[c] += change;
      difference -= change;
    });
    children.forEach((child, c) => chooseWidening(child, shares[c]));
  }
  for (let foldIndex = 0; foldIndex < folds.length; foldIndex++) {
    if (parentOfFold[foldIndex] >= 0) continue;
    if (range[foldIndex][0] > range[foldIndex][1] + 1e-9) roundingProblem = true;
    chooseWidening(foldIndex, clamp(gridWidening[foldIndex] * gridStep, range[foldIndex]));
  }

  // --- 9c: positions ------------------------------------------------------
  // Lays out one fold whose left end is at "start", then the smaller
  // folds inside it.
  function layOutFold(foldIndex, start) {
    const children = childrenOfFold[foldIndex];
    const ownLength = folds[foldIndex].span - widening[foldIndex] -
      children.reduce((sum, child) => sum + folds[child].span + widening[child], 0);
    const slotRanges = slotsOf[foldIndex].map(slot => ({ ...slot, length: Math.min(slot.longest, Math.max(slot.shortest, slot.startingLength)) }));

    // Adjust the slot lengths so they add up exactly to the fold's own room.
    let difference = ownLength - slotRanges.reduce((sum, slot) => sum + slot.length, 0);
    for (const slot of slotRanges) {
      if (Math.abs(difference) < 1e-9) break;
      const room = difference > 0 ? slot.longest - slot.length : slot.shortest - slot.length;
      const change = difference > 0 ? Math.min(difference, room) : Math.max(difference, room);
      slot.length += change;
      difference -= change;
    }
    if (Math.abs(difference) > 1e-6) roundingProblem = true;

    placedFolds.push({ foldIndex, start, end: start + folds[foldIndex].span });

    // Walk left to right: a slot of dies, then a smaller fold, and so on.
    let position = start + widening[foldIndex] / 2;
    slotRanges.forEach((slot, j) => {
      if (slot.dieCount) {
        const sizes = [...slot.sizes].sort((a, b) => b - a);
        // Spare room, after half an end gap at each end of the slot.
        let spare = slot.length - slot.total - endGap;
        // Share it evenly over the gaps between dies (each at most maxGap)...
        const gapsBetween = new Array(slot.dieCount - 1).fill(0);
        if (slot.dieCount > 1) {
          const eachGap = Math.min(maxGap, spare / (slot.dieCount - 1));
          gapsBetween.fill(eachGap);
          spare -= eachGap * (slot.dieCount - 1);
        }
        // ...and anything still left (only rounding) goes half to each end.
        const endClearance = endGap / 2 + Math.max(0, spare / 2);
        let dieStart = position + endClearance;
        sizes.forEach((size, d) => {
          placedDies.push({ size, start: dieStart, end: dieStart + size });
          dieStart += size + (d < gapsBetween.length ? gapsBetween[d] : 0);
        });
      }
      position += slot.length;
      if (j < children.length) {
        const child = children[j];
        layOutFold(child, position + widening[child] / 2);
        position += folds[child].span + widening[child];
      }
    });
  }

  // Folds on the bed by themselves are spaced up to 2" apart, and the
  // setup starts at the left end of the bed (0").
  const foldsOnBed = [...parentOfFold.keys()].filter(foldIndex => parentOfFold[foldIndex] < 0);
  const lengthOfFoldsOnBed = foldsOnBed.reduce((sum, foldIndex) => sum + folds[foldIndex].span, 0);
  const freeRoom = bedLength - lengthOfFoldsOnBed;
  const spacing = foldsOnBed.length > 1 ? Math.min(2, freeRoom / (foldsOnBed.length + 1)) : 0;
  let nextStart = 0;
  for (const foldIndex of foldsOnBed) {
    layOutFold(foldIndex, nextStart);
    nextStart += folds[foldIndex].span + spacing;
  }
  placedDies.sort((a, b) => a.start - b.start);
  placedFolds.sort((a, b) => a.foldIndex - b.foldIndex);

  return { placedDies, placedFolds, parentOfFold, roundingProblem };
}

// Lets Node.js load this file for testing.
if (typeof module !== 'undefined') module.exports = { placeDiesAndFolds };
