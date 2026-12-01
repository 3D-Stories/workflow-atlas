// Workflow Atlas Reader: draws an Atlas sheet inside a note from the diagram file in the vault.
import { Plugin, Notice, normalizePath } from 'obsidian';
import { DiagramStore } from './store.js';
import { AtlasBlock } from './view.js';
import { InsertModal } from './insert-modal.js';
import { ConvertModal, planConvert, isNoteFile } from './convert-modal.js';
import { formatBlock } from './block.js';
import { DEFAULTS, AtlasReaderSettingTab } from './settings.js';

export default class AtlasReaderPlugin extends Plugin {
  async onload() {
    this.settings = { ...DEFAULTS, ...((await this.loadData()) || {}) };
    this.blocks = new Set();
    this.store = null;

    this.registerMarkdownCodeBlockProcessor('atlas', (source, el, ctx) => {
      ctx.addChild(new AtlasBlock(el, source, this, ctx));
    });

    this.addCommand({
      id: 'insert-workflow',
      name: 'Insert workflow',
      editorCallback: async (editor) => {
        const store = this.getStore();
        await store.start();
        if (!store.state.sheets.length) { new Notice(`Workflow Atlas: no sheets. ${store.state.error || ''}`); return; }
        new InsertModal(this.app, store.state.sheets, (it) => editor.replaceSelection('```atlas\n' + formatBlock(it) + '\n```\n')).open();
      },
    });
    const activeNote = () => {
      const f = this.app.workspace.getActiveFile();
      if (!f || !isNoteFile(f, this.settings)) { new Notice('Workflow Atlas: open a note first.'); return null; }
      return f;
    };
    const convert = async (files, direction) => new ConvertModal(this.app, this.settings, await planConvert(this.app, this.settings, files, direction), direction).open();
    this.addCommand({ id: 'convert-iframes-note', name: 'Convert iframes in this note', callback: () => { const f = activeNote(); if (f) convert([f], 'toBlocks'); } });
    this.addCommand({
      id: 'convert-iframes-all',
      name: 'Convert iframes in all notes',
      callback: () => convert(this.app.vault.getMarkdownFiles().filter((f) => f.path !== normalizePath(this.settings.templatePath)), 'toBlocks'),
    });
    this.addCommand({ id: 'convert-back-note', name: 'Convert back in this note', callback: () => { const f = activeNote(); if (f) convert([f], 'toIframes'); } });

    this.addSettingTab(new AtlasReaderSettingTab(this.app, this));
  }

  getStore() {
    if (!this.store) {
      this.store = new DiagramStore({ adapter: this.app.vault.adapter, vaultEvents: this.app.vault, diagramPath: normalizePath(this.settings.diagramPath) });
    }
    return this.store;
  }

  resetStore() {
    if (this.store) this.store.stop();
    this.store = null;
    for (const b of this.blocks) b.bind();
  }

  async saveSettings() { await this.saveData(this.settings); }

  onunload() {
    if (this.store) this.store.stop();
    this.store = null;
  }
}
