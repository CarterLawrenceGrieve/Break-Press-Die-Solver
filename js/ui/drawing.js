// =====================================================================
// Page script part 1 of 2: the drawing, a front view of the die rail.
// Uses the page state (layout, zoomMode, punchesOnly) and helpers (element,
// escapeHtml, breakLabel) from page.js, which index.html loads right after this file.
// =====================================================================

let drawn = null;                   // the layout being drawn, set by drawDieRail()

const DIE_HEIGHT = 56;              // px
const RAIL_HEIGHT = 12;             // px
const MARGIN = 14;                  // px, left and right of the drawing
const SMALLEST_GAP = 0.0005;        // inches; punches closer than this are touching
const LABEL_CHARACTER_WIDTH = 7.2;  // px, roughly, for the 13px label font
const SIDEWAYS_LABEL_WIDTH = 17;    // px across the rail taken by a turned label

// ---------------------------------------------------------------------
// Helpers for the drawing
// ---------------------------------------------------------------------

// How many levels of smaller folds each fold contains. A fold with nothing
// inside it is level 0; its line is drawn lowest, just above the dies.
function nestingLevels() {
  const levels = [];
  const childrenOf = drawn.folds.map(() => []);
  const positionOfIndex = {};
  drawn.folds.forEach((fold, position) => { positionOfIndex[fold.index] = position; });
  drawn.folds.forEach((fold, position) => {
    if (fold.parentIndex >= 0) childrenOf[positionOfIndex[fold.parentIndex]].push(position);
  });
  const levelOf = position => {
    if (levels[position] === undefined) {
      levels[position] = childrenOf[position].length ? 1 + Math.max(...childrenOf[position].map(levelOf)) : 0;
    }
    return levels[position];
  };
  drawn.folds.forEach((fold, position) => levelOf(position));
  return levels;
}

// The gap around each fold end, as [left edge, right edge], for the yellow
// highlight. Uses the neighbouring die edges when they are close enough. Fold
// ends past the first or last die of all are left out: nothing has to be set
// up there, so those gaps are not highlighted.
function gapsAtFoldEnds() {
  const gaps = [];
  const alreadyDone = new Set();
  for (const fold of drawn.folds) {
    for (const endPoint of [fold.start, fold.end]) {
      const key = endPoint.toFixed(4);
      if (alreadyDone.has(key)) continue; // several folds can share one end
      alreadyDone.add(key);

      let nearestDieEndOnLeft = -1e9;
      let nearestDieStartOnRight = 1e9;
      for (const die of drawn.dies) {
        if (die.end <= endPoint + 1e-9) nearestDieEndOnLeft = Math.max(nearestDieEndOnLeft, die.end);
        if (die.start >= endPoint - 1e-9) nearestDieStartOnRight = Math.min(nearestDieStartOnRight, die.start);
      }
      if (nearestDieEndOnLeft === -1e9 || nearestDieStartOnRight === 1e9) continue;
      const left = endPoint - nearestDieEndOnLeft <= drawn.maxGap + 1e-9
        ? nearestDieEndOnLeft : endPoint - drawn.endGap / 2;
      const right = nearestDieStartOnRight - endPoint <= drawn.maxGap + 1e-9
        ? nearestDieStartOnRight : endPoint + drawn.endGap / 2;
      gaps.push([left, right]);
    }
  }
  return gaps;
}

// The size labels that go below the rail: every gap, and each punch too
// narrow to hold its own label. Left to right, with the x of the thing each
// one points at.
function labelsBelowRail(toX, pixelsPerInch) {
  const labels = [];
  for (const item of drawn.sequence) {
    const size = item.end - item.start;
    if (size < SMALLEST_GAP) continue;
    const isDie = item.type === 'die';
    if (isDie && labelInsideDie(size * pixelsPerInch, formatInches(item.size)) !== 'none') continue;
    labels.push({ isDie, text: isDie ? formatInches(item.size) : gapSizeText(size), target: toX((item.start + item.end) / 2) });
  }
  return labels;
}

