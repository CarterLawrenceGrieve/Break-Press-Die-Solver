// =====================================================================
// Page script part 3 of 3: reads the inputs, runs the solver
// (js/solver/) and shows the results as a pull list and a job writeup. The
// drawing itself is in drawing.js.
// Data flow:  inputs -> calculateLayout() -> solveInBackground() -> showResults()
//                                            (background.js)     -> drawDieRail()
// =====================================================================

const element = id => document.getElementById(id);

const DIES_FORMAT = 'quantity-x-size'; // older saves wrote dies as size x quantity

// Sample values shown the first time the page opens.
const EXAMPLE_INPUTS = {
  folds: '3.345\n10.000\n10.970 @ .06\n14.000\n14.094\n15.405\n29.438 @ .06\n29.625 @ .06\n37.693\n37.875',
  dies: '1 x 35\n1 x 22\n1 x 12\n1 x 11\n1 x 10\n1 x 9\n1 x 8\n1 x 7\n1 x 6\n1 x 5\n1 x 4\n1 x 3\n1 x 2\n1 x 1 3/4\n1 x 1 1/2\n1 x 1 1/4\n1 x 1',
  endGap: '1/4',
  maxGap: '3/8',
  bedLength: '144',
  defaultThickness: '.105',
  diesFormat: DIES_FORMAT,
};
const STORAGE_KEY = 'pb-die-planner-v2';

let layout = null;          // the layout on the page: bestLayout, or simplerLayout when chosen
let bestLayout = null;      // the latest result from solveInGroups()
let simplerLayout = null;   // a layout with less nesting, when there is one worth offering
let zoomMode = 'setup';     // 'setup' fits the folds, 'bed' shows the whole bed
let punchesOnly = false;    // true draws the punch layout: punches, gaps and distances, no breaks
let recalculateTimer = null;
let openJobSavedAt = null;  // when the saved job on the page was saved; null when it is not one from the list (jobs.js)
const TYPING_PAUSE = 600;    // ms without typing before recalculating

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

  showInputs(saved);
  element('jobName').value = saved.jobName ?? '';
  openJobSavedAt = saved.jobSavedAt ?? null;

  try {
    showFractions = localStorage.getItem(STORAGE_KEY + '-frac') === '1';
    punchesOnly = localStorage.getItem(STORAGE_KEY + '-punches-only') === '1';
  } catch (error) {}
  updatePunchesOnlyButton();
  updateUnitButtons();
}

// Puts a set of inputs in the form: remembered ones, or those of a job.
function showInputs(saved) {
  element('folds').value = saved.folds;
  // Older saves listed dies as size x quantity: swap each entry round.
  element('dies').value = saved.diesFormat === DIES_FORMAT ? saved.dies
    : String(saved.dies).replace(/[^,;\n\t]+/g, item => item.replace(/^(\s*)(.*?)\s*([x×*])\s*(\d+)(\s*)$/i, '$1$4 $3 $2$5'));
  element('endGap').value = saved.endGap;
  element('maxGap').value = saved.maxGap;
  element('bedLength').value = saved.bedLength;
  element('anySize').checked = saved.anySize === true;
  element('singleNest').checked = saved.singleNest === true;
  updateAnySizeFields();
  updateSingleNestHelp();
  // Older saves could have thickness switched off: that is now a thickness of 0.
  element('defaultThickness').value = saved.useGauge === false ? '0' : saved.defaultThickness ?? '0';
  fitTextareas();
}

// The inputs in the form as they were typed, the way they are saved.
const readInputs = () => ({
  folds: element('folds').value,
  dies: element('dies').value,
  diesFormat: DIES_FORMAT,
  endGap: element('endGap').value,
  maxGap: element('maxGap').value,
  bedLength: element('bedLength').value,
  anySize: element('anySize').checked,
  singleNest: element('singleNest').checked,
  defaultThickness: element('defaultThickness').value,
});

