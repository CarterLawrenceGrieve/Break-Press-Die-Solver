// =====================================================================
// Solver part 1 of 8: reading what the user typed
// Turns the text in the form into numbers. No page code here.
// =====================================================================

// ---------------------------------------------------------------------
// Reading what the user typed
// ---------------------------------------------------------------------

// Turns one length such as "12", "12.5", "3/4", "12 3/4", "12-3/4" or 12"
// into a number of inches. Returns NaN when the text is not a length.
function parseLength(text) {
  text = String(text).trim().replace(/["”″]|in(ches)?$/gi, '').trim();
  if (!text) return NaN;

  // Whole number plus a fraction, such as "12 3/4" or "12-3/4"
  let match = text.match(/^(\d+(?:\.\d+)?)[\s-]+(\d+)\/(\d+)$/);
  if (match) return Number(match[1]) + Number(match[2]) / Number(match[3]);

  // A fraction on its own, such as "3/4"
  match = text.match(/^(\d+)\/(\d+)$/);
  if (match) return Number(match[1]) / Number(match[2]);

  // A plain decimal number, such as "12" or "12.5"
  return /^\d*\.?\d+$/.test(text) ? Number(text) : NaN;
}

// Reads the list of fold lengths. Items are separated by commas, semicolons,
// tabs or new lines. "12 x 2" means two folds of 12 inches. "27 @ .16"
// gives that fold its own metal thickness (here 0.16"); the two can be
// combined, as "27 x 2 @ .16" or "27 @ .16 x 2". "***" splits the list into
// groups that should not nest in each other.
// Returns { folds: [{ length, thickness, group }...],
//           unreadable: [items that could not be read] },
// where thickness is null for folds typed without one, and group counts the
// "***" lines that have folds on both sides: 0 above the first, then 1, ...
function parseFoldList(text) {
  const folds = [];
  const unreadable = [];
  let group = 0;
  let newGroup = false;
  for (const piece of String(text).replace(/\*{3,}/g, '\n***\n').split(/[,;\n\t]+/)) {
    const item = piece.trim();
    if (!item) continue;
    if (item === '***') { newGroup = folds.length > 0; continue; }

    let lengthText = item;
    let thicknessText = null;
    const atMatch = item.match(/^(.*?)\s*@\s*(.*)$/);
    if (atMatch) {
      lengthText = atMatch[1];
      thicknessText = atMatch[2];
    }

    // "x 2" may follow the length or the thickness.
    let repeat = 1;
    const repeatPattern = /^(.*?)\s*[x×]\s*(\d+)$/i;
    const lengthRepeat = lengthText.match(repeatPattern);
    const thicknessRepeat = thicknessText === null ? null : thicknessText.match(repeatPattern);
    if (lengthRepeat) { lengthText = lengthRepeat[1]; repeat = Number(lengthRepeat[2]); }
    else if (thicknessRepeat) { thicknessText = thicknessRepeat[1]; repeat = Number(thicknessRepeat[2]); }

    const length = parseLength(lengthText);
    const thickness = thicknessText === null ? null : parseLength(thicknessText);
    const thicknessReadable = thickness === null || (isFinite(thickness) && thickness >= 0);
    if (isFinite(length) && length > 0 && thicknessReadable) {
      if (newGroup && repeat) { group++; newGroup = false; }
      for (let i = 0; i < repeat; i++) folds.push({ length, thickness, group });
    } else {
      unreadable.push(item);
    }
  }
  return { folds, unreadable };
}

// Reads the dies in stock. Each item is "quantity x size", such as "3 x 4"
// for three 4" dies. A size with no quantity counts as unlimited (Infinity). The same size
// listed twice has its quantities added together.
// Returns { stock: [{ size, quantity }...], unreadable: [...] }.
function parseDieStock(text) {
  const quantityBySize = new Map();
  const unreadable = [];
  for (const piece of String(text).split(/[,;\n\t]+/)) {
    const item = piece.trim();
    if (!item) continue;

    let sizeText = item;
    let quantity = Infinity;
    const quantityMatch = item.match(/^(\d+)\s*[x×*]\s*(.+)$/i);
    if (quantityMatch) {
      quantity = Number(quantityMatch[1]);
      sizeText = quantityMatch[2];
    }

    const size = parseLength(sizeText);
    if (!(isFinite(size) && size > 0)) {
      unreadable.push(item);
      continue;
    }
    const sizeKey = Number(size.toFixed(6)); // so 0.5 and 1/2 count as the same size
    if (quantity > 0) quantityBySize.set(sizeKey, (quantityBySize.get(sizeKey) || 0) + quantity);
  }
  const stock = [...quantityBySize].map(([size, quantity]) => ({ size, quantity }));
  return { stock, unreadable };
}

// Lets Node.js load this file for testing.
if (typeof module !== 'undefined') module.exports = { parseLength, parseFoldList, parseDieStock };
