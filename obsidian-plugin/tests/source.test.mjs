// The plugin must never write the diagram files. This scans the source: every method called
// on a vault, adapter or fileManager must be a read-only one, except the single vault.process
// in convert-modal.js, which edits notes only.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, readdirSync } from 'node:fs';

const SRC = new URL('../src/', import.meta.url);
const files = readdirSync(SRC).filter((f) => f.endsWith('.js'));
const READ_ONLY = new Set(['read', 'cachedRead', 'exists', 'stat', 'list', 'on', 'offref', 'getMarkdownFiles', 'getFiles', 'getAbstractFileByPath']);
const CALL = /\b(vault|adapter|fileManager)\s*\.\s*(\w+)\s*\(/g;
const source = (f) => readFileSync(new URL(f, SRC), 'utf8').replace(/\/\/.*$/gm, '');

test('only read-only calls on the vault, adapter or fileManager', () => {
  assert.ok(files.length >= 10, `found ${files.length} source files`);
  const found = [];
  for (const f of files) {
    const text = source(f);
    for (const m of text.matchAll(CALL)) {
      if (READ_ONLY.has(m[2]) && m[1] !== 'fileManager') continue;
      if (f === 'convert-modal.js' && m[1] === 'vault' && m[2] === 'process') continue;
      found.push(`${f}:${text.slice(0, m.index).split('\n').length} ${m[0]}`);
    }
  }
  assert.deepEqual(found, []);
});

test('no module keeps the vault or adapter under another name', () => {
  for (const f of files) assert.doesNotMatch(source(f), /=\s*[\w.]*\b(vault|adapter)\s*[;,\n]/, f);
});

test('the one vault.process call refuses anything but a note outside the diagram folder', () => {
  const text = source('convert-modal.js');
  assert.equal((text.match(/vault\.process\s*\(/g) || []).length, 1);
  assert.match(text, /if \(!isNoteFile\(file, settings\)\) throw/);
});
