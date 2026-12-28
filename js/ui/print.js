// =====================================================================
// The printed page. "Print / PDF" (or Ctrl+P) fills the print sheet at the end
// of index.html with what is showing on the page, and css/print.css hides
// everything else on paper. Loaded after page.js; uses its page state.
//   always           job name when there is one, figures, the chart in the view on screen (over several
//                    pages when it is very tall), punches to pull,
//                    punches in stock (or a note that any size is allowed), break
//                    lengths and metal thicknesses as typed, other inputs
//   only when open   job writeup, how the plan is built
// =====================================================================

const PRINT_WIDTH = 979;         // px across letter paper, landscape, between 0.4 inch margins
const PRINT_HEIGHT = 730;        // px down the same page, a little less than the 739 there are
const SMALLEST_PRINT_SCALE = 0.82; // the chart may shrink to this: its 13px labels are then 8pt on paper
const LONG_STOCK = 24;            // sizes; more than this go across the page, not in a column

// A copy of what an element shows, without its ids or anything meant only for the screen.
function printCopy(id) {
  const copy = element(id).cloneNode(true);
  copy.querySelectorAll('.screenOnly, [hidden]').forEach(part => part.remove());
  [copy, ...copy.querySelectorAll('[id]')].forEach(part => part.removeAttribute('id'));
  return copy;
}

