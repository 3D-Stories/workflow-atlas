// The plugin's pure logic: no Obsidian, no DOM.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { parseBlock, formatBlock } from '../src/block.js';
import { parseWorkflows, findSheet, closeNames, resolvePath } from '../src/sheets.js';
import { searchIndex, sheetOutline } from '../src/outline.js';
import { questionStatsFor, decisionsFor } from '../src/questions.js';
import { IFRAME_RE, toBlocks, toIframes, noteAllowed, spliceBlock } from '../src/convert.js';

const raw = readFileSync(new URL('./fixtures/workflows.json', import.meta.url), 'utf8');
const note = readFileSync(new URL('./fixtures/note.md', import.meta.url), 'utf8');
const sheets = () => parseWorkflows(raw);
const byId = (list) => (id) => list.find((s) => s.id === id) || null;

test('parseBlock reads sheet and path', () => {
  assert.deepEqual(parseBlock('sheet: ds-bug-fix\npath: find/repro\n'), { sheet: 'ds-bug-fix', path: ['find', 'repro'] });
  assert.deepEqual(parseBlock('sheet: ds-bug-fix'), { sheet: 'ds-bug-fix', path: [] });
  assert.deepEqual(parseBlock('sheet: ds-bug-fix\npath:\n'), { sheet: 'ds-bug-fix', path: [] });
  assert.deepEqual(parseBlock('sheet: ds-bug-fix\r\npath: /find/\r\n'), { sheet: 'ds-bug-fix', path: ['find'] });
  assert.match(parseBlock('path: find').error, /sheet/);
  assert.match(parseBlock('').error, /sheet/);
  assert.match(parseBlock('sheet: a\nzoom: 2').error, /zoom/);
  assert.match(parseBlock('just words').error, /just words/);
});

test('formatBlock writes the block body', () => {
  assert.equal(formatBlock({ sheet: 'ds-bug-fix', path: [] }), 'sheet: ds-bug-fix');
  assert.equal(formatBlock({ sheet: 'ds-bug-fix', path: ['find', 'repro'] }), 'sheet: ds-bug-fix\npath: find/repro');
  const b = { sheet: 'x', path: ['a', 'b'] };
  assert.deepEqual(parseBlock(formatBlock(b)), b);
});

test('parseWorkflows migrates every sheet and throws on bad JSON', () => {
  const list = sheets();
  assert.equal(list.length, 3);
  const legacy = findSheet(list, 'ds-legacy');
  assert.equal(legacy.schema, 2);
  assert.equal(legacy.board.nodes.length, 2);
  assert.throws(() => parseWorkflows('{"sheets": ['), SyntaxError);
  assert.throws(() => parseWorkflows('{"nope": 1}'), /sheets/);
});

test('findSheet and closeNames', () => {
  const list = sheets();
  assert.equal(findSheet(list, 'ds-proof-ladder').title, 'Proof ladder');
  assert.equal(findSheet(list, 'ds-bug-fx'), null);
  assert.equal(closeNames(list, 'ds-bug-fx')[0], 'ds-bug-fix');
  assert.ok(closeNames(list, 'proof')[0] === 'ds-proof-ladder');
  assert.ok(closeNames(list, 'ds-x', 2).length <= 2);
});

test('resolvePath follows own boards and boardRef', () => {
  const list = sheets(), main = findSheet(list, 'ds-bug-fix');
  assert.deepEqual(resolvePath(list, main, ['find', 'repro', 'script']), { ok: true, path: ['find', 'repro', 'script'] });
  assert.deepEqual(resolvePath(list, main, ['proof', 'live']), { ok: true, path: ['proof', 'live'] });
  assert.deepEqual(resolvePath(list, main, ['find', 'nope']), { ok: false, missing: 'nope', parent: ['find'] });
  assert.deepEqual(resolvePath(list, main, ['ship', 'deeper']), { ok: false, missing: 'deeper', parent: ['ship'] });
  assert.deepEqual(resolvePath(list, main, []), { ok: true, path: [] });
});

