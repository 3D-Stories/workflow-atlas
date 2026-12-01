// One ```atlas block in a note: a bar, the read-only map drawn by the Atlas canvas.js, an
// outline beside it, and a detail strip for the selected box. Errors E1 to E4 of the design
// show inside the block. Everything it adds is removed in onunload.
import { MarkdownRenderChild, requestUrl, Notice } from 'obsidian';
import { createCanvas } from '../../canvas.js';
import { boardBBox } from '../../shared/board.js';
import { parseBlock, formatBlock } from './block.js';
import { findSheet, closeNames, resolvePath, childBoard } from './sheets.js';
import { sheetOutline } from './outline.js';
import { questionStatsFor, decisionsFor } from './questions.js';
import { InsertModal } from './insert-modal.js';
import { replaceBlock } from './convert-modal.js';
import { h, button } from './dom.js';

const STATUS = { done: 'Done', partial: 'In progress', todo: 'To do' };
const MIN_H = 240;
const GUTTER = 12;   // the gap between a block and the edges of its note pane

export class AtlasBlock extends MarkdownRenderChild {
  constructor(containerEl, source, plugin, ctx) {
    super(containerEl);
    Object.assign(this, { source, plugin, ctx });
    this.canvas = null;
    this.unsub = null;
    this.state = null;
    this.override = null;     // a path chosen with "Open the parent"
    this.outlineOpen = false;
    this.mapKey = null;
    this.waiting = null;      // a ResizeObserver waiting for the block to get a width
    this.frame = null;        // the note pane the block fills
    this.frameObs = null;     // a ResizeObserver on that pane
    this.frameSize = '';
    this.userMoved = false;   // the reader panned, zoomed or picked a box since the last fit
  }

  onload() {
    this.root = h('div', 'atlas-reader');
    this.containerEl.replaceChildren(this.root);
    this.spec = parseBlock(this.source);
    if (this.spec.error) { this.showError('This atlas block cannot be read', this.spec.error, []); return; }
    this.plugin.blocks.add(this);
    this.bind();
  }

  onunload() {
    this.clearSize();   // the Live Preview widget belongs to Obsidian: leave it as it was
    this.destroyMap();
    if (this.unsub) { this.unsub(); this.unsub = null; }
    this.plugin.blocks.delete(this);
    this.root.remove();
  }

  // (Re)attach to the plugin's store. Called again when the diagram path setting changes.
  bind() {
    if (this.unsub) this.unsub();
    const store = this.plugin.getStore();
    const unsub = store.subscribe((s) => this.render(s));
    this.unsub = unsub;
    store.start().then(() => { if (this.unsub === unsub) this.render(store.state); });   // only if still bound to this store
  }

  get sheets() { return (this.state && this.state.sheets) || []; }

  render(state) {
    if (!state || state === this.state) return;
    this.state = state;
    if (!state.loaded) return;   // not read yet
    if (!state.sheets.length && state.error) return this.showE3(state);
    const sheet = findSheet(state.sheets, this.spec.sheet);
    if (!sheet) return this.showE1();
    const want = this.override || this.spec.path;
    const r = resolvePath(state.sheets, sheet, want);
    if (!r.ok) return this.showE2(r);
    this.showMap(sheet, r.path, state.error);
  }

  /* ---------- the map ---------- */

