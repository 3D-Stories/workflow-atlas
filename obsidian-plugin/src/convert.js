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
const fenceOf = (line) => { const m = line.match(/^ {0,3}(`{3,}|~{3,})(.*)$/); return m ? { mark: m[1], info: m[2].trim() } : null; };
const closes = (line, open) => { const f = fenceOf(line); return !!f && f.mark[0] === open.mark[0] && f.mark.length >= open.mark.length && f.info === ''; };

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
