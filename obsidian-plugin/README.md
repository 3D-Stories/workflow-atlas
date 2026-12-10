# Workflow Atlas Reader for Obsidian

Shows a Workflow Atlas sheet inside an Obsidian note, read-only. It reads the diagram file
straight from the vault, so it needs no server, no port and no iframe. Editing stays on the
Atlas page.

Design: `docs/planning/2026-12-01-obsidian-reader-design.md`.

## The block

A note holds a code block named `atlas`:

````markdown
```atlas
sheet: ds-full-game-build
path: ring-loop
```
````

- `sheet` is the sheet id. It is required.
- `path` is optional: box ids joined by `/`. It opens the map zoomed into that box, like the
  Atlas page's `#sheet/box` address.

The block shows:

- a bar with the sheet title, status counts, **Fit**, **Outline** and **Open in Atlas**;
- the map, drawn by the Atlas `canvas.js`, read-only. Drag to pan. The wheel over the map zooms
  and dives, as on the Atlas page. The wheel anywhere else scrolls the note. Click the map to give
  it the keyboard (Space-drag pans); Esc gives the keyboard back;
- the outline: the sheet as a list, with status in words. A click zooms the map to that box;
- a detail strip for the selected box: title, status, steps inside and the next box.

When the diagram file changes, every open block redraws in place and keeps its view.

## Commands

| Command | What it does |
|---|---|
| Insert workflow | Search every sheet and every box with steps inside, then insert a block at the cursor. |
| Convert iframes in this note | Turns each old embed line into a block. Shows the list first. |
| Convert iframes in all notes | The same for every note, except the template note in settings. |
| Convert back in this note | Turns each block back into the old embed line, byte for byte. |

Only this exact line form is converted, on a line of its own, outside code fences:

```html
<iframe src="http://localhost:5174/index.html?p=workflows#SHEET/PATH" width="100%" height="640"></iframe>
```

## Settings

| Setting | Default |
|---|---|
| Diagram file | `Attachments/workflow-atlas/projects/workflows/workflows.json` |
| Atlas project | `workflows` |
| Atlas page address | `http://localhost:5174` |
| Template note | `Templates/Workflow Template.md` |

The answers file `reviews/_workflows.json` beside the diagram file is read for the question
counts. Without it, every question shows as open, as on the Atlas page.

## What it never does

- It never writes the diagram file or the answers file. A test scans the source for write calls.
- It opens no network port. The only request is **Open in Atlas** checking `<address>/api/health`.
- Note edits happen only through the convert commands and the Insert button of a "sheet not
  found" block, after a preview where there is one.

## Build and test

```bash
cd obsidian-plugin
npm install
npm test          # unit tests: block format, conversion, store, CSS, the write scan
npm run build     # writes main.js and styles.css
```

The browser tests run from the repository root with the rest: `npx playwright test`. They load
the real plugin in a page against a small stand-in for the `obsidian` module
(`tests/harness/obsidian-stub.js`). They prove the block's behaviour, not the Obsidian app itself.

## Install

Copy three files into the vault, then enable the plugin under Settings, Community plugins:

```bash
mkdir -p <vault>/.obsidian/plugins/workflow-atlas-reader
cp main.js manifest.json styles.css <vault>/.obsidian/plugins/workflow-atlas-reader/
```

## Limits

- The map fits itself when the block first appears. Resizing the pane later does not refit it:
  use **Fit**.
- **Open in Atlas** opens the address in Settings, which works only where that address is
  reachable, such as an Obsidian running on the same machine as the Atlas server.
