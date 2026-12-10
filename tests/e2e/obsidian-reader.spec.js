// The Obsidian reader plugin, run in a browser page against a stub of the `obsidian` module
// (obsidian-plugin/tests/harness). It proves the block view, not the real Obsidian app: the
// real-app check is the owner's install step. Needs `npm install` in obsidian-plugin/ first.
import { test, expect } from '@playwright/test';
import { execFileSync } from 'node:child_process';
import { readFileSync, existsSync } from 'node:fs';
import path from 'node:path';

const PLUGIN = path.join(process.cwd(), 'obsidian-plugin');
const HARNESS = path.join(PLUGIN, 'tests/harness');

test.beforeAll(() => {
  if (!existsSync(path.join(PLUGIN, 'node_modules/esbuild'))) throw new Error('Run "npm install" in obsidian-plugin/ first: the harness build needs esbuild.');
  execFileSync(process.execPath, [path.join(PLUGIN, 'esbuild.config.mjs'), '--harness'], { stdio: 'pipe' });
});

async function open(page, prepare) {
  await page.route('**/__reader.html', (r) => r.fulfill({ contentType: 'text/html', body: readFileSync(path.join(HARNESS, 'page.html'), 'utf8') }));
  await page.route('**/__reader.js', (r) => r.fulfill({ contentType: 'text/javascript', body: readFileSync(path.join(HARNESS, 'out.js'), 'utf8') }));
  await page.route('**/__reader.css', (r) => r.fulfill({ contentType: 'text/css', body: readFileSync(path.join(PLUGIN, 'styles.css'), 'utf8') }));
  await page.goto('/__reader.html');
  await page.waitForFunction(() => window.__ready);
  if (prepare) await page.evaluate(prepare);
  await page.evaluate(() => { window.__baseline = window.__live.size; return window.__harness.mountAll(); });
  await page.waitForFunction(() => document.querySelectorAll('#block-a .node').length > 0 && document.querySelectorAll('#block-b .node').length > 0);
  await page.waitForFunction(() => window.__harness.children.every((c) => !c.canvas || c.canvas._settled()));
}
const block = (page, id) => page.evaluate((i) => window.__harness.children.findIndex((c) => c.containerEl.closest(`#${i}`)), id);
const cam = (page, i) => page.evaluate((k) => window.__harness.children[k].canvas._cam(), i);
const noteTop = (page) => page.evaluate(() => document.getElementById('note').scrollTop);