// A gap's size as text. In fractions, a sliver of a gap would round to 0".
function gapSizeText(size) {
  return showFractions && size < 1 / 128 ? '<1/64"' : formatInches(size);
}

// How a size label fits on a punch: 'across', 'sideways' (turned, in smaller
// type on a narrow punch) or 'none'.
function labelInsideDie(dieWidth, label) {
  const labelWidth = label.length * LABEL_CHARACTER_WIDTH + 6;
  if (dieWidth >= labelWidth) return 'across';
  if (dieWidth >= 8 && labelWidth * sidewaysFontSize(dieWidth) / 13 < DIE_HEIGHT) return 'sideways';
  return 'none';
}

// Type size for a label turned sideways on a punch: 13px, down to 9px.
function sidewaysFontSize(dieWidth) {
  return Math.min(13, dieWidth + 1);
}

// Gives each label a centre x as close to its target as it can be without
// overlapping its neighbours or leaving left..right. Labels that would collide
// are packed side by side as a cluster, centred on their targets. The order
// never changes, so the lines to them never cross.
function spreadLabels(labels, widths, left, right) {
  const clusters = [];
  const place = cluster => {
    const ideal = cluster.idealStartSum / cluster.members.length;
    cluster.start = Math.max(left, Math.min(ideal, right - cluster.width));
  };
  labels.forEach((label, i) => {
    let cluster = { members: [i], width: widths[i], idealStartSum: label.target - widths[i] / 2 };
    place(cluster);
    while (clusters.length && clusters[clusters.length - 1].start + clusters[clusters.length - 1].width > cluster.start) {
      const previous = clusters.pop();
      cluster = {
        members: previous.members.concat(cluster.members),
        width: previous.width + cluster.width,
        idealStartSum: previous.idealStartSum + cluster.idealStartSum - cluster.members.length * previous.width,
      };
      place(cluster);
    }
    clusters.push(cluster);
  });
  const centres = [];
  for (const cluster of clusters) {
    let x = cluster.start;
    for (const i of cluster.members) {
      centres[i] = x + widths[i] / 2;
      x += widths[i];
    }
  }
  return centres;
}


// Which stretch of the bed to show, in inches. 0 is the left end of the first
// die, and metal can hang past it, so the drawing can start below 0.
function stretchToShow() {
  const leftmostFoldEnd = Math.min(...drawn.folds.map(fold => fold.start));
  const rightmostFoldEnd = Math.max(...drawn.folds.map(fold => fold.end));
  if (zoomMode === 'setup') {
    const padding = Math.max(0.75, (rightmostFoldEnd - leftmostFoldEnd) * 0.03);
    return { viewStart: leftmostFoldEnd - padding, viewEnd: rightmostFoldEnd + padding };
  }
  return {
    viewStart: Math.min(0, -drawn.overhangLeft),
    viewEnd: Math.max(drawn.bedLength, drawn.dies[drawn.dies.length - 1].end + drawn.overhangRight),
  };
}

// Lays out one row of labels: where each goes, and whether they are turned.
// Labels read across when that keeps each one near the thing it points at;
// otherwise they are all turned sideways, which packs much closer.
function arrangeLabels(labels, width) {
  const FARTHEST_ACROSS = 30;
  const acrossWidths = labels.map(label => label.text.length * LABEL_CHARACTER_WIDTH + 10);
  let centres = spreadLabels(labels, acrossWidths, 2, width - 2);
  const sideways = acrossWidths.reduce((sum, labelWidth) => sum + labelWidth, 0) > width - 4
    || labels.some((label, i) => Math.abs(centres[i] - label.target) > FARTHEST_ACROSS);
  if (sideways) centres = spreadLabels(labels, labels.map(() => SIDEWAYS_LABEL_WIDTH), 2, width - 2);
  // Room for the lines to the labels: more when a label is far to one side,
  // so its line is not too flat to follow.
  const farthestAside = Math.max(0, ...labels.map((label, i) => Math.abs(centres[i] - label.target)));
  return {
    labels, acrossWidths, centres, sideways,
    height: sideways ? Math.max(...acrossWidths) : 18,
    lineHeight: 22 + Math.min(40, farthestAside / 3),
  };
}

