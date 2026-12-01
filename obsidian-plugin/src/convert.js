// Converting the old embed lines to ```atlas blocks and back. Only the exact line form the
// notes use is matched, on a line of its own, outside code fences. Line ends are kept.
export const IFRAME_RE = /^<iframe src="http:\/\/localhost:5174\/index\.html\?p=workflows#([^"/#?\s]+)((?:\/[^"/#?\s]+)*)" width="100%" height="640"><\/iframe>$/;

const iframeLine = (sheet, path) => `<iframe src="http://localhost:5174/index.html?p=workflows#${[sheet, ...path].join('/')}" width="100%" height="640"></iframe>`;

// Split into [line, ending] pairs, so every line keeps its own "\n", "\r\n" or nothing.
function lines(text) {
  const out = [], re = /([^\r\n]*)(\r\n|\n|\r|$)/g;
  let m;
  while ((m = re.exec(text)) && m[0] !== '') out.push([m[1], m[2]]);
  return out;
}
const fenceOf = (line) => {
  const m = line.match(/^( {0,3})(`{3,}|~{3,})(.*)$/);
  if (!m || (m[2][0] === '`' && m[3].includes('`'))) return null;
  return { indent: m[1].length, mark: m[2], info: m[3].trim() };
};
// A closing fence is fence marks followed only by spaces or tabs (CommonMark), never by a no-break space.
const closes = (line, open) => { const m = line.match(/^ {0,3}(`{3,}|~{3,})[ \t]*$/); return !!m && m[1][0] === open.mark[0] && m[1].length >= open.mark.length; };

function stripFenceIndent(line, indent) {
  let spaces = 0;
  while (spaces < indent && line[spaces] === ' ') spaces++;
  // The opening fence uses at most three spaces, so a tab here reaches column four.
  if (spaces < indent && line[spaces] === '\t') return ' '.repeat(4 - indent) + line.slice(spaces + 1);
  return line.slice(spaces);
}

export function toBlocks(text) {
  let count = 0, open = null;
  const out = [];
  for (const [line, end] of lines(text)) {
    if (open) { out.push(line + end); if (closes(line, open)) open = null; continue; }
    const f = fenceOf(line);
    if (f) { open = f; out.push(line + end); continue; }
    const m = line.match(IFRAME_RE);
    if (!m) { out.push(line + end); continue; }
    const path = m[2] ? m[2].slice(1).split('/') : [];
    const nl = end || '\n';
    const body = [`sheet: ${m[1]}`, ...(path.length ? [`path: ${path.join('/')}`] : [])];
    out.push(['```atlas', ...body, '```'].join(nl) + end);
    count++;
  }
  return { text: out.join(''), count };
}

export function toIframes(text) {
  const all = lines(text), out = [];
  let count = 0;
  for (let i = 0; i < all.length; i++) {
    const [line, end] = all[i];
    const f = fenceOf(line);
    if (!f) { out.push(line + end); continue; }
    let j = i + 1;
    while (j < all.length && !closes(all[j][0], f)) j++;
    const block = all.slice(i, Math.min(j + 1, all.length));
    if (f.info === 'atlas' && j < all.length) {
      const body = all.slice(i + 1, j).map(([l]) => l);
      const parsed = parseBody(body);
      if (parsed) { out.push(iframeLine(parsed.sheet, parsed.path) + all[j][1]); count++; i = j; continue; }
    }
    out.push(block.map(([l, e]) => l + e).join(''));
    i = j;
  }
  return { text: out.join(''), count };
}

// Only the two lines toBlocks writes are turned back; anything else stays a block.
function parseBody(body) {
  const kept = body.filter((l) => l.trim());
  const s = kept[0] && kept[0].match(/^sheet: (\S+)$/);
  if (!s) return null;
  if (kept.length === 1) return { sheet: s[1], path: [] };
  const p = kept.length === 2 && kept[1].match(/^path: (\S+)$/);
  return p ? { sheet: s[1], path: p[1].split('/').filter(Boolean) } : null;
}

// Obsidian's normalizePath: one forward slash between parts, none at either end, no-break
// spaces as spaces, NFC. The store reads the diagram file by this form, so the guard uses it too.
const normPath = (p) => String(p).replace(/[\\/]+/g, '/').replace(/^\/+|\/+$/g, '').replace(/\u00a0|\u202f/g, ' ').normalize('NFC');

// May the plugin edit this note? Only a Markdown note, and never one in the diagram's folder.
export function noteAllowed(notePath, diagramPath) {
  if (typeof notePath !== 'string' || !notePath.endsWith('.md')) return false;
  const diagram = normPath(diagramPath), note = normPath(notePath);
  const dir = diagram.includes('/') ? diagram.slice(0, diagram.lastIndexOf('/')) : '';
  const inDir = dir ? note.startsWith(dir + '/') : !note.includes('/');   // a diagram at the vault root guards the root notes
  return note !== diagram && !inDir;
}

// Replace one atlas block (lines lineStart..lineEnd, both fences included) with a new body.
// Writes only when that span is still an atlas block whose body is exactly `expected`, and
// keeps the line ends of every other line.
export function spliceBlock(text, info, body, expected) {
  const all = lines(text), { lineStart: a, lineEnd: b } = info;
  const open = all[a] && fenceOf(all[a][0]);
  const same = (x, y) => x.length === y.length && x.every((l, i) => l === y[i]);
  const trimEnd = (ls) => { const c = ls.slice(); while (c.length && c[c.length - 1] === '') c.pop(); return c; };
  let outer = null;   // a fence still open above the block makes it an example, not a block
  for (const [l] of all.slice(0, a)) { if (outer) { if (closes(l, outer)) outer = null; } else outer = fenceOf(l); }
  const ok = !outer && open && open.info === 'atlas' && b > a && b < all.length && closes(all[b][0], open) &&
    same(trimEnd(all.slice(a + 1, b).map(([l]) => stripFenceIndent(l, open.indent))), trimEnd(String(expected).split(/\r?\n/)));
  if (!ok) return { text, done: false };
  const nl = all[a][1] || '\n';
  const block = ['```atlas', ...body.split('\n'), '```'].join(nl) + all[b][1];
  return { text: all.slice(0, a).map(([l, e]) => l + e).join('') + block + all.slice(b + 1).map(([l, e]) => l + e).join(''), done: true };
}
