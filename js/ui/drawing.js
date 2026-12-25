// =====================================================================
// Page script part 1 of 2: the drawing, a front view of the die rail.
// Uses the page state (layout, zoomMode) and helpers (element,
// escapeHtml, breakLabel) from page.js, which index.html loads right after this file.
// =====================================================================

const DIE_HEIGHT = 56;              // px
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

// The size labels that go below the rail: every gap, and each punch too
// narrow to hold its own label. Left to right, with the x of the thing each
// one points at.
function labelsBelowRail(toX, pixelsPerInch) {
  const labels = [];
  for (const item of layout.sequence) {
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


// ---------------------------------------------------------------------
// The drawing: a front view of the die rail, built as SVG
// ---------------------------------------------------------------------

function drawDieRail() {
  const svg = element('drawing');
  hideSizePopup(); // it may point at something that is about to move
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
  const toX = inches => MARGIN + (inches - viewStart) * pixelsPerInch;

  // If the labels below the rail can't all fit even when turned sideways,
  // draw everything wider (it scrolls sideways) until they do.
  let labels = labelsBelowRail(toX, pixelsPerInch);
  while (labels.length * SIDEWAYS_LABEL_WIDTH > (viewEnd - viewStart) * pixelsPerInch) {
    pixelsPerInch *= 1.1;
    labels = labelsBelowRail(toX, pixelsPerInch);
  }
  const width = Math.round((viewEnd - viewStart) * pixelsPerInch + 2 * MARGIN);

  // Labels read across when that keeps each one near its punch or gap;
  // otherwise they are all turned sideways, which packs much closer.
  const acrossWidths = labels.map(label => label.text.length * LABEL_CHARACTER_WIDTH + 10);
  const FARTHEST_ACROSS = 30;
  let labelCentres = spreadLabels(labels, acrossWidths, 2, width - 2);
  const labelsSideways = acrossWidths.reduce((sum, labelWidth) => sum + labelWidth, 0) > width - 4
    || labels.some((label, i) => Math.abs(labelCentres[i] - label.target) > FARTHEST_ACROSS);
  if (labelsSideways) labelCentres = spreadLabels(labels, labels.map(() => SIDEWAYS_LABEL_WIDTH), 2, width - 2);

  // Vertical layout: fold lines on top (one row per nesting level), then
  // the dies, the rail, the labels below it and the ruler.
  const levels = nestingLevels();
  const levelCount = Math.max(...levels) + 1;
  const ROW_HEIGHT = 30;
  const TOP = 8;
  const DIE_TOP = TOP + levelCount * ROW_HEIGHT + 14;
  const RAIL_TOP = DIE_TOP + DIE_HEIGHT;
  const RAIL_HEIGHT = 12;
  // Room for the lines to the labels: more when a label is far to one side,
  // so its line is not too flat to follow.
  const farthestAside = Math.max(0, ...labels.map((label, i) => Math.abs(labelCentres[i] - label.target)));
  const LABEL_TOP = RAIL_TOP + RAIL_HEIGHT + 22 + Math.min(40, farthestAside / 3);
  const labelHeight = labelsSideways ? Math.max(...acrossWidths) : 18;
  const rulerTop = labels.length ? LABEL_TOP + labelHeight + 10 : RAIL_TOP + RAIL_HEIGHT + 2;
  const height = rulerTop + 38;

  let svgContent = '';

  // The rail the dies sit on (only where the bed actually is).
  const railStart = toX(Math.max(0, viewStart));
  const railEnd = toX(Math.min(layout.bedLength, viewEnd));
  svgContent += `<rect x="${railStart}" y="${RAIL_TOP}" width="${railEnd - railStart}" height="${RAIL_HEIGHT}" fill="var(--rail)"/>`;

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

    // Size label: across the die if it fits, else turned on its side (in
    // smaller type if need be), else
    // below the rail with the gap labels.
    const label = formatInches(die.size);
    const fit = labelInsideDie(dieWidth, label);
    if (fit === 'across') {
      svgContent += `<text x="${x + dieWidth / 2}" y="${DIE_TOP + DIE_HEIGHT / 2 + 5}" text-anchor="middle" style="fill:#16191c">${escapeHtml(label)}</text>`;
    } else if (fit === 'sideways') {
      const fontSize = sidewaysFontSize(dieWidth);
      svgContent += `<text transform="translate(${x + dieWidth / 2 + fontSize * 0.36},${DIE_TOP + DIE_HEIGHT / 2}) rotate(-90)" text-anchor="middle" style="fill:#16191c;font-size:${fontSize}px">${escapeHtml(label)}</text>`;
    }
  }

  // Labels below the rail, each with a line up to its punch or gap. Punch
  // sizes are on a steel chip; gap sizes are plain text.
  labels.forEach((label, i) => {
    const centre = labelCentres[i];
    svgContent += `<polyline points="${label.target},${RAIL_TOP} ${label.target},${RAIL_TOP + RAIL_HEIGHT + 4} ${centre},${LABEL_TOP - 4} ${centre},${LABEL_TOP}" fill="none" stroke="var(--steel)"/>`;
    const chipWidth = labelsSideways ? SIDEWAYS_LABEL_WIDTH - 2 : acrossWidths[i] - 3;
    const chipHeight = labelsSideways ? acrossWidths[i] - 2 : labelHeight;
    if (label.isDie) {
      svgContent += `<rect x="${centre - chipWidth / 2}" y="${LABEL_TOP}" width="${chipWidth}" height="${chipHeight}" rx="2" fill="var(--steel2)"/>`;
    }
    const position = labelsSideways
      ? `transform="translate(${centre + 4.5},${LABEL_TOP + chipHeight / 2}) rotate(-90)"`
      : `x="${centre}" y="${LABEL_TOP + 13.5}"`;
    svgContent += `<text ${position} text-anchor="middle" style="${label.isDie ? 'fill:#16191c' : 'fill:var(--mute)'}">${escapeHtml(label.text)}</text>`;
  });

  // Each fold: a dimension line with end ticks across its outside length.
  // fold.start and fold.end are the centrelines of the metal at its ends,
  // half the thickness in from the outside, and each sits in its gap, in the
  // centre where possible. With a thickness, the metal itself is drawn in brown around the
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
  const firstTick = Math.ceil(Math.max(0, viewStart) / tickStep) * tickStep;
  for (let inches = firstTick; inches <= Math.min(layout.bedLength, viewEnd) + 1e-9; inches += tickStep) {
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

// Invisible rectangles over the punches and gaps, for the cursor to land on.
// Each holds its pop-up text. Gaps go on top and reach a little over the
// punches beside them, because a gap can be only a pixel or two wide.
function hoverAreas(toX, top, bottom) {
  const area = (left, right, kind, size, detail) =>
    `<rect class="hover" x="${left}" y="${top}" width="${Math.max(0, right - left)}" height="${bottom - top}" data-kind="${escapeHtml(kind)}" data-size="${escapeHtml(size)}" data-detail="${escapeHtml(detail)}"/>`;
  const fromTo = item => `${formatInches(item.start)} to ${formatInches(item.end)}`;

  let areas = '';
  for (const die of layout.dies) areas += area(toX(die.start), toX(die.end), 'Punch', formatInches(die.size), fromTo(die));

  const foldEnds = layout.folds.flatMap(fold => [fold.start, fold.end]);
  layout.sequence.forEach((item, i) => {
    const size = item.end - item.start;
    if (item.type !== 'gap' || size < SMALLEST_GAP) return;
    const left = toX(item.start);
    const right = toX(item.end);
    const wanted = Math.max(0, (10 - (right - left)) / 2); // reach for 10px wide in all...
    const reach = neighbour => Math.min(wanted, (toX(neighbour.end) - toX(neighbour.start)) / 4); // ...leaving most of each punch
    const isClearance = size <= layout.maxGap + 1e-6
      && foldEnds.some(end => end >= item.start - 1e-6 && end <= item.end + 1e-6);
    areas += area(left - reach(layout.sequence[i - 1]), right + reach(layout.sequence[i + 1]),
      isClearance ? 'Clearance gap' : 'Gap', gapSizeText(size), fromTo(item));
  });

  // The yellow bands past the first and last punch are open on one side.
  const firstStart = layout.dies[0].start;
  const lastEnd = layout.dies[layout.dies.length - 1].end;
  for (const [left, right] of gapsAtFoldEnds()) {
    if (right <= firstStart + 1e-6) areas += area(Math.min(toX(left), toX(right) - 8), toX(right), 'Clearance gap', 'Open', 'No punch on this side');
    if (left >= lastEnd - 1e-6) areas += area(toX(left), Math.max(toX(right), toX(left) + 8), 'Clearance gap', 'Open', 'No punch on this side');
  }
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