function saveInputs() {
  try {
    localStorage.setItem(STORAGE_KEY, JSON.stringify({ ...readInputs(), jobName: element('jobName').value, jobSavedAt: openJobSavedAt }));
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

// The punches in stock are not used while "Any punches, any size" is checked.
function updateAnySizeFields() {
  const anySize = element('anySize').checked;
  element('dies').disabled = anySize;
  element('anySizeHelp').hidden = !anySize;
}

function updateSingleNestHelp() {
  element('singleNestHelp').hidden = !element('singleNest').checked;
}

function calculateLayout() {
  const foldList = parseFoldList(element('folds').value);
  const thicknessText = element('defaultThickness').value.trim();
  const defaultThickness = parseLength(thicknessText);
  const anySize = element('anySize').checked;
  const dieStock = parseDieStock(anySize ? '' : element('dies').value);
  const endGap = parseLength(element('endGap').value);
  const maxGap = parseLength(element('maxGap').value);
  const bedLength = parseLength(element('bedLength').value);

  const problems = [];
  const withQuantity = foldList.unreadable.filter(item => /[x×]/i.test(item));
  const otherUnreadable = foldList.unreadable.filter(item => !withQuantity.includes(item));
  if (withQuantity.length) problems.push('Closing Bend Lengths does not take "x" quantities: ' + withQuantity.join(', ') + '. Enter just the length.');
  if (otherUnreadable.length) problems.push('Could not read break length: ' + otherUnreadable.join(', '));
  if (dieStock.unreadable.length) problems.push('Could not read punch entry: ' + dieStock.unreadable.join(', '));
  if (!anySize && !dieStock.stock.length && !dieStock.unreadable.length) problems.push('Enter at least one punch size.');
  if (!isFinite(endGap)) problems.push('Enter the clearance gap minimum.');
  if (!isFinite(maxGap)) problems.push('Enter the clearance gap maximum.');
  if (!isFinite(bedLength)) problems.push('Enter the total ram width.');
  if (!thicknessText) problems.push('Enter the default metal thickness (0 for none).');
  else if (!isFinite(defaultThickness)) problems.push('Could not read the default metal thickness.');

  const breaks = foldList.folds.map(fold => ({
    length: fold.length,
    thickness: fold.thickness ?? defaultThickness,
    group: fold.group,
  }));

  const input = { folds: breaks, stock: dieStock.stock, anySize, singleNest: element('singleNest').checked, endGap, maxGap, bedLength };
  clearTimeout(recalculateTimer);
  saveInputs();
  document.dispatchEvent(new Event('inputsread'));    // jobs.js shows whether they are saved
  const showLayout = solved => {
    layout = bestLayout = solved;
    simplerLayout = null;
    if (element('simplerDialog').open) element('simplerDialog').close();
    showCalculating(false);
    showResults();
    document.dispatchEvent(new Event('layoutshown'));   // print.js may be waiting for it
  };
  if (problems.length) {
    stopSolving();
    showLayout({ ok: false, errors: problems });
    return;
  }
  // The last layout stays on the page until the new one is ready. The simpler
  // layout can take longer to find, so it comes after the best one.
  showCalculating(true);
  solveInBackground(input, showLayout, simpler => {
    simplerLayout = simpler;
    showOffers();
  });
}

// While the layout on the page is older than the inputs, a note says so, and
// it cannot be copied or swapped for the simpler one.
function showCalculating(isCalculating) {
  element('calculating').hidden = !isCalculating;
  element('copySheet').disabled = isCalculating;
  element('simplerOfferButton').disabled = isCalculating;
}

// While typing, drop the solve for the old inputs and wait for a pause.
function recalculateSoon() {
  clearTimeout(recalculateTimer);
  stopSolving();
  showCalculating(true);
  recalculateTimer = setTimeout(calculateLayout, TYPING_PAUSE);
}

function updateUnitButtons() {
  element('showDecimals').setAttribute('aria-pressed', !showFractions);
  element('showFractionsButton').setAttribute('aria-pressed', showFractions);
  // Lengths in the page's own text.
  document.querySelectorAll('[data-inches]').forEach(item => { item.textContent = formatInches(Number(item.dataset.inches), 4); });
}



// ---------------------------------------------------------------------
// The figures, pull list and job writeup
// ---------------------------------------------------------------------

const setupCountOf = shown => shown.folds.filter(fold => fold.parentIndex < 0).length;
const railUsedBy = shown => shown.dies[shown.dies.length - 1].end - shown.dies[0].start;
// Text with every sentence on a line of its own, as HTML.
const sentenceLines = text => text.split(/(?<=[.:]) (?=[A-Z])/).map(line => `<p>${escapeHtml(line)}</p>`).join('');
const countOf = (count, name) => `${count} ${name}${count === 1 ? '' : 's'}`;

// The lines above the drawing: *** that could not be followed, a search that
// ran out of time, and the simpler layout (or, once that is in use, the way back).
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
    notice.innerHTML = sentenceLines(`The breaks above and below *** could not be kept separate: ${why}. This layout plans them all together.`);
  }

  element('timeNotice').hidden = !(layout.ok && layout === bestLayout && layout.timedOut);

  element('simplerOffer').hidden = !simplerLayout;
  if (!simplerLayout) return;
  const describe = shown => `${countOf(setupCountOf(shown), 'setup')}, ${shown.totalDies} punches`;
  const usingSimpler = layout === simplerLayout;
  element('simplerOfferText').innerHTML = sentenceLines(usingSimpler
    ? `Showing the simpler layout. The one with the fewest punches has ${describe(bestLayout)}.`
    : `This layout stacks ${levelsOf(bestLayout)} breaks inside each other. A simpler one has ${describe(simplerLayout)}.`);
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
  const errorNotice = element('errorNotice');

  // With no layout, the reasons take the place of the chart.
  element('chartPanel').classList.toggle('noLayout', !layout.ok);
  errorNotice.hidden = layout.ok;
  element('pullPanel').hidden = !layout.ok;
  element('jobWriteup').hidden = !layout.ok;
  if (!layout.ok) {
    headlineFigures.innerHTML = '';
    errorNotice.innerHTML = '<h3>No arrangement found</h3>' +
      layout.errors.map(message => `<div>${sentenceLines(showLengths(message))}</div>`).join('');
    drawDieRail();
    return;
  }

  // Headline figures: dies, rail used, number of setups.
  const railUsed = railUsedBy(layout);
  const setupCount = setupCountOf(layout);
  // They sit beside the chart's title, and at the top of the printed page.
  headlineFigures.innerHTML =
    `<div><b class="big">${layout.totalDies}</b><span>punches</span></div>` +
    `<div><b class="big">${escapeHtml(formatInches(railUsed))}</b><span>of ram used of ${escapeHtml(formatInches(layout.bedLength))}</span></div>` +
    `<div><b class="big">${setupCount}</b><span>${setupCount > 1 ? 'separate setups' : 'setup, all nested'}</span></div>`;

  // Pull list: how many of each size, and how many are in stock.
  const sizesUsed = Object.keys(layout.countBySize).map(Number).sort((a, b) => b - a);
  element('pullCards').innerHTML = sizesUsed.map(size => {
    const stockEntry = layout.stock.find(entry => Math.abs(entry.size - size) < 1e-9);
    const stockLine = stockEntry && isFinite(stockEntry.quantity) ? `<br><span>of ${stockEntry.quantity} in stock</span>` : '';
    return `<div><b class="big">${layout.countBySize[size]}</b> <span>× ${escapeHtml(formatInches(size))}</span>${stockLine}</div>`;
  }).join('');

  showJobWriteup(describeJob(layout));
  drawDieRail();
}

