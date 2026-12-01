// The e2e page's script: loads the real plugin against the stub, then mounts the page's
// atlas blocks the way Obsidian's code block processor would.
import AtlasReaderPlugin from '../../src/main.js';
import fixture from '../fixtures/workflows.json';
import { makeApp } from './obsidian-stub.js';

const DIAGRAM = 'Attachments/workflow-atlas/projects/workflows/workflows.json';
const files = { [DIAGRAM]: JSON.stringify(fixture) };
const app = makeApp(files);
const plugin = new AtlasReaderPlugin(app, { id: 'workflow-atlas-reader' });
await plugin.onload();

const children = [];
window.__harness = {
  app, plugin, files, children, DIAGRAM,
  async mountAll() { for (const el of document.querySelectorAll('[data-atlas]')) await this.mount(el); },
  async mount(host) {
    const el = document.createElement('div');
    host.appendChild(el);
    const ctx = { sourcePath: 'Notes/Test.md', addChild: (c) => { children.push(c); c.load(); }, getSectionInfo: () => null };
    await app.__processors.get('atlas')(host.dataset.atlas.replace(/\\n/g, '\n'), el, ctx);
  },
  setFile(text) { app.vault.__set(DIAGRAM, text); },
  unloadAll() { for (const c of children) c.unload(); },
};
window.__ready = true;
