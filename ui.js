// =====================================================================
// Page script: reads the inputs, runs the solver (solver.js) and shows
// the results as a drawing, a pull list, a setup sheet and a fold table.
// Data flow:  inputs -> calculateLayout() -> solveLayout() -> showResults()
//                                                        -> drawDieRail()
// =====================================================================
{
const element = id => document.getElementById(id);

// Sample values shown the first time the page opens.
const EXAMPLE_INPUTS = {
  folds: '40, 32 1/2, 24 1/4, 15 3/4, 9 1/2, 4 1/4',
  dies: '12 x 1\n10 x 1\n8 x 2\n6 x 2\n4 x 2\n3 x 2\n2 x 4\n1 1/2 x 2\n1 x 4\n1/2 x 4',
  endGap: '1/4',
  maxGap: '3/8',
  bedLength: '48',
  allowSeparate: true,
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
  element('dies').value = saved.dies;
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
  if (foldList.unreadable.length) problems.push('Could not read fold length: ' + foldList.unreadable.join(', '));
  if (dieStock.unreadable.length) problems.push('Could not read die entry: ' + dieStock.unreadable.join(', '));
  if (!dieStock.stock.length && !dieStock.unreadable.length) problems.push('Enter at least one die size.');
  if (!isFinite(endGap)) problems.push('Enter the end-of-fold gap.');
  if (!isFinite(maxGap)) problems.push('Enter the max gap in a fold.');
  if (!isFinite(bedLength)) problems.push('Enter the press brake length.');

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
// Helpers for the drawing
// ---------------------------------------------------------------------

// How many levels of smaller folds each fold contains. A fold with nothing
// inside it is level 0; its line is drawn lowest, just above the dies.
function nestingLevels() {
  const levels = [];
  const childrenOf = layout.folds.map(() => []);
  const positionOfIndex = {};
  layout.folds.forEach((fold, position) => { positionOfIndex[fold.index] = position; });
  layout.folds.forEach((fold, position) => {
    if (fold.parentIndex >= 0) childrenOf[positionOfIndex[fold.parentIndex]].push(position);
  });
  const levelOf = position => {
    if (levels[position] === undefined) {
      levels[position] = childrenOf[position].length ? 1 + Math.max(...childrenOf[position].map(levelOf)) : 0;
    }
    return levels[position];
  };
  layout.folds.forEach((fold, position) => levelOf(position));
  return levels;
}

// The gap around each fold end, as [left edge, right edge], for the yellow
// highlight. Uses the neighbouring die edges when they are close enough.
function gapsAtFoldEnds() {
  const gaps = [];
  const alreadyDone = new Set();
  for (const fold of layout.folds) {
    for (const endPoint of [fold.start, fold.end]) {
      const key = endPoint.toFixed(4);
      if (alreadyDone.has(key)) continue; // several folds can share one end
      alreadyDone.add(key);

      let nearestDieEndOnLeft = -1e9;
      let nearestDieStartOnRight = 1e9;
      for (const die of layout.dies) {
        if (die.end <= endPoint + 1e-9) nearestDieEndOnLeft = Math.max(nearestDieEndOnLeft, die.end);
        if (die.start >= endPoint - 1e-9) nearestDieStartOnRight = Math.min(nearestDieStartOnRight, die.start);
      }
      const left = nearestDieEndOnLeft > -1e9 && endPoint - nearestDieEndOnLeft <= layout.maxGap + 1e-9
        ? nearestDieEndOnLeft : endPoint - layout.endGap / 2;
      const right = nearestDieStartOnRight < 1e9 && nearestDieStartOnRight - endPoint <= layout.maxGap + 1e-9
        ? nearestDieStartOnRight : endPoint + layout.endGap / 2;
      gaps.push([left, right]);
    }
  }
  return gaps;
}


// ---------------------------------------------------------------------
// The drawing: a front view of the die rail, built as SVG
// ---------------------------------------------------------------------

function drawDieRail() {
  const svg = element('drawing');
  const availableWidth = Math.max(280, element('drawingScroller').clientWidth);

  if (!layout || !layout.ok) {
    svg.setAttribute('width', availableWidth);
    svg.setAttribute('height', 120);
    svg.innerHTML = `<text x="12" y="64" fill="currentColor">No arrangement to draw yet.</text>`;
    return;
  }

  // Which stretch of the bed to show, in inches.
  const leftmostFoldEnd = Math.min(...layout.folds.map(fold => fold.start));
  const rightmostFoldEnd = Math.max(...layout.folds.map(fold => fold.end));
  let viewStart, viewEnd;
  if (zoomMode === 'setup') {
    const padding = Math.max(0.75, (rightmostFoldEnd - leftmostFoldEnd) * 0.03);
    viewStart = leftmostFoldEnd - padding;
    viewEnd = rightmostFoldEnd + padding;
  } else {
    viewStart = 0;
    viewEnd = layout.bedLength;
  }

  // Inches to pixels. In "Setup" view, never smaller than 9 px per inch
  // (the drawing scrolls sideways instead).
  const MARGIN = 14;
  let pixelsPerInch = (availableWidth - 2 * MARGIN) / (viewEnd - viewStart);
  if (zoomMode === 'setup') pixelsPerInch = Math.max(pixelsPerInch, 9);
  const width = Math.round((viewEnd - viewStart) * pixelsPerInch + 2 * MARGIN);
  const toX = inches => MARGIN + (inches - viewStart) * pixelsPerInch;

  // Vertical layout: fold lines on top (one row per nesting level), then
  // the dies, the rail and the ruler.
  const levels = nestingLevels();
  const levelCount = Math.max(...levels) + 1;
  const ROW_HEIGHT = 30;
  const TOP = 8;
  const DIE_TOP = TOP + levelCount * ROW_HEIGHT + 14;
  const DIE_HEIGHT = 56;
  const RAIL_TOP = DIE_TOP + DIE_HEIGHT;
  const height = RAIL_TOP + 14 + 38;

  let svgContent = '';

  // The rail the dies sit on (only where the bed actually is).
  const railStart = toX(Math.max(0, viewStart));
  const railEnd = toX(Math.min(layout.bedLength, viewEnd));
  svgContent += `<rect x="${railStart}" y="${RAIL_TOP}" width="${railEnd - railStart}" height="12" fill="var(--rail)"/>`;

  // Yellow bands for the gaps where folds end.
  for (const [left, right] of gapsAtFoldEnds()) {
    svgContent += `<rect x="${toX(left)}" y="${DIE_TOP - 6}" width="${Math.max(2, (right - left) * pixelsPerInch)}" height="${DIE_HEIGHT + 6}" fill="var(--gap)" opacity=".85"/>`;
  }

  // Each die: a steel block with a light top edge and a dark bottom edge.
  for (const die of layout.dies) {
    const x = toX(die.start);
    const dieWidth = die.size * pixelsPerInch;
    svgContent += `<rect x="${x}" y="${DIE_TOP}" width="${dieWidth}" height="${DIE_HEIGHT}" fill="var(--steel)"/>`;
    svgContent += `<rect x="${x}" y="${DIE_TOP}" width="${dieWidth}" height="5" fill="var(--steel2)"/>`;
    svgContent += `<rect x="${x}" y="${DIE_TOP + DIE_HEIGHT - 6}" width="${dieWidth}" height="6" fill="var(--steeld)"/>`;

    // Size label: across the die if it fits, else turned on its side, else none.
    const label = formatInches(die.size);
    const labelWidth = label.length * 7.2 + 6;
    if (dieWidth >= labelWidth) {
      svgContent += `<text x="${x + dieWidth / 2}" y="${DIE_TOP + DIE_HEIGHT / 2 + 5}" text-anchor="middle" style="fill:#16191c">${escapeHtml(label)}</text>`;
    } else if (dieWidth >= 15 && labelWidth < DIE_HEIGHT) {
      svgContent += `<text transform="translate(${x + dieWidth / 2 + 5},${DIE_TOP + DIE_HEIGHT / 2}) rotate(-90)" text-anchor="middle" style="fill:#16191c">${escapeHtml(label)}</text>`;
    }
  }

  // Each fold: a dimension line with end ticks. fold.start and fold.end are
  // the centres of its end gaps, so the fold itself (its typed length) runs
  // from half an end gap inside each of them. The solid line and ticks show
  // the fold length; a thin line carries on to each gap centre, where a
  // dashed line drops down into the gap.
  layout.folds.forEach((fold, position) => {
    const y = TOP + (levelCount - 1 - levels[position]) * ROW_HEIGHT + 16;
    const leftCentre = toX(fold.start);
    const rightCentre = toX(fold.end);
    const left = toX(fold.start + layout.endGap / 2);
    const right = toX(fold.end - layout.endGap / 2);
    for (const x of [leftCentre, rightCentre]) {
      svgContent += `<line x1="${x}" x2="${x}" y1="${y}" y2="${DIE_TOP - 6}" stroke="var(--fold)" stroke-dasharray="3 3"/>`;
    }
    svgContent += `<line x1="${leftCentre}" x2="${rightCentre}" y1="${y}" y2="${y}" stroke="var(--fold)" stroke-width="1" opacity=".7"/>`;
    for (const x of [left, right]) {
      svgContent += `<line x1="${x}" x2="${x}" y1="${y - 7}" y2="${y + 7}" stroke="var(--fold)" stroke-width="2.5"/>`;
    }
    svgContent += `<line x1="${left}" x2="${right}" y1="${y}" y2="${y}" stroke="var(--fold)" stroke-width="2.5"/>`;

    // Label in the middle of the line, or just past its right end if the line is too short.
    const label = formatInches(fold.length) + (fold.count > 1 ? ' ×' + fold.count : '');
    const labelWidth = label.length * 7.2;
    const labelX = right - left > labelWidth + 16 ? (left + right) / 2 : right + 6 + labelWidth / 2;
    svgContent += `<text class="lbl" x="${labelX}" y="${y - 5}" text-anchor="middle">${escapeHtml(label)}</text>`;
  });

  // Ruler: tick spacing chosen so labels are at least 56 px apart.
  const TICK_STEPS = [0.25, 0.5, 1, 2, 3, 6, 12, 24, 48];
  const tickStep = TICK_STEPS.find(step => step * pixelsPerInch >= 56) || 48;
  const rulerTop = RAIL_TOP + 14;
  const firstTick = Math.ceil(Math.max(0, viewStart) / tickStep) * tickStep;
  for (let inches = firstTick; inches <= Math.min(layout.bedLength, viewEnd) + 1e-9; inches += tickStep) {
    const x = toX(inches);
    svgContent += `<line x1="${x}" x2="${x}" y1="${rulerTop}" y2="${rulerTop + 7}" stroke="var(--mute)"/>`;
    svgContent += `<text x="${x}" y="${rulerTop + 24}" text-anchor="middle" style="fill:var(--mute);font-weight:500">${escapeHtml(formatInches(Number(inches.toFixed(4))))}</text>`;
  }

  svg.setAttribute('width', width);
  svg.setAttribute('height', height);
  svg.setAttribute('viewBox', `0 0 ${width} ${height}`);
  svg.innerHTML = svgContent;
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
    `<div><b class="big">${layout.totalDies}</b><span>dies</span></div>` +
    `<div><b class="big">${escapeHtml(formatInches(railUsed))}</b><span>die rail used of ${escapeHtml(formatInches(layout.bedLength))}</span></div>` +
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
      const foldText = endingHere.length ? ' · ' + escapeHtml(endingHere.map(formatInches).join(', ')) + ' fold end' : '';
      sheetRows += `<tr class="gap"><td></td><td colspan="3">${gapText}${foldText}</td></tr>`;
    }
  });

  // Fold table, longest first.
  const foldsLongestFirst = layout.folds.slice().sort((a, b) => b.length - a.length);
  const foldRows = foldsLongestFirst.map(fold =>
    `<tr><td><b>${escapeHtml(formatInches(fold.length))}</b></td><td class="n">${fold.count}</td>` +
    `<td class="n">${escapeHtml(formatInches(fold.span))}</td>` +
    `<td class="n">${escapeHtml(formatInches(fold.start))}</td><td class="n">${escapeHtml(formatInches(fold.end))}</td>` +
    `<td>${fold.parentLength ? escapeHtml(formatInches(fold.parentLength)) : 'bed'}</td></tr>`).join('');

  results.innerHTML = `<section class="panel"><h2>Dies to pull from the rack</h2><div class="pull">${pullCards}</div>
  <div class="cols"><div><div class="drawhead"><h2 style="margin:0">Setup sheet, left to right</h2><button type="button" id="copySheet">Copy sheet</button></div>
  <div class="scroll"><table><thead><tr><th class="n">#</th><th>Die</th><th class="n">From</th><th class="n">To</th></tr></thead><tbody>${sheetRows}</tbody></table></div><p class="note" id="copyStatus"></p></div>
  <div><h2>Where each fold goes</h2><div class="scroll"><table><thead><tr><th>Fold</th><th class="n">Qty</th><th class="n">On bed</th><th class="n">Left gap center</th><th class="n">Right gap center</th><th>Inside</th></tr></thead><tbody>${foldRows}</tbody></table></div>
  <p class="note">Folds are measured between the centers of their end gaps, so each fold takes up its length plus one end-of-fold gap (${escapeHtml(formatInches(layout.endGap))}) on the bed: half a gap, the fold, half a gap. Left and right positions are the gap centers. Ends of nested folds fall in gaps inside the larger fold.</p></div></div></section>`;

  // "Copy sheet" puts a plain-text version on the clipboard.
  element('copySheet').onclick = () => {
    const lines = ['Die setup (' + layout.totalDies + ' dies), positions from left end of bed'];
    let number = 0;
    layout.sequence.forEach(item => lines.push(item.type === 'die'
      ? `${++number}. ${formatInches(item.size)} die  ${formatInches(item.start)} to ${formatInches(item.end)}`
      : `   gap ${formatInches(item.end - item.start)}`));
    lines.push('', 'Folds (end gap center to end gap center):');
    foldsLongestFirst.forEach(fold => lines.push(`${formatInches(fold.length)}${fold.count > 1 ? ' x' + fold.count : ''}: ${formatInches(fold.start)} to ${formatInches(fold.end)} (${formatInches(fold.span)} on bed)`));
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
}