// The job as the writeup lists it: { setups, breaks }.
//   setups  one for each setup, left to right, each a list of its punches and
//           gaps in order. A gap between two setups is listed in both.
//   breaks  longest first, each with the gaps its two ends sit in
// Punches and gaps are numbered from the left end of the rail. The gaps past
// the first and last punch are open: they have no punch on their far side.
function describeJob(shown) {
  const inner = shown.sequence.filter((item, i) => item.type === 'die'
    || (i > 0 && i < shown.sequence.length - 1 && item.end - item.start >= SMALLEST_GAP));
  const items = [
    { type: 'gap', start: -Infinity, end: inner[0].start },
    ...inner,
    { type: 'gap', start: inner[inner.length - 1].end, end: Infinity },
  ].map(item => ({ ...item, breaks: [] }));
  let dieCount = 0;
  let gapCount = 0;
  items.forEach(item => { item.number = item.type === 'die' ? ++dieCount : ++gapCount; });
  const gapAt = position => items.find(item => item.type === 'gap' && position >= item.start - 1e-6 && position <= item.end + 1e-6);

  const longestFirst = shown.folds.slice().sort((a, b) => b.length - a.length);
  const outermost = shown.folds.filter(fold => fold.parentIndex < 0).sort((a, b) => a.start - b.start);
  const breaks = longestFirst.map(fold => {
    // The thickness is only needed to tell breaks of the same length apart.
    const sameLength = shown.folds.some(other => other !== fold && other.length === fold.length && other.thickness !== fold.thickness);
    const name = breakLabel(fold.length, sameLength ? fold.thickness : 0) + (fold.count > 1 ? ' ×' + fold.count : '');
    const gaps = [gapAt(fold.start), gapAt(fold.end)];
    gaps.forEach(gap => gap.breaks.push(name));
    let outer = fold;
    while (outer.parentIndex >= 0) outer = shown.folds.find(other => other.index === outer.parentIndex);
    const setup = 1 + outermost.indexOf(outer);
    return { name, thickness: fold.thickness, setup, gaps };
  });

  outermost.slice(1).forEach(outer => { gapAt(outer.start).betweenSetups = true; });
  const setups = outermost.map(outer => items.slice(items.indexOf(gapAt(outer.start)), items.indexOf(gapAt(outer.end)) + 1));
  return { setups, breaks };
}

const positionText = position => (isFinite(position) ? formatInches(position) : 'open');
const sizeText = item => (isFinite(item.end - item.start) ? formatInches(item.end - item.start) : 'open');

