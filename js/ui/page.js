// =====================================================================
// Page script part 2 of 2: reads the inputs, runs the solver
// (js/solver/) and shows the results as a pull list, a setup sheet and a
// fold table. The drawing itself is in drawing.js.
// Data flow:  inputs -> calculateLayout() -> solveInGroups() -> showResults()
//                                                        -> drawDieRail()
// =====================================================================

const element = id => document.getElementById(id);

const DIES_FORMAT = 'quantity-x-size'; // older saves wrote dies as size x quantity

// Sample values shown the first time the page opens.
const EXAMPLE_INPUTS = {
  folds: '3.345\n10.000\n10.970 @ .06\n14.000\n14.094\n15.405\n29.438 @ .06\n29.625 @ .06\n37.693\n37.875',
  dies: '2 x 35\n2 x 22\n2 x 12\n2 x 11\n2 x 10\n2 x 9\n2 x 8\n2 x 7\n2 x 6\n2 x 5\n3 x 4\n3 x 3\n3 x 2\n3 x 1 3/4\n3 x 1 1/2\n3 x 1 1/4\n5 x 1',
  endGap: '1/4',
  maxGap: '3/8',
  bedLength: '144',
  useGauge: true,
  defaultThickness: '.1406',
  diesFormat: DIES_FORMAT,
};
const STORAGE_KEY = 'pb-die-planner-v2';

let layout = null;          // the layout on the page: bestLayout, or simplerLayout when chosen
let bestLayout = null;      // the latest result from solveInGroups()
let simplerLayout = null;   // a layout with less nesting, when there is one worth offering
let simplerTimer = null;
let zoomMode = 'setup';     // 'setup' fits the folds, 'bed' shows the whole bed
let punchesOnly = false;    // true hides everything on the drawing but the punches
let recalculateTimer = null;

// A break as text: its length, and its thickness when it has one.
const breakLabel = (length, thickness) => formatInches(length) + (thickness ? ' @ ' + formatInches(thickness) : '');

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

  element('folds').value = saved.folds;
  // Older saves listed dies as size x quantity: swap each entry round.
  element('dies').value = saved.diesFormat === DIES_FORMAT ? saved.dies
    : String(saved.dies).replace(/[^,;\n\t]+/g, item => item.replace(/^(\s*)(.*?)\s*([x×*])\s*(\d+)(\s*)$/i, '$1$4 $3 $2$5'));
  element('endGap').value = saved.endGap;
  element('maxGap').value = saved.maxGap;
  element('bedLength').value = saved.bedLength;
  element('useGauge').checked = saved.useGauge === true;
  element('defaultThickness').value = saved.defaultThickness ?? '';
  updateGaugeFields();
  fitTextareas();

  try {
    showFractions = localStorage.getItem(STORAGE_KEY + '-frac') === '1';
    punchesOnly = localStorage.getItem(STORAGE_KEY + '-punches-only') === '1';
  } catch (error) {}
  updatePunchesOnlyButton();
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
      useGauge: element('useGauge').checked,
      defaultThickness: element('defaultThickness').value,
    }));
  } catch (error) {}
}


// ---------------------------------------------------------------------
// Reading the form and running the solver
// ---------------------------------------------------------------------

// Makes the two list boxes tall enough for what is in them. Past the
// max-height in styles.css they scroll instead.
function fitTextareas() {
  for (const id of ['folds', 'dies']) {
    const box = element(id);
    box.style.height = 'auto';
    box.style.height = box.scrollHeight + box.offsetHeight - box.clientHeight + 'px';
  }
}

// Shows the thickness fields and help only while "Calculate with gauge?" is checked.
function updateGaugeFields() {
  const useGauge = element('useGauge').checked;
  element('gaugeFields').hidden = !useGauge;
  element('thicknessHelp').hidden = !useGauge;
  element('metalLegend').hidden = !useGauge;
}

