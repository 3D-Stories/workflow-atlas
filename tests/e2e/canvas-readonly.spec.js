// canvas.js options used by the Obsidian reader: readOnly, destroy() and reload().
// Each test mounts its own canvas on a blank page served from the test server, so the
// Atlas page's own canvas (and its document listeners) is not in the way.

import { test, expect } from '@playwright/test';

const BLANK = '<!doctype html><html><head><link rel="stylesheet" href="/styles.css"></head><body style="margin:0"></body></html>';

// A root board of 3 nodes and 1 edge. n1 holds a child board of 2 nodes.
const SHEET = {
  id: 'ro-test', title: 'Read-only test',
  board: {
    nodes: [
      { id: 'n1', x: 0, y: 0, w: 240, h: 96, title: 'First', status: 'done',
        board: { nodes: [
          { id: 'c1', x: 0, y: 0, w: 240, h: 96, title: 'Child one', status: 'todo' },
          { id: 'c2', x: 320, y: 0, w: 240, h: 96, title: 'Child two', status: 'partial' },
        ], edges: [] } },
      { id: 'n2', x: 400, y: 0, w: 240, h: 96, title: 'Second', status: 'partial' },
      { id: 'n3', x: 0, y: 260, w: 240, h: 96, title: 'Third', status: 'todo' },
    ],
    edges: [{ from: 'n1', to: 'n2' }],
  },
};

async function mount(page, { readOnly = true, trackListeners = false } = {}) {
  await page.route('**/__blank.html', (r) => r.fulfill({ contentType: 'text/html', body: BLANK }));
  await page.goto('/__blank.html');
  await page.evaluate(async ({ sheet, readOnly, trackListeners }) => {
    if (trackListeners) {
      window.__live = new Map();
      for (const [name, target] of [['document', document], ['window', window]]) {
        const add = target.addEventListener.bind(target), rem = target.removeEventListener.bind(target);
        // count only listeners added by canvas.js (Playwright adds its own input listeners to window)
        target.addEventListener = (type, fn, o) => { if (new Error().stack.includes('/canvas.js')) window.__live.set(`${name}:${type}:${fn.__id ??= Math.random()}`, true); add(type, fn, o); };
        target.removeEventListener = (type, fn, o) => { window.__live.delete(`${name}:${type}:${fn.__id}`); rem(type, fn, o); };
      }
    }
    const { createCanvas } = await import('/canvas.js');
    const host = document.createElement('div');
    host.className = 'canvas';
    host.style.cssText = 'position:absolute;left:0;top:0;width:800px;height:500px';
    const world = document.createElement('div');
    world.className = 'world';
    host.appendChild(world);
    document.body.appendChild(host);
    window.__changes = 0;
    window.__c = createCanvas(host, { readOnly, onChange: () => { window.__changes++; } });
    window.__c.load(JSON.parse(JSON.stringify(sheet)));
  }, { sheet: SHEET, readOnly, trackListeners });
  await page.waitForFunction(() => window.__c._settled() && document.querySelectorAll('.node').length > 0);
}

async function center(page, title) {
  return page.evaluate((t) => {
    const el = [...document.querySelectorAll('.node')].find((e) => e._node && e._node.title === t);
    const r = el.getBoundingClientRect();
    return { x: r.x + r.width / 2, y: r.y + r.height / 2 };
  }, title);
}
const nodeXY = (page, id) => page.evaluate((i) => {
  const n = [...document.querySelectorAll('.node')].find((e) => e._node && e._node.id === i)._node;
  return { x: n.x, y: n.y };
}, id);