function showJobWriteup({ setups, breaks }) {
  const rowFor = item => {
    const isDie = item.type === 'die';
    const size = escapeHtml(isDie ? formatInches(item.size) : sizeText(item));
    return `<tr${isDie ? '' : ' class="gap"'}><td>${isDie ? 'Punch' : 'Gap'} ${item.number}${item.betweenSetups ? '<small>between setups</small>' : ''}</td><td>${isDie ? `<span class="chip">${size}</span>` : size}</td>` +
      `<td class="n">${escapeHtml(positionText(item.start))}</td><td class="n">${escapeHtml(positionText(item.end))}</td>` +
      `<td class="breaks">${escapeHtml(item.breaks.join(', '))}</td></tr>`;
  };
  const setupTables = setups.map((items, i) => `<div class="jobSetup"><h2>Setup${setups.length > 1 ? ' ' + (i + 1) : ''}</h2>
    <div class="scroll"><table><thead><tr><th></th><th>Size</th><th class="n">Starts</th><th class="n">Stops</th><th>Breaks supported</th></tr></thead>
    <tbody>${items.map(rowFor).join('')}</tbody></table></div></div>`).join('');

  const gapCell = gap => `<td>Gap ${gap.number}<small>${escapeHtml(positionText(gap.start))} to ${escapeHtml(positionText(gap.end))}</small></td>`;
  const breakRows = breaks.map(({ name, setup, gaps }) =>
    `<tr><td><b>${escapeHtml(name)}</b></td>${setups.length > 1 ? `<td>${setup}</td>` : ''}${gaps.map(gapCell).join('')}</tr>`).join('');

  element('results').innerHTML = `<div class="cols"><div>${setupTables}</div>
  <div><h2>Where each break goes</h2><div class="scroll"><table><thead><tr><th>Break</th>${setups.length > 1 ? '<th>Setup</th>' : ''}<th>Left end</th><th>Right end</th></tr></thead><tbody>${breakRows}</tbody></table></div></div></div>`;
  element('copyStatus').textContent = '';
}

// The job writeup as plain text, for the clipboard.
function jobWriteupText({ setups, breaks }) {
  const lines = [];
  setups.forEach((items, i) => {
    lines.push(setups.length > 1 ? `Setup ${i + 1}` : 'Setup');
    items.forEach(item => lines.push(item.type === 'die'
      ? `Punch ${item.number}: ${formatInches(item.size)}, ${formatInches(item.start)} to ${formatInches(item.end)}`
      : `  Gap ${item.number}: ${sizeText(item)}` + (item.breaks.length ? `, breaks ${item.breaks.join(', ')}` : '')));
    lines.push('');
  });
  lines.push('Where each break goes');
  breaks.forEach(({ name, gaps }) => lines.push(`${name}: gap ${gaps[0].number} and gap ${gaps[1].number}`));
  return lines.join('\n');
}


// ---------------------------------------------------------------------
// Buttons and inputs
// ---------------------------------------------------------------------

['folds', 'dies', 'endGap', 'maxGap', 'bedLength', 'defaultThickness'].forEach(id => element(id).addEventListener('input', recalculateSoon));
['folds', 'dies'].forEach(id => element(id).addEventListener('input', fitTextareas));

element('anySize').addEventListener('change', () => {
  updateAnySizeFields();
  calculateLayout();
});

element('singleNest').addEventListener('change', () => {
  updateSingleNestHelp();
  calculateLayout();
});

// Both of these start a different job, so the name goes too: Save can't then
// put the new inputs over the old job.
element('loadExample').onclick = async () => {
  if (element('jobName').value.trim() && !await mayReplaceInputs()) return;
  try { localStorage.removeItem(STORAGE_KEY); } catch (error) {}
  loadInputs();
  calculateLayout();
};
element('clearInputs').onclick = async () => {
  if (element('jobName').value.trim() && !await mayReplaceInputs()) return;
  element('jobName').value = '';
  openJobSavedAt = null;
  element('folds').value = '';
  fitTextareas();
  calculateLayout();
  element('folds').focus();
};

element('copySheet').onclick = () => {
  navigator.clipboard.writeText(jobWriteupText(describeJob(layout))).then(
    () => { element('copyStatus').textContent = 'Copied.'; },
    () => { element('copyStatus').textContent = 'Copy was blocked by the browser.'; });
};

function setZoom(mode) {
  zoomMode = mode;
  element('zoomSetup').setAttribute('aria-pressed', mode === 'setup');
  element('zoomBed').setAttribute('aria-pressed', mode === 'bed');
  drawDieRail();
}
element('zoomSetup').onclick = () => setZoom('setup');
element('zoomBed').onclick = () => setZoom('bed');

// "Punch layout" button: pressed or not, and the matching legend.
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