test.describe('Obsidian reader', () => {
  test('each block draws its own sheet', async ({ page }) => {
    await open(page);
    await expect(page.locator('#block-a .atlas-reader')).toHaveAttribute('aria-label', 'Bug fix');
    await expect(page.locator('#block-b .atlas-reader')).toHaveAttribute('aria-label', 'Proof ladder');
    await expect(page.locator('#block-a .node', { hasText: 'Find the cause' })).toHaveCount(1);
    await expect(page.locator('#block-b .node', { hasText: 'Live check' })).toHaveCount(1);
    await expect(page.locator('#block-b .node', { hasText: 'Find the cause' })).toHaveCount(0);
  });

  test('the outline lists the sheet, and a click zooms the map', async ({ page }) => {
    await open(page);
    const a = await block(page, 'block-a');
    await page.locator('#block-a .ar-btn', { hasText: 'Outline' }).click();
    await expect(page.locator('#block-a .ar-outline .ar-row', { hasText: 'Reproduce' })).toHaveCount(1);
    await expect(page.locator('#block-a .ar-outline .ar-row', { hasText: 'Find the cause' })).toContainText('Done');
    const before = await cam(page, a);
    await page.locator('#block-a .ar-outline .ar-row', { hasText: 'Reproduce' }).click();
    await page.waitForFunction((k) => window.__harness.children[k].canvas.getNav().path.join('/') === 'find/repro', a);
    expect(await cam(page, a)).not.toEqual(before);
  });

  test('the wheel over the map zooms it and the note stays put', async ({ page }) => {
    await open(page);
    const a = await block(page, 'block-a');
    const box = await page.locator('#block-a .canvas').boundingBox();
    const top0 = await noteTop(page), cam0 = await cam(page, a);
    await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2);
    await page.mouse.wheel(0, -200);
    await page.waitForTimeout(200);
    expect(await noteTop(page)).toBe(top0);
    expect((await cam(page, a)).zoom).not.toBe(cam0.zoom);
  });

  test('the wheel beside the map scrolls the note and the camera stays', async ({ page }) => {
    await open(page);
    const a = await block(page, 'block-a');
    await page.locator('#beside').scrollIntoViewIfNeeded();   // the block above fills the pane
    const box = await page.locator('#beside').boundingBox();
    const top0 = await noteTop(page), cam0 = await cam(page, a);
    await page.mouse.move(box.x + 20, box.y + box.height / 2);
    await page.mouse.wheel(0, 300);
    await page.waitForTimeout(300);
    expect(await noteTop(page)).toBeGreaterThan(top0);
    expect(await cam(page, a)).toEqual(cam0);
  });

  test('a file change redraws both blocks and keeps each camera', async ({ page }) => {
    await open(page);
    const a = await block(page, 'block-a'), b = await block(page, 'block-b');
    await page.locator('#block-b .canvas').scrollIntoViewIfNeeded();
    const initialB = await cam(page, b);
    const box = await page.locator('#block-b .canvas').boundingBox();
    await page.mouse.move(box.x + 30, box.y + box.height - 20); await page.mouse.down();
    await page.mouse.move(box.x + 110, box.y + box.height - 20, { steps: 6 }); await page.mouse.up();
    const camA = await cam(page, a), camB = await cam(page, b);
    expect(camB).not.toEqual(initialB);
    await page.evaluate(() => {
      const d = JSON.parse(window.__harness.files[window.__harness.DIAGRAM]);
      d.sheets[0].board.nodes[2].title = 'Ship it now';
      d.sheets[1].board.nodes[1].title = 'Live check done';
      window.__harness.setFile(JSON.stringify(d));
    });
    await expect(page.locator('#block-a .node', { hasText: 'Ship it now' })).toHaveCount(1);
    await expect(page.locator('#block-b .node', { hasText: 'Live check done' })).toHaveCount(1);
    expect(await cam(page, a)).toEqual(camA);
    expect(await cam(page, b)).toEqual(camB);
  });

  test('bad JSON keeps the map and says why', async ({ page }) => {
    await open(page);
    await page.evaluate(() => window.__harness.setFile('{"sheets": ['));
    await expect(page.locator('#block-a .ar-warn')).toContainText('workflows.json');
    await expect(page.locator('#block-a .node', { hasText: 'Find the cause' })).toHaveCount(1);
  });

  test('unloading the blocks leaves no listeners, and Space in a field is untouched', async ({ page }) => {
    await open(page);
    expect(await page.evaluate(() => window.__live.size)).toBeGreaterThan(await page.evaluate(() => window.__baseline));
    await page.evaluate(() => window.__harness.unloadAll());
    expect(await page.evaluate(() => window.__live.size)).toBe(await page.evaluate(() => window.__baseline));
    expect(await page.evaluate(() => window.__harness.app.vault.__handlerCount())).toBe(4);
    await expect(page.locator('.atlas-reader, .atlas-reader-pane')).toHaveCount(0);
    const prevented = await page.evaluate(() => new Promise((res) => {
      const f = document.getElementById('field'); f.focus();
      window.addEventListener('keydown', (e) => setTimeout(() => res(e.defaultPrevented)), { once: true });
      f.dispatchEvent(new KeyboardEvent('keydown', { code: 'Space', key: ' ', bubbles: true, cancelable: true }));
    }));
    expect(prevented).toBe(false);
  });

  // Review I11: a good file with no sheets is a finished read, so the block says the sheet is gone.
  test('deleting the last sheet shows E1 instead of the old map', async ({ page }) => {
    await open(page);
    await page.evaluate(() => window.__harness.setFile('{"sheets": []}'));
    await expect(page.locator('#block-a .ar-error')).toContainText('Sheet not found: ds-bug-fix');
    await expect(page.locator('#block-a .node')).toHaveCount(0);
  });

  // Review I12: a slow read of the old diagram path must not overwrite the new path's map.
  test('after a path change, a late read of the old file does not redraw the block', async ({ page }) => {
    await open(page);
    await page.evaluate(async () => {
      const { app, plugin, files, DIAGRAM } = window.__harness;
      const titled = (title) => { const d = JSON.parse(files[DIAGRAM]); d.sheets.find((s) => s.id === 'ds-bug-fix').title = title; return JSON.stringify(d); };
      app.vault.__set('old/workflows.json', titled('Old title'), 'create');
      app.vault.__set('new/workflows.json', titled('New title'), 'create');
      const read = app.vault.adapter.read;
      let release; window.__releaseOld = new Promise((r) => { release = r; }); window.__release = release;
      app.vault.adapter.read = async (p) => { if (p === 'old/workflows.json') await window.__releaseOld; return read(p); };
      plugin.settings.diagramPath = 'old/workflows.json'; plugin.resetStore();
      plugin.settings.diagramPath = 'new/workflows.json'; plugin.resetStore();
    });
    await expect(page.locator('#block-a .atlas-reader')).toHaveAttribute('aria-label', 'New title');
    await page.evaluate(() => window.__release());
    await page.waitForTimeout(300);
    await expect(page.locator('#block-a .atlas-reader')).toHaveAttribute('aria-label', 'New title');
  });

  test('a mistyped sheet shows E1 with a close name', async ({ page }) => {
    await open(page);
    await expect(page.locator('#block-c .ar-error')).toContainText('ds-bug-fx');
    await expect(page.locator('#block-c .ar-error')).toContainText('ds-bug-fix');
    await expect(page.locator('#block-c .ar-error .ar-btn', { hasText: 'Insert workflow' })).toHaveCount(1);
  });

  test('a missing box shows E2, and Open the parent shows the map', async ({ page }) => {
    await open(page);
    await expect(page.locator('#block-d .ar-error')).toContainText('nope');
    await page.locator('#block-d .ar-btn', { hasText: 'Open the parent' }).click();
    await expect(page.locator('#block-d .node', { hasText: 'Reproduce' })).toHaveCount(1);
  });

  test('Open in Atlas says when the server is not running', async ({ page }) => {
    await open(page);
    await page.route('http://localhost:5174/**', (r) => r.abort());
    await page.locator('#block-a .ar-btn', { hasText: 'Open in Atlas' }).click();
    await expect(page.locator('#block-a .ar-note')).toContainText('not running');
    expect(await page.evaluate(() => window.__opened || null)).toBe(null);
  });

  test('Open in Atlas opens the Web viewer at the sheet and focus path', async ({ page }) => {
    await open(page);
    await page.route('http://localhost:5174/api/health', (r) => r.fulfill({ status: 200, body: '{"ok":true}', headers: { 'access-control-allow-origin': '*' } }));
    const a = await block(page, 'block-a');
    await page.evaluate((k) => window.__harness.children[k].canvas.focusPath(['find']), a);
    await page.locator('#block-a .ar-btn', { hasText: 'Open in Atlas' }).click();
    await page.waitForFunction(() => window.__opened);
    expect(await page.evaluate(() => window.__opened)).toEqual({ type: 'webviewer', state: { url: 'http://localhost:5174/index.html?p=workflows#ds-bug-fix/find', navigate: true } });
  });

  // Acceptance review: Insert must start the block on its own line, and must not write into a
  // note in the diagram's folder (or into the diagram itself, when its path ends in .md).
  const insertInto = (page, notePath, line, ch) => page.evaluate(async ({ notePath, line, ch }) => {
    window.__notices = [];
    let text = line, calls = 0;
    const editor = {
      getCursor: () => ({ line: 0, ch }), getLine: () => text,
      replaceSelection: (s) => { calls++; text = text.slice(0, ch) + s + text.slice(ch); },
    };
    await window.__harness.app.__commands.get('insert-workflow').editorCallback(editor, { file: { path: notePath } });
    const item = document.querySelector('.modal .suggestion-item');
    if (item) item.click();
    return { text, calls, picker: !!item, notices: window.__notices };
  }, { notePath, line, ch });

  test('Insert starts the block on its own line', async ({ page }) => {
    await open(page);
    const r = await insertInto(page, 'Notes/Test.md', 'Before after', 6);
    expect(r.text).toMatch(/^Before\n```atlas\nsheet: [^\n]+\n```\n after$/);
  });

  test('Insert writes nothing into a note in the diagram folder', async ({ page }) => {
    await open(page);
    const dir = await page.evaluate(() => window.__harness.DIAGRAM.replace(/\/[^/]+$/, ''));
    const r = await insertInto(page, `${dir}/Readme.md`, 'x', 1);
    expect(r).toMatchObject({ text: 'x', calls: 0, picker: false });
    expect(r.notices.join(' ')).toContain('open a note first');
  });

});

