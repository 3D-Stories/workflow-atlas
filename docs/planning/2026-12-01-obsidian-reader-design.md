# Workflow Atlas reader for Obsidian

## Decision

Build an Obsidian plugin that draws an Atlas sheet inside a note, read-only, in Obsidian's own look.
It reads the diagram file straight from the vault, so a map shows even when the Atlas server is down.
Editing stays in today's Atlas page, which the plugin opens in a tab. The plugin never writes the diagram file.

```verdict
chosen | Plugin 2, "read in the note": a native read-only map with an outline toggle, plus an Insert picker.
owner | Picked on 2026-12-01, with "map, with a list toggle", "sync maybe later", and the wheel rule below.
size | Medium. About 700 to 1,000 lines of plugin code, about 80 lines in canvas.js, and their tests. Both are estimates.
```

```chips
design | wip
nothing built | planned
editing in Obsidian | planned
```

The single change that makes it work: canvas.js learns a read-only mode, a clean-up call and a reload that keeps the view.
Then the same drawing code that runs the Atlas page can run inside an Obsidian note without taking over the page.

## Why

Today each note holds one line of HTML. It shows the Atlas web page inside a frame.

![Today: the Atlas page in a frame](assets/mockup-today.png)

| Weight | Problem | What the owner sees |
|---|---|---|
| high | The map needs the server | The frame is blank whenever the Atlas server is down, and on any other device. |
| medium | Raw HTML in every note | A typo in the address gives a blank box, with no message. |
| medium | A second title inside the frame | The frame repeats the title, a counter line and help text under the note's own title. |
| medium | A scroll bar inside the note | The frame height is a guess, set by a CSS snippet in the vault. |

The owner wants the diagrams to look and behave like part of the note.

## Goals, non-goals and anti-goals

| Id | Goal | Detail | Level |
|---|---|---|---|
| G1 | A note shows its sheet as a map, in Obsidian's colours and fonts | No second title. The note's own scroll bar is the only one. | must |
| G2 | The map shows from the vault file alone | No Atlas server needed to look at it. | must |
| G3 | Claude's edits over MCP show live | The map redraws in place when the file changes, keeping the view. | must |
| G4 | An outline toggle shows the same sheet as a list of steps | Status in words, steps inside each box. | must |
| G5 | "Insert workflow" adds a sheet by searching its title | No sheet ids to remember. | must |
| G6 | "Open in Atlas" opens today's editing page in a tab | On the same sheet and box. | should |
| G7 | The workflow notes convert from the iframe line, and back again | A preview first, one note or all. | should |

| Id | Non-goal | Why | Level |
|---|---|---|---|
| N1 | Editing inside Obsidian | Sheets are made by a script, so hand edits are lost on its next run. | must-not |
| N2 | Any change to server.mjs or to MCP | The vault setup forbids it today. | must-not |
| N3 | Syncing the vault to other devices | Not now. G2 keeps it possible. | should-not |
| N4 | Fixing the existing save race in the Atlas page | Proposed as its own follow-up, below. | should-not |

| Id | Anti-goal: a failure even if it works | Detail |
|---|---|---|
| A1 | The plugin writes the diagram file | Any write path at all is a failure, even an unused one. |
| A2 | Keys typed in a note move a map | Space, arrows and Backspace belong to the editor unless the map has focus. |
| A3 | Plugin CSS changes anything outside its own blocks | Every rule is scoped to the plugin's container. |
| A4 | A new network port, proxy route or public address | The Atlas server stays private, as today. |

## Approaches

```options
1 · Insert helper only | Small. Search by title, it types today's iframe line. Turning it off changes nothing. | The look, the inner title and "blank without the server" all stay. |
2 · Read in the note | Native map in Obsidian's look, shows without the server, live MCP updates, includes the picker. | Medium. canvas.js needs a read-only mode, a clean-up call and a reload that keeps the view. Re-check at each Atlas update. | chosen
3 · Edit in an Obsidian tab | Full editing in Obsidian, a Workflows side panel. | Large. Needs one guarded writer for the file and a server.mjs change. Hand edits are lost when the script reruns. | rejected
```

Plugin 3 was rejected for two reasons. The sheets are generated: the Bug fix note says to change the generator script and rerun it, never the diagram file. And no safe single writer exists today (see "Found on the way").

## What the owner sees

![Plugin 2: the map drawn inside the note](assets/mockup-plugin2-reader.png)

The mockups are sketches of the layout. The boxes themselves are drawn by canvas.js, exactly as the Atlas page draws them today.

A note holds a short code block named `atlas` instead of the iframe line:

```atlas
sheet: ds-full-game-build
path: ring-loop
```

`path` is optional. It opens the map zoomed into that box, like today's `#sheet/node` address.

```nodes
The atlas block
  Bar | sheet title, status counts, Fit, Outline, Open in Atlas
  Map | read-only, drawn by canvas.js, pan and zoom, double-click dives in
  Outline | the same sheet as a list, status in words, click to zoom the map
  Detail strip | the selected box: title, status, steps inside, next box
```