test.describe('canvas readOnly', () => {
  test('readOnly: drag, dblclick-empty, context menu and rename change nothing', async ({ page }) => {
    await mount(page);
    const before = await nodeXY(page, 'n2');
    const c = await center(page, 'Second');
    await page.mouse.move(c.x, c.y); await page.mouse.down();
    await page.mouse.move(c.x + 100, c.y + 40, { steps: 8 }); await page.mouse.up();
    expect(await nodeXY(page, 'n2')).toEqual(before);

    await page.mouse.dblclick(760, 470);
    expect(await page.evaluate(() => window.__c._nodeCount())).toBe(3);

    await page.mouse.click(c.x, c.y, { button: 'right' });
    const items = await page.locator('.ctx-item').allTextContents();
    expect(items.join('|')).not.toMatch(/Rename|Delete|Add/);
    await page.keyboard.press('Escape');

    await page.evaluate(() => window.__c.setEditing(true));
    await page.mouse.dblclick(c.x, c.y - 20);
    expect(await page.locator('[contenteditable="true"]').count()).toBe(0);
    expect(await page.evaluate(() => window.__changes)).toBe(0);
  });

  test('readOnly: left-drag on empty space pans', async ({ page }) => {
    await mount(page);
    const x0 = await page.evaluate(() => window.__c._cam().x);
    await page.mouse.move(700, 450); await page.mouse.down();
    await page.mouse.move(790, 450, { steps: 10 }); await page.mouse.up();
    const x1 = await page.evaluate(() => window.__c._cam().x);
    expect(x1 - x0).toBeGreaterThan(70);
    expect(await page.locator('.marquee-box:visible').count()).toBe(0);
  });

  test('readOnly: Space is ignored until the map has focus', async ({ page }) => {
    await mount(page);
    const prevented = await page.evaluate(() => new Promise((res) => {
      window.addEventListener('keydown', (e) => setTimeout(() => res(e.defaultPrevented)), { once: true });
      document.body.focus();
      document.body.dispatchEvent(new KeyboardEvent('keydown', { code: 'Space', key: ' ', bubbles: true, cancelable: true }));
    }));
    expect(prevented).toBe(false);
  });

  test('reload keeps camera, focus and selection', async ({ page }) => {
    await mount(page);
    await page.evaluate(() => window.__c.focusPath(['n1']));
    await page.waitForFunction(() => window.__c._settled() && [...document.querySelectorAll('.node')].some((e) => e._node && e._node.id === 'c1'));
    const c = await center(page, 'Child one');
    await page.mouse.click(c.x, c.y);
    expect(await page.evaluate(() => window.__c.getSelection().node.id)).toBe('c1');
    const cam0 = await page.evaluate(() => window.__c._cam());
    await page.evaluate((sheet) => {
      const copy = JSON.parse(JSON.stringify(sheet));
      copy.board.nodes[0].board.nodes[0].title = 'Child one renamed';
      window.__c.reload(copy);
    }, SHEET);
    await page.waitForFunction(() => window.__c._settled());
    expect(await page.evaluate(() => window.__c._cam())).toEqual(cam0);
    expect(await page.evaluate(() => window.__c.getNav().path)).toEqual(['n1']);
    expect(await page.evaluate(() => window.__c.getSelection().node.title)).toBe('Child one renamed');
    await expect(page.locator('.node', { hasText: 'Child one renamed' })).toHaveCount(1);
    expect(await page.evaluate(() => window.__changes)).toBe(0);
  });

  test('reload falls back when the focused node was removed', async ({ page }) => {
    await mount(page);
    await page.evaluate(() => window.__c.focusPath(['n1']));
    await page.waitForFunction(() => window.__c._settled() && window.__c.getNav().path.length === 1);
    const c = await center(page, 'Child one');
    await page.mouse.click(c.x, c.y);
    await page.evaluate((sheet) => {
      const copy = JSON.parse(JSON.stringify(sheet));
      copy.board.nodes.shift();
      copy.board.edges = [];
      window.__c.reload(copy);
    }, SHEET);
    await page.waitForFunction(() => window.__c._settled());
    expect(await page.evaluate(() => window.__c.getNav().path)).toEqual([]);
    expect(await page.evaluate(() => window.__c.getSelection())).toBe(null);
    expect(await page.evaluate(() => window.__c._nodeCount())).toBeGreaterThan(0);
  });

  test('destroy removes document and window listeners', async ({ page }) => {
    await mount(page, { trackListeners: true });
    const c = await center(page, 'Second');
    await page.mouse.click(c.x, c.y, { button: 'right' });   // opens the menu: adds capture listeners
    expect(await page.evaluate(() => window.__live.size)).toBeGreaterThan(0);
    await page.evaluate(() => window.__c.destroy());
    await page.waitForTimeout(300);
    expect(await page.evaluate(() => [...window.__live.keys()])).toEqual([]);
    expect(await page.evaluate(() => window.__c._settled())).toBe(true);
    expect(await page.locator('.node').count()).toBe(0);
  });
});