test.describe('Obsidian reader layout regressions', () => {
  test('a short paragraph after a top map remains scrollable', async ({ page }) => {
    await open(page, () => {
      document.getElementById('block-f').insertAdjacentHTML('afterend', '<p id="after-map" style="height:80px">Text after the map.</p>');
    });
    const layout = await page.locator('#solo').evaluate((frame) => ({
      bottom: frame.getBoundingClientRect().top + frame.clientTop + frame.clientHeight,
      overflow: frame.scrollHeight - frame.clientHeight,
    }));
    const map = await rootBox(page, 'block-f');
    near(map.y + map.height, layout.bottom - GUTTER);
    expect(layout.overflow).toBeGreaterThan(0);
    await page.locator('#after-map').scrollIntoViewIfNeeded();
    expect(await page.locator('#solo').evaluate((frame) => frame.scrollTop)).toBeGreaterThan(0);
  });

  test('the second map resizes when the first map becomes an error panel', async ({ page }) => {
    await open(page);
    const frame = await frameBox(page);
    const lower = await rootBox(page, 'block-b');
    near(lower.height, frame.height - 2 * GUTTER);
    await page.evaluate(() => {
      const { files, DIAGRAM, setFile } = window.__harness;
      const diagram = JSON.parse(files[DIAGRAM]);
      diagram.sheets.shift();
      setFile(JSON.stringify(diagram));
    });
    await expect(page.locator('#block-a .ar-error')).toBeVisible();
    expect((await rootBox(page, 'block-b')).y - frame.top).toBeLessThan(frame.height / 2);
    await expect.poll(async () => {
      const second = await rootBox(page, 'block-b');
      return Math.abs(second.y + second.height - (frame.top + frame.height - GUTTER));
    }).toBeLessThan(2);
  });

  test('an empty map click still allows a resize to refit', async ({ page }) => {
    await open(page);
    const a = await block(page, 'block-a');
    const viewport = page.locator('#block-a .canvas');
    await viewport.click({ position: { x: 16, y: 40 } });
    const before = await cam(page, a);
    await page.locator('#note').evaluate((frame) => { frame.style.width = '650px'; });
    await expect.poll(async () => (await rootBox(page, 'block-a')).width).toBeLessThan(800);
    const after = await cam(page, a);
    await page.locator('#block-a .ar-btn', { hasText: 'Fit' }).click();
    const fitted = await cam(page, a);
    expect(fitted).not.toEqual(before);
    expect(after).toEqual(fitted);
  });

  test('expanding the pane reveals culled cards without moving a panned camera', async ({ page }) => {
    await open(page, () => { document.getElementById('lp').style.width = '320px'; });
    const e = await block(page, 'block-e');
    const viewport = page.locator('#block-e .canvas');
    await viewport.scrollIntoViewIfNeeded();
    const box = await viewport.boundingBox();
    const before = await cam(page, e);
    for (let i = 0; i < 3; i++) {
      await page.mouse.move(box.x + 20, box.y + 60);
      await page.mouse.down();
      await page.mouse.move(box.x + 245, box.y + 60, { steps: 5 });
      await page.mouse.up();
    }
    const card = viewport.locator('.node').filter({ hasText: 'Live check' });
    await expect(card).toBeHidden();
    await expect(card).toHaveCount(1);
    await page.waitForFunction(() => document.querySelector('#block-e .world').style.willChange === 'auto');
    const panned = await cam(page, e);
    expect(panned.x).toBeGreaterThan(before.x + 450);
    await page.locator('#lp').evaluate((frame) => { frame.style.width = '1100px'; });
    await expect.poll(async () => (await rootBox(page, 'block-e')).width).toBeGreaterThan(1000);
    expect(await cam(page, e)).toEqual(panned);
    await expect(card).toBeVisible();
  });

  test('a detached Live Preview widget gets its original inline styles back', async ({ page }) => {
    await open(page, () => {
      const widget = document.getElementById('block-e');
      widget.style.setProperty('width', '430px', 'important');
      widget.style.setProperty('max-width', '70%');
      widget.style.setProperty('margin-left', '11px');
      widget.style.setProperty('color', 'red');
      window.__widgetStyle = widget.getAttribute('style');
    });
    const e = await block(page, 'block-e');
    await expect(page.locator('#block-e')).toHaveCSS('max-width', 'none');
    await page.locator('#lp').evaluate((frame) => { frame.style.width = '700px'; });
    await expect.poll(async () => (await rootBox(page, 'block-e')).width).toBeLessThan(800);
    const expected = await page.evaluate(() => window.__widgetStyle);
    const restored = await page.evaluate((index) => {
      const widget = document.getElementById('block-e');
      widget.remove();
      window.__harness.children[index].unload();
      return widget.getAttribute('style');
    }, e);
    const properties = (style) => style.split(';').map((property) => property.trim()).filter(Boolean).sort();
    expect(properties(restored)).toEqual(properties(expected));
    await expect(page.locator('#lp')).not.toHaveClass(/atlas-reader-pane/);
    await expect(page.locator('#lp .inline-title')).toBeVisible();
    await expect(page.locator('#lp .cm-content')).toHaveCSS('padding-bottom', '576px');
  });

  test('opening the outline leaves its toggle usable in a narrow pane', async ({ page }) => {
    await open(page, () => { document.getElementById('note').style.width = '240px'; });
    const toggle = page.locator('#block-a .ar-btn', { hasText: 'Outline' });
    await toggle.click();
    await expect(toggle).toHaveAttribute('aria-pressed', 'true');
    const box = await toggle.boundingBox();
    expect(await toggle.evaluate((el, { x, y }) => el.contains(document.elementFromPoint(x, y)), {
      x: box.x + box.width / 2, y: box.y + box.height / 2,
    })).toBe(true);
    await toggle.click();
    await expect(toggle).toHaveAttribute('aria-pressed', 'false');
  });

  test('an atlas map changes only its own note title and bottom padding', async ({ page }) => {
    await open(page, () => {
      const atlasNote = document.getElementById('solo');
      const otherNote = (id) => {
        const note = document.createElement('div');
        note.className = 'markdown-preview-view';
        note.id = id;
        note.innerHTML = '<div class="markdown-preview-sizer" style="padding-bottom:40px"><div class="mod-header"><div class="inline-title">Other note</div></div></div>';
        return note;
      };
      const outer = otherNote('outer-note');
      atlasNote.before(outer);
      outer.firstElementChild.append(atlasNote);
      atlasNote.firstElementChild.append(otherNote('embedded-note'));
    });
    await expect(page.locator('#solo > .markdown-preview-sizer > .mod-header > .inline-title')).toBeHidden();
    await expect(page.locator('#solo > .markdown-preview-sizer')).toHaveCSS('padding-bottom', '0px');
    for (const id of ['outer-note', 'embedded-note']) {
      await expect(page.locator(`#${id} > .markdown-preview-sizer > .mod-header > .inline-title`)).toBeVisible();
      await expect(page.locator(`#${id} > .markdown-preview-sizer`)).toHaveCSS('padding-bottom', '40px');
    }
  });
});

