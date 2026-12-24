// =====================================================================
// Solver part 6 of 7: turning the plan into exact positions (step 9)
// =====================================================================

// "bestNesting" comes from findBestNesting() or fitToStock();
// "chosenDiesByFold" is null unless the stock is limited.
// Returns { placedDies, placedFolds, parentOfFold, roundingProblem }.
function placeDiesAndFolds(setup, tables, bestNesting, chosenDiesByFold) {
  const { folds, gridStep, endGap, maxGap, bedLength } = setup;
  const { diesForStretch, stretchesOfSplit, MAX_STRETCHES } = tables;

  // ----- Step 9: turn the plan into exact positions --------------------
  const parentOfFold = bestNesting.parentOf;
  const childrenOfFold = folds.map(() => []);
  parentOfFold.forEach((parent, foldIndex) => { if (parent >= 0) childrenOfFold[parent].push(foldIndex); });
  const placedDies = [];   // { size, start, end }
  const placedFolds = [];  // { foldIndex, start, end }
  let roundingProblem = false;

  // Lays out one fold starting at "start", then the smaller folds inside it.
  // Its stretches ("slots") go before, between and after the smaller folds.
  function layOutFold(foldIndex, start) {
    const children = childrenOfFold[foldIndex];
    const stretchCount = Math.min(children.length + 1, MAX_STRETCHES);
    const ownLength = folds[foldIndex].span - children.reduce((sum, child) => sum + folds[child].span, 0);

    const slots = [];
    for (let j = 0; j <= children.length; j++) slots.push({ sizes: [], startingLength: 0, empty: false });

    if (chosenDiesByFold) {
      // Limited stock: one die set per fold. When there are smaller folds
      // and room for it, split the dies between the first and last slot
      // so the layout stays balanced.
      const chosen = chosenDiesByFold[foldIndex];
      const sizes = chosen.sizes.slice().sort((a, b) => b - a);
      if (chosen.empty) {
        slots[0] = { sizes: [], startingLength: ownLength, empty: true };
      } else if (children.length >= 1 && sizes.length >= 2 && chosen.total + 2 * endGap <= ownLength + 1e-9) {
        const left = [];
        const right = [];
        let leftTotal = 0;
        let rightTotal = 0;
        for (const size of sizes) {
          if (leftTotal <= rightTotal) { left.push(size); leftTotal += size; }
          else { right.push(size); rightTotal += size; }
        }
        slots[0] = { sizes: left, startingLength: 0 };
        slots[children.length] = { sizes: right, startingLength: 0 };
      } else {
        slots[0] = { sizes, startingLength: 0 };
      }
    } else {
      // Unlimited stock: use the split found in step 6. The last stretch
      // goes in the last slot; any unused slots stay at length 0.
      const stretches = stretchesOfSplit(stretchCount, Math.round(ownLength / gridStep));
      stretches.forEach((stretchSteps, j) => {
        const sizes = stretchSteps ? diesForStretch(stretchSteps) : [];
        const slotIndex = j === stretches.length - 1 ? children.length : j;
        slots[slotIndex] = { sizes, startingLength: stretchSteps * gridStep, empty: stretchSteps > 0 && !sizes.length };
      });
    }

    // Each slot can be anywhere from its shortest to its longest length.
    const slotRanges = slots.map(slot => {
      const total = slot.sizes.reduce((sum, size) => sum + size, 0);
      const dieCount = slot.sizes.length;
      const shortest = dieCount ? total + endGap : 0;
      const longest = dieCount ? total + dieCount * maxGap : (slot.empty ? maxGap - endGap : 0);
      const length = Math.min(longest, Math.max(shortest, slot.startingLength));
      return { sizes: slot.sizes, total, dieCount, shortest, longest, length };
    });

    // Adjust the slot lengths so they add up exactly to the fold's own
    // length (the grid rounded them slightly).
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
    let position = start;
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
        // ...and anything still left goes half to each end.
        const endClearance = endGap / 2 + Math.max(0, spare / 2);
        let dieStart = position + endClearance;
        sizes.forEach((size, d) => {
          placedDies.push({ size, start: dieStart, end: dieStart + size });
          dieStart += size + (d < gapsBetween.length ? gapsBetween[d] : 0);
        });
      }
      position += slot.length;
      if (j < children.length) {
        layOutFold(children[j], position);
        position += folds[children[j]].span;
      }
    });
  }

  // Folds on the bed by themselves are spaced up to 2" apart, and the
  // whole setup is centred on the bed.
  const foldsOnBed = [...parentOfFold.keys()].filter(foldIndex => parentOfFold[foldIndex] < 0);
  const lengthOfFoldsOnBed = foldsOnBed.reduce((sum, foldIndex) => sum + folds[foldIndex].span, 0);
  const freeRoom = bedLength - lengthOfFoldsOnBed;
  const spacing = foldsOnBed.length > 1 ? Math.min(2, freeRoom / (foldsOnBed.length + 1)) : 0;
  let nextStart = (freeRoom - spacing * (foldsOnBed.length - 1)) / 2;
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
