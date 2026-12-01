// Embedded look: inside a frame (an Obsidian note), both views switch to Flexoki greys, a
// dark scrollbar and a slimmer left rail. Opened on their own, they look exactly as before.

import { test, expect } from '@playwright/test';

const PAGES = ['/index.html', '/algorithms.html'];
const MARKS = ['#5c6573', '#38424f'];   // status-mark colours, the same in and out of a frame
const rgb = (hex) => `rgb(${[1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16)).join(', ')})`;

const look = (frame) => frame.evaluate(() => {
  const html = document.documentElement;
  const cs = (el) => getComputedStyle(el);
  const sub = document.querySelector('.tb-sub');
  return {
    embedded: html.classList.contains('embedded'),
    bg: cs(document.body).backgroundColor,
    scheme: cs(html).colorScheme,
    rail: cs(html).getPropertyValue('--rail').trim(),
    subShown: !!sub && cs(sub).display !== 'none',
    done: cs(html).getPropertyValue('--done').trim(),
    // status marks drawn from the greys: 'untested' and a node with no status
    marks: ['dot idle', 'node-dot'].map((cls) => {
      const el = document.createElement('span'); el.className = cls; document.body.appendChild(el);
      const c = cs(el).backgroundColor; el.remove(); return c;
    }),
  };
});

for (const path of PAGES) {
  test(`${path} on its own keeps its own look`, async ({ page }) => {
    await page.goto(path);
    await page.waitForSelector('.titleblock');
    const l = await look(page);
    expect(l.embedded).toBe(false);
    expect(l.bg).toBe(rgb('#0f1216'));
    expect(l.rail).toBe('280px');
    expect(l.subShown).toBe(true);
    expect(l.marks).toEqual(MARKS.map(rgb));
  });

  test(`${path} inside a frame takes the embedded look`, async ({ page, baseURL }) => {
    await page.setContent(`<iframe src="${baseURL}${path}" style="width:1200px;height:700px;border:0"></iframe>`);
    const frame = page.frames().find((f) => f !== page.mainFrame());
    await frame.waitForSelector('.titleblock');
    const l = await look(frame);
    expect(l.embedded).toBe(true);
    expect(l.bg).toBe(rgb('#100f0f'));      // Flexoki black, the same as Obsidian with Minimal + Flexoki
    expect(l.scheme).toBe('dark');           // dark scrollbars
    expect(l.rail).toBe('220px');
    expect(l.subShown).toBe(false);
    expect(l.done).toBe('#46c8a0');          // status colours carry meaning and stay unchanged
    expect(l.marks).toEqual(MARKS.map(rgb));
  });
}
