// The body of an ```atlas code block: "sheet: <id>" and an optional "path: a/b/c".
const KEYS = new Set(['sheet', 'path']);

export function parseBlock(source) {
  const out = { sheet: '', path: [] };
  for (const raw of String(source || '').split(/\r?\n/)) {
    const line = raw.trim();
    if (!line) continue;
    const m = line.match(/^([A-Za-z]+)\s*:\s*(.*)$/);
    if (!m) return { error: `This line is not "key: value": ${line}` };
    const key = m[1].toLowerCase(), value = m[2].trim();
    if (!KEYS.has(key)) return { error: `Unknown key "${m[1]}". Use "sheet" and "path".` };
    if (key === 'sheet') out.sheet = value;
    else out.path = value.split('/').map((s) => s.trim()).filter(Boolean);
  }
  if (!out.sheet) return { error: 'The block needs a "sheet: <id>" line.' };
  return out;
}

export function formatBlock({ sheet, path }) {
  return path && path.length ? `sheet: ${sheet}\npath: ${path.join('/')}` : `sheet: ${sheet}`;
}