test('searchIndex lists sheets and every node with its own board', () => {
  const idx = searchIndex(sheets());
  assert.ok(idx.some((e) => e.sheet === 'ds-proof-ladder' && e.path.length === 0 && e.label === 'Proof ladder'));
  assert.ok(idx.some((e) => e.label === 'Bug fix › Find the cause' && e.path.join('/') === 'find'));
  assert.ok(idx.some((e) => e.label === 'Bug fix › Find the cause › Reproduce' && e.path.join('/') === 'find/repro'));
  assert.ok(!idx.some((e) => e.path.includes('ship')), 'a box without a board is not a target');
});

test('sheetOutline nests boards, follows boardRef and names statuses', () => {
  const list = sheets();
  const out = sheetOutline(findSheet(list, 'ds-bug-fix'), byId(list));
  assert.deepEqual(out.map((r) => r.title), ['Find the cause', 'Proof ladder', 'Ship it']);
  assert.deepEqual(out.map((r) => r.status), ['Done', 'In progress', 'To do']);
  assert.deepEqual(out[0].children[0].children[0].path, ['find', 'repro', 'script']);
  assert.deepEqual(out[1].children.map((r) => r.path.join('/')), ['proof/unit', 'proof/live']);
  const self = { id: 'loop', board: { nodes: [{ id: 'me', title: 'Me', x: 0, y: 0, boardRef: 'loop' }], edges: [] } };
  assert.equal(sheetOutline(self, () => self)[0].children.length, 0, 'a sheet that mounts itself does not loop');
});

test('questionStatsFor counts own and nested questions against decisions', () => {
  const main = findSheet(sheets(), 'ds-bug-fix');
  const answers = JSON.stringify({ decisions: { 'ds-bug-fix': { 'Which log first?': { answer: 'app log' } } } });
  const dec = decisionsFor(answers, 'ds-bug-fix');
  assert.deepEqual(questionStatsFor(main.board.nodes[0], dec), { open: 2, decided: 1, total: 3 });
  assert.deepEqual(questionStatsFor(main.board.nodes[0], {}), { open: 3, decided: 0, total: 3 });
  assert.deepEqual(decisionsFor(answers, 'other'), {});
  assert.deepEqual(decisionsFor('not json', 'ds-bug-fix'), {});
  assert.deepEqual(decisionsFor(null, 'ds-bug-fix'), {});
});

test('IFRAME_RE matches only the exact line form', () => {
  assert.ok(IFRAME_RE.test('<iframe src="http://localhost:5174/index.html?p=workflows#ds-bug-fix" width="100%" height="640"></iframe>'));
  assert.ok(!IFRAME_RE.test(' <iframe src="http://localhost:5174/index.html?p=workflows#ds-bug-fix" width="100%" height="640"></iframe>'));
  assert.ok(!IFRAME_RE.test('<iframe src="http://localhost:5174/index.html?p=other#ds-bug-fix" width="100%" height="640"></iframe>'));
});

test('toBlocks converts lines outside fences, and toIframes gives back the exact bytes', () => {
  const a = toBlocks(note);
  assert.equal(a.count, 2);
  assert.ok(a.text.includes('```atlas\nsheet: ds-bug-fix\n```'));
  assert.ok(a.text.includes('```atlas\nsheet: ds-bug-fix\npath: find/repro\n```'));
  assert.ok(a.text.includes('```html\n<iframe'), 'the fenced example stays');
  assert.ok(a.text.includes('Inline `<iframe'), 'the inline example stays');
  assert.deepEqual(toBlocks(a.text), { text: a.text, count: 0 });
  const b = toIframes(a.text);
  assert.equal(b.count, 2);
  assert.equal(b.text, note);
  assert.deepEqual(toIframes(note), { text: note, count: 0 });
});

test('conversion keeps Windows line ends', () => {
  const crlf = note.replace(/\n/g, '\r\n');
  const a = toBlocks(crlf);
  assert.equal(a.count, 2);
  assert.ok(!/[^\r]\n/.test(a.text), 'every line end is CRLF');
  assert.equal(toIframes(a.text).text, crlf);
});

