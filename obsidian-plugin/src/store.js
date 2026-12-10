// One shared reader of the diagram file for every open atlas block. It re-reads the file on
// a vault event (debounced) and, while a block is open, on an mtime poll, because the Atlas
// server saves with a temp file and a rename that Obsidian may report late or not at all.
// It only reads: no call here writes, renames or removes a file.
import { parseWorkflows } from './sheets.js';

const dirOf = (p) => (p.includes('/') ? p.slice(0, p.lastIndexOf('/')) : '');

const sameFailure = (a, b) => !!(a.loaded && a.error && a.error === b.error && a.answers === b.answers &&
  (a.sheets === b.sheets || (!a.sheets.length && !b.sheets.length)));

export class DiagramStore {
  constructor({ adapter, vaultEvents, diagramPath, debounceMs = 250, pollMs = 3000, setTimer = (f, ms) => setTimeout(f, ms), clearTimer = (id) => clearTimeout(id) }) {
    Object.assign(this, { adapter, vaultEvents, diagramPath, debounceMs, pollMs, setTimer, clearTimer });
    const dir = dirOf(diagramPath);
    this.answersPath = `${dir ? dir + '/' : ''}reviews/_workflows.json`;
    this._state = { sheets: [], answers: null, error: null, path: diagramPath, loaded: false };
    this._subs = new Set();
    this._refs = [];
    this._debounce = null;
    this._poll = null;
    this._sig = null;
    this._answersFailed = false;
    this._diagramText = null;
    this._running = false;
    this._reading = null;
    this._again = false;
  }

  get state() { return this._state; }

  async start() {
    if (this._running) return this._reading;
    this._running = true;
    for (const name of ['modify', 'create', 'rename', 'delete']) {
      this._refs.push(this.vaultEvents.on(name, (file, oldPath) => this._onEvent(file, oldPath)));
    }
    if (this._subs.size) this._schedulePoll();
    await this._read();
  }

  stop() {
    this._running = false;
    for (const ref of this._refs.splice(0)) this.vaultEvents.offref(ref);
    if (this._debounce) { this.clearTimer(this._debounce); this._debounce = null; }
    if (this._poll) { this.clearTimer(this._poll); this._poll = null; }
  }

  // Read again now (the Retry button). Returns when the read is done.
  refresh() { return this._read(); }

  subscribe(fn) {
    this._subs.add(fn);
    if (this._running && !this._poll) this._schedulePoll();
    return () => {
      this._subs.delete(fn);
      if (!this._subs.size && this._poll) { this.clearTimer(this._poll); this._poll = null; }
    };
  }

  _watched(p) { return typeof p === 'string' && !p.includes('.tmp-') && (p === this.diagramPath || p === this.answersPath); }

  _onEvent(file, oldPath) {
    if (!this._running) return;
    if (!this._watched(file && file.path) && !this._watched(oldPath)) return;
    if (this._debounce) this.clearTimer(this._debounce);
    this._debounce = this.setTimer(() => { this._debounce = null; this._read(); }, this.debounceMs);
  }

  _schedulePoll() {
    if (!this.pollMs) return;
    this._poll = this.setTimer(async () => {
      this._poll = null;
      if (!this._running || !this._subs.size) return;
      const sig = await this._signature();
      if (sig !== this._sig) await this._read();
      if (this._running && this._subs.size && !this._poll) this._schedulePoll();
    }, this.pollMs);
  }

  async _signature() {
    const parts = [];
    for (const p of [this.diagramPath, this.answersPath]) {
      try { const s = await this.adapter.stat(p); parts.push(s ? `${s.mtime}:${s.size}` : '-'); } catch { parts.push('!'); }
    }
    return parts.join('|');
  }

  // One read at a time. A read asked for during another runs once more after it.
  _read() {
    if (this._reading) { this._again = true; return this._reading; }
    this._reading = (async () => {
      do {
        this._again = false;
        this._sig = await this._signature();
        const prev = this._state, next = await this._load();
        if (next.error || this._answersFailed) this._sig = null;   // retry a failed read at the next poll
        if (prev === next || sameFailure(prev, next)) continue;
        this._state = { ...next, loaded: true };
        for (const fn of [...this._subs]) { try { fn(this._state); } catch (e) { console.error('workflow-atlas-reader:', e); } }
      } while (this._again && this._running);
    })().finally(() => { this._reading = null; });
    return this._reading;
  }

  async _load() {
    const prev = this._state, path = this.diagramPath;
    const retryingAnswers = this._answersFailed;
    this._answersFailed = false;
    let answers = null;
    try {
      if (await this.adapter.exists(this.answersPath)) answers = await this.adapter.read(this.answersPath);
    } catch {
      answers = prev.answers;
      this._answersFailed = true;
    }
    let text;
    try {
      if (!(await this.adapter.exists(path))) return { sheets: [], answers, error: `${path}: file not found`, path };
      text = await this.adapter.read(path);
    } catch (e) {
      return { sheets: prev.sheets, answers, error: `${path}: could not be read (${e && e.message})`, path };
    }
    try {
      if ((retryingAnswers || this._answersFailed) && prev.loaded && !prev.error &&
          text === this._diagramText && answers === prev.answers) return prev;
      const sheets = parseWorkflows(text);
      this._diagramText = text;
      return { sheets, answers, error: null, path };
    } catch (e) {
      return { sheets: prev.sheets, answers, error: `${path}: ${e && e.message}`, path };
    }
  }
}
