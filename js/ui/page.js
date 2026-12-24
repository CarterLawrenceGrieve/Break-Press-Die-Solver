// =====================================================================
// Page script part 2 of 2: reads the inputs, runs the solver
// (js/solver/) and shows the results as a pull list, a setup sheet and a
// fold table. The drawing itself is in drawing.js.
// Data flow:  inputs -> calculateLayout() -> solveLayout() -> showResults()
//                                                        -> drawDieRail()
// =====================================================================

const element = id => document.getElementById(id);

const DIES_FORMAT = 'quantity-x-size'; // older saves wrote dies as size x quantity

// Sample values shown the first time the page opens.
const EXAMPLE_INPUTS = {
  folds: '40, 32 1/2, 24 1/4, 15 3/4, 9 1/2, 4 1/4',
  dies: '1 x 12\n1 x 10\n2 x 8\n2 x 6\n2 x 4\n2 x 3\n4 x 2\n2 x 1 1/2\n4 x 1\n4 x 1/2',
  endGap: '1/4',
  maxGap: '3/8',
  bedLength: '48',
  allowSeparate: true,
  diesFormat: DIES_FORMAT,
};
const STORAGE_KEY = 'pb-die-planner-v2';

let layout = null;          // the latest result from solveLayout()
let zoomMode = 'setup';     // 'setup' fits the folds, 'bed' shows the whole bed
let recalculateTimer = null;

