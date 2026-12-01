// The Insert picker's search list and the block's outline view.
const STATUS = { done: 'Done', partial: 'In progress', todo: 'To do' };
const reading = (a, b) => (a.y || 0) - (b.y || 0) || (a.x || 0) - (b.x || 0);

// Every sheet, and every box whose own board has boxes, as an Insert target. Mounted
// (boardRef) boards are not followed: their sheet is a target of its own.
export function searchIndex(sheets) {
  const out = [];
  for (const s of sheets) {
    const title = s.title || s.id;
    out.push({ label: title, sheet: s.id, path: [] });
    const walk = (board, labels, path) => {
      for (const n of [...((board && board.nodes) || [])].sort(reading)) {
        if (!n || !n.board || !(n.board.nodes || []).length) continue;
        const l = [...labels, n.title || n.id], p = [...path, n.id];
        out.push({ label: l.join(' › '), sheet: s.id, path: p });
        walk(n.board, l, p);
      }
    };
    walk(s.board, [title], []);
  }
  return out;
}

// The sheet as a nested list in reading order. Mounted sheets are followed once per branch,
// so a sheet that mounts itself does not loop.
export function sheetOutline(sheet, resolveSheet) {
  const walk = (board, path, seen) => [...((board && board.nodes) || [])].filter(Boolean).sort(reading).map((n) => {
    let child = n.board || null, nextSeen = seen;
    if (!child && n.boardRef && !seen.has(n.boardRef)) {
      const ref = resolveSheet(n.boardRef);
      child = (ref && ref.board) || null;
      nextSeen = new Set([...seen, n.boardRef]);
    }
    const p = [...path, n.id];
    return { title: n.title || n.id, status: STATUS[n.status] || '', path: p, children: child ? walk(child, p, nextSeen) : [] };
  });
  return walk(sheet && sheet.board, [], new Set([sheet && sheet.id]));
}