  showMap(sheet, path, warning) {
    const key = `${sheet.id}|${path.join('/')}`;
    if (this.canvas && this.mapKey === key) {
      this.canvas.reload(sheet);
      this.fillInfo(sheet, warning);
      if (this.outlineOpen) this.fillOutline(sheet);
      return;
    }
    this.destroyMap();
    this.mapKey = key;
    this.root.replaceChildren();
    // No title bar (the owner, 2026-12-01: the title lives in the Atlas sheet). The buttons
    // float in the map's top right corner, with the Open in Atlas note beside them.
    this.noteEl = h('span', 'ar-note');
    this.outlineBtn = button('Outline', () => this.toggleOutline());
    this.outlineBtn.setAttribute('aria-pressed', String(this.outlineOpen));
    const tools = h('div', 'ar-tools');
    tools.append(this.noteEl,
      button('Fit', () => { if (this.canvas) { this.canvas.fit(); this.userMoved = false; } }), this.outlineBtn,
      button('Open in Atlas', () => this.openInAtlas()));
    this.warnEl = h('div', 'ar-warn');
    const body = h('div', 'ar-body');
    this.mapEl = h('div', 'ar-map');
    this.viewport = h('div', 'canvas');
    this.viewport.appendChild(h('div', 'world'));
    this.mapEl.append(this.viewport, tools);
    this.outlineEl = h('div', 'ar-outline');
    this.outlineEl.hidden = !this.outlineOpen;
    body.append(this.mapEl, this.outlineEl);
    this.detailEl = h('div', 'ar-detail');
    this.root.append(this.warnEl, body, this.detailEl);
    this.fillInfo(sheet, warning);
    if (this.outlineOpen) this.fillOutline(sheet);
    this.whenSized(() => {
      this.watchFrame();
      this.sizeToFrame(sheet);
      this.userMoved = false;
      for (const type of ['pointerdown', 'wheel']) this.viewport.addEventListener(type, () => { this.userMoved = true; }, { capture: true, passive: true });
      this.canvas = createCanvas(this.viewport, {
        readOnly: true,
        resolveSheet: (id) => findSheet(this.sheets, id),
        questionStats: (node) => questionStatsFor(node, decisionsFor(this.state && this.state.answers, this.spec.sheet)),
        onSelect: (sel) => this.showDetail(sel),
      });
      this.canvas.load(findSheet(this.sheets, sheet.id) || sheet, { focus: path });
    });
  }

  // canvas.js fits to the viewport size at load, so wait until the block is laid out.
  whenSized(fn) {
    if (this.root.isConnected && this.mapEl.clientWidth > 0) { fn(); return; }
    this.waiting = new ResizeObserver(() => {
      if (!this.mapEl.clientWidth) return;
      this.waiting.disconnect(); this.waiting = null;
      fn();
    });
    this.waiting.observe(this.mapEl);
  }

  // The owner's ask (2026-12-01): the block fills the note pane edge to edge, not the readable
  // text column. A block in the top half of the pane reaches the pane's bottom; one lower down
  // is as tall as the pane. Outside a note pane it keeps the sheet's own height.
  // In Live Preview the block sits in a widget that Obsidian paints with `contain: paint`, which
  // clips anything drawn outside the widget's box. So there the widget itself is widened, as
  // Obsidian does for its own Bases embeds. In Reading view the block itself is.
  sizeToFrame(sheet) {
    const f = this.frame, s = this.root.style;
    if (!f) { this.mapEl.style.height = `${this.mapHeight(sheet)}px`; return; }
    // Themes cap and centre block children with !important rules (Minimal: `.cm-content > div`
    // gets max-width 88% and an !important margin), so these inline sizes are !important too.
    const wide = this.wideEl(), w = wide.style;
    this.clearSize();
    const fr = f.getBoundingClientRect(), natural = wide.getBoundingClientRect();
    const left = fr.left + f.clientLeft, top = fr.top + f.clientTop, vh = f.clientHeight;
    const y = this.root.getBoundingClientRect().top - top + f.scrollTop;
    const ml = parseFloat(getComputedStyle(wide).marginLeft) || 0;
    w.setProperty('max-width', 'none', 'important');
    w.setProperty('width', `${f.clientWidth - 2 * GUTTER}px`, 'important');
    w.setProperty('margin-left', `${ml + left + GUTTER - natural.left}px`, 'important');
    const nearTop = y < vh / 2;
    let height = Math.round(Math.max(MIN_H, vh - GUTTER - (nearTop ? y : GUTTER)));
    s.height = `${height}px`;
    // A block near the top also takes in a little space after it (a last empty line, the pane's
    // bottom margin), so a note that is just the block fits the pane and does not scroll.
    const over = f.scrollHeight - f.clientHeight;
    if (nearTop && over > 0 && over <= vh / 4) { height = Math.max(MIN_H, height - over); s.height = `${height}px`; }
  }