test('toIframes leaves a block it cannot read', () => {
  const t = 'x\n```atlas\nzoom: 2\n```\n';
  assert.deepEqual(toIframes(t), { text: t, count: 0 });
});

// Review I7: a fence closes only on a line of fence marks plus spaces or tabs (CommonMark).
test('a fence line with a no-break space after it does not close the fence', () => {
  const iframe = '<iframe src="http://localhost:5174/index.html?p=workflows#ds-bug-fix" width="100%" height="640"></iframe>';
  const t = `before\n\`\`\`html\n\`\`\` \n${iframe}\n\`\`\`\nafter\n`;
  assert.deepEqual(toBlocks(t), { text: t, count: 0 });
  const block = `before\n\`\`\`html\n\`\`\`\u00a0\n\`\`\`atlas\nsheet: ds-bug-fix\n\`\`\`\n`;
  assert.equal(toIframes(block).count, 0, 'the reverse direction keeps the fence open too');
  const tabbed = `\`\`\`html\nx\n\`\`\` \t\n${iframe}\n`;
  assert.equal(toBlocks(tabbed).count, 1, 'spaces and tabs after a closer still close it');
});

test('toBlocks preserves a fenced iframe example after a backtick code span', () => {
  const iframe = '<iframe src="http://localhost:5174/index.html?p=workflows#ds-bug-fix" width="100%" height="640"></iframe>';
  const text = ['```code```', '', '```', iframe, '```', ''].join('\r\n');
  assert.deepEqual(toBlocks(text), { text, count: 0 });
});

for (const [name, prefix] of [
  ['a list-item fence', ['- ```js', '  code', '  ```', '']],
  ['a list continuation fence that ends at a dedent', ['1. Workflows', '   ```js', '   code']],
  ['a fence past column three in a list', ['- Workflows', '    ```js', '    code', '  ```', '']],
  ['a fence-like line in raw HTML', ['<div>', '```js', '']],
]) {
  test(`toBlocks leaves a fenced iframe example after ${name}`, () => {
    const iframe = '<iframe src="http://localhost:5174/index.html?p=workflows#s" width="100%" height="640"></iframe>';
    const text = [...prefix, '```', iframe, '```', ''].join('\n');
    assert.deepEqual(toBlocks(text), { text, count: 0 });
  });
}

test('spliceBlock leaves a fenced atlas example after a list-item fence', () => {
  const text = ['- ```js', '  code', '  ```', '', '````', '```atlas', 'sheet: typo', '```', '````', ''].join('\n');
  assert.deepEqual(spliceBlock(text, { lineStart: 5, lineEnd: 7 }, 'sheet: fixed', 'sheet: typo'), { text, done: false });
});

test('toIframes leaves a fenced atlas example after a list-item fence', () => {
  const text = ['- ```js', '  code', '  ```', '', '````', '```atlas', 'sheet: typo', '```', '````', ''].join('\n');
  assert.deepEqual(toIframes(text), { text, count: 0 });
});

// Review I5: the guard compares normalized paths, as the store does.
test('noteAllowed refuses notes in the diagram folder however the setting is spelled', () => {
  for (const setting of ['Attachments/wa/workflows.json', '/Attachments/wa/workflows.json', 'Attachments//wa/workflows.json/', 'Attachments\\wa\\workflows.json']) {
    assert.equal(noteAllowed('Attachments/wa/Inside.md', setting), false, setting);
    assert.equal(noteAllowed('Attachments/wa/deeper/Inside.md', setting), false, setting);
    assert.equal(noteAllowed('Notes/Outside.md', setting), true, setting);
    assert.equal(noteAllowed('Attachments/wa-other/Note.md', setting), true, setting);
  }
  assert.equal(noteAllowed('Attachments/wa/workflows.json', 'Attachments/wa/workflows.json'), false);
  assert.equal(noteAllowed('Note.md', '/workflows.json'), false, 'a diagram at the vault root guards the root notes');
  assert.equal(noteAllowed('Notes/Note.md', '/workflows.json'), true);
  assert.equal(noteAllowed('Notes/Data.json', 'x/workflows.json'), false, 'only Markdown notes');
  assert.equal(noteAllowed(null, 'x/workflows.json'), false);
});

