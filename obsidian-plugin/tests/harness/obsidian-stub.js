// A browser stand-in for the `obsidian` module: only what the plugin calls, for the e2e page.
// It is not Obsidian. The real-app check is the owner's install step (design T7).
const div = (cls) => { const d = document.createElement('div'); if (cls) d.className = cls; return d; };

export class Component {
  constructor() { this._cleanups = []; this._loaded = false; }
  load() { if (this._loaded) return; this._loaded = true; if (this.onload) this.onload(); }
  unload() { if (!this._loaded) return; this._loaded = false; for (const fn of this._cleanups.splice(0)) fn(); if (this.onunload) this.onunload(); }
  register(fn) { this._cleanups.push(fn); }
  registerDomEvent(el, type, fn, o) { el.addEventListener(type, fn, o); this._cleanups.push(() => el.removeEventListener(type, fn, o)); }
}
export class MarkdownRenderChild extends Component { constructor(containerEl) { super(); this.containerEl = containerEl; } }

export class Plugin extends Component {
  constructor(app, manifest) { super(); this.app = app; this.manifest = manifest; }
  addCommand(c) { this.app.__commands.set(c.id, c); return c; }
  registerMarkdownCodeBlockProcessor(lang, fn) { this.app.__processors.set(lang, fn); }
  addSettingTab(tab) { this.app.__settingTab = tab; }
  async loadData() { return this.app.__data || null; }
  async saveData(d) { this.app.__data = JSON.parse(JSON.stringify(d)); }
  registerEvent(ref) { this.register(() => this.app.vault.offref(ref)); }
}

export class Modal {
  constructor(app) { this.app = app; this.modalEl = div('modal'); this.titleEl = div('modal-title'); this.contentEl = div('modal-content'); this.modalEl.append(this.titleEl, this.contentEl); }
  setTitle(t) { this.titleEl.textContent = t; return this; }
  open() { document.body.appendChild(this.modalEl); if (this.onOpen) this.onOpen(); }
  close() { this.modalEl.remove(); if (this.onClose) this.onClose(); }
}
export class SuggestModal extends Modal {
  constructor(app) { super(app); this.inputEl = document.createElement('input'); this.resultEl = div('suggestions'); this.modalEl.prepend(this.inputEl); this.modalEl.append(this.resultEl); this.inputEl.addEventListener('input', () => this._render()); }
  setPlaceholder(p) { this.inputEl.placeholder = p; }
  open() { super.open(); this._render(); }
  _render() {
    this.resultEl.replaceChildren();
    for (const item of this.getSuggestions(this.inputEl.value)) {
      const el = div('suggestion-item'); this.renderSuggestion(item, el);
      el.addEventListener('click', () => { this.close(); this.onChooseSuggestion(item); });
      this.resultEl.appendChild(el);
    }
  }
}
export class PluginSettingTab { constructor(app, plugin) { this.app = app; this.plugin = plugin; this.containerEl = div('settings'); } }
export class Setting {
  constructor(el) { this.settingEl = div('setting-item'); el.appendChild(this.settingEl); }
  setName(n) { this.settingEl.dataset.name = n; return this; }
  setDesc() { return this; }
  addText(cb) {
    const input = document.createElement('input'); this.settingEl.appendChild(input);
    const t = { inputEl: input, setValue(v) { input.value = v; return t; }, setPlaceholder(p) { input.placeholder = p; return t; }, onChange(fn) { input.addEventListener('change', () => fn(input.value)); return t; } };
    cb(t); return this;
  }
}
export class Notice { constructor(msg) { (window.__notices = window.__notices || []).push(String(msg)); } }
export class MarkdownView {}
export class TFile {}
export const normalizePath = (p) => String(p).replace(/\\/g, '/').replace(/\/+/g, '/').replace(/^\/|\/$/g, '');
export async function requestUrl({ url }) {
  const r = await fetch(url);
  return { status: r.status, text: await r.text() };
}

// The app object the plugin receives: an in-memory vault and a minimal workspace.
export function makeApp(files) {
  const handlers = new Map(); let nextRef = 0; const mtimes = {};
  const vault = {
    adapter: {
      async exists(p) { return p in files; },
      async read(p) { if (!(p in files)) throw new Error('ENOENT: ' + p); return files[p]; },
      async stat(p) { return p in files ? { mtime: mtimes[p] || 1, size: files[p].length, type: 'file' } : null; },
    },
    on(name, cb) { const ref = { id: ++nextRef, name }; handlers.set(ref, cb); return ref; },
    offref(ref) { handlers.delete(ref); },
    getMarkdownFiles: () => [],
    __handlerCount: () => handlers.size,
    __set(path, text, event = 'modify') { files[path] = text; mtimes[path] = (mtimes[path] || 1) + 1; for (const [ref, cb] of handlers) if (ref.name === event) cb({ path }); },
  };
  const workspace = {
    getActiveFile: () => null,
    getActiveViewOfType: () => null,
    getLeaf: () => ({ setViewState: async (s) => { window.__opened = s; } }),
    onLayoutReady: (fn) => fn(),
  };
  return { vault, workspace, __commands: new Map(), __processors: new Map(), __data: null };
}