function calculateLayout() {
  const foldList = parseFoldList(element('folds').value);
  const useGauge = element('useGauge').checked;
  const thicknessText = element('defaultThickness').value.trim();
  const defaultThickness = useGauge ? parseLength(thicknessText) : 0;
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
  if (useGauge && !thicknessText) problems.push('Enter the default metal thickness (0 for none).');
  else if (useGauge && !isFinite(defaultThickness)) problems.push('Could not read the default metal thickness.');

  // Thickness typed after @ only counts with "Calculate with gauge?" checked.
  element('thicknessIgnored').hidden = useGauge || !foldList.folds.some(fold => fold.thickness !== null);
  const breaks = foldList.folds.map(fold => ({
    length: fold.length,
    thickness: useGauge ? (fold.thickness ?? defaultThickness) : 0,
    group: fold.group,
  }));

  const input = { folds: breaks, stock: dieStock.stock, endGap, maxGap, bedLength };
  layout = bestLayout = problems.length ? { ok: false, errors: problems } : solveInGroups(input);
  simplerLayout = null;
  if (element('simplerDialog').open) element('simplerDialog').close();
  saveInputs();
  showResults();

  // The simpler layout can take a moment to find, so show the best one first.
  clearTimeout(simplerTimer);
  if (layout.ok) {
    simplerTimer = setTimeout(() => {
      simplerLayout = findSimplerLayout(input, bestLayout);
      showOffers();
    }, 400);
  }
}

// While typing, wait for a 250 ms pause before recalculating.
function recalculateSoon() {
  clearTimeout(recalculateTimer);
  clearTimeout(simplerTimer);
  recalculateTimer = setTimeout(calculateLayout, 250);
}

function updateUnitButtons() {
  element('showDecimals').setAttribute('aria-pressed', !showFractions);
  element('showFractionsButton').setAttribute('aria-pressed', showFractions);
  // Lengths in the page's own text.
  document.querySelectorAll('[data-inches]').forEach(item => { item.textContent = formatInches(Number(item.dataset.inches), 4); });
}



// ---------------------------------------------------------------------
// The figures, pull list, setup sheet and fold table
// ---------------------------------------------------------------------

const setupCountOf = shown => shown.folds.filter(fold => fold.parentIndex < 0).length;
const railUsedBy = shown => shown.dies[shown.dies.length - 1].end - shown.dies[0].start;
const countOf = (count, name) => `${count} ${name}${count === 1 ? '' : 's'}`;

// The lines above the drawing: *** that could not be followed, and the
// simpler layout (or, once that is in use, the way back).
function showOffers() {
  const separation = layout.ok && layout.separation;
  const notice = element('separationNotice');
  notice.hidden = !separation || separation.kept;
  if (!notice.hidden) {
    const why = {
      ram: `side by side they need at least ${formatInches(separation.ramNeeded)} of ram, and the ram is ${formatInches(layout.bedLength)}`,
      stock: 'there are not enough punches in stock for separate setups',
      time: 'no layout with separate setups was found in the time allowed',
      layout: 'no arrangement of these punches on this ram keeps them apart',
    }[separation.reason];
    notice.textContent = `The breaks above and below *** could not be kept separate: ${why}. This layout plans them all together.`;
  }

  element('simplerOffer').hidden = !simplerLayout;
  if (!simplerLayout) return;
  const describe = shown => `${countOf(setupCountOf(shown), 'setup')}, ${shown.totalDies} punches`;
  const usingSimpler = layout === simplerLayout;
  element('simplerOfferText').textContent = usingSimpler
    ? `Showing the simpler layout. The one with the fewest punches has ${describe(bestLayout)}.`
    : `This layout stacks ${levelsOf(bestLayout)} breaks inside each other. A simpler one has ${describe(simplerLayout)}.`;
  element('simplerOfferButton').textContent = usingSimpler ? 'Back to fewest punches' : 'View simpler layout';
}

function openSimplerDialog() {
  const rows = [
    ['Punches', shown => shown.totalDies],
    ['Separate setups', setupCountOf],
    ['Most breaks stacked', levelsOf],
    ['Ram used', shown => formatInches(railUsedBy(shown))],
  ];
  element('simplerComparison').innerHTML = '<thead><tr><th></th><th class="n">Simpler</th><th class="n">Fewest punches</th></tr></thead><tbody>'
    + rows.map(([name, valueOf]) => `<tr><td>${name}</td><td class="n"><b>${escapeHtml(valueOf(simplerLayout))}</b></td><td class="n">${escapeHtml(valueOf(bestLayout))}</td></tr>`).join('') + '</tbody>';
  const dialog = element('simplerDialog');
  dialog.append(element('sizePopup')); // so the size pop-up shows in front of the dialog
  dialog.showModal();
  drawSimplerLayout();
}

function drawSimplerLayout() {
  if (element('simplerDialog').open) drawDieRail(simplerLayout, element('simplerDrawing'), element('simplerScroller'));
}

