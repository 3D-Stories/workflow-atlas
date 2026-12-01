// buildCss turns the Atlas page's canvas styles into rules scoped under .atlas-reader,
// so the plugin never styles anything else in Obsidian.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { buildCss, topLevelBlocks } from '../scripts/build-css.mjs';

const atlasCss = readFileSync(new URL('../../styles.css', import.meta.url), 'utf8');
const readerCss = readFileSync(new URL('../src/reader.css', import.meta.url), 'utf8');

test('every rule sits inside one .atlas-reader block', () => {
  const out = buildCss(atlasCss, readerCss);
  const blocks = topLevelBlocks(out);
  assert.equal(blocks.length, 1);
  assert.equal(blocks[0].prelude.trim(), '.atlas-reader');
});

test('no page-wide selector survives', () => {
  const out = buildCss(atlasCss, readerCss).replace(/\/\*[\s\S]*?\*\//g, '');
  assert.doesNotMatch(out, /(^|[\s,{}])(:root|html|body)\b/);
  assert.doesNotMatch(out, /\.board-sheet|\.toolbar\b|\.tool\b|#sh-title|\.sh-[a-z]/);
});

test('the Atlas variables are defined on .atlas-reader itself', () => {
  const out = buildCss(atlasCss, readerCss);
  const self = out.match(/\n\s*&\s*\{([^}]*)\}/);
  assert.ok(self, 'an "& { ... }" rule holds the variables');
  for (const v of ['--bg', '--panel', '--panel-2', '--hair', '--edge', '--ink', '--muted', '--faint', '--shared']) {
    assert.match(self[1], new RegExp(`${v}\\s*:`), `${v} is defined`);
  }
});

test('the canvas rules are kept', () => {
  const out = buildCss(atlasCss, readerCss);
  for (const sel of ['.canvas {', '.node {', '.edges path.edge {', '.ctx-menu {']) assert.ok(out.includes(sel), sel);
});

test('a missing banner fails loudly', () => {
  assert.throws(() => buildCss(atlasCss.replace('Infinite canvas', 'Something else'), readerCss), /Infinite canvas/);
  assert.throws(() => buildCss(atlasCss.replace('Embedded look', 'Something else'), readerCss), /Embedded look/);
});
