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
  const m = line.match(/^( {0,3})(`{3,}|~{3,})([^\r\n]*)$/);
  if (!m || (m[2][0] === '`' && m[3].includes('`'))) return null;
  return { indent: m[1].length, mark: m[2], info: m[3].trim() };
};
// A closing fence is fence marks followed only by spaces or tabs (CommonMark), never by a no-break space.
const closes = (line, open) => { const m = line.match(/^ {0,3}(`{3,}|~{3,})[ \t]*$/); return !!m && m[1][0] === open.mark[0] && m[1].length >= open.mark.length; };

const listItem = /^ {0,3}(?:[-+*]|\d{1,9}[.)])(?:[ \t]|$)/;
const containerPrefix = /^[ \t]*(?:(?:>|(?:[-+*]|\d{1,9}[.)])(?=[ \t]))[ \t]*)+/;
const deepFence = /^(?: {4}| {0,3}\t)[ \t]*(?:`{3,}|~{3,})/;
const blankLine = /^[ \t]*$/;

// Yield prose lines and complete fences while their boundaries are known. An apparent
// closer in a list, quote or HTML block could actually open a fence in the next block.
// Leave the rest of the note alone as soon as that distinction is uncertain.
function* editableSpans(all) {
  let open = null, listSeen = false, iframeHtml = false;
  for (let i = 0; i < all.length; i++) {
    const line = all[i][0];
    if (open) {
      if (open.inList && (deepFence.test(line) ||
          (!blankLine.test(line) && !line.startsWith(' '.repeat(open.indent))))) return;
      if (closes(line, open)) {
        yield { start: open.start, end: i, fence: open };
        open = null;
      }
      continue;
    }
    const prefix = line.match(containerPrefix);
    if (deepFence.test(line) || (prefix && /^(?:`{3,}|~{3,})/.test(line.slice(prefix[0].length)))) return;
    const fence = fenceOf(line);
    if (fence) {
      if (iframeHtml) return;
      open = { ...fence, start: i, inList: listSeen && fence.indent >= 2 };
      continue;
    }
    if (IFRAME_RE.test(line)) iframeHtml = true;
    else if (/^[ \t]*<(?:[!?]|\/?[a-z])/i.test(line)) return;
    else if (blankLine.test(line)) iframeHtml = false;
    listSeen ||= listItem.test(line);
    yield { start: i, end: i, fence: null };
  }
}

const lineText = ([line, end]) => line + end;

function rewrite(text, replacementFor) {
  const all = lines(text), out = [];
  let count = 0, cursor = 0;
  for (const span of editableSpans(all)) {
    const replacement = replacementFor(all, span);
    if (replacement == null) continue;
    out.push(all.slice(cursor, span.start).map(lineText).join(''), replacement);
    cursor = span.end + 1;
    count++;
  }
  out.push(all.slice(cursor).map(lineText).join(''));
  return { text: out.join(''), count };
}

function stripFenceIndent(line, indent) {
  let spaces = 0;
  while (spaces < indent && line[spaces] === ' ') spaces++;
  // The opening fence uses at most three spaces, so a tab here reaches column four.
  if (spaces < indent && line[spaces] === '\t') return ' '.repeat(4 - indent) + line.slice(spaces + 1);
  return line.slice(spaces);
}

export function toBlocks(text) {
  return rewrite(text, (all, { start, fence }) => {
    if (fence) return null;
    const [line, end] = all[start];
    const m = line.match(IFRAME_RE);
    if (!m) return null;
    const path = m[2] ? m[2].slice(1).split('/') : [];
    const nl = end || '\n';
    const body = [`sheet: ${m[1]}`, ...(path.length ? [`path: ${path.join('/')}`] : [])];
    return ['```atlas', ...body, '```'].join(nl) + end;
  });
}

export function toIframes(text) {
  return rewrite(text, (all, { start, end, fence }) => {
    if (fence?.info !== 'atlas') return null;
    const parsed = parseBody(all.slice(start + 1, end).map(([line]) => line));
    return parsed ? iframeLine(parsed.sheet, parsed.path) + all[end][1] : null;
  });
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
  let open = null;
  for (const { start, end, fence } of editableSpans(all)) {
    if (end < a) continue;
    if (start === a && end === b) open = fence;
    break;
  }
  const same = (x, y) => x.length === y.length && x.every((l, i) => l === y[i]);
  const trimEnd = (ls) => { const c = ls.slice(); while (c.length && c[c.length - 1] === '') c.pop(); return c; };
  const ok = open && open.info === 'atlas' &&
    same(trimEnd(all.slice(a + 1, b).map(([l]) => stripFenceIndent(l, open.indent))), trimEnd(String(expected).split(/\r?\n/)));
  if (!ok) return { text, done: false };
  const nl = all[a][1] || '\n';
  const indent = ' '.repeat(open.indent);
  const block = ['```atlas', ...body.split('\n'), '```'].map((line) => indent + line).join(nl) + all[b][1];
  return { text: all.slice(0, a).map(([l, e]) => l + e).join('') + block + all.slice(b + 1).map(([l, e]) => l + e).join(''), done: true };
}