// The owner's ask (2026-12-01): the map fills the whole note pane, not the readable text column.
const GUTTER = 12;
const frameBox = (page) => page.evaluate(() => {
  const f = document.getElementById('note'), r = f.getBoundingClientRect();
  return { left: r.left + f.clientLeft, top: r.top + f.clientTop, width: f.clientWidth, height: f.clientHeight };
});
const rootBox = (page, id) => page.locator(`#${id} .atlas-reader`).boundingBox();
const near = (a, b) => expect(Math.abs(a - b)).toBeLessThan(2);

test.describe('Obsidian reader fills the pane', () => {
  test('a block spans the pane width, not the text column', async ({ page }) => {
    await open(page);
    const f = await frameBox(page), r = await rootBox(page, 'block-a');
    near(r.x, f.left + GUTTER);
    near(r.width, f.width - 2 * GUTTER);
    const map = await page.locator('#block-a .canvas').boundingBox();
    near(map.width, r.width - 2);   // the map takes the block's whole width, inside its border
  });

  test('a block near the top reaches the bottom of the pane', async ({ page }) => {
    await open(page);
    const f = await frameBox(page), r = await rootBox(page, 'block-a');
    near(r.y + r.height, f.top + f.height - GUTTER);
  });

  test('a block lower in the note is as tall as the pane', async ({ page }) => {
    await open(page);
    const f = await frameBox(page), r = await rootBox(page, 'block-b');
    near(r.height, f.height - 2 * GUTTER);
  });

  test('a block follows the pane when it resizes, and refits an unmoved map', async ({ page }) => {
    await open(page);
    const a = await block(page, 'block-a');
    const cam0 = await cam(page, a);
    await page.evaluate(() => { document.getElementById('note').style.width = '800px'; });
    await page.waitForFunction(() => document.querySelector('#block-a .atlas-reader').getBoundingClientRect().width < 1000);
    const f = await frameBox(page), r = await rootBox(page, 'block-a');
    near(r.width, f.width - 2 * GUTTER);
    expect(await cam(page, a)).not.toEqual(cam0);
  });

  test('the outline stays inside the block', async ({ page }) => {
    await open(page);
    await page.evaluate(() => { document.getElementById('note').style.height = '360px'; });
    await page.waitForFunction(() => document.querySelector('#block-b .atlas-reader').getBoundingClientRect().height < 360);
    await page.evaluate(() => {   // 30 more boxes: an outline list taller than the map
      const d = JSON.parse(window.__harness.files[window.__harness.DIAGRAM]);
      for (let i = 0; i < 30; i++) d.sheets[1].board.nodes.push({ id: `extra-${i}`, title: `Extra ${i}`, x: 2000, y: i * 120, status: 'todo' });
      window.__harness.setFile(JSON.stringify(d));
    });
    await page.waitForFunction(() => window.__harness.plugin.getStore().state.sheets[1].board.nodes.length > 30);
    const before = await rootBox(page, 'block-b');
    await page.locator('#block-b .ar-btn', { hasText: 'Outline' }).click();
    await expect(page.locator('#block-b .ar-outline .ar-row', { hasText: 'Extra 29' })).toHaveCount(1);
    const after = await rootBox(page, 'block-b'), out = await page.locator('#block-b .ar-outline').boundingBox();
    near(after.height, before.height);
    expect(out.y + out.height).toBeLessThanOrEqual(after.y + after.height + 1);
  });

  test('in Live Preview the block spans the pane and is not clipped to the text column', async ({ page }) => {
    await open(page);
    await page.locator('#lp').scrollIntoViewIfNeeded();
    const f = await page.evaluate(() => {
      const el = document.getElementById('lp'), r = el.getBoundingClientRect();
      return { left: r.left + el.clientLeft, width: el.clientWidth };
    });
    const r = await rootBox(page, 'block-e');
    near(r.x, f.left + GUTTER);
    near(r.width, f.width - 2 * GUTTER);
    // The bar's left end and the map's right end are drawn, not clipped away.
    const hit = (x, y) => page.evaluate(([px, py]) => !!document.elementFromPoint(px, py)?.closest('#block-e .atlas-reader'), [x, y]);
    expect(await hit(r.x + 8, r.y + 12)).toBe(true);
    expect(await hit(r.x + r.width - 8, r.y + r.height / 2)).toBe(true);
  });

  // The owner's ask (2026-12-01): no title bar, the title lives in the Atlas sheet itself.
  test('the block has no title bar, and its buttons float on the map', async ({ page }) => {
    await open(page);
    await expect(page.locator('#block-a .ar-bar, #block-a .ar-title, #block-a .ar-counts')).toHaveCount(0);
    const map = await page.locator('#block-a .canvas').boundingBox();
    const r = await rootBox(page, 'block-a');
    near(map.y, r.y + 1);   // the map starts at the top of the block, inside its border
    for (const name of ['Fit', 'Outline', 'Open in Atlas']) {
      const b = await page.locator('#block-a .ar-btn', { hasText: name }).boundingBox();
      expect(b.y).toBeGreaterThanOrEqual(map.y);
      expect(b.x + b.width).toBeLessThanOrEqual(map.x + map.width);
    }
    await page.locator('#block-a .ar-btn', { hasText: 'Fit' }).click();   // still clickable over the map
  });

  test('a note holding only a block does not scroll, in either view', async ({ page }) => {
    await open(page);
    for (const id of ['solo', 'lp']) {
      const over = await page.evaluate((i) => { const f = document.getElementById(i); return f.scrollHeight - f.clientHeight; }, id);
      expect(over, id).toBeLessThanOrEqual(0);
    }
    const f = await page.evaluate(() => { const el = document.getElementById('solo'); return el.clientHeight; });
    const r = await rootBox(page, 'block-f');
    expect(r.height).toBeGreaterThan(f * 0.6);   // it still fills most of the pane
  });

  // The owner's ask (2026-12-01): a note holding a map does not show its own big title.
  test('a note holding a block hides its inline title, in either view', async ({ page }) => {
    await open(page);
    await expect(page.locator('#solo .inline-title')).toBeHidden();
    await expect(page.locator('#lp .inline-title')).toBeHidden();
    const f = await page.evaluate(() => { const el = document.getElementById('solo'), r = el.getBoundingClientRect(); return { top: r.top + el.clientTop, height: el.clientHeight }; });
    const r = await rootBox(page, 'block-f');
    expect(r.y - f.top).toBeLessThan(80);   // the map starts near the top of the pane
  });
});