// Draws a row of labels, each with a line to its punch or gap. The line starts
// at lineStart, bends just past bendAfter, and ends at top, the top of the row.
// Punch sizes are on a steel chip; gap sizes are plain text.
function drawLabelRow(row, lineStart, bendAfter, top) {
  let svgContent = '';
  row.labels.forEach((label, i) => {
    const centre = row.centres[i];
    svgContent += `<polyline points="${label.target},${lineStart} ${label.target},${bendAfter + 4} ${centre},${top - 4} ${centre},${top}" fill="none" stroke="var(--steel)"/>`;
    const chipWidth = row.sideways ? SIDEWAYS_LABEL_WIDTH - 2 : row.acrossWidths[i] - 3;
    const chipHeight = row.sideways ? row.acrossWidths[i] - 2 : row.height;
    if (label.isDie) {
      svgContent += `<rect x="${centre - chipWidth / 2}" y="${top}" width="${chipWidth}" height="${chipHeight}" rx="2" fill="var(--steel2)"/>`;
    }
    const position = row.sideways
      ? `transform="translate(${centre + 4.5},${top + chipHeight / 2}) rotate(-90)"`
      : `x="${centre}" y="${top + 13.5}"`;
    svgContent += `<text ${position} text-anchor="middle" style="fill:${label.isDie ? '#16191c' : 'var(--mute)'}">${escapeHtml(label.text)}</text>`;
  });
  return svgContent;
}

// The rail the dies sit on (only where the bed actually is: from the first die
// to the length of the ram).
function drawRail(toX, viewStart, viewEnd, railTop) {
  const railStart = toX(Math.max(0, viewStart));
  const railEnd = toX(Math.min(drawn.bedLength, viewEnd));
  return `<rect x="${railStart}" y="${railTop}" width="${railEnd - railStart}" height="${RAIL_HEIGHT}" fill="var(--rail)"/>`;
}

// Each die: a steel block with a light top edge and a dark bottom edge.
function drawDies(toX, pixelsPerInch, dieTop) {
  let svgContent = '';
  for (const die of drawn.dies) {
    const x = toX(die.start);
    const dieWidth = die.size * pixelsPerInch;
    svgContent += `<rect x="${x}" y="${dieTop}" width="${dieWidth}" height="${DIE_HEIGHT}" fill="var(--steel)"/>`;
    svgContent += `<rect x="${x}" y="${dieTop}" width="${dieWidth}" height="5" fill="var(--steel2)"/>`;
    svgContent += `<rect x="${x}" y="${dieTop + DIE_HEIGHT - 6}" width="${dieWidth}" height="6" fill="var(--steeld)"/>`;

    // Size label: across the die if it fits, else turned on its side (in
    // smaller type if need be), else outside the die, in a label row.
    const label = formatInches(die.size);
    const fit = labelInsideDie(dieWidth, label);
    if (fit === 'across') {
      svgContent += `<text x="${x + dieWidth / 2}" y="${dieTop + DIE_HEIGHT / 2 + 5}" text-anchor="middle" style="fill:#16191c">${escapeHtml(label)}</text>`;
    } else if (fit === 'sideways') {
      const fontSize = sidewaysFontSize(dieWidth);
      svgContent += `<text transform="translate(${x + dieWidth / 2 + fontSize * 0.36},${dieTop + DIE_HEIGHT / 2}) rotate(-90)" text-anchor="middle" style="fill:#16191c;font-size:${fontSize}px">${escapeHtml(label)}</text>`;
    }
  }
  return svgContent;
}


// ---------------------------------------------------------------------
// The "Punches only" drawing: just the punches and their sizes, with a thin
// line for each one, from 0 (the left end of the first punch) to its right
// end, labelled with that distance. The shortest line is lowest.
// ---------------------------------------------------------------------

