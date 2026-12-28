// =====================================================================
// Solver extra: how the breaks are split into setups. Both functions here
// call solveLayout() with extra limits; index.html loads this after solve.js.
//   solveInGroups()      keeps the breaks above and below a *** apart
//   findSimplerLayout()  a layout with less nesting, for the pop-up
// =====================================================================

if (typeof module !== 'undefined') {
  var { solveLayout } = require('./solve.js');
  var { leastRamFor } = require('./nesting.js');
}

// Like solveLayout(), but folds in different groups go in separate setups,
// side by side on the ram. When that cannot be done, the groups are ignored.
// They are also ignored with input.singleNest, which allows only one setup.
// With more than one group the layout also has
//   separation: { kept: true }, or
//   separation: { kept: false, reason, ramNeeded }
// where reason is
//   'ram'     the longest fold of each group, side by side, need ramNeeded
//             inches, which is more than the ram
//   'stock'   it would work with more dies of the sizes listed
//   'time'    the search ran out of time
//   'layout'  no arrangement of these dies keeps them apart
function solveInGroups(input) {
  if (input.singleNest) return solveLayout(input);
  const longest = new Map();   // group -> its longest fold, between centrelines
  const spanOf = fold => fold.length - fold.thickness;
  for (const fold of input.folds) {
    if (!longest.has(fold.group) || spanOf(fold) > spanOf(longest.get(fold.group))) longest.set(fold.group, fold);
  }
  if (longest.size < 2) return solveLayout(input);

  const startedAt = Date.now();
  const apart = solveLayout({ ...input, isInnerCheck: true });
  if (apart.ok) return { ...apart, separation: { kept: true } };
  // When that took long, the second search is a shorter one.
  const timeLimit = Date.now() - startedAt > 3000 ? 4000 : undefined;
  const together = solveLayout({ ...input, timeLimit, folds: input.folds.map(fold => ({ ...fold, group: 0 })) });
  if (!together.ok) return together;

  const ramNeeded = leastRamFor([...longest.values()], input.maxGap);
  const worksWithMoreDies = () => !input.anySize && solveLayout({
    ...input, stock: input.stock.map(({ size }) => ({ size, quantity: Infinity })), isInnerCheck: true, timeLimit: 1500,
  }).ok;
  const reason = ramNeeded > input.bedLength ? 'ram' : worksWithMoreDies() ? 'stock' : apart.timedOut ? 'time' : 'layout';
  return { ...together, separation: { kept: false, reason, ramNeeded } };
}

// The most folds stacked inside each other anywhere in a layout (1 = nothing nested).
function levelsOf(layout) {
  const byIndex = new Map(layout.folds.map(fold => [fold.index, fold]));
  const levelOf = fold => (fold.parentIndex < 0 ? 1 : 1 + levelOf(byIndex.get(fold.parentIndex)));
  return Math.max(...layout.folds.map(levelOf));
}

// A layout is worth simplifying when this many folds are stacked in one place.
const HEAVILY_NESTED = 4;

// Given the input and the layout solveInGroups() found for it, looks for one
// that is easier to follow: the fewest levels of nesting that fit on the ram
// (from 2 up), and with those the fewest dies. It has to take off at least a
// quarter of the levels. Returns null when "layout" is not heavily nested, or
// nothing simpler fits, or with input.singleNest, which rules out other nestings.
function findSimplerLayout(input, layout) {
  const levels = levelsOf(layout);
  if (input.singleNest || levels < HEAVILY_NESTED) return null;
  const grouped = layout.separation && layout.separation.kept;
  const folds = grouped ? input.folds : input.folds.map(fold => ({ ...fold, group: 0 }));
  const deadline = Date.now() + 3000;
  for (let maxLevels = 2; maxLevels <= Math.floor(levels * 0.75) && Date.now() < deadline; maxLevels++) {
    const simpler = solveLayout({ ...input, folds, maxLevels, isInnerCheck: true, timeLimit: 1500 });
    if (simpler.ok) return { ...simpler, separation: layout.separation };
  }
  return null;
}

// Lets Node.js load this file for testing.
if (typeof module !== 'undefined') module.exports = { solveInGroups, findSimplerLayout, levelsOf };