function showResults() {
  showOffers();
  const headlineFigures = element('headlineFigures');
  const results = element('results');

  if (!layout.ok) {
    headlineFigures.innerHTML = '';
    results.innerHTML = `<div class="err"><strong>No arrangement found.</strong><br>${layout.errors.map(message => escapeHtml(showLengths(message))).join('<br>')}</div>`;
    drawDieRail();
    return;
  }

  // Headline figures: dies, rail used, number of setups.
  const railUsed = railUsedBy(layout);
  const setupCount = setupCountOf(layout);
  headlineFigures.innerHTML =
    `<div><b class="big">${layout.totalDies}</b><span>punches</span></div>` +
    `<div><b class="big">${escapeHtml(formatInches(railUsed))}</b><span>of ram used of ${escapeHtml(formatInches(layout.bedLength))}</span></div>` +
    `<div><b class="big">${setupCount}</b><span>${setupCount > 1 ? 'separate setups' : 'setup, all nested'}</span></div>`;

  // A metal centerline's position, with a note under it when it is off the center of its gap.
  const centerlineCell = (position, off) => `<td class="n">${escapeHtml(formatInches(position))}` +
    (Math.abs(off) < 0.0005 ? '' : `<br><small>${escapeHtml(formatInches(Math.abs(off)))} ${off < 0 ? 'left' : 'right'}</small>`) + '</td>';

  // Which breaks end at each position, to label the gaps.
  const foldLengthsEndingAt = {};
  layout.folds.forEach(fold => {
    for (const endPoint of [fold.start, fold.end]) {
      const key = endPoint.toFixed(4);
      (foldLengthsEndingAt[key] = foldLengthsEndingAt[key] || []).push(breakLabel(fold.length, fold.thickness));
    }
  });
  // The break ends in a gap, grouped by position: ends at the same spot share it.
  const foldEndsBetween = (start, end) => {
    const groups = [];
    for (const key in foldLengthsEndingAt) {
      const position = Number(key);
      if (position >= start - 1e-6 && position <= end + 1e-6) groups.push({ position, labels: [...new Set(foldLengthsEndingAt[key])] });
    }
    return groups.sort((a, b) => a.position - b.position).map(group => group.labels);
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
      const foldText = endingHere.map(labels => ' · ' + escapeHtml(labels.length > 1
        ? 'shared by the ' + labels.join(', ') + ' break ends'
        : labels[0] + ' break end')).join('');
      sheetRows += `<tr class="gap"><td></td><td colspan="3">${gapText}${foldText}</td></tr>`;
    }
  });

  // Fold table, longest first.
  const foldsLongestFirst = layout.folds.slice().sort((a, b) => b.length - a.length);
  const foldRows = foldsLongestFirst.map(fold =>
    `<tr><td><b>${escapeHtml(breakLabel(fold.length, fold.thickness))}</b></td><td class="n">${fold.count}</td>` +
    `<td class="n">${escapeHtml(formatInches(fold.span))}</td>` +
    centerlineCell(fold.start, fold.startOffCentre) + centerlineCell(fold.end, fold.endOffCentre) +
    `<td>${fold.parentLength ? escapeHtml(breakLabel(fold.parentLength, fold.parentThickness)) : 'ram'}</td></tr>`).join('');

  results.innerHTML = `<section class="panel"><h2>Punches to pull</h2><div class="pull">${pullCards}</div>
  <div class="cols"><div><div class="drawhead"><h2 style="margin:0">Setup sheet, left to right</h2><button type="button" id="copySheet">Copy sheet</button></div>
  <div class="scroll"><table><thead><tr><th class="n">#</th><th>Punch</th><th class="n">From</th><th class="n">To</th></tr></thead><tbody>${sheetRows}</tbody></table></div><p class="note" id="copyStatus"></p></div>
  <div><h2>Where each break goes</h2><div class="scroll"><table><thead><tr><th>Break</th><th class="n">Qty</th><th class="n">Between centers</th><th class="n">Left centerline</th><th class="n">Right centerline</th><th>Inside</th></tr></thead><tbody>${foldRows}</tbody></table></div>
  <p class="note">Left and right centerlines are where the middle of the metal sits at each end of the break, half the metal thickness in from the outside. They are the break length minus its thickness apart (Between centers). A small "left" or "right" under a position is how far it sits off the center of its clearance gap (not shown at the outside ends of a setup, where there is no punch beyond). The metal always keeps at least ${escapeHtml(formatInches(layout.sideClearance, 4))} from the punch on each side.</p></div></div></section>`;

  // "Copy sheet" puts a plain-text version on the clipboard.
  element('copySheet').onclick = () => {
    const lines = ['Punch setup (' + layout.totalDies + ' punches), positions from left end of ram'];
    let number = 0;
    layout.sequence.forEach(item => lines.push(item.type === 'die'
      ? `${++number}. ${formatInches(item.size)} punch  ${formatInches(item.start)} to ${formatInches(item.end)}`
      : `   gap ${formatInches(item.end - item.start)}`));
    lines.push('', 'Breaks (metal centerline at each end):');
    foldsLongestFirst.forEach(fold => lines.push(`${breakLabel(fold.length, fold.thickness)}${fold.count > 1 ? ' x' + fold.count : ''}: ${formatInches(fold.start)} to ${formatInches(fold.end)} (${formatInches(fold.span)} between centers)`));
    navigator.clipboard.writeText(lines.join('\n')).then(
      () => { element('copyStatus').textContent = 'Copied.'; },
      () => { element('copyStatus').textContent = 'Copy was blocked by the browser.'; });
  };

  drawDieRail();
}