function drawPunchesOnly(svg, viewStart, viewEnd, pixelsPerInch) {
  const endLabels = drawn.dies.map(die => formatInches(die.end));
  const labelWidths = endLabels.map(label => label.length * LABEL_CHARACTER_WIDTH + 10);

  // A distance is written over the right end of its line. One too wide for its
  // line goes to the left of 0: make room for it there by drawing everything a
  // little narrower.
  const drawnWidth = (viewEnd - viewStart) * pixelsPerInch;
  const outsideWidths = labelWidths.filter((labelWidth, i) => labelWidth > drawn.dies[i].end * pixelsPerInch * 0.7);
  const extraMargin = Math.max(0, Math.max(0, ...outsideWidths) - MARGIN + viewStart * pixelsPerInch);
  pixelsPerInch = Math.max(pixelsPerInch * (drawnWidth - extraMargin) / drawnWidth, zoomMode === 'setup' ? 9 : 0);

  const toX = inches => MARGIN + extraMargin + (inches - viewStart) * pixelsPerInch;
  // Sizes of the punches too narrow to hold their own go below the rail.
  const sizeLabels = () => drawn.dies
    .filter(die => labelInsideDie(die.size * pixelsPerInch, formatInches(die.size)) === 'none')
    .map(die => ({ isDie: true, text: formatInches(die.size), target: toX((die.start + die.end) / 2) }));
  // Draw wider (it scrolls sideways) until they fit.
  while (sizeLabels().length * SIDEWAYS_LABEL_WIDTH > (viewEnd - viewStart) * pixelsPerInch) pixelsPerInch *= 1.1;
  const width = Math.round(toX(viewEnd) + MARGIN);
  const sizes = arrangeLabels(sizeLabels(), width);

  const rowHeight = drawn.dies.length > 15 ? 17 : 22;
  const dieTop = 8 + drawn.dies.length * rowHeight + 12;
  const railTop = dieTop + DIE_HEIGHT;
  const sizesTop = railTop + RAIL_HEIGHT + sizes.lineHeight;
  const height = sizes.labels.length ? sizesTop + sizes.height + 8 : railTop + RAIL_HEIGHT + 8;

  const zero = toX(0);
  const line = (x1, y1, x2, y2, lineWidth) =>
    `<line x1="${x1}" y1="${y1}" x2="${x2}" y2="${y2}" stroke="var(--steel2)" stroke-width="${lineWidth}"/>`;
  let svgContent = drawRail(toX, viewStart, viewEnd, railTop) + drawDies(toX, pixelsPerInch, dieTop);
  // One line down at 0 for all of them, from the top row to the first punch.
  svgContent += line(zero, 8 + rowHeight, zero, dieTop, 1);
  drawn.dies.forEach((die, i) => {
    const end = toX(die.end);
    const y = 8 + (drawn.dies.length - i) * rowHeight;
    svgContent += line(zero, y, end, y, 1.5) + line(end, y, end, dieTop, 1);
    svgContent += line(zero, y - 4, zero, y + 4, 1.5) + line(end, y - 4, end, y + 4, 1.5);
    const fits = end - zero >= labelWidths[i];
    svgContent += `<text class="lbl" x="${fits ? end - 5 : zero - 6}" y="${fits ? y - 4 : y + 4.5}" text-anchor="end">${escapeHtml(endLabels[i])}</text>`;
  });

  svg.setAttribute('width', width);
  svg.setAttribute('height', height);
  svg.setAttribute('viewBox', `0 0 ${width} ${height}`);
  svg.innerHTML = svgContent
    + drawLabelRow(sizes, railTop, railTop + RAIL_HEIGHT, sizesTop)
    + punchHoverAreas(toX, dieTop, railTop, die => `Right end at ${formatInches(die.end)}`);
}


// ---------------------------------------------------------------------
// The drawing: a front view of the die rail, built as SVG
// ---------------------------------------------------------------------

