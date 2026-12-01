// The "Insert workflow" picker: every sheet, and every box that has steps inside.
import { SuggestModal } from 'obsidian';
import { searchIndex } from './outline.js';
import { h } from './dom.js';

export class InsertModal extends SuggestModal {
  constructor(app, sheets, onChoose) {
    super(app);
    this.items = searchIndex(sheets);
    this.onChoose = onChoose;
    this.setPlaceholder('Find a workflow, or a box with steps inside');
  }
  getSuggestions(query) {
    const words = String(query || '').toLowerCase().split(/\s+/).filter(Boolean);
    return this.items.filter((it) => {
      const hay = `${it.label} ${[it.sheet, ...it.path].join('/')}`.toLowerCase();
      return words.every((w) => hay.includes(w));
    }).slice(0, 200);
  }
  renderSuggestion(it, el) {
    el.appendChild(h('div', null, it.label));
    el.appendChild(h('small', 'ar-suggest-path', [it.sheet, ...it.path].join('/')));
  }
  onChooseSuggestion(it) { this.onChoose(it); }
}