### The mouse wheel

The owner's rule, 2026-12-01: the pointer decides.

| Pointer | The wheel |
|---|---|
| Over the map | Zooms the map, and dives into a box or climbs out, as in the Atlas page today. |
| Anywhere else in the note | Scrolls the note. |

The map never shows a scroll bar of its own. This is canvas.js's current wheel behaviour, so it needs no extra change.

When the Atlas server is stopped, the map still shows. Only "Open in Atlas" is affected, and the bar says so.

![Plugin 2 with the Atlas server stopped](assets/mockup-plugin2-server-down.png)

The "Insert workflow" command searches all sheets and every box that has steps inside, showing the path.

![The Insert workflow picker](assets/mockup-plugin1-insert.png)

## How it works

```nodes
Obsidian plugin (obsidian-plugin/ in this repo)
  main.js | built by esbuild from src/, imports ../canvas.js and ../shared/
  Code block renderer | one per atlas block, cleaned up when the note closes
  File watcher | vault events on the diagram file, debounced
  Commands | Insert workflow, Convert iframes, Convert back
  Settings | diagram file path, project name, Atlas page address
canvas.js (shared with the Atlas page)
  readOnly option | blocks every gesture that changes a sheet ~
  destroy() | removes document and window listeners and timers ~
  reload that keeps the view | new sheet data, same camera, focus and selection ~
workflows.json in the vault | read only, never written
Atlas server | unchanged, still serves the editing page and MCP
```

### canvas.js changes

The owner's vault rules allow changes to `canvas.js`, `styles.css` and `shared/` in this fork, and never to `server.mjs`.
Each change is an option the Atlas page does not pass, so the page behaves as today.
They are written so they could go upstream later. No upstream pull request is part of this work.

| Id | Change | Detail | Level |
|---|---|---|---|
| C1 | Add opts.readOnly | When true, drag, resize, rename, add, delete, connect and edit mode all do nothing. onChange never fires. | must |
| C2 | Add destroy() | Removes every listener canvas.js added to document and window, and stops its timers. | must |
| C3 | Keys only with focus | Space-pan and other keys act only when the map has focus. Esc or a click outside releases it. | must |
| C4 | Add a reload that keeps the view | Takes new sheet data and keeps the camera and focus path. It finds the selection again by its id path. Today load() refits, returns to the top and clears the selection (canvas.js load). | must |
| C5 | The Atlas page is unchanged | Without the new options, behaviour is what it is today. The existing tests pass. | must |

### Reading and refreshing

| Id | Rule | Detail | Level |
|---|---|---|---|
| R1 | Read the diagram file with the vault adapter | Default path `Attachments/workflow-atlas/projects/workflows/workflows.json`, set in settings. | must |
| R2 | Migrate each sheet the way app.js does | migrateSheet from shared/migrate.js, on a private copy. | must |
| R3 | Resolve mounted boards | Pass resolveSheet so a box that mounts another sheet shows it, read-only. | must |
| R4 | On a parse error, keep the last good map | Show the file path and the error under the bar. | must |
| R5 | Refresh on file change | Debounce about 250 ms, re-read once, redraw every open block through C4. | must |
| R6 | Watch for the server's atomic save | The server writes `workflows.json.tmp-<id>`, then renames it over the file. A rename onto the path, a create or a modify all count. The `.tmp-` files are ignored. | must |
| R7 | Read the answers file if present | `reviews/_workflows.json` beside the diagram file, read-only, for the question counts. With no file, every question shows as open, as in the Atlas page. | should |
| R8 | No write path | No vault.modify, vault.process or adapter.write call on either file anywhere in the code. A test checks the source. | must |

The diagram file is a plain file inside the vault. It is not a symbolic link and not in a hidden folder (checked 2026-12-01).
The same folder is mounted into the Atlas container as its data folder, so both sides see the same file.

### Error states

| Id | State | What the block shows | Level |
|---|---|---|---|
| E1 | Sheet not found | Which sheet, close names, and Insert workflow. | must |
| E2 | Path segment not found | The missing part and "Open the parent". | must |
| E3 | File missing or unreadable | The path from settings and a Retry button. | must |
| E4 | Atlas server not running | The map still shows. "Open in Atlas" says the server is not running. | should |

### Open in Atlas

The button opens `http://localhost:5174/index.html?p=workflows#<sheet>/<path>` in Obsidian's Web viewer, in a new tab.
That address works only inside the server-side Obsidian, exactly as today. A server check uses Obsidian's `requestUrl` on `/api/health`.

### Converting the notes

Today 20 files hold the iframe line: 16 workflow notes, the template, two notes that show it as an example, and one note in the trash.
All 20 use one form, checked 2026-12-01: `src="http://localhost:5174/index.html?p=workflows#..."` with `width="100%" height="640"`.
Three of them carry a `sheet/node` path after the `#`.

