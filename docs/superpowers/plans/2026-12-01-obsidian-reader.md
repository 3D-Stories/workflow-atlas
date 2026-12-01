# Workflow Atlas reader for Obsidian: implementation plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:executing-plans to implement this plan task by task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** An Obsidian plugin that draws an Atlas sheet inside a note from the vault file, read-only, with an outline toggle, a detail strip, an Insert picker and iframe conversion.

**Architecture:** canvas.js gains three opt-in options (`readOnly`, `destroy()`, `reload()`), so the plugin reuses the Atlas drawing code unchanged in behaviour for the Atlas page. The plugin lives in `obsidian-plugin/` with its own package.json, plain ES modules bundled by esbuild into `main.js`. Pure logic sits in small modules that never import `obsidian`, so `node --test` covers them.

**Tech Stack:** Node 22, plain JavaScript (ES modules, no TypeScript, as the rest of the repo), esbuild 0.28, the `obsidian` API package 1.14 (types and the external module), Playwright 1.61 (already in the repo).

**Spec:** `docs/planning/2026-12-01-obsidian-reader-design.md` (PR #2). Read it with this plan.

## Global Constraints

- Never change `server/server.mjs` or the MCP code. Changes outside `obsidian-plugin/` are only in `canvas.js`, `styles.css`, `shared/`, `tests/` and docs.
- The plugin has no write path to `workflows.json` or `reviews/_workflows.json`: no `vault.modify`, `vault.process`, `vault.create`, `adapter.write`, `adapter.append`, `adapter.remove` or `adapter.rename` on them anywhere.
- Note edits (convert commands only) go through `vault.process` on the note file, never on the diagram files.
- Without the new options, the Atlas page behaves as today. The existing `npm test` suites pass.
- Every plugin CSS rule is nested under `.atlas-reader`.
- Settings defaults: diagram path `Attachments/workflow-atlas/projects/workflows/workflows.json`, project `workflows`, Atlas base `http://localhost:5174`.
- Plugin id `workflow-atlas-reader`, name `Workflow Atlas Reader`, code block language `atlas`.
- No new network port, proxy or public address. The only network call is `requestUrl` to `<atlasBase>/api/health`.
- The real-vault install (design T7) waits for the owner's yes. Nobody drives the owner's Obsidian page.

## Review Focus

1. A note with two `atlas` blocks of different sheets: each keeps its own camera and selection, and a file change redraws both. Test in Task 6.
2. The diagram file mid-save (a `.tmp-` file appears, then a rename) or briefly unparsable: the block keeps the last good map and never blanks. Test in Task 5.
3. A note scrolled with the wheel while the pointer is beside the map, not over it: the note scrolls and the camera stays. Test in Task 6.
4. Convert run twice on the same note: the second run finds nothing to change, and Convert back restores the exact original bytes. Test in Task 4.
5. The note closes (or the block re-renders while typing): `destroy()` runs, and Space typed in the editor afterwards reaches no canvas code. Test in Tasks 1 and 6.

---

### Task 0: Baseline

- [ ] **Step 1:** In the worktree, run `npm ci`, then `npm test`. Record the pass and fail counts and failing names in `.rawgentic/scratch/baseline.txt`. Expected: unit and e2e all pass.

### Task 1: canvas.js `readOnly` and `destroy()`

**Files:**
- Modify: `canvas.js` (createCanvas options at about line 39, pointer handlers 479-590, dblclick 626, Space keys 636-641, wheel 670, resize 1080, the returned API)
- Create: `tests/e2e/canvas-readonly.spec.js`

**Interfaces:**
- Produces: `createCanvas(viewportEl, { readOnly: true, ... })` and `api.destroy(): void`.

- [ ] **Step 1: Write the failing tests** in `tests/e2e/canvas-readonly.spec.js`. Each test opens `/index.html`, waits for `window.__atlasCanvas`, then in `page.evaluate` imports `/canvas.js`, adds a `div.canvas > div.world` host of 800x500 to `document.body`, and creates a second canvas with `readOnly: true`, an `onChange` that counts calls, and a test sheet of 3 nodes and 1 edge.
  - `readOnly: drag, dblclick-empty, context menu and rename change nothing`: drag a node 100 px, double-click empty space, right-click a node. Assert node x/y unchanged, node count 3, no menu item matching `/Rename|Delete|Add/`, `onChange` calls 0.
  - `readOnly: left-drag on empty space pans`: drag empty space 120 px right. Assert `_cam().x` grew by about 120.
  - `readOnly: Space is ignored until the map has focus`: press Space with focus on `document.body`. Assert `event.defaultPrevented` is false (listen on window).
  - `destroy removes document and window listeners`: wrap `document.addEventListener`, `document.removeEventListener`, `window.addEventListener` and `window.removeEventListener` before `createCanvas`, then call `destroy()`. Assert every listener added on document or window is removed, and `_settled()` is true after 300 ms.
- [ ] **Step 2:** Run `npx playwright test tests/e2e/canvas-readonly.spec.js`. Expected: FAIL (`destroy is not a function`, onChange called).
- [ ] **Step 3: Implement** in `canvas.js`:
  - `const readOnly = !!opts.readOnly;`. When true: `setEditing` and `ensureEditing` are no-ops. Context menu items are only dive, fit and climb. Double-click on empty space does nothing. A left-drag sets `mode = 'pan'` instead of `drag` or `marquee`. `beginTitleEdit`, `deleteSelected`, `addSubchart` and `createNodeAt` return at once. The healed-coordinates `onChange` in `load` is skipped.
  - In readOnly, the Space handlers act only when `viewportEl.contains(document.activeElement)`. Give the viewport `tabIndex = 0` in readOnly, focus it on pointerdown, and blur it on Escape.
  - Register every document and window listener through one local `listen(target, type, fn, opts)` helper that records it. `destroy()` removes all recorded listeners, cancels `tween` and pending animation frames, clears `wcTimer` and `toastTimer`, calls `hideCtx()`, and empties `viewportEl.querySelector('.world')`.
- [ ] **Step 4:** Run the new spec, then `npm test`. Expected: all pass, the baseline counts plus 4.
- [ ] **Step 5: Commit** `canvas.js` and the spec: `feat(canvas): readOnly option and destroy()`.

### Task 2: canvas.js `reload()` that keeps the view

**Files:**
- Modify: `canvas.js` (next to `load` at about line 1021, the returned API)
- Modify: `tests/e2e/canvas-readonly.spec.js`

**Interfaces:**
- Consumes: Task 1's readOnly canvas.
- Produces: `api.reload(sheet): void`. Keeps `cam`, re-enters the same focus path when it still exists (else the deepest existing prefix), and re-selects the node at the same id path, else clears the selection.

- [ ] **Step 1: Write the failing tests:**
  - `reload keeps camera, focus and selection`: dive into a node with a board (`focusPath([id])`), select a child node, record `_cam()`, then call `reload` with a deep copy whose child title changed. Assert the camera is equal, `getNav().path` is unchanged, `getSelection().node.title` is the new title, and the new title is drawn.
  - `reload falls back when the focused node was removed`: remove the focused node in the copy, reload. Assert `getNav().path` is `[]` and the selection is null.
- [ ] **Step 2:** Run the spec. Expected: FAIL (`reload is not a function`).
- [ ] **Step 3: Implement** `reload(sheet)`: save `cam`, the focus id path and the selected node's id path. Swap `active`, rebuild with `clearRoot()`, restore the focus with `focusToPath(..., { instant: true, cause: 'reload' })` without calling `fit()`, restore `cam`, then re-find the selection with `boardAtPath` and `selectNodeKnown`. Never call `onChange`.
- [ ] **Step 4:** Run the spec and `npm test`. Expected: all pass.
- [ ] **Step 5: Commit**: `feat(canvas): reload() keeps camera, focus and selection`.

### Task 3: Plugin scaffold, build and scoped CSS

**Files:**
- Create: `obsidian-plugin/package.json` (devDependencies `esbuild@0.28.2`, `obsidian@1.14.4`; scripts `build`, `test`)
- Create: `obsidian-plugin/manifest.json` (`id`, `name`, `version 0.1.0`, `minAppVersion 1.5.0`, `isDesktopOnly false`, author and description)
- Create: `obsidian-plugin/esbuild.config.mjs` (entry `src/main.js`, format `cjs`, external `obsidian`, `electron`, output `main.js`)
- Create: `obsidian-plugin/scripts/build-css.mjs`, `obsidian-plugin/src/reader.css`
- Create: `obsidian-plugin/src/main.js` (a Plugin class that loads, for now)
- Create: `obsidian-plugin/tests/css.test.mjs`, `obsidian-plugin/.gitignore` (`node_modules/`, `main.js`, `styles.css`)
- Modify: `.gitignore` only if a root rule is needed. Root `package.json` stays unchanged.

**Interfaces:**
- Produces: `npm run build` writes `obsidian-plugin/main.js` and `obsidian-plugin/styles.css`. `buildCss(atlasCss: string, readerCss: string): string` in `scripts/build-css.mjs`.

- [ ] **Step 1: Write the failing test** `css.test.mjs`: `buildCss` on the real `../styles.css` returns text where every top-level rule is inside one `.atlas-reader { ... }` block, no `:root`, `html` or `body` selector remains, and the variables `--bg --panel --panel-2 --hair --edge --ink --muted --faint --shared` are defined on `.atlas-reader`.
- [ ] **Step 2:** Run `npm test` in `obsidian-plugin/`. Expected: FAIL (module missing).
- [ ] **Step 3: Implement** `buildCss`: take `styles.css` from the "Infinite canvas" banner to the "Embedded look" banner. Drop the `:root { --shared ... }` line and the `.board-sheet`, `#sh-title`, `.sh-*` and `.toolbar`/`.tool` page-chrome rules. Wrap the rest in CSS nesting under `.atlas-reader`. Append `src/reader.css`. It maps the Atlas variables to Obsidian theme variables (`--background-primary`, `--background-secondary`, `--background-modifier-border`, `--text-normal`, `--text-muted`, `--text-faint`, `--font-interface`, `--font-monospace`) and styles the bar, outline and detail strip. Status colours stay as in `styles.css`. Throw if either banner is missing, so a future upstream change fails the build loudly.
- [ ] **Step 4:** Run `npm test` and `npm run build`. Expected: pass, and both output files exist.
- [ ] **Step 5: Commit**: `feat(obsidian): plugin scaffold, esbuild build and scoped CSS`.

### Task 4: Pure logic: block, sheets, outline, questions, convert

**Files:**
- Create: `obsidian-plugin/src/block.js`, `src/sheets.js`, `src/outline.js`, `src/questions.js`, `src/convert.js`
- Create: `obsidian-plugin/tests/logic.test.mjs`, `tests/fixtures/workflows.json` (3 small sheets: one with a nested board two levels deep, one mounting another by `boardRef`), `tests/fixtures/note.md`

**Interfaces:**
- Produces:
  - `parseBlock(source: string) -> { sheet: string, path: string[] } | { error: string }`. Keys `sheet` (required) and `path` (optional, `/`-separated). Unknown keys are an error naming the key.
  - `formatBlock({ sheet, path }) -> string` (no fences).
  - `parseWorkflows(text: string) -> Sheet[]` (JSON.parse, `sheets` array, each through `migrateSheet` from `../../shared/migrate.js`). Throws on bad JSON.
  - `findSheet(sheets, id) -> Sheet | null`, `closeNames(sheets, id, n = 3) -> string[]` (by shared prefix, then by title words).
  - `resolvePath(sheets, sheet, segs) -> { ok: true, path } | { ok: false, missing: string, parent: string[] }`, following `board` and `boardRef` like canvas.js `boardOf`.
  - `searchIndex(sheets) -> Array<{ label, sheet, path }>`: every sheet, and every node whose own board has nodes, with a label `Sheet title › Node › Child`.
  - `sheetOutline(sheet, resolveSheet) -> Array<{ title, status, path, children }>`, status words `Done`, `In progress`, `To do`.
  - `questionStatsFor(node, decisions) -> { open, decided, total }`, the same rule as `nodeQuestionStats` in `app.js`. `decisionsFor(answersJson, sheetId) -> object`.
  - `IFRAME_RE`, `toBlocks(text) -> { text, count }`, `toIframes(text) -> { text, count }`. The iframe line is exactly `<iframe src="http://localhost:5174/index.html?p=workflows#SHEET[/PATH]" width="100%" height="640"></iframe>` on a line of its own. Lines inside fenced code are skipped in both directions.
- [ ] **Step 1: Write the failing tests** in `logic.test.mjs`, one `test()` per function above, using the fixtures. Include: `parseBlock` on an empty `path`, a missing `sheet`, Windows line ends. `toBlocks` then `toIframes` on `note.md` returns the exact original bytes. `toBlocks` run twice changes nothing the second time. An iframe line inside a fence stays. `resolvePath` through a `boardRef`. `searchIndex` includes a node two levels deep.
- [ ] **Step 2:** Run `npm test` in `obsidian-plugin/`. Expected: FAIL (modules missing).
- [ ] **Step 3: Implement** the five modules. None imports `obsidian`.
- [ ] **Step 4:** Run `npm test`. Expected: all pass.
- [ ] **Step 5: Commit**: `feat(obsidian): block, sheet, outline, question and convert logic`.

### Task 5: Diagram store with watching

**Files:**
- Create: `obsidian-plugin/src/store.js`, `obsidian-plugin/tests/store.test.mjs`

**Interfaces:**
- Consumes: `parseWorkflows`, `decisionsFor` (Task 4).
- Produces: `class DiagramStore { constructor({ adapter, vaultEvents, diagramPath, debounceMs = 250, pollMs = 3000, setTimer, clearTimer }); start(); stop(); get state(): { sheets, answers, error, path }; subscribe(fn) -> unsubscribe }`. `adapter` has `read(path)`, `exists(path)` and `stat(path)`. `vaultEvents.on(name, cb) -> ref` and `offref(ref)`, the Obsidian `Vault` shape.

- [ ] **Step 1: Write the failing tests** with a fake adapter, fake events and fake timers:
  - A `modify`, a `create` or a `rename` whose new path is the diagram path each trigger exactly one re-read after the debounce.
  - Events on `workflows.json.tmp-<id>` are ignored.
  - Bad JSON after good JSON: `state.sheets` keeps the last good sheets and `state.error` names the path and the parse error.
  - A missing file: `state.error` names the path, `state.sheets` is empty.
  - Poll: with no event, a changed `stat().mtime` triggers one re-read. An unchanged mtime triggers none.
  - `stop()` removes every event ref and timer.
  - The answers file `reviews/_workflows.json` beside the diagram is read when it exists, and its absence is no error.
- [ ] **Step 2:** Run the tests. Expected: FAIL.
- [ ] **Step 3: Implement** `DiagramStore`. The poll runs only while there is a subscriber.
- [ ] **Step 4:** Run `npm test`. Expected: all pass.
- [ ] **Step 5: Commit**: `feat(obsidian): diagram store with vault events and an mtime poll`.

### Task 6: The block view, commands and settings

**Files:**
- Create: `obsidian-plugin/src/view.js` (`AtlasBlock extends MarkdownRenderChild`), `src/insert-modal.js` (`SuggestModal`), `src/convert-modal.js` (a preview `Modal`), `src/settings.js` (`PluginSettingTab`)
- Modify: `obsidian-plugin/src/main.js`
- Create: `obsidian-plugin/tests/source.test.mjs`
- Create: `tests/e2e/obsidian-reader.spec.js`, `obsidian-plugin/tests/harness/obsidian-stub.js`, `obsidian-plugin/tests/harness/page.html`, and a harness build in `esbuild.config.mjs` (`--harness` aliases `obsidian` to the stub and writes `tests/harness/out.js`)

**Interfaces:**
- Consumes: Tasks 1 to 5.
- Produces: the plugin as the spec's "What the owner sees" and "How it works" describe:
  - Bar: sheet title, status counts, `Fit`, `Outline`, `Open in Atlas`.
  - Map: `createCanvas(host, { readOnly: true, resolveSheet, questionStats })`. Height fits the sheet, capped at 70% of the window. A file change calls `reload`.
  - Outline: `sheetOutline` as a nested list. A click zooms the map to that box (`focusPath`, then `zoomToNode`).
  - Detail strip: the selected box's title, status word, steps inside (its board's node count), and the next box (the target of its first outgoing edge).
  - Errors E1 to E4 from the spec, each a small panel inside the block. E1 lists `closeNames` and an Insert button. E2 offers "Open the parent". E3 shows the path and a Retry button.
  - `Open in Atlas`: `requestUrl(<atlasBase>/api/health)`. On success, open `<atlasBase>/index.html?p=<project>#<sheet>/<path>` with `workspace.getLeaf('tab').setViewState({ type: 'webviewer', state: { url, navigate: true } })`. If that throws, use `window.open(url)`. On failure, the bar says the Atlas server is not running.
  - Commands: `Insert workflow` (the modal over `searchIndex`, inserts a fenced `atlas` block at the cursor), `Convert iframes in this note`, `Convert iframes in all notes`, `Convert back in this note`. Every convert shows the preview list first. The template note is skipped unless the command runs on it directly.
  - `onunload` of each block calls `destroy()` and unsubscribes from the store. The plugin's `onunload` stops the store.
