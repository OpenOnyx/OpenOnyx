# Canvas opening responsiveness — 2026-11-19

The reported case is opening an existing canvas. A new empty canvas and a
30-card synthetic canvas opened in isolated production tests. A 600-card
synthetic existing canvas reproduced a main-thread pause: at overview zoom,
hundreds of full Markdown components were mounted for unreadably small cards.

The fix adds lightweight text summaries at overview zoom and admits full
Markdown previews two at a time through display requestAnimationFrame callbacks.
All readable text cards remain eligible; panning retains already-admitted text
previews and delays new work until interaction settles. Embedded-note previews
stay within their eight-card budget at high zoom. The full source remains in the
Yjs document: overview truncation affects presentation only, and the regression
opens a summary for editing and checks the complete text beyond 400 characters.

Opening also restores the viewport from the local canvas JSON. The viewport is
intentionally absent from shared Yjs metadata; reading it only from that shared
map caused needless fit-to-all behavior on reopen. Local canvases now skip cloud
channel connections, the 300ms peer wait, and accumulating outbound update
buffers. Local disk saves and connected-cloud batching retain focused coverage.

## Validation

- 799 selected-suite tests passed with 4 skipped, using the existing plugin and
  personal retrieval exclusions; all 14 focused canvas tests passed.
- Canvas compatibility checks, type checking, the normal Linux Tauri release and
  Debian bundle passed. The current binary hash is in the JSON report.
- The production 600-card case opened with 600 lightweight summaries and zero
  full Markdown previews at overview zoom, without reported renderer errors.
- The native create/edit/save/reopen workflow verified all 1,096 characters of
  edited source on disk and again after reopening. All tests used disposable
  profiles and synthetic vaults.

The exploratory 50ms heartbeat's largest interval was 1,282ms before, 229ms in
an intermediate preview-only build, and 362ms in the final build. These are
individual instrumented Linux runs, not display FPS, a statistically controlled
benchmark, or proof of zero pauses. Background workload can affect them. The
canvas was 1518 × 560 before and 1519 × 560 in the final run (one-pixel compositor
rounding). The baseline binary hash was not recorded. All raw results are kept
in `canvas-responsiveness.json`; no percentage saving is claimed.

The user's exact canvas filename is still pending, so its specific contents and
linked assets have not been tested. The fixture-copy flag copies canvas JSON,
not linked Markdown/image files. Windows and RAM usage were not measured here.

## Reproduction

See `scripts/diagnostics/README.md`. Use `canvas-opening.js` with an existing
canvas fixture, or `canvas-workflow.js` with a new disposable canvas. The large
fixture used 600 text nodes in 20 columns with 300px horizontal spacing and 200px
vertical spacing, 260 × 170px cards, and 15 paragraphs of short formatted text
per card. Fresh profiles and offline semantic indexing were used throughout.