  // The element that is widened: the Live Preview widget, else the block.
  wideEl() {
    const widget = this.containerEl.closest('.cm-embed-block');
    return widget && this.frame && this.frame.contains(widget) ? widget : this.root;
  }

  clearSize() {
    for (const el of new Set([this.wideEl(), this.root])) for (const p of ['max-width', 'width', 'margin-left']) el.style.removeProperty(p);
    this.root.style.height = '';
  }

  // Reading view scrolls .markdown-preview-view, Live Preview scrolls .cm-scroller. When the
  // pane changes size the block follows, and a map nobody has moved fits again.
  watchFrame() {
    if (this.frameObs) return;
    this.frame = this.containerEl.closest('.markdown-preview-view, .cm-scroller');
    if (!this.frame) return;
    this.frameSize = `${this.frame.clientWidth}x${this.frame.clientHeight}`;
    this.frameObs = new ResizeObserver(() => {
      const size = `${this.frame.clientWidth}x${this.frame.clientHeight}`;
      if (size === this.frameSize || !this.canvas) return;
      this.frameSize = size;
      const sheet = findSheet(this.sheets, this.spec.sheet);
      if (sheet) this.sizeToFrame(sheet);
      if (!this.userMoved) this.canvas.fit();
    });
    this.frameObs.observe(this.frame);
  }

  // The sheet's own height at the block's width, at least MIN_H, at most 70% of the window.
  mapHeight(sheet) {
    const bb = boardBBox(sheet.board), w = Math.max(this.mapEl.clientWidth, 200);
    const scale = Math.min(1, (w - 80) / bb.w);
    return Math.round(Math.max(MIN_H, Math.min(bb.h * scale + 80, window.innerHeight * 0.7)));
  }

  destroyMap() {
    if (this.waiting) { this.waiting.disconnect(); this.waiting = null; }
    if (this.frameObs) { this.frameObs.disconnect(); this.frameObs = null; this.frame = null; }
    if (this.canvas) { this.canvas.destroy(); this.canvas = null; }
    this.mapKey = null;
  }

  // The sheet's title names the block for screen readers. Nothing shows it on screen.
  fillInfo(sheet, warning) {
    this.root.setAttribute('aria-label', sheet.title || sheet.id);
    this.warnEl.textContent = warning ? `Showing the last good copy. ${warning}` : '';
    this.warnEl.hidden = !warning;
  }

  toggleOutline() {
    this.outlineOpen = !this.outlineOpen;
    this.outlineBtn.setAttribute('aria-pressed', String(this.outlineOpen));
    this.outlineEl.hidden = !this.outlineOpen;
    const sheet = findSheet(this.sheets, this.spec.sheet);
    if (this.outlineOpen && sheet) this.fillOutline(sheet);
  }

  fillOutline(sheet) {
    const list = (rows) => {
      const ul = h('ul');
      for (const r of rows) {
        const li = h('li');
        const row = h('button', 'ar-row');
        row.type = 'button';
        const dot = h('span', 'ar-dot');
        const key = Object.keys(STATUS).find((k) => STATUS[k] === r.status);
        if (key) dot.dataset.status = key;
        row.append(dot, h('span', 'ar-row-title', r.title), h('span', 'ar-k', r.status));
        row.addEventListener('click', () => this.zoomTo(r.path));
        li.appendChild(row);
        if (r.children.length) li.appendChild(list(r.children));
        ul.appendChild(li);
      }
      return ul;
    };
    this.outlineEl.replaceChildren(list(sheetOutline(sheet, (id) => findSheet(this.sheets, id))));
  }

  // A box with steps inside: dive into it. A box without: show its board and glide to it.
  zoomTo(path) {
    if (!this.canvas) return;
    this.userMoved = true;
    const sheet = findSheet(this.sheets, this.spec.sheet);
    let board = sheet.board, node = null;
    for (const id of path) {
      node = (board.nodes || []).find((n) => n && n.id === id);
      if (!node) return;
      board = childBoard(this.sheets, node) || board;
    }
    if (node && childBoard(this.sheets, node)) { this.canvas.focusPath(path); return; }
    this.canvas.focusPath(path.slice(0, -1));
    const wait = () => {
      if (!this.canvas) return;
      if (!this.canvas._settled()) { requestAnimationFrame(wait); return; }
      this.canvas.zoomToNode(node);
    };
    requestAnimationFrame(wait);
  }

