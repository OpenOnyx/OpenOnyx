# Responsiveness and flat tab-bar follow-up — 2026-11-17

The tab strip now shares the editor background with a single divider. The old
six-pixel lower strip and separate title-bar border were removed; active tabs
use a contained rounded highlight. The native light-theme check reported white
for both surfaces, zero title-bar border width, and one one-pixel pseudo-element
divider at the bottom. [Native screenshot](tauri-flat-titlebar.png).

## Writing and navigation

- Heading-fold ranges and gutter markers are cached by immutable CodeMirror
  document identity. Cursor/selection changes reuse them; document edits rebuild
  the ranges in one pass. Folded positions follow edits above them, and the
  placeholder supports click/keyboard expansion.
- Hidden/empty suggestion widgets skip section/context scans. A regression check
  moves the cursor near the end of a 10,000-line note and requires that operation
  to avoid rescanning the entire note.
- Outline position events update its React tree only when the active heading
  changes, rather than for each scroll/cursor line. Its raw position still tracks
  movement and is used when the document changes.
- The leaf publishes its latest save buffer immediately; visual content updates
  remain debounced. Ctrl+S no longer waits for that debounce to see an edit.
- Autosave completion cannot clear a newer pending edit. Failed disk saves stay
  pending and report a recoverable error. Disk/cloud completion are tracked
  separately. Tauri note writes are serialized by vault/path; an older write
  cannot overtake a newer one, unrelated notes can progress independently, and
  queued work retains its original vault identity.

## Panels, search and graph

- Floating panels coalesce pointer updates on the display animation frame and
  flush the final position when the gesture ends. Blur/cancellation clears the
  gesture, other pointer IDs cannot end it, and small-window clamping keeps the
  panel within the viewport.
- Search input stays immediate while requests are debounced. Late results from
  another query/mode are ignored; closing/clearing cancels queued work. Errors
  have a retry action. Keyboard selection matches the visible result and scrolls
  it into view; Enter cannot open an invisible filename fallback while waiting.
- Every graph physics packet still reaches the renderer, while progress text
  updates without rerendering the full React graph/settings tree. Graph resizing
  uses animation frames instead of the fixed 16 ms timer. Same-count filters
  replace the correct nodes, stale vault responses are ignored, and disposed
  renderers cannot finish initialization into a new graph. Failed initialization
  releases its worker/renderer and offers retry. No-vault state is immediate.
- Graph leave/cancel/blur releases the physics drag pin. Right-button gestures
  cannot start a drag, a long pan does not become a click, and destruction removes
  the pointer listeners. These fixes prevent stuck nodes and retained handlers.

## Verification

The full selected Vitest suite passed **781 tests, four skipped**. Two further
graph regression cases were then added; the graph file passed all six checks.
The product code did not change between those runs. The personal retrieval suite
and default real-plugin bundle exclusions remain the same as earlier work.
Renderer type checking, the Electron production build and the Tauri release/
Debian package build passed.

```sh
npm run lint
npm test -- --exclude tests/e2e/retrieval-evaluation-suite.test.ts --maxWorkers=2
npx vitest run tests/graph-responsiveness.test.ts --maxWorkers=1
npm run build
CARGO_BUILD_JOBS=2 npm run tauri -- build --bundles deb
```

The normal Tauri release then passed an isolated native webview check with five
generated notes and fresh XDG/profile directories. It checked the actual computed
tab-bar styles, typing followed by same-turn Ctrl+S with Rust disk readback,
switching away/back, and Read/Edit restoration. The captured run read back the
saved edit in **93 ms**, before the two-second autosave timer could fire. This is
one small synthetic functional test, not a general latency benchmark.
[Raw report and binary fingerprint](tauri-responsiveness-smoke.json).

Only disposable generated notes were edited. Existing vaults and installed
profiles were not opened or modified. The test instance was stopped afterwards.
The updated Linux executable is `src-tauri/target/release/app`; the Debian package
is `src-tauri/target/release/bundle/deb/OpenOnyx_1.0.5_amd64.deb`. The Electron
build/release path remains available.

Sustained device-refresh presentation, physical wheel/touchpad behavior under
real vault/media workloads, Windows/WebView2, installer upgrades and a new RAM
comparison remain unverified. The changes improve specific bottlenecks and
failure cases; they do not establish zero latency or the absence of all bugs.