| Id | Command | Detail | Level |
|---|---|---|---|
| V1 | Convert iframes | Match only that exact line form. Skip lines inside code fences. Show a preview list first. | must |
| V2 | Convert back | Write the same standard line from the block's sheet and path. Since every line uses one form, this gives back the original bytes. | must |
| V3 | The template is a separate step | Templates/Workflow Template.md changes only on its own command. | should |

## Tests and proof

| Id | Test | Detail | Level |
|---|---|---|---|
| T1 | canvas.js readOnly | A Playwright test: drag, rename and add do nothing, and onChange never fires. | must |
| T2 | canvas.js destroy() | A Playwright test: after destroy(), Space and resize events reach no canvas code. | must |
| T3 | canvas.js reload keeps the view | A Playwright test: zoom into a box, select one, reload with changed data. The camera, focus and selection stay. | must |
| T4 | Atlas page unchanged | The existing unit and e2e suites pass. | must |
| T5 | Plugin logic | node --test on block parsing, path resolution, migration, the save-rename events, and the convert round trip on the real line form. | must |
| T6 | No write path, scoped CSS | A test reads the plugin source and its CSS. | must |
| T7 | Real Obsidian | The plugin in the real vault: a map, the outline, a live MCP edit, the wheel rule, and the server-down state. Each gets a screenshot. | must |

How T7 runs, as the builder's guide:
- The live MCP edit uses a throwaway sheet made over MCP and deleted after, as the sysop#448 checks did. Real sheets are not edited, and no demo content stays.
- Copying the built plugin into the vault's `.obsidian/plugins` folder waits for the owner's yes at that step.
- Nobody drives the Obsidian page while the owner is connected to it.

## Risks to check first

| Weight | Risk | Status and plan |
|---|---|---|
| high | Obsidian may not report an outside write to a .json file | INFERRED. Spike it first in the real vault: let the server save, and watch the events. Fallback: a light poll of the file's modified time. |
| medium | The server's rename may show as delete plus create | INFERRED. R6 handles every event on the path, not only modify. |
| medium | canvas.js CSS assumes it owns the page | CONFIRMED in styles.css. The plugin needs a scoped copy, with Atlas colours mapped to Obsidian's theme colours. |
| low | Web viewer may be off or may refuse localhost | INFERRED. Fall back to opening the address in the system browser. |

## Found on the way

```callout
warn | Bad news first: today's Atlas page can lose a Claude edit
The page saves a whole sheet with no version check (server.mjs, the sheet PUT handler). It also saves its
pending edits before each live reload (app.js, the livereload handler). So a browser edit made within about a
second of a Claude edit can overwrite it. This plugin cannot fix or worsen it, because it never writes.
Proposed follow-up: a version check on the sheet PUT, with a clash message in the page.
```

```callout
note | The sheets are generated
A script outside this repo builds every sheet and saves it over MCP. Any edit made by hand, in any editor,
is lost the next time it runs. This is why editing in Obsidian is out of scope.
```

## Left to the builder

| Id | Choice | Guide |
|---|---|---|
| B1 | The exact Obsidian theme variables for each Atlas colour | Status colours keep their meaning and stay as they are. |
| B2 | Map height | Fit the sheet, capped at about 70% of the window. No inner scroll bar. |
| B3 | Where the detail strip sits on a narrow pane | Any layout that keeps the map readable. |
| B4 | The plugin id and folder name | Suggested: workflow-atlas-reader. |

## Calls made while writing, not by the owner

| Call | Why |
|---|---|
| Boxes are drawn by canvas.js as in the Atlas page, not as in the mockups | One drawing code for both. Different cards would need more canvas.js change. |
| The reload that keeps the view (C4) is in scope | G3 needs it, and the vault rules allow canvas.js changes. |
| The plugin reads the answers file when present (R7) | Without it, every question would show as open. |
| T7 uses a throwaway sheet, and the plugin copy waits for a yes | The owner asked for no demo content, and the plugins folder is the owner's live vault. |
| The canvas.js options are written so they could go upstream | The fork tracks an upstream repo. No upstream pull request now. |

## Proposed follow-ups, not in this work

| Id | Follow-up | Why | Level |
|---|---|---|---|
| F1 | A version check on the Atlas page's sheet save | Closes the save race above. | should |
| F2 | A deploy runbook in the owner's ops repo | How the built plugin gets into the vault's plugins folder. | should |
| F3 | Editing in Obsidian | Only if the generator stops owning the sheets. | may |

```provenance
mockups | docs/planning/assets/mockup-*.png, drawn from the real sheet DS-01
thought partner | GPT-6.2 Astra, read-only, 2026-12-01
builder check | a fresh Claude subagent, read-only, 2026-12-01
checked | canvas.js, app.js, server.mjs at 4b57f35, the vault's 20 iframe lines, the stack compose file
date | 2026-12-01
```
