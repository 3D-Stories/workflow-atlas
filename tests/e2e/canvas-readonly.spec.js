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

async function mount(page, { readOnly = true, trackListeners = false, sheet = SHEET, sheets = {} } = {}) {
  await page.route('**/__blank.html', (r) => r.fulfill({ contentType: 'text/html', body: BLANK }));
  await page.goto('/__blank.html');
  await page.evaluate(async ({ sheet, readOnly, trackListeners, sheets }) => {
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
    window.__sheets = sheets;
    window.__c = createCanvas(host, { readOnly, onChange: () => { window.__changes++; }, resolveSheet: (id) => window.__sheets[id] || null });
    window.__c.load(JSON.parse(JSON.stringify(sheet)));
  }, { sheet, readOnly, trackListeners, sheets });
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

  // Review I1: fitting a card to its text is drawing, not an edit, so readOnly never reports it.
  test('readOnly: a card that grows to fit its text does not fire onChange', async ({ page }) => {
    const sheet = JSON.parse(JSON.stringify(SHEET));
    sheet.board.nodes[1].sub = 'A long subtitle that wraps over many lines. '.repeat(12);
    await mount(page, { sheet });
    await page.waitForFunction(() => window.__c._settled());
    const tier = await page.evaluate(() => [...document.querySelectorAll('.node')].find((e) => e._node && e._node.id === 'n2').dataset.lod);
    expect(tier).toBe('card');
    const h = await page.evaluate(() => [...document.querySelectorAll('.node')].find((e) => e._node && e._node.id === 'n2')._node.h);
    expect(h).toBeGreaterThan(96);   // the card did grow to fit, so the fitter ran
    expect(await page.evaluate(() => window.__changes)).toBe(0);
  });

  // Review I2: the selection inside a mounted sheet survives a reload with fresh copies of both sheets.
  test('reload keeps a selection inside a mounted sheet', async ({ page }) => {
    const shared = { id: 'shared', title: 'Shared', board: { nodes: [
      { id: 's1', x: 0, y: 0, w: 240, h: 96, title: 'Shared one', status: 'todo' },
      { id: 's2', x: 320, y: 0, w: 240, h: 96, title: 'Shared two', status: 'done' },
    ], edges: [] } };
    const sheet = { id: 'host', title: 'Host', board: { nodes: [
      { id: 'm', x: 0, y: 0, w: 240, h: 96, title: 'Mount', status: 'todo', boardRef: 'shared' },
    ], edges: [] } };
    await mount(page, { sheet, sheets: { shared } });
    await page.evaluate(() => window.__c.focusPath(['m']));
    await page.waitForFunction(() => window.__c._settled() && [...document.querySelectorAll('.node')].some((e) => e._node && e._node.id === 's2'));
    const c = await center(page, 'Shared two');
    await page.mouse.click(c.x, c.y);
    expect(await page.evaluate(() => window.__c.getSelection().node.id)).toBe('s2');
    await page.evaluate(({ sheet, shared }) => {
      const s2 = JSON.parse(JSON.stringify(shared)); s2.title = 'Shared renamed';
      window.__sheets = { shared: s2 };
      window.__c.reload(JSON.parse(JSON.stringify(sheet)));
    }, { sheet, shared });
    await page.waitForFunction(() => window.__c._settled());
    expect(await page.evaluate(() => window.__c.getNav().path)).toEqual(['m']);
    expect(await page.evaluate(() => { const s = window.__c.getSelection(); return s && s.node.id; })).toBe('s2');
  });

  // Review I3: a reload between pointer-down and pointer-up must not throw, and the release
  // still selects the box that was pressed.
  for (const reloads of [1, 2]) {
    test(`a click still selects after ${reloads} ${reloads === 1 ? 'reload' : 'reloads'} during the press`, async ({ page }) => {
      const errors = [];
      page.on('pageerror', (e) => errors.push(e.message));
      await mount(page);
      const a = await center(page, 'First');
      await page.mouse.click(a.x, a.y);
      expect(await page.evaluate(() => window.__c.getSelection().node.id)).toBe('n1');
      const c = await center(page, 'Second');
      await page.mouse.move(c.x, c.y); await page.mouse.down();
      for (let i = 0; i < reloads; i++) {
        await page.evaluate((sheet) => window.__c.reload(JSON.parse(JSON.stringify(sheet))), SHEET);
        await page.waitForFunction(() => window.__c._settled());
      }
      await page.mouse.up();
      await page.waitForTimeout(100);
      expect(errors).toEqual([]);
      expect(await page.evaluate(() => { const s = window.__c.getSelection(); return s && s.node.id; })).toBe('n2');
      expect(await page.evaluate(() => window.__changes)).toBe(0);
    });
  }

  test('a reload closes an open context menu', async ({ page }) => {
    await mount(page);
    const c = await center(page, 'Second');
    await page.mouse.click(c.x, c.y, { button: 'right' });
    await expect(page.locator('.ctx-menu')).toHaveCount(1);
    await page.evaluate((sheet) => window.__c.reload(JSON.parse(JSON.stringify(sheet))), SHEET);
    await expect(page.locator('.ctx-menu')).toHaveCount(0);
  });
});