  showDetail(sel) {
    if (!this.detailEl) return;
    this.detailEl.replaceChildren();
    if (!sel || sel.kind !== 'node') return;
    const node = sel.node, board = sel.board;
    const inside = childBoard(this.sheets, node);
    const edge = ((board && board.edges) || []).find((e) => e.from === node.id);
    const next = edge && ((board.nodes || []).find((n) => n && n.id === edge.to));
    const item = (k, v) => { const s = h('span'); s.append(h('span', 'ar-k', k), document.createTextNode(v)); return s; };
    this.detailEl.append(
      h('strong', null, node.title || node.id),
      item('Status', STATUS[node.status] || 'No status'),
      item('Steps inside', String(inside ? (inside.nodes || []).length : 0)),
      item('Next', next ? (next.title || next.id) : 'none'),
    );
  }

  async openInAtlas() {
    const s = this.plugin.settings;
    const base = s.atlasBase.replace(/\/+$/, '');
    const path = this.canvas ? this.canvas.getNav().path : [];
    const url = `${base}/index.html?p=${encodeURIComponent(s.project)}#${[this.spec.sheet, ...path].join('/')}`;
    this.noteEl.textContent = '';
    try {
      const r = await requestUrl({ url: `${base}/api/health`, throw: false });
      if (!r || r.status < 200 || r.status >= 300) throw new Error(`status ${r && r.status}`);
    } catch {
      this.noteEl.textContent = 'The Atlas server is not running, so the page cannot open. The map here still works.';
      return;
    }
    try {
      await this.plugin.app.workspace.getLeaf('tab').setViewState({ type: 'webviewer', state: { url, navigate: true } });
    } catch {
      window.open(url);
    }
  }

  /* ---------- errors E1 to E3 (E4 is the bar note above) ---------- */

  showError(title, message, actions) {
    this.clearSize();   // an error panel stays in the text column
    this.destroyMap();
    const box = h('div', 'ar-error');
    box.append(h('div', 'ar-error-h', title), h('div', 'ar-error-msg', message));
    for (const a of actions) box.appendChild(a);
    this.root.replaceChildren(box);
  }

  showE1() {
    const names = closeNames(this.sheets, this.spec.sheet);
    const chips = h('div', 'ar-names');
    for (const n of names) chips.appendChild(h('code', null, n));
    this.showError(`Sheet not found: ${this.spec.sheet}`,
      names.length ? 'Close names in the diagram file:' : 'No sheet in the diagram file has a similar name.',
      [...(names.length ? [chips] : []), button('Insert workflow', () => this.pickReplacement())]);
  }

  showE2(r) {
    const under = [this.spec.sheet, ...r.parent].join('/');
    this.showError(`Box not found: ${r.missing}`, `There is no box "${r.missing}" in ${under}.`,
      [button('Open the parent', () => { this.override = r.parent; const s = this.state; this.state = null; this.render(s); })]);
  }

  showE3(state) {
    const code = h('code', null, state.path);
    this.showError('The diagram file cannot be read', state.error, [code, button('Retry', () => this.plugin.getStore().refresh())]);
  }

  pickReplacement() {
    const info = this.ctx.getSectionInfo && this.ctx.getSectionInfo(this.containerEl);
    const file = this.plugin.app.vault.getAbstractFileByPath && this.plugin.app.vault.getAbstractFileByPath(this.ctx.sourcePath);
    new InsertModal(this.plugin.app, this.sheets, async (it) => {
      if (!info || !file) { new Notice('Workflow Atlas: this block cannot be found in the note. Edit the block by hand.'); return; }
      const ok = await replaceBlock(this.plugin.app, this.plugin.settings, file, info, formatBlock(it), this.source);
      if (!ok) new Notice('Workflow Atlas: the note changed meanwhile, so nothing was replaced.');
    }).open();
  }
}