// Draws the current layout on the page, or another layout in another place
// (the simpler layout in its pop-up).
function drawDieRail(shown = layout, svg = element('drawing'), scroller = element('drawingScroller')) {
  drawn = shown;
  hideSizePopup(); // it may point at something that is about to move
  const availableWidth = Math.max(280, scroller.clientWidth);

  if (!drawn || !drawn.ok) {
    svg.setAttribute('width', availableWidth);
    svg.setAttribute('height', 120);
    svg.innerHTML = `<text x="12" y="64" fill="currentColor">No arrangement to draw yet.</text>`;
    return;
  }

  const { viewStart, viewEnd } = stretchToShow();

  // Inches to pixels. In "Setup" view, never smaller than 9 px per inch
  // (the drawing scrolls sideways instead).
  let pixelsPerInch = (availableWidth - 2 * MARGIN) / (viewEnd - viewStart);
  if (zoomMode === 'setup') pixelsPerInch = Math.max(pixelsPerInch, 9);
  const toX = inches => MARGIN + (inches - viewStart) * pixelsPerInch;

  if (punchesOnly) return drawPunchesOnly(svg, viewStart, viewEnd, pixelsPerInch);

  // If the labels below the rail can't all fit even when turned sideways,
  // draw everything wider (it scrolls sideways) until they do.
  let labels = labelsBelowRail(toX, pixelsPerInch);
  while (labels.length * SIDEWAYS_LABEL_WIDTH > (viewEnd - viewStart) * pixelsPerInch) {
    pixelsPerInch *= 1.1;
    labels = labelsBelowRail(toX, pixelsPerInch);
  }
  const width = Math.round((viewEnd - viewStart) * pixelsPerInch + 2 * MARGIN);

  const labelRow = arrangeLabels(labels, width);

  // Vertical layout: fold lines on top (one row per nesting level), then
  // the dies, the rail, the labels below it and the ruler.
  const levels = nestingLevels();
  const levelCount = Math.max(...levels) + 1;
  const ROW_HEIGHT = 30;
  const TOP = 8;
  const DIE_TOP = TOP + levelCount * ROW_HEIGHT + 14;
  const RAIL_TOP = DIE_TOP + DIE_HEIGHT;
  const LABEL_TOP = RAIL_TOP + RAIL_HEIGHT + labelRow.lineHeight;
  const rulerTop = labels.length ? LABEL_TOP + labelRow.height + 10 : RAIL_TOP + RAIL_HEIGHT + 2;
  const height = rulerTop + 38;

  let svgContent = drawRail(toX, viewStart, viewEnd, RAIL_TOP);

  // Yellow bands for the gaps where folds end.
  for (const [left, right] of gapsAtFoldEnds()) {
    svgContent += `<rect x="${toX(left)}" y="${DIE_TOP - 6}" width="${Math.max(2, (right - left) * pixelsPerInch)}" height="${DIE_HEIGHT + 6}" fill="var(--gap)" opacity=".85"/>`;
  }

  svgContent += drawDies(toX, pixelsPerInch, DIE_TOP);
  svgContent += drawLabelRow(labelRow, RAIL_TOP, RAIL_TOP + RAIL_HEIGHT, LABEL_TOP);

  // Each fold: a dimension line with end ticks across its outside length.
  // fold.start and fold.end are the centrelines of the metal at its ends,
  // half the thickness in from the outside, and each sits in its gap, in the
  // centre where possible. With a thickness, the metal itself is drawn in brown around the
  // line: a band along the length and a leg down at each end into its gap,
  // each the metal's thickness wide (at least 5px, so it can be seen). The
  // dashed line down each leg is the metal's centreline.
  const METAL_BOTTOM = DIE_TOP + 22;
  const SMALLEST_METAL = 5;
  const foldLabelRows = [];   // one for each nesting level
  drawn.folds.forEach((fold, position) => {
    const y = TOP + (levelCount - 1 - levels[position]) * ROW_HEIGHT + 16;
    const thickness = fold.thickness || 0;
    const ends = [toX(fold.start), toX(fold.end)];
    // The outside ends, where the ticks go: the outer edges of the metal as
    // drawn (half the drawn thickness out from each centreline), so the ticks
    // line up with the brown even when it is drawn wider than true scale.
    const half = thickness > 0 ? Math.max(SMALLEST_METAL, thickness * pixelsPerInch) / 2 : 0;
    const left = ends[0] - half;
    const right = ends[1] + half;
    if (thickness > 0) {
      // One outline: down the left leg, along the band, down the right leg.
      const [leftCentre, rightCentre] = ends;
      const outline = [
        [leftCentre - half, METAL_BOTTOM], [leftCentre - half, y - half], [rightCentre + half, y - half], [rightCentre + half, METAL_BOTTOM],
        [rightCentre - half, METAL_BOTTOM], [rightCentre - half, y + half], [leftCentre + half, y + half], [leftCentre + half, METAL_BOTTOM],
      ].map(([x, yy]) => x.toFixed(1) + ',' + yy.toFixed(1)).join(' ');
      svgContent += `<polygon points="${outline}" fill="var(--metal)"/>`;
    }
    for (const centre of ends) {
      svgContent += `<line x1="${centre}" x2="${centre}" y1="${y}" y2="${METAL_BOTTOM}" stroke="var(--fold)" stroke-width="1" stroke-dasharray="3 3"/>`;
    }
    // Ticks are 2px wide; with metal, move each 1px inward so its outer
    // edge is flush with the outer edge of the brown.
    const tickInset = thickness > 0 ? 1 : 0;
    for (const x of [left + tickInset, right - tickInset]) {
      svgContent += `<line x1="${x}" x2="${x}" y1="${y - 7}" y2="${y + 7}" stroke="var(--fold)" stroke-width="2"/>`;
    }
    svgContent += `<line x1="${left}" x2="${right}" y1="${y}" y2="${y}" stroke="var(--fold)" stroke-width="${thickness > 0 ? 1 : 2.5}"/>`;

    const label = breakLabel(fold.length, thickness) + (fold.count > 1 ? ' ×' + fold.count : '');
    const row = foldLabelRows[levels[position]] = foldLabelRows[levels[position]] || { y: y - 5, labels: [] };
    // Over the middle of the line. A label wider than its fold is moved to stay
    // inside the setup, clear of the metal at the setup's ends. With no room for
    // that, it goes over the middle of the setup.
    let outer = fold;
    while (outer.parentIndex >= 0) outer = drawn.folds.find(other => other.index === outer.parentIndex);
    const labelRoom = (label.length * LABEL_CHARACTER_WIDTH) / 2 + SMALLEST_METAL + 2;
    const [leftmost, rightmost] = [toX(outer.start) + labelRoom, toX(outer.end) - labelRoom];
    const middle = (left + right) / 2;
    row.labels.push({ text: label, target: leftmost <= rightmost ? Math.min(rightmost, Math.max(leftmost, middle)) : (leftmost + rightmost) / 2 });
  });

  // Fold labels go over the middle of their lines, moved aside where two in
  // the same row would overlap.
  for (const { y, labels: rowLabels } of foldLabelRows) {
    rowLabels.sort((a, b) => a.target - b.target);
    const centres = spreadLabels(rowLabels, rowLabels.map(label => label.text.length * LABEL_CHARACTER_WIDTH + 8), 2, width - 2);
    rowLabels.forEach((label, i) => {
      svgContent += `<text class="lbl" x="${centres[i]}" y="${y}" text-anchor="middle">${escapeHtml(label.text)}</text>`;
    });
  }

  // Ruler: tick spacing chosen so labels are at least 56 px apart.
  const TICK_STEPS = [0.25, 0.5, 1, 2, 3, 6, 12, 24, 48];
  const tickStep = TICK_STEPS.find(step => step * pixelsPerInch >= 56) || 48;
  const firstTick = Math.ceil(Math.max(0, viewStart) / tickStep) * tickStep;
  for (let inches = firstTick; inches <= Math.min(drawn.bedLength, viewEnd) + 1e-9; inches += tickStep) {
    const x = toX(inches);
    svgContent += `<line x1="${x}" x2="${x}" y1="${rulerTop}" y2="${rulerTop + 7}" stroke="var(--mute)"/>`;
    svgContent += `<text x="${x}" y="${rulerTop + 24}" text-anchor="middle" style="fill:var(--mute);font-weight:500">${escapeHtml(formatInches(Number(inches.toFixed(4))))}</text>`;
  }

  svgContent += hoverAreas(toX, DIE_TOP - 6, RAIL_TOP + RAIL_HEIGHT);

  svg.setAttribute('width', width);
  svg.setAttribute('height', height);
  svg.setAttribute('viewBox', `0 0 ${width} ${height}`);
  svg.innerHTML = svgContent;
}


