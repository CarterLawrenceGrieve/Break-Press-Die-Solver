// =====================================================================
// Page script part 2 of 3: runs the solver in the background, so the page
// never freezes while it works. page.js calls solveInBackground().
//
// Browsers do this with a "worker": a script that runs next to the page. A
// page opened straight from disk may not start one from a file, but it may
// from text. So the worker is made from the text of the solver's functions,
// which index.html has already loaded.
//
// WHEN YOU CHANGE THE SOLVER: a new function or constant at the top level of a
// js/solver/ file has to be added to the lists in workerText(), or the worker
// cannot find it. If that is forgotten, the page still works: it says so in
// the browser's console and solves without the worker, and freezes meanwhile.
// =====================================================================

function workerText() {
  const functions = [
    formatInches, markLength,                                             // format.js
    buildDieTables,                                                       // die-tables.js
    anySizeTables, roundSizesNear, bestAnySizeNesting, anySizeNestings,   // any-size.js
    findSingleNest, explainSingleNest,                                    // single-nest.js
    leastRamFor, listNestings, fewestDiesForNesting,                      // nesting.js
    createStockSearch,                                                    // stock.js
    solveLinearProgram,                                                   // linear-program.js
    placeDiesAndFolds,                                                    // placement.js
    checkLayout,                                                          // check.js
    solveLayout,                                                          // solve.js
    solveInGroups, levelsOf, findSimplerLayout,                           // setups.js
    answerJob,                                                            // below
  ];
  const constants = {
    showFractions: false,                                                 // format.js
    SMALLEST_ANY_SIZE, PREFERRED_ANY_SIZE, SET_SEARCH_TIME, WAYS_KEPT,    // any-size.js
    SINGLE_NEST_PLANS,                                                    // single-nest.js
    LISTING_TIME,                                                         // nesting.js
    SIDE_CLEARANCE, SEARCH_TIME, CHAIN_TIME,                              // solve.js
    HEAVILY_NESTED,                                                       // setups.js
  };
  return Object.entries(constants).map(([name, value]) => `const ${name} = ${JSON.stringify(value)};`).join('\n')
    + '\n' + functions.map(String).join('\n')
    + '\nonmessage = event => answerJob(event.data, answer => postMessage(answer));';
}

// Runs inside the worker. Sends the best layout as soon as it is found, then
// the simpler one (null when there is none worth offering).
function answerJob(input, send) {
  const best = solveInGroups(input);
  send({ best });
  send({ simpler: best.ok ? findSimplerLayout(input, best) : null });
}

let workerAddress = null;      // where the browser keeps the worker's text
let solverWorker = null;       // kept between solves, as starting one takes a moment
let workerIsBusy = false;
let workerFailed = false;      // true once a worker did not work here
let withoutWorkerTimer = null;

// Drops the solve that is running, if any. Its answers never arrive.
function stopSolving() {
  clearTimeout(withoutWorkerTimer);
  if (!workerIsBusy) return;
  solverWorker.terminate();
  solverWorker = null;
  workerIsBusy = false;
}

// Solves for "input" (see solveLayout() in solve.js) and calls onBest(layout),
// then onSimpler(layout or null). A solve still running is dropped first.
function solveInBackground(input, onBest, onSimpler) {
  stopSolving();
  if (workerFailed) { solveWithoutWorker(input, onBest, onSimpler); return; }
  const giveUpOnWorker = reason => {
    console.warn('The solver cannot run in the background, so the page freezes while it works:', reason);
    stopSolving();
    solverWorker = null;
    workerFailed = true;
    solveWithoutWorker(input, onBest, onSimpler);
  };
  try {
    if (!solverWorker) {
      workerAddress = workerAddress || URL.createObjectURL(new Blob([workerText()], { type: 'text/javascript' }));
      solverWorker = new Worker(workerAddress);
    }
    solverWorker.onmessage = ({ data }) => {
      if ('best' in data) { onBest(data.best); return; }
      workerIsBusy = false;
      onSimpler(data.simpler);
    };
    solverWorker.onerror = event => { event.preventDefault(); giveUpOnWorker(event.message || 'it did not start'); };
    workerIsBusy = true;
    solverWorker.postMessage(input);
  } catch (error) {
    giveUpOnWorker(error.message);
  }
}

// The same on the page itself. The pauses let the page show what it has so far.
function solveWithoutWorker(input, onBest, onSimpler) {
  withoutWorkerTimer = setTimeout(() => {
    const best = solveInGroups(input);
    onBest(best);
    withoutWorkerTimer = setTimeout(() => onSimpler(best.ok ? findSimplerLayout(input, best) : null), 400);
  }, 50);
}
