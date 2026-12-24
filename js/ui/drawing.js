// =====================================================================
// Page script part 1 of 2: the drawing, a front view of the die rail.
// Uses the page state (layout, zoomMode) and helpers (element,
// escapeHtml, breakLabel) from page.js, which index.html loads right after this file.
// =====================================================================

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

  // Each fold: a dimension line with end ticks across its outside length.
  // fold.start and fold.end are the centrelines of the metal at its ends,
  // half the thickness in from the outside, and each sits in the centre of
  // its gap. With a thickness, the metal itself is drawn in brown around the
  // line: a band along the length and a leg down at each end into its gap,
  // each the metal's thickness wide (at least 5px, so it can be seen). The
  // dashed line down each leg is the metal's centreline.
  const METAL_BOTTOM = DIE_TOP + 22;
  const SMALLEST_METAL = 5;
  layout.folds.forEach((fold, position) => {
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

    // Label in the middle of the line, or just past its right end if the line is too short.
    const label = breakLabel(fold.length, thickness) + (fold.count > 1 ? ' ×' + fold.count : '');
    const labelWidth = label.length * 7.2;
    let labelX = right - left > labelWidth + 16 ? (left + right) / 2 : right + 6 + labelWidth / 2;
    if (labelX + labelWidth / 2 > width - 2) labelX = left - 6 - labelWidth / 2; // no room on the right
    labelX = Math.max(labelX, labelWidth / 2 + 2);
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