// ---------------------------------------------------------------------
// The pop-up with the size of the punch or gap under the cursor
// ---------------------------------------------------------------------

// An invisible rectangle for the cursor to land on. It holds its pop-up text.
function hoverArea(left, right, top, bottom, kind, size, detail) {
  return `<rect class="hover" x="${left}" y="${top}" width="${Math.max(0, right - left)}" height="${bottom - top}" data-kind="${escapeHtml(kind)}" data-size="${escapeHtml(size)}" data-detail="${escapeHtml(detail)}"/>`;
}

const fromTo = item => `${formatInches(item.start)} to ${formatInches(item.end)}`;

function punchHoverAreas(toX, top, bottom, detail = fromTo) {
  return drawn.dies.map(die => hoverArea(toX(die.start), toX(die.end), top, bottom, 'Punch', formatInches(die.size), detail(die))).join('');
}

// The areas for the full drawing. Gaps go on top and reach a little over the
// punches beside them, because a gap can be only a pixel or two wide.
function hoverAreas(toX, top, bottom) {
  const area = (left, right, ...text) => hoverArea(left, right, top, bottom, ...text);
  let areas = punchHoverAreas(toX, top, bottom);

  const foldEnds = drawn.folds.flatMap(fold => [fold.start, fold.end]);
  drawn.sequence.forEach((item, i) => {
    const size = item.end - item.start;
    if (item.type !== 'gap' || size < SMALLEST_GAP) return;
    const left = toX(item.start);
    const right = toX(item.end);
    const wanted = Math.max(0, (10 - (right - left)) / 2); // reach for 10px wide in all...
    const reach = neighbour => Math.min(wanted, (toX(neighbour.end) - toX(neighbour.start)) / 4); // ...leaving most of each punch
    const isClearance = size <= drawn.maxGap + 1e-6
      && foldEnds.some(end => end >= item.start - 1e-6 && end <= item.end + 1e-6);
    areas += area(left - reach(drawn.sequence[i - 1]), right + reach(drawn.sequence[i + 1]),
      isClearance ? 'Clearance gap' : 'Gap', gapSizeText(size), fromTo(item));
  });

  // Past the first and last punch, where the metal hangs over: open on one side.
  const firstStart = toX(drawn.dies[0].start);
  const lastEnd = toX(drawn.dies[drawn.dies.length - 1].end);
  const reaches = (overhang, which) => `Metal reaches ${formatInches(overhang)} past the ${which} punch`;
  areas += area(Math.min(toX(-drawn.overhangLeft), firstStart - 8), firstStart, 'Clearance gap', 'Open', reaches(drawn.overhangLeft, 'first'));
  areas += area(lastEnd, Math.max(lastEnd + (firstStart - toX(-drawn.overhangRight)), lastEnd + 8), 'Clearance gap', 'Open', reaches(drawn.overhangRight, 'last'));
  return areas;
}

function showSizePopup(event) {
  const area = event.target.closest('.hover');
  if (!area) return hideSizePopup();
  const popup = element('sizePopup');
  popup.innerHTML = `<span>${escapeHtml(area.dataset.kind)}</span><b class="big">${escapeHtml(area.dataset.size)}</b><span>${escapeHtml(area.dataset.detail)}</span>`;
  popup.hidden = false;

  // Above and right of the cursor, kept inside the window.
  const left = Math.min(event.clientX + 14, document.documentElement.clientWidth - popup.offsetWidth - 8);
  const above = event.clientY - popup.offsetHeight - 14;
  popup.style.left = Math.max(8, left) + 'px';
  popup.style.top = (above >= 8 ? above : event.clientY + 20) + 'px';
}

function hideSizePopup() {
  element('sizePopup').hidden = true;
}