// Review I6: replace a block only when the whole span, fences included, is what was rendered.
test('spliceBlock replaces a verified block and keeps every other line end', () => {
  const t = 'a\r\n```atlas\nsheet: typo\n```\r\nb\n';
  const r = spliceBlock(t, { lineStart: 1, lineEnd: 3 }, 'sheet: ds-bug-fix', 'sheet: typo');
  assert.equal(r.done, true);
  assert.equal(r.text, 'a\r\n```atlas\nsheet: ds-bug-fix\n```\r\nb\n');
});

test('spliceBlock recognizes an atlas block after a backtick code span', () => {
  const text = '```code```\n\n```atlas\nsheet: typo\n```\n';
  assert.deepEqual(spliceBlock(text, { lineStart: 2, lineEnd: 4 }, 'sheet: fixed', 'sheet: typo'), {
    text: '```code```\n\n```atlas\nsheet: fixed\n```\n', done: true,
  });
});

test('spliceBlock compares an indented block with the rendered body', () => {
  const info = { lineStart: 0, lineEnd: 2 };
  const text = '  ```atlas\n  sheet: typo\n  ```\n';
  assert.deepEqual(spliceBlock(text, info, 'sheet: fixed', 'sheet: typo\n'), {
    text: '  ```atlas\n  sheet: fixed\n  ```\n', done: true,
  });

  const changed = '  ```atlas\n   sheet: typo\n  ```\n';
  assert.deepEqual(spliceBlock(changed, info, 'sheet: fixed', 'sheet: typo\n'), { text: changed, done: false });

  const mixed = '   ```atlas\r\n sheet: typo\r\n  \tpath: parent\r\n ```\r\n';
  assert.deepEqual(spliceBlock(mixed, { ...info, lineEnd: 3 }, 'sheet: fixed', 'sheet: typo\n path: parent\n'), {
    text: '   ```atlas\r\n   sheet: fixed\r\n   ```\r\n', done: true,
  });
});

test('spliceBlock keeps the atlas block and following paragraph in the list item', () => {
  const text = '- Workflows\n  ```atlas\r\n  sheet: typo\n  ```\r\n\n  Explanation';
  const result = spliceBlock(text, { lineStart: 1, lineEnd: 3 }, 'sheet: fixed\npath: parent', 'sheet: typo');
  assert.deepEqual(result, {
    text: '- Workflows\n  ```atlas\r\n  sheet: fixed\r\n  path: parent\r\n  ```\r\n\n  Explanation',
    done: true,
  });
});

test('spliceBlock writes nothing when the block changed meanwhile', () => {
  const grown = 'a\n```atlas\nsheet: typo\npath: added\n```\nb\n';
  assert.deepEqual(spliceBlock(grown, { lineStart: 1, lineEnd: 3 }, 'sheet: x', 'sheet: typo'), { text: grown, done: false });
  const moved = 'new line\na\n```atlas\nsheet: typo\n```\n';
  assert.deepEqual(spliceBlock(moved, { lineStart: 1, lineEnd: 3 }, 'sheet: x', 'sheet: typo'), { text: moved, done: false });
  const other = 'a\n```js\nsheet: typo\n```\n';
  assert.deepEqual(spliceBlock(other, { lineStart: 1, lineEnd: 3 }, 'sheet: x', 'sheet: typo'), { text: other, done: false });
  const nested = '````md\n```atlas\nsheet: typo\n```\n````\n';
  assert.deepEqual(spliceBlock(nested, { lineStart: 1, lineEnd: 3 }, 'sheet: x', 'sheet: typo'), { text: nested, done: false }, 'a block inside another fence is an example');
  const short = 'a\n```atlas\nsheet: typo\n';
  assert.deepEqual(spliceBlock(short, { lineStart: 1, lineEnd: 3 }, 'sheet: x', 'sheet: typo'), { text: short, done: false });
});
