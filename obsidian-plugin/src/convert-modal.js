// Note edits: converting the old iframe lines to atlas blocks and back, and replacing one
// block. Every edit goes through editNote, the one vault.process call in the plugin, and it
// refuses anything that is not a Markdown note outside the diagram folder.
import { Modal, Notice } from 'obsidian';
import { toBlocks, toIframes } from './convert.js';
import { h, button } from './dom.js';

const dirOf = (p) => (p.includes('/') ? p.slice(0, p.lastIndexOf('/')) : '');

export function isNoteFile(file, settings) {
  if (!file || typeof file.path !== 'string' || !file.path.endsWith('.md')) return false;
  const dir = dirOf(settings.diagramPath);
  return file.path !== settings.diagramPath && !(dir && file.path.startsWith(dir + '/'));
}

async function editNote(app, settings, file, fn) {
  if (!isNoteFile(file, settings)) throw new Error(`Not a note this plugin may edit: ${file && file.path}`);
  return app.vault.process(file, fn);
}

export const DIRECTIONS = {
  toBlocks: { fn: toBlocks, title: 'Convert iframes to atlas blocks', verb: 'Convert' },
  toIframes: { fn: toIframes, title: 'Convert atlas blocks back to iframes', verb: 'Convert back' },
};

// What a conversion would change, read without writing: [{ file, count }].
export async function planConvert(app, settings, files, direction) {
  const out = [];
  for (const file of files) {
    if (!isNoteFile(file, settings)) continue;
    const { count } = DIRECTIONS[direction].fn(await app.vault.cachedRead(file));
    if (count) out.push({ file, count });
  }
  return out;
}

export class ConvertModal extends Modal {
  constructor(app, settings, plan, direction) {
    super(app);
    Object.assign(this, { settings, plan, direction });
  }
  onOpen() {
    const d = DIRECTIONS[this.direction];
    this.setTitle(d.title);
    const el = this.contentEl;
    el.replaceChildren();
    if (!this.plan.length) { el.appendChild(h('p', null, 'Nothing to change.')); el.appendChild(button('Close', () => this.close())); return; }
    const lines = this.plan.reduce((n, p) => n + p.count, 0);
    el.appendChild(h('p', null, `${lines} ${lines === 1 ? 'line' : 'lines'} in ${this.plan.length} ${this.plan.length === 1 ? 'note' : 'notes'}:`));
    const ul = h('ul');
    for (const p of this.plan) ul.appendChild(h('li', null, `${p.file.path} (${p.count})`));
    el.appendChild(ul);
    const row = h('div', 'ar-modal-buttons');
    row.append(button(d.verb, () => this.run()), button('Cancel', () => this.close()));
    el.appendChild(row);
  }
  async run() {
    const fn = DIRECTIONS[this.direction].fn;
    let notes = 0, lines = 0;
    for (const p of this.plan) {
      await editNote(this.app, this.settings, p.file, (text) => { const r = fn(text); lines += r.count; return r.text; });
      notes++;
    }
    new Notice(`Workflow Atlas: changed ${lines} ${lines === 1 ? 'line' : 'lines'} in ${notes} ${notes === 1 ? 'note' : 'notes'}.`);
    this.close();
  }
}

// Replace the lines lineStart..lineEnd of a note (one atlas block) with a new block body.
// `expected` is the block's old text: if the note changed meanwhile, nothing is written.
export async function replaceBlock(app, settings, file, info, body, expected) {
  let done = false;
  await editNote(app, settings, file, (text) => {
    const eol = text.includes('\r\n') ? '\r\n' : '\n';
    const lines = text.split(/\r?\n/);
    const old = lines.slice(info.lineStart, info.lineEnd + 1).join('\n');
    if (expected != null && !old.includes(expected.trim())) return text;
    lines.splice(info.lineStart, info.lineEnd - info.lineStart + 1, '```atlas', ...body.split('\n'), '```');
    done = true;
    return lines.join(eol);
  });
  return done;
}
