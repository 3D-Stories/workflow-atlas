// Reading the diagram file and finding sheets and boxes in it. Mirrors canvas.js boardOf:
// a box's child board is its own `board`, else the board of the sheet named by `boardRef`.
import { migrateSheet } from '../../shared/migrate.js';
import { STATUSES, validateBoard } from '../../shared/board.js';

// Mirror the structural checks in server/server.mjs on the stored sheet.
function validateDetail(detail, where) {
  if (detail == null) return;
  if (typeof detail !== 'object' || Array.isArray(detail)) throw new Error(`${where}.detail must be an object`);
  for (const key of ['in', 'out', 'open']) {
    const entries = detail[key];
    if (entries == null) continue;
    if (!Array.isArray(entries)) throw new Error(`${where}.detail.${key} must be an array of strings`);
    entries.forEach((entry, i) => {
      if (typeof entry !== 'string') throw new Error(`${where}.detail.${key}[${i}] must be a string`);
    });
  }
}

function validateStation(station, where) {
  if (!station || typeof station !== 'object' || Array.isArray(station)) throw new Error(`${where} must be an object`);
  if (!station.title || typeof station.title !== 'string') throw new Error(`${where}.title is required (a string)`);
  if (station.status != null && !STATUSES.has(station.status)) {
    throw new Error(`${where}.status must be one of: ${[...STATUSES].join(', ')}`);
  }
  validateDetail(station.detail, where);

  const { loop, fan } = station;
  if (loop != null && (typeof loop !== 'object' || (typeof loop.to !== 'number' && typeof loop.to !== 'string'))) {
    throw new Error(`${where}.loop must be { to: <station index or title>, label? }`);
  }
  if (fan == null) return;
  if (typeof fan !== 'object' || !Array.isArray(fan.tracks)) throw new Error(`${where}.fan must be { tracks: [...] }`);
  fan.tracks.forEach((track, i) => {
    const trackWhere = `${where}.fan.tracks[${i}]`;
    if (!track || typeof track !== 'object') throw new Error(`${trackWhere} must be an object`);
    if (!track.title || typeof track.title !== 'string') throw new Error(`${trackWhere}.title is required`);
    if (track.status != null && !STATUSES.has(track.status)) {
      throw new Error(`${trackWhere}.status must be one of: ${[...STATUSES].join(', ')}`);
    }
    validateDetail(track.detail, trackWhere);
  });
}

export function parseWorkflows(text) {
  const data = JSON.parse(text);
  if (!data || !Array.isArray(data.sheets)) throw new Error('The diagram file has no "sheets" list.');
  const ids = new Set();
  return data.sheets.map((sheet, i) => {
    if (!sheet || typeof sheet !== 'object' || Array.isArray(sheet)) throw new Error(`Sheet ${i + 1} must be an object.`);
    if (typeof sheet.id !== 'string') throw new Error(`Sheet ${i + 1} has no id.`);
    if (ids.has(sheet.id)) throw new Error(`duplicate sheet id: ${sheet.id} — sheet ids must be unique`);
    ids.add(sheet.id);
    if (sheet.stations != null && !Array.isArray(sheet.stations)) {
      throw new Error('sheet.stations must be an array');
    }
    (sheet.stations || []).forEach((station, j) => validateStation(station, `stations[${j}]`));
    if (sheet.board != null) validateBoard(sheet.board, sheet.id, 0, validateDetail);
    return migrateSheet(structuredClone(sheet));
  });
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
