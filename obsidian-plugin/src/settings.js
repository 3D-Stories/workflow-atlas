// Settings: where the diagram file is, and how to reach the Atlas page.
import { PluginSettingTab, Setting } from 'obsidian';

export const DEFAULTS = {
  diagramPath: 'Attachments/workflow-atlas/projects/workflows/workflows.json',
  project: 'workflows',
  atlasBase: 'http://localhost:5174',
  templatePath: 'Templates/Workflow Template.md',
};

export class AtlasReaderSettingTab extends PluginSettingTab {
  constructor(app, plugin) { super(app, plugin); this.plugin = plugin; }
  display() {
    const el = this.containerEl;
    el.replaceChildren();
    const s = this.plugin.settings;
    const text = (name, desc, key, after) => new Setting(el).setName(name).setDesc(desc).addText((t) => t
      .setPlaceholder(DEFAULTS[key]).setValue(s[key])
      .onChange(async (v) => { s[key] = v.trim() || DEFAULTS[key]; await this.plugin.saveSettings(); if (after) after(); }));
    text('Diagram file', 'The workflows.json file in this vault. The plugin only reads it.', 'diagramPath', () => this.plugin.resetStore());
    text('Atlas project', 'The project name in the Atlas page address.', 'project');
    text('Atlas page address', 'Where "Open in Atlas" goes. Checked with /api/health first.', 'atlasBase');
    text('Template note', '"Convert iframes in all notes" skips this note. Convert it on its own.', 'templatePath');
  }
}