// A length the way it was typed, always with one inch mark: 34.57", 12 3/4".
const asTyped = text => text.replace(/["”″]|in(ches)?$/gi, '').trim() + '"';
const defaultThicknessText = () => element('defaultThickness').value.trim();

// The breaks in the order they were entered, each with its metal thickness, as
// typed. Neighbours that match share a line. *** starts a new list.
function printBreaks() {
  const defaultThickness = parseLength(defaultThicknessText());
  const lines = [];
  for (const fold of parseFoldList(element('folds').value).folds) {
    const { length, group, lengthText } = fold;
    const thickness = fold.thickness ?? defaultThickness;
    const thicknessText = fold.thicknessText ?? defaultThicknessText();
    const last = lines[lines.length - 1];
    if (last && last.length === length && last.thickness === thickness && last.group === group) last.count++;
    else lines.push({ length, thickness, group, lengthText, thicknessText, count: 1 });
  }
  const itemFor = ({ lengthText, thickness, thicknessText, count }) =>
    `<li><b>${escapeHtml(asTyped(lengthText))}${count > 1 ? ' ×' + count : ''}</b><span>${isFinite(thickness) ? escapeHtml(asTyped(thicknessText)) : ''}</span></li>`;
  const groups = [...new Set(lines.map(line => line.group))];
  return groups.map((group, i) => (groups.length > 1 ? `<h3>Group ${i + 1}</h3>` : '')
    + `<ol>${lines.filter(line => line.group === group).map(itemFor).join('')}</ol>`).join('');
}

// Names the breaks on the printed chart as typed too, so they match the list.
// A break no longer in the box (the layout is older than the inputs) is named
// the way the page does it.
function typedBreakLabels() {
  const typed = new Map();
  const defaultThickness = parseLength(defaultThicknessText());
  for (const fold of parseFoldList(element('folds').value).folds) {
    const thickness = fold.thickness ?? defaultThickness;
    const key = fold.length + '/' + thickness;
    if (!typed.has(key)) typed.set(key, asTyped(fold.lengthText) + (thickness ? ' @ ' + asTyped(fold.thicknessText ?? defaultThicknessText()) : ''));
  }
  return (length, thickness) => typed.get(length + '/' + thickness) ?? breakLabel(length, thickness);
}

// The punches in stock in the order they were entered: size as typed, quantity.
// With "Any punches, any size" checked the list is not used, so it only says that.
function printStock() {
  if (element('anySize').checked) return '<p>Any punches, any size</p>';
  const itemFor = ({ sizeText, quantity }) =>
    `<li><b>${escapeHtml(asTyped(sizeText))}</b><span>${isFinite(quantity) ? '×' + quantity : 'no limit'}</span></li>`;
  return `<ol>${parseDieStock(element('dies').value).stock.map(itemFor).join('')}</ol>`;
}

// The other inputs, as one short line each.
function printInputs() {
  const textOf = id => element(id).value.trim();
  const labelOf = id => document.querySelector(`label[for="${id}"]`).textContent.trim();
  const rows = ['bedLength', 'endGap', 'maxGap', 'defaultThickness'].map(id => [labelOf(id), textOf(id)]);
  const checked = [...document.querySelectorAll('form input[type=checkbox]:checked:not(#anySize)')].map(box => labelOf(box.id));
  if (checked.length) rows.push(['Options', checked.join(',  ')]);
  return rows.map(([name, value]) => `<div><dt>${escapeHtml(name)}</dt><dd>${escapeHtml(value)}</dd></div>`).join('');
}

// Lays the sheet out as it will be on paper and returns what measure() finds.
// Nothing shows on screen: it is all put back before the browser draws again.
function onPaper(measure) {
  const styles = element('printStyles');
  const sheet = element('printSheet');
  const { scrollX, scrollY } = window;
  styles.media = 'all';
  sheet.style.width = PRINT_WIDTH + 'px';
  try {
    return measure();
  } finally {
    sheet.style.width = '';
    styles.media = 'print';
    window.scrollTo(scrollX, scrollY);
  }
}

// Draws the chart across the full width of the paper, in one of these ways,
// the first that works:
//   1. on one page together with the lists (a long stock list in a flatter
//      form if that is what it takes), with the rows below the punches
//      closer together, or the whole chart a little smaller, if that is needed
//   2. on a page of its own, in the same way, but shrinking further if it has to
//   3. split: every page shows the rail, and the rows are shared out
function drawPrintCharts() {
  const charts = element('printCharts');
  const rowTotal = punchesOnly ? layout.dies.length : levelsOf(layout);
  const rowHeights = punchesOnly ? [22, 17] : [30, 26, 23, 20];
  const tightest = rowHeights[rowHeights.length - 1];
  const labelOf = typedBreakLabels();
  const newChart = caption => {
    const chart = document.createElement('section');
    chart.className = 'printChart';
    chart.innerHTML = (caption ? `<p>${escapeHtml(caption)}</p>` : '') + '<svg role="img" aria-label="Punch arrangement drawing"></svg>';
    charts.append(chart);
    return chart.querySelector('svg');
  };
  // Returns the height in px on paper. The browser scales the chart to the paper's width.
  const draw = (svg, options) => {
    drawDieRail(layout, svg, { clientWidth: PRINT_WIDTH, smallestScale: 0, labelOf, ...options });
    const height = svg.getAttribute('height') * PRINT_WIDTH / svg.getAttribute('width');
    svg.removeAttribute('width');
    svg.removeAttribute('height');
    return height;
  };

  charts.replaceChildren();
  const onlyChart = newChart();
  onPaper(() => {
    const top = element('printSheet').getBoundingClientRect().top;
    const bottomOf = id => element(id).getBoundingClientRect().bottom - top;
    const chartHeight = draw(onlyChart, {});
    const roomAlone = PRINT_HEIGHT - (bottomOf('printLegend') - chartHeight);
    const roomWithLists = () => {
      const height = draw(onlyChart, {});   // before measuring: an earlier try may have left it smaller
      return PRINT_HEIGHT - (bottomOf('printDetails') - height);
    };
    const fits = (room, scales) => scales.some(scale => rowHeights.some(rowHeight =>
      draw(onlyChart, { rowHeight, clientWidth: Math.round(PRINT_WIDTH / scale) }) <= room));
    const lists = element('printLists');
    const isLong = element('printStockList').querySelectorAll('li').length > LONG_STOCK;
    for (const form of isLong ? ['stockWide', 'stockLine'] : ['', 'stockWide', 'stockLine']) {
      lists.className = form;
      if (fits(roomWithLists(), [1, 0.91])) return;
    }
    lists.className = isLong ? 'stockWide' : '';
    if (fits(roomAlone, [1, 0.91, SMALLEST_PRINT_SCALE])) return;

    // Split. One row more adds the same height every time, so two sizes tell how many fit.
    charts.replaceChildren();
    const captionHeight = 22;
    const trial = newChart();
    const oneRow = draw(trial, { rowHeight: tightest, rowCount: 1 });
    const perRow = draw(trial, { rowHeight: tightest, rowCount: 2 }) - oneRow;
    const rowsPerPage = Math.max(1, Math.floor((roomAlone - captionHeight - oneRow) / perRow) + 1);
    const pages = Math.ceil(rowTotal / rowsPerPage);
    charts.replaceChildren();
    for (let page = 0; page < pages; page++) {
      const svg = newChart(`Chart ${page + 1} of ${pages}: same rail, ${punchesOnly ? 'distances' : 'bends'} continue on the ${page + 1 < pages ? 'next' : 'previous'} page`);
      draw(svg, { rowHeight: tightest, firstRow: page * rowsPerPage, rowCount: rowsPerPage });
    }
  });
}

function fillPrintSheet() {
  const hasLayout = Boolean(layout && layout.ok);
  const put = (id, ...parts) => element(id).replaceChildren(...parts);

  element('printStale').hidden = element('calculating').hidden;
  element('printJobName').textContent = element('jobName').value.trim();
  put('printFigures', ...printCopy('headlineFigures').childNodes);
  put('printNotices', ...['separationNotice', 'errorNotice'].filter(id => !element(id).hidden).map(printCopy));
  element('printCharts').hidden = !hasLayout;
  element('printLegend').hidden = !hasLayout;
  element('printPull').hidden = !hasLayout;
  if (hasLayout) {
    put('printLegend', ...['fullLegend', 'punchesOnlyLegend'].filter(id => !element(id).hidden).map(printCopy));
    put('printPullCards', ...printCopy('pullCards').childNodes);
  }
  element('printLists').className = '';
  element('printStockList').innerHTML = printStock();
  element('printBreakList').innerHTML = printBreaks();
  element('printInputs').innerHTML = printInputs();

  const showWriteup = hasLayout && element('jobWriteup').open;
  element('printWriteup').hidden = !showWriteup;
  put('printWriteupBody', ...(showWriteup ? printCopy('results').childNodes : []));
  const showRules = element('planRules').open;
  element('printRules').hidden = !showRules;
  put('printRulesBody', ...(showRules ? [printCopy('planRules').querySelector('.rules')] : []));

  if (hasLayout) drawPrintCharts();   // last: it fits the chart to the room the rest leaves
}

window.addEventListener('beforeprint', fillPrintSheet);

// Prints now, or as soon as the layout for the latest inputs is on the page.
// If there turns out to be none, the page shows why and nothing is printed.
let printIsWaiting = false;
function setPrintWaiting(isWaiting) {
  printIsWaiting = isWaiting;
  element('printPage').disabled = isWaiting;
  element('printPage').textContent = isWaiting ? 'Printing when ready…' : 'Print / PDF';
}
function printWhenReady() {
  if (element('calculating').hidden) window.print();
  else setPrintWaiting(true);
}
document.addEventListener('layoutshown', () => {
  if (!printIsWaiting || !element('calculating').hidden) return;
  setPrintWaiting(false);
  if (layout.ok) setTimeout(() => window.print());   // after the page has shown it
});
element('printPage').onclick = printWhenReady;
// Ctrl+P (or Cmd+P) waits too. The browser's own menu can't: that sheet gets a note.
document.addEventListener('keydown', event => {
  if (!(event.ctrlKey || event.metaKey) || event.shiftKey || event.altKey || event.key.toLowerCase() !== 'p') return;
  if (element('calculating').hidden) return;
  event.preventDefault();
  printWhenReady();
});
