// Builds main.js (the plugin) and styles.css (the scoped canvas styles).
// `node esbuild.config.mjs --harness` builds the browser test page's bundle instead, with
// `obsidian` replaced by tests/harness/obsidian-stub.js.
import { build } from 'esbuild';
import { readFileSync, writeFileSync } from 'node:fs';
import { buildCss } from './scripts/build-css.mjs';

const here = (p) => new URL(p, import.meta.url).pathname;
const harness = process.argv.includes('--harness');

await build({
  entryPoints: [here(harness ? 'tests/harness/entry.js' : 'src/main.js')],
  bundle: true,
  format: harness ? 'esm' : 'cjs',
  platform: 'browser',
  target: 'es2022',
  external: harness ? [] : ['obsidian', 'electron'],
  alias: harness ? { obsidian: here('tests/harness/obsidian-stub.js') } : {},
  outfile: here(harness ? 'tests/harness/out.js' : 'main.js'),
  logLevel: 'warning',
});

const css = buildCss(readFileSync(here('../styles.css'), 'utf8'), readFileSync(here('src/reader.css'), 'utf8'));
writeFileSync(here('styles.css'), css);
console.log(harness ? 'built tests/harness/out.js and styles.css' : 'built main.js and styles.css');