// ---------------------------------------------------------------------
// Buttons and inputs
// ---------------------------------------------------------------------

['folds', 'dies', 'endGap', 'maxGap', 'bedLength', 'defaultThickness'].forEach(id => element(id).addEventListener('input', recalculateSoon));
['folds', 'dies'].forEach(id => element(id).addEventListener('input', fitTextareas));
element('useGauge').addEventListener('change', () => {
  updateGaugeFields();
  calculateLayout();
});

element('loadExample').onclick = () => {
  try { localStorage.removeItem(STORAGE_KEY); } catch (error) {}
  loadInputs();
  calculateLayout();
};
element('clearInputs').onclick = () => {
  element('folds').value = '';
  element('dies').value = '';
  fitTextareas();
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

// "Punches only" button: pressed or not, and the matching legend.
function updatePunchesOnlyButton() {
  element('punchesOnly').setAttribute('aria-pressed', punchesOnly);
  element('fullLegend').hidden = punchesOnly;
  element('punchesOnlyLegend').hidden = !punchesOnly;
}
element('punchesOnly').onclick = () => {
  punchesOnly = !punchesOnly;
  updatePunchesOnlyButton();
  try { localStorage.setItem(STORAGE_KEY + '-punches-only', punchesOnly ? '1' : '0'); } catch (error) {}
  drawDieRail();
};

function setFractions(useFractions) {
  showFractions = useFractions;
  updateUnitButtons();
  try { localStorage.setItem(STORAGE_KEY + '-frac', useFractions ? '1' : '0'); } catch (error) {}
  if (layout) showResults();
}
element('showDecimals').onclick = () => setFractions(false);
element('showFractionsButton').onclick = () => setFractions(true);

// Text wraps differently once the web font loads or the window changes width.
document.fonts.ready.then(fitTextareas);
window.addEventListener('resize', fitTextareas);

// The simpler layout: its pop-up, and switching to it and back.
function switchTo(chosen) {
  layout = chosen;
  showResults();
}
element('simplerOfferButton').onclick = () => (layout === simplerLayout ? switchTo(bestLayout) : openSimplerDialog());
element('useSimpler').onclick = () => { element('simplerDialog').close(); switchTo(simplerLayout); };
element('closeSimpler').onclick = () => element('simplerDialog').close();
element('simplerDialog').addEventListener('close', () => { hideSizePopup(); document.body.append(element('sizePopup')); });
window.addEventListener('resize', drawSimplerLayout);

// Redraw when the drawing's panel changes width.
const drawingResizeWatcher = new ResizeObserver(() => drawDieRail());
drawingResizeWatcher.observe(element('drawingScroller'));

// Size pop-up: follows the cursor over the drawing. On a touch screen, a tap
// shows it and the next tap elsewhere, or a scroll, puts it away.
for (const drawing of [element('drawing'), element('simplerDrawing')]) {
  drawing.addEventListener('pointermove', showSizePopup);
  drawing.addEventListener('pointerdown', showSizePopup);
  drawing.addEventListener('pointerleave', event => { if (event.pointerType !== 'touch') hideSizePopup(); });
}
document.addEventListener('pointerdown', event => { if (!event.target.closest('#drawing, #simplerDrawing')) hideSizePopup(); });
document.addEventListener('scroll', hideSizePopup, true);

// Start up.
loadInputs();
calculateLayout();
