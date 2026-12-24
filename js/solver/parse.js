// =====================================================================
// Solver part 1 of 7: reading what the user typed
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
// tabs or new lines. "12 x 2" means two folds of 12 inches.
// Returns { values: [lengths...], unreadable: [items that could not be read] }.
function parseFoldList(text) {
  const values = [];
  const unreadable = [];
  for (const piece of String(text).split(/[,;\n\t]+/)) {
    const item = piece.trim();
    if (!item) continue;

    let lengthText = item;
    let repeat = 1;
    const repeatMatch = item.match(/^(.*?)\s*[x×]\s*(\d+)$/i);
    if (repeatMatch) {
      lengthText = repeatMatch[1];
      repeat = Number(repeatMatch[2]);
    }

    const length = parseLength(lengthText);
    if (isFinite(length) && length > 0) {
      for (let i = 0; i < repeat; i++) values.push(length);
    } else {
      unreadable.push(item);
    }
  }
  return { values, unreadable };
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