- [ ] **Step 1: Write the failing tests:**
  - `source.test.mjs`: scan `src/**/*.js`. No call named `modify`, `create`, `append`, `write`, `remove` or `rename` on the vault or adapter, except `vault.process` in `src/convert-modal.js`, and that call's target is never the diagram path setting.
  - `obsidian-reader.spec.js` loads `page.html` through `page.route` from disk (no server). The page holds a scrolling note with two `atlas` blocks and the fixture workflows. Tests:
    - each block draws its sheet's nodes;
    - the outline toggle shows the list, and a click zooms the map;
    - the wheel over the map changes the camera and the note does not scroll;
    - the wheel beside the map scrolls the note and the camera is unchanged;
    - a store change redraws both blocks and keeps each camera;
    - unloading a block, then pressing Space in a text field, reaches no canvas code (no `preventDefault`);
    - a sheet id with a typo shows E1 with a close name.
- [ ] **Step 2:** Run both. Expected: FAIL.
- [ ] **Step 3: Implement** the view, the modals, settings and `main.js` wiring, then the harness stub, which implements only what the plugin calls.
- [ ] **Step 4:** Run `npm test` in `obsidian-plugin/`, `npx playwright test` at the root, and `npm run build`. Expected: all pass.
- [ ] **Step 5: Commit**: `feat(obsidian): atlas block view, insert and convert commands, settings`.

### Task 7: Docs, review and the pull request

**Files:**
- Create: `obsidian-plugin/README.md` (build, install by copying `main.js`, `manifest.json` and `styles.css` into `<vault>/.obsidian/plugins/workflow-atlas-reader/`, settings, the block format, limits)

- [ ] **Step 1:** Write the README.
- [ ] **Step 2:** Run the whole gate: `npm test` at the root and `npm test` plus `npm run build` in `obsidian-plugin/`. Compare with the Task 0 baseline.
- [ ] **Step 3:** Freeze the branch, then one cross-model review of the branch diff (gpt-6.2-sol, read-only, through hc-model-runner). Fix only important actual bugs, each red then green. List the rest as proposed follow-ups.
- [ ] **Step 4:** Push `feat/obsidian-reader` and open a pull request into `main`. Do not merge. The body names what was proven in a browser harness and what waits for the real vault (design T7).

### Not in this plan, waiting for the owner

- Design T7 in the real vault: copy the build into `.obsidian/plugins`, enable it, convert one note, take the screenshots. Each step needs the owner's yes.
- Deploying the canvas.js change to the running Atlas (`~/.local/share/vault-stack/workflow-atlas` stays at 4b57f35).
