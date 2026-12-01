// Reading the diagram file and finding sheets and boxes in it. Mirrors canvas.js boardOf:
// a box's child board is its own `board`, else the board of the sheet named by `boardRef`.
import { migrateSheet } from '../../shared/migrate.js';

export function parseWorkflows(text) {
  const data = JSON.parse(text);
  if (!data || !Array.isArray(data.sheets)) throw new Error('The diagram file has no "sheets" list.');
  const sheets = data.sheets.map((s) => migrateSheet(structuredClone(s)));
  sheets.forEach((s, i) => {
    if (!s || typeof s !== 'object' || typeof s.id !== 'string') throw new Error(`Sheet ${i + 1} has no id.`);
    checkBoard(s.board, s.id);
  });
  return sheets;
}

// canvas.js walks every board's nodes and edges, so a broken one must not reach it.
function checkBoard(board, where) {
  if (!board || typeof board !== 'object' || !Array.isArray(board.nodes) || !Array.isArray(board.edges)) throw new Error(`The board in ${where} is malformed.`);
  for (const n of board.nodes) {
    if (!n || typeof n !== 'object') throw new Error(`A box in ${where} is malformed.`);
    if (n.board != null) checkBoard(n.board, `${where}/${n.id}`);
  }
  for (const e of board.edges) if (!e || typeof e !== 'object') throw new Error(`A line in ${where} is malformed.`);
}

export const findSheet = (sheets, id) => sheets.find((s) => s && s.id === id) || null;

export function childBoard(sheets, node) {
  if (!node) return null;
  if (node.board) return node.board;
  if (node.boardRef) { const s = findSheet(sheets, node.boardRef); return (s && s.board) || null; }
  return null;
}

const words = (s) => String(s || '').toLowerCase().split(/[^a-z0-9]+/).filter(Boolean);
function sharedPrefix(a, b) { let i = 0; while (i < a.length && i < b.length && a[i] === b[i]) i++; return i; }

// Sheet ids that look like `id`: the longest shared start first, then the most shared words
// in the id and title. Only ids with something in common are returned.
export function closeNames(sheets, id, n = 3) {
  const want = String(id || '').toLowerCase(), wantWords = new Set(words(id));
  return sheets
    .map((s) => {
      const have = new Set([...words(s.id), ...words(s.title)]);
      return { id: s.id, prefix: sharedPrefix(want, String(s.id).toLowerCase()), common: [...wantWords].filter((w) => have.has(w)).length };
    })
    .filter((r) => r.prefix > 2 || r.common > 0)
    .sort((a, b) => b.prefix - a.prefix || b.common - a.common)
    .slice(0, n)
    .map((r) => r.id);
}

// Walk `segs` (box ids) down from the sheet's board. The last segment may be a box with no
// board of its own; every earlier one must open a board.
export function resolvePath(sheets, sheet, segs) {
  let board = sheet && sheet.board;
  const done = [];
  for (const id of segs || []) {
    const node = board && (board.nodes || []).find((x) => x && x.id === id);
    if (!node) return { ok: false, missing: id, parent: done.slice() };
    done.push(id);
    board = childBoard(sheets, node);
  }
  return { ok: true, path: done };
}