// Makes text safe to put inside HTML.
function escapeHtml(value) {
  const replacements = { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' };
  return String(value).replace(/[&<>"']/g, character => replacements[character]);
}


// ---------------------------------------------------------------------
// Remembering inputs in this browser
// ---------------------------------------------------------------------

function loadInputs() {
  let saved = EXAMPLE_INPUTS;
  try {
    const stored = JSON.parse(localStorage.getItem(STORAGE_KEY));
    if (stored && stored.folds !== undefined) saved = stored;
  } catch (error) { /* storage unavailable: use the example */ }

  // "?? stored.ge" etc. read entries saved by the earlier version of the page.
  element('folds').value = saved.folds;
  // Older saves listed dies as size x quantity: swap each entry round.
  element('dies').value = saved.diesFormat === DIES_FORMAT ? saved.dies
    : String(saved.dies).replace(/[^,;\n\t]+/g, item => item.replace(/^(\s*)(.*?)\s*([x×*])\s*(\d+)(\s*)$/i, '$1$4 $3 $2$5'));
  element('endGap').value = saved.endGap ?? saved.ge;
  element('maxGap').value = saved.maxGap ?? saved.gm;
  element('bedLength').value = saved.bedLength ?? saved.bed;
  element('allowSeparate').checked = (saved.allowSeparate ?? saved.sep) !== false;

  try { showFractions = localStorage.getItem(STORAGE_KEY + '-frac') === '1'; } catch (error) {}
  updateUnitButtons();
}

function saveInputs() {
  try {
    localStorage.setItem(STORAGE_KEY, JSON.stringify({
      folds: element('folds').value,
      dies: element('dies').value,
      diesFormat: DIES_FORMAT,
      endGap: element('endGap').value,
      maxGap: element('maxGap').value,
      bedLength: element('bedLength').value,
      allowSeparate: element('allowSeparate').checked,
    }));
  } catch (error) {}
}


// ---------------------------------------------------------------------
// Reading the form and running the solver
// ---------------------------------------------------------------------

function calculateLayout() {
  const foldList = parseFoldList(element('folds').value);
  const dieStock = parseDieStock(element('dies').value);
  const endGap = parseLength(element('endGap').value);
  const maxGap = parseLength(element('maxGap').value);
  const bedLength = parseLength(element('bedLength').value);

  const problems = [];
  if (foldList.unreadable.length) problems.push('Could not read break length: ' + foldList.unreadable.join(', '));
  if (dieStock.unreadable.length) problems.push('Could not read punch entry: ' + dieStock.unreadable.join(', '));
  if (!dieStock.stock.length && !dieStock.unreadable.length) problems.push('Enter at least one punch size.');
  if (!isFinite(endGap)) problems.push('Enter the clearance gap minimum.');
  if (!isFinite(maxGap)) problems.push('Enter the clearance gap maximum.');
  if (!isFinite(bedLength)) problems.push('Enter the total ram width.');

  layout = problems.length
    ? { ok: false, errors: problems }
    : solveLayout({
        folds: foldList.values,
        stock: dieStock.stock,
        endGap,
        maxGap,
        bedLength,
        allowSeparate: element('allowSeparate').checked,
      });
  saveInputs();
  showResults();
}

// While typing, wait for a 250 ms pause before recalculating.
function recalculateSoon() {
  clearTimeout(recalculateTimer);
  recalculateTimer = setTimeout(calculateLayout, 250);
}

function updateUnitButtons() {
  element('showDecimals').setAttribute('aria-pressed', !showFractions);
  element('showFractionsButton').setAttribute('aria-pressed', showFractions);
}



// ---------------------------------------------------------------------
// The figures, pull list, setup sheet and fold table
// ---------------------------------------------------------------------

function showResults() {
  const headlineFigures = element('headlineFigures');
  const results = element('results');

  if (!layout.ok) {
    headlineFigures.innerHTML = '';
    results.innerHTML = `<div class="err"><strong>No arrangement found.</strong><br>${layout.errors.map(escapeHtml).join('<br>')}</div>`;
    drawDieRail();
    return;
  }

  // Headline figures: dies, rail used, number of setups.
  const railUsed = layout.dies[layout.dies.length - 1].end - layout.dies[0].start;
  const setupCount = layout.folds.filter(fold => fold.parentIndex < 0).length;
  headlineFigures.innerHTML =
    `<div><b class="big">${layout.totalDies}</b><span>punches</span></div>` +
    `<div><b class="big">${escapeHtml(formatInches(railUsed))}</b><span>of ram used of ${escapeHtml(formatInches(layout.bedLength))}</span></div>` +
    `<div><b class="big">${setupCount}</b><span>${setupCount > 1 ? 'separate setups' : 'setup, all nested'}</span></div>`;

  // Which fold lengths end at each position, to label the gaps.
  const foldLengthsEndingAt = {};
  layout.folds.forEach(fold => {
    for (const endPoint of [fold.start, fold.end]) {
      const key = endPoint.toFixed(4);
      (foldLengthsEndingAt[key] = foldLengthsEndingAt[key] || []).push(fold.length);
    }
  });
  const foldEndsBetween = (start, end) => {
    const lengths = [];
    for (const key in foldLengthsEndingAt) {
      const position = Number(key);
      if (position >= start - 1e-6 && position <= end + 1e-6) lengths.push(...foldLengthsEndingAt[key]);
    }
    return [...new Set(lengths)];
  };

  // Pull list: how many of each size, and how many are in stock.
  const sizesUsed = Object.keys(layout.countBySize).map(Number).sort((a, b) => b - a);
  const pullCards = sizesUsed.map(size => {
    const stockEntry = layout.stock.find(entry => Math.abs(entry.size - size) < 1e-9);
    const stockLine = stockEntry && isFinite(stockEntry.quantity) ? `<br><span>of ${stockEntry.quantity} in stock</span>` : '';
    return `<div><b class="big">${layout.countBySize[size]}</b> <span>× ${escapeHtml(formatInches(size))}</span>${stockLine}</div>`;
  }).join('');

  // Setup sheet: each die with its position, and the gap after it.
  let sheetRows = '';
  let dieNumber = 0;
  layout.sequence.forEach(item => {
    if (item.type === 'die') {
      dieNumber++;
      sheetRows += `<tr><td class="n">${dieNumber}</td><td><span class="chip">${escapeHtml(formatInches(item.size))}</span></td>` +
        `<td class="n">${escapeHtml(formatInches(item.start))}</td><td class="n">${escapeHtml(formatInches(item.end))}</td></tr>`;
    } else {
      const gapWidth = item.end - item.start;
      const endingHere = foldEndsBetween(item.start, item.end);
      const gapText = gapWidth < 1e-6 ? 'butted, no gap' : 'gap ' + escapeHtml(formatInches(gapWidth));
      const foldText = endingHere.length ? ' · ' + escapeHtml(endingHere.map(formatInches).join(', ')) + ' break end' : '';
      sheetRows += `<tr class="gap"><td></td><td colspan="3">${gapText}${foldText}</td></tr>`;
    }
  });

  // Fold table, longest first.
  const foldsLongestFirst = layout.folds.slice().sort((a, b) => b.length - a.length);
  const foldRows = foldsLongestFirst.map(fold =>
    `<tr><td><b>${escapeHtml(formatInches(fold.length))}</b></td><td class="n">${fold.count}</td>` +
    `<td class="n">${escapeHtml(formatInches(fold.span))}</td>` +
    `<td class="n">${escapeHtml(formatInches(fold.start))}</td><td class="n">${escapeHtml(formatInches(fold.end))}</td>` +
    `<td>${fold.parentLength ? escapeHtml(formatInches(fold.parentLength)) : 'ram'}</td></tr>`).join('');

  results.innerHTML = `<section class="panel"><h2>Punches to pull</h2><div class="pull">${pullCards}</div>
  <div class="cols"><div><div class="drawhead"><h2 style="margin:0">Setup sheet, left to right</h2><button type="button" id="copySheet">Copy sheet</button></div>
  <div class="scroll"><table><thead><tr><th class="n">#</th><th>Punch</th><th class="n">From</th><th class="n">To</th></tr></thead><tbody>${sheetRows}</tbody></table></div><p class="note" id="copyStatus"></p></div>
  <div><h2>Where each break goes</h2><div class="scroll"><table><thead><tr><th>Break</th><th class="n">Qty</th><th class="n">On ram</th><th class="n">Left gap center</th><th class="n">Right gap center</th><th>Inside</th></tr></thead><tbody>${foldRows}</tbody></table></div>
  <p class="note">Breaks are measured between the centers of their clearance gaps, so each break takes up its length plus one clearance gap minimum (${escapeHtml(formatInches(layout.endGap))}) on the ram: half a gap, the break, half a gap. Left and right positions are the gap centers. Ends of nested breaks fall in gaps inside the larger break.</p></div></div></section>`;

  // "Copy sheet" puts a plain-text version on the clipboard.
  element('copySheet').onclick = () => {
    const lines = ['Punch setup (' + layout.totalDies + ' punches), positions from left end of ram'];
    let number = 0;
    layout.sequence.forEach(item => lines.push(item.type === 'die'
      ? `${++number}. ${formatInches(item.size)} punch  ${formatInches(item.start)} to ${formatInches(item.end)}`
      : `   gap ${formatInches(item.end - item.start)}`));
    lines.push('', 'Breaks (clearance gap center to clearance gap center):');
    foldsLongestFirst.forEach(fold => lines.push(`${formatInches(fold.length)}${fold.count > 1 ? ' x' + fold.count : ''}: ${formatInches(fold.start)} to ${formatInches(fold.end)} (${formatInches(fold.span)} on ram)`));
    navigator.clipboard.writeText(lines.join('\n')).then(
      () => { element('copyStatus').textContent = 'Copied.'; },
      () => { element('copyStatus').textContent = 'Copy was blocked by the browser.'; });
  };

  drawDieRail();
}


// ---------------------------------------------------------------------
// Buttons and inputs
// ---------------------------------------------------------------------

['folds', 'dies', 'endGap', 'maxGap', 'bedLength'].forEach(id => element(id).addEventListener('input', recalculateSoon));
element('allowSeparate').addEventListener('change', calculateLayout);

element('loadExample').onclick = () => {
  try { localStorage.removeItem(STORAGE_KEY); } catch (error) {}
  loadInputs();
  calculateLayout();
};
element('clearInputs').onclick = () => {
  element('folds').value = '';
  element('dies').value = '';
  calculateLayout();
  element('folds').focus();
};

function setZoom(mode) {
  zoomMode = mode;
  element('zoomSetup').setAttribute('aria-pressed', mode === 'setup');
  element('zoomBed').setAttribute('aria-pressed', mode === 'bed');
  drawDieRail();
}
element('zoomSetup').onclick = () => setZoom('setup');
element('zoomBed').onclick = () => setZoom('bed');

function setFractions(useFractions) {
  showFractions = useFractions;
  updateUnitButtons();
  try { localStorage.setItem(STORAGE_KEY + '-frac', useFractions ? '1' : '0'); } catch (error) {}
  if (layout) showResults();
}
element('showDecimals').onclick = () => setFractions(false);
element('showFractionsButton').onclick = () => setFractions(true);

// Redraw when the drawing's panel changes width.
const drawingResizeWatcher = new ResizeObserver(() => drawDieRail());
drawingResizeWatcher.observe(element('drawingScroller'));

// Start up.
loadInputs();
calculateLayout();
