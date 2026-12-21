# Tauri migration audit (work in progress)

The Electron release remains the supported desktop build. The normal Tauri
launch (`npm run tauri -- dev`) now opens the preview and connects the core
adapter. Use only a disposable vault copy because settings and integrations
are incomplete. Tauri never falls back to the in-memory browser mock.

The Rust preview has experimental commands for dialog-authorized selection and
capability-scoped reading and atomic replacement of notes, plus a typed wrapper
in `src/desktop/tauri-vault.ts`. The preview uses a preliminary Rust file
tree, scoped data access, file metadata, recent-vault history, and a recursive
native watcher. The
save command requires the caller to identify the vault it started with so a
queued save cannot be redirected to a different active vault.

MiniLM model cache transfers have a raw binary IPC path to avoid JSON arrays.
Other binary operations still use JSON and need review before measuring or
shipping. Watcher behavior and history reopening have focused Linux tests but
still need full app and Windows testing. Electron's localStorage settings are
not yet imported.

Linux preview verification: with a fresh isolated profile and a backend-enforced
test-vault path, the app restored a copied vault, created and opened Markdown,
accepted an editor input, saved it with Ctrl+S, and showed the saved text after
restart. Ctrl+G displayed the graph. Canvas creation reached its name dialog;
canvas editing, graph interaction, attachment paste and installer behavior have
not been verified end to end. A PNG rendered in WebKit from the copied vault.
The existing MiniLM worker produced dense 384-dimensional semantic vectors;
in a small three-note check, the related note had cosine similarity 0.648 and
the unrelated note 0.081. A file added externally while the preview ran was
detected and indexed. This is not a full retrieval evaluation, and model-cache
persistence across restarts still needs verification. No Windows or Electron
RAM comparison has been run. `OPENONYX_PREVIEW_VAULT_ROOT` is a debug-only
restriction for tests.

On Tauri, the MiniLM worker is terminated after 30 seconds without inference
requests, so it does not retain the loaded model indefinitely after indexing.
The next semantic request loads the model again. This lifecycle is covered by
a worker-client test; settled memory after worker termination has not yet
been measured.

### Linux memory diagnosis, 2026-11-09

An optimized release binary was launched with isolated XDG data/config/cache
directories and a disposable copy containing 585 Markdown files (13,534,475
bytes in total, including one 5,681,942-byte note). Original vault metadata was
excluded. Samples sum PSS from `/proc/<pid>/smaps_rollup` across the launched
process and its descendants: native app, WebKit web process and network process.
This is a diagnostic run on the active desktop, not an Electron comparison.

The document CSP omitted `ipc:` from `connect-src`. Tauri's installed IPC
implementation falls back to JSON postMessage transport when its custom
protocol is blocked, expanding binary payloads into number arrays. Adding
`ipc:` and `http://ipc.localhost` enabled binary model-cache writes. Note reads
also now return binary responses, and document indexing limits concurrent reads
to four instead of launching a request for every note at once.

Before the CSP correction, the first run reached 2,197.1 MiB PSS at 15 seconds
(984.9 native, 1,160.4 web process, 51.7 network). A repeat with binary note reads
and bounded concurrency still reached 1,951.7 MiB at 14 seconds and was stopped
at a 1.5 GiB safety threshold; sampling can overshoot that threshold.

After the CSP correction, a 90-second run recorded:

| Seconds after launch | Total PSS (MiB) |
| --- | ---: |
| 5 | 552.4 |
| 15 | 617.2 |
| 30 | 858.8 |
| 60 | 944.0 |
| 90 | 915.6 |

The observed peak was 974.5 MiB at 67 seconds; at 90 seconds the native process
used 170.2 MiB, web process 693.7 MiB and network process 51.6 MiB. The quantized
22,972,370-byte ONNX model and tokenizer/config JSON files were present in the
temporary vault's model cache. Indexing was still running, so this run does not
measure complete cold-indexing peak, settled idle, idle worker reclamation,
startup-to-editable latency, frame rate, or Windows behavior. These results do
not establish that the migration meets the memory/performance goal.

## Current boundaries

- `electron/main.ts` creates the window, menus, vault asset protocol, vault
  history and platform packaging behavior. `electron/preload.ts` exposes the
  renderer bridge; `electron/ipc.ts` implements vault, filesystem, search,
  graph, watcher, dialog, attachment, window, clipboard and network handlers.
- `electron/fileSystem.ts` owns vault-relative I/O and `.openonyx` data. It
  migrates `.openobsidian` to `.openonyx` if only the legacy directory exists.
  Path validation and symlink behavior need an explicit cross-platform design.
- Notes remain Markdown files in the vault; canvas files, attachments, and
  metadata stay alongside them. Vault data and embedding caches live under
  `.openonyx`. Recent vault paths are in `vault-history.json` under Electron's
  user-data directory. General settings and bookmarks also use localStorage;
  a system webview has a different storage profile, so these need explicit
  migration. Google Drive credentials use Electron safeStorage and need a
  separate secure migration/reconnect design.
- `src/utils/api.ts` is the main adapter, but some code checks
  `window.electronAPI` directly. `src/lib/nodeCompat.ts` and plugin code contain
  Node/Electron compatibility shims; Obsidian plugins are out of scope, but
  non-plugin call sites must be audited before disabling those shims.
- Native integrations also include Google Drive, MCP processes, external links,
  document import, drag-out, PDF export, clipboard, Ollama/network requests,
  and the separate thought-model service. They require individual ports and
  security review; they are not supplied by the scaffold.
- Search and graph operations currently call Electron's search engine through
  the bridge. The embedding worker is TypeScript and uses ONNX Web, but requires
  a live WebKit/WebView2 test, including model download, WASM, cache persistence,
  cancellation, and cold indexing before its behavior can be considered ported.

## Platform checks still required

### Linux Wayland 60 FPS ceiling — fixed, 2026-11-10

The native frame clock now follows the output. On this machine, the display
reports 144.028 Hz. A standalone GTK/WebKit animation showed GDK using a
16,667 microsecond fallback with system GTK, and 6,943 microseconds with the
app-private fix. The final standalone regression run measured 143.88 animation
callbacks/s (median and 95th percentile both 7 ms), versus 60.54 with system GTK.
Its display-derived regression gate failed with system GTK and passed with the
patch. The WebKit near-60 preference was disabled in both cases.

The cause was GTK's GL presentation path: it discarded `pending_commit` because
EGL commits the buffer, which also skipped the frame callback that supplies GDK
with display timings. The [GTK source](https://github.com/GNOME/gtk/blob/3.24.52/gdk/wayland/gdkwindow-wayland.c)
and the isolated reproducer establish this separately from editor or tab logic.
The earlier WebKit vblank investigation measured a working DRM clock; that was
not the GTK clock responsible for presenting GL buffers.

[The native patch](../src-tauri/native/gtk3/wayland-gl-frame-callback.patch)
requests the callback before the EGL buffer commit and tracks completion during
`after-paint`. It adds no fixed FPS, timer, continuous repaint, or software
rendering mode. The existing Rust adapter still disables WebKit's near-60
preference where its public API is available.

An isolated production comparison used the **same binary**, five synthetic
notes, fresh profiles, 950×700 windows at scale 1, and a 20 second settle. Only
the selected GDK differed. Both windows stayed visible; the patched sample lost
keyboard focus during sampling. The desktop remained in normal use.

| Measurement | System GTK | Patched GTK |
| --- | ---: | ---: |
| Animation callbacks/s | 60.62 | 131.15 |
| New Wayland buffer submissions/s | 59.94 | 129.88 |
| Median callback interval | 17 ms | 7 ms |
| 95th percentile interval | 21 ms | 12 ms |
| Maximum sampled interval | 25 ms | 14 ms |

[Recorded results](performance/tauri-wayland-frame-pacing.json) include process
library paths and the patch hash. Buffer submissions are separate from empty
surface commits; neither is physical presentation feedback. This removes the
fixed 60 Hz ceiling, but is **not a claim of a perfect 144 FPS lock** under every
workload. Earlier short runs under changing visibility/background load varied
widely and are not used for that claim. Large vaults and cold semantic indexing
still need separate frame-pacing checks.

`npm run tauri dev` and `npm run tauri build` prepare the private GDK once.
[Build and reproduction details](../src-tauri/native/gtk3/README.md) cover the
GTK development tools, verified source, dynamic loader paths, and comparison
with system GTK. The normal binary requires no global environment override or
system GTK modification. Linux packages include the library and its complete
source archive, patch, build recipe, and license. Keep the pinned dependency
current with upstream GTK fixes. The production profiler remains an optional
Cargo feature, disabled in normal builds.

Verification: TypeScript check and frontend production build passed; the
applicable renderer suite passed 716 tests with 4 skipped; Rust passed 22 tests.
The renderer run excludes the opt-in retrieval evaluation suite and external
plugin bundle suite, as in the earlier migration checks. The standalone probe
can assert display-derived timing with `--assert-display-rate` (a benchmark
check, not an application FPS setting). Its window must stay visible.

The normal optimized binary was rebuilt without the profiling feature. A
34.20 MiB Debian package was built, extracted without installation, and smoke
launched for eight seconds with a disposable vault/profile. Its mapped window
remained alive and `/proc` confirmed the bundled GDK loaded even with a generic
`LD_LIBRARY_PATH=/usr/lib`. The source archive and license were present. This
checks startup and loader paths, not all installer upgrade or UI workflows.

The patch affects Wayland. AppImage packaging, X11, Windows/WebView2 and
multi-monitor refresh changes have not been verified. The Electron release
path remains available.

Use a **copy** of a real vault to test selection, create/edit/save/reopen,
settings import, attachments, external edits/watchers, tab and panel drag,
editor input/shortcuts, graph and canvas, search and semantic indexing. Repeat
on Linux/WebKitGTK and Windows/WebView2, including packaged installers. Verify
symlink/junction and traversal handling and vault switching with writes pending.
Tauri's different webview origin, clipboard, keyboard, file protocol and GPU
behavior can affect these workflows.

## Note scrolling: style cost and position drift

The note scrolling follow-up found two renderer problems after the native frame
clock fix. The document root carried 202,648 characters of utility classes.
Viewport updates spent tens of milliseconds resolving styles. The Vite PostCSS
transform now replaces the utilities actually exported for the document with a
shared root class, retaining selector specificity, conditional rules and cascade
order. Only adjacent identical rules are combined. The root class string is now
1,325 characters. The original theme definitions remain the source of truth;
unused theme definitions stay inactive. An exclusivity test prevents the
compacted utilities from silently changing local component scopes.

The native style comparison checked 2,259 root variable values across dark,
light, OpenOnyx and Dark Plus with no differences. Sampled typography, colors and
reading layout also matched before the subsequent spacing correction. Only the
editor's estimated virtual content height varied in that comparison.

Paragraph and heading margins also sat outside CodeMirror's measured line boxes.
The observed vertical position error grew to 658.5 CSS pixels within a rendered
viewport. The [CodeMirror maintainer's guidance](https://discuss.codemirror.net/t/how-to-set-the-line-spacing/9277)
is to use padding or line height for line spacing. Paragraph and heading gaps now
use padding. The production geometry regression measured a maximum error of
0.5 CSS pixels both at the start and partway through the synthetic note.

Scroll position and outline reads now join CodeMirror's measurement cycle through
its scroll event handler, rather than scheduling a second layout pass. Read-mode
position saving uses the preview scroller. Empty comment overlays no longer
subscribe to scrolls or measure layout; active overlay updates are batched, and
document-relative read-mode comments need no scroll measurement. Unchanged hidden
Markdown and horizontal-rule widgets retain their DOM nodes across decoration
updates.

The 2026-11-12 paired run used the old and updated **Tauri** profiling binaries,
the same private GTK in both, five fresh synthetic notes with 800 paragraphs each,
a 950×700 CSS-pixel viewport at DPR 1, and a 20 second settle. The Arch/Hyprland
display reported 144.028 Hz. No compiler or test process ran during the samples.
The ordinary desktop remained in use. These are three-second samples from one
paired run, not across-run medians.

| Mode and input | JS callbacks/s before → after | Largest callback gap, ms before → after | New buffers/s before → after |
| --- | ---: | ---: | ---: |
| Edit, discrete wheel | 95.6 → 120.3 | 214 → 139 | 142.0 → 136.6 |
| Edit, slow smooth-axis input | 94.7 → 133.2 | 240 → 79 | 142.6 → 143.2 |
| Edit, fast smooth-axis input | 23.3 → 116.9 | 335 → 64 | 143.0 → 143.9 |
| Edit, fixed 2,000 px/s | 89.2 → 129.1 | 148 → 44 | 143.9 → 143.6 |
| Read, discrete wheel | 142.9 → 143.6 | 26 → 17 | 143.7 → 143.9 |
| Read, fast smooth-axis input | 143.9 → 143.9 | 12 → 12 | 143.0 → 144.0 |

[Recorded results](performance/tauri-note-scrolling.json) retain all eight phases,
binary/library hashes, geometry checks and an earlier updated-build run to show
variation. No sampled phase reached the bottom, and the programmatic phases had
no unexpected trusted wheel input. The programmatic test uses time-based velocity
so its speed does not change with the build's frame rate. Zero-delta synthetic
input keeps the application's existing foreground priority active.

These results establish a reduction in editor stalls and a correction to position
mapping, **not a perfect 144 FPS lock**. In particular, editor callbacks still miss
frames; the wheel sample's native buffer rate also decreased in this pair. The
asynchronous scrolling compositor can submit buffers while the JavaScript thread
updates virtualized content. Buffer submissions and callbacks do not prove
physical presentation, and Wayland tracing adds some overhead.

The GTK input probe delivers simulated events only to its own webview. Its
smooth-axis mode can fall back to a mouse source when GTK exposes no touchpad;
it is not physical device validation. Real mouse/touchpad gestures, other displays,
Windows/WebView2, zoom and media-heavy or mixed-format notes still need checking.
Some existing list, code-block and callout styles still use vertical line margins;
the geometry gate currently covers the paragraph/heading fixture. This follow-up
does not establish RAM savings or cold indexing performance on the 582-note vault.

Verification: 727 renderer/unit tests passed with 4 skipped, excluding the opt-in
retrieval evaluation and external plugin bundle suites as above. Two tests timed
out during concurrent builds; both passed in isolation, then the full suite passed
with two workers and no builds running. Renderer production build and TypeScript
checks, including the Node build configuration, passed. The opt-in native geometry
gate passed. [Probe commands and metric definitions](../scripts/diagnostics/README.md)
describe reproduction, input limitations and rebuilding without the profiling hook.

The normal optimized Tauri binary was rebuilt without the profiling hook and
bundled as a 34.17 MiB Debian package. The extracted package stayed alive and
mapped for 16 seconds with a disposable vault/profile; after focusing its window,
[the rendered note was captured](performance/tauri-note-scrolling.png). Its own
private GDK loaded even with `LD_LIBRARY_PATH=/usr/lib`. This checks packaged
startup and loader paths, not a full installation or upgrade. `npm run build`
also passed, preserving the Electron production build path. AppImage packaging
and Windows installers were not validated in this follow-up.

## Memory comparison still required

Update, 2026-11-16: the [Linux idle comparison](performance/tauri-electron-memory.md)
measured about 452 MiB PSS for Tauri versus 548 MiB for Electron built from
`origin/mcp-server-backend` (`da1cfd8`). This is about 18% less with inference
disabled. There are three valid Electron runs and two valid Tauri runs; one
geometry mismatch was excluded. The user stopped further benchmarking.
Complete cold indexing peaks, Windows measurements and a comparison with
identical frontend revisions remain unverified. The protocol below applies to
that remaining work.

Build packaged Electron and Tauri versions from the same source state; use the
same machine, user profile, copied 582-note vault and settings. Start each from
fully closed, time launch to an editable note, then measure all application,
webview and worker processes at settled idle and during cold semantic indexing.
On Linux record summed proportional set size (PSS) from `/proc/<pid>/smaps_rollup`
for the complete process tree; on Windows use a process-tree tool that reports
private bytes, recording the metric used. Repeat runs and report medians and
peak values separately by OS. A cold indexing run must use an equivalent cleared
embedding cache on a disposable vault copy; do not delete a user's real cache.
The comparison must use matching builds and equivalent settings; development
servers and compiler processes are not part of a packaged app's footprint.

## Startup optimization and measurements, 2026-11-13

The startup change reduces real initialization work; it does not add a timer or
hide the window until the editor is ready. Shared Vite helpers, DOMPurify and UUID
code now have independent chunks, so importing ordinary Markdown does not import
Mermaid. Chunk matching no longer assigns unrelated packages to the collaboration
vendor based on `y-` appearing anywhere in a filename. Vendor runtime dependencies
remain together to avoid a React/CommonJS scheduler initialization cycle detected
by the production smoke test. The final plain-note JavaScript graph is 3,358,713
minified bytes; it excludes diagrams, KaTeX, Vim, the CM5 editor, transformers and
the Electron plugin manager. This is the static entry/App graph, not total assets
or a memory measurement. Optional features can load additional chunks.

The host editor loads Vim only when enabled. Reading view and live-preview
callouts load their math renderer and styles when needed, with isolated parsers;
PDF export loads when invoked. Graph cache invalidation no longer imports the
graph component. Electron's plugin initialization remains available and now
activates a restored vault even if the lazy runtime finishes after restoration.

Tauri no longer reselects the same vault in the Electron initialization effect.
Startup restores workspace metadata and preloads only the visible active notes
before requesting the whole file tree. The existing vault-keyed content cache
passes that text to the editor and retains it across the first vault commit.
Startup snapshots are discarded when the vault changes. Missing notes and damaged
workspace layouts retain their fallback paths. Note and metadata formats and the
existing autosave debounce are preserved.

Paired measurements used normal optimized production binaries on Arch Linux
7.2.14, Hyprland/Wayland, Ryzen 7 4800H, WebKitGTK 2.54.2, GTK 3.24.52 and a
1920×1080 144.028 Hz display at scale 1. Each window had a 956×1043 CSS viewport,
DPR 1 and visible document state. Both builds used the same private GDK patch.
The harness alternated build order across three pairs per fixture, with fresh
processes/XDG profiles, five restored tabs, and 80 paragraphs per synthetic note.
No builds or tests ran during the measurements. The normal desktop's background
load and OS file cache were not controlled.

| Synthetic vault | Median launch → accepted first edit, before | After | Reduction |
| --- | ---: | ---: | ---: |
| 5 Markdown notes | 1,576.5 ms | 1,232.4 ms | 21.8% |
| 582 Markdown notes | 1,683.0 ms | 1,423.8 ms | 15.4% |

The five-note before samples were 3,781.7, 1,576.5 and 1,527.5 ms; the updated
samples were 1,232.4, 1,188.4 and 1,307.6 ms. The first before sample was much
slower and is retained in the data, not used alone to claim a large speedup.
Median shell DOM appearance improved from 1,098.5 to 689.4 ms for five notes and
from 1,111.0 to 741.8 ms for 582 notes. DOM appearance is not measured physical
presentation time.

The probe runs at document start, waits for the restored CodeMirror note and two
animation callbacks, performs an actual editor transaction and reads the saved
file through Rust. **All 12 samples confirmed that the first edit reached disk.**
Save readback is later than editing because it includes the normal autosave
debounce; that time is reported separately. Results and hashes are in
[`performance/tauri-startup.json`](performance/tauri-startup.json), with reproduction
steps in [`scripts/diagnostics/README.md`](../scripts/diagnostics/README.md).

Verification: 739 Vitest tests passed and four were skipped; the personal-vault
retrieval evaluation was explicitly excluded, in addition to the script's default
real-plugin-bundle exclusion. Targeted coverage includes delayed Electron plugin
activation, real lazy Vim commands, math in both views, missing/corrupt workspace
data, vault-switch cancellation, and real React production bundle initialization.
Renderer/build-tool TypeScript checks and the retained Electron build passed.
The normal Tauri release and Linux Debian package built successfully. The
extracted package passed a separate first-edit/save probe and a 16-second normal
launch without instrumentation. Its window rendered the disposable note and
remained alive; `/proc/maps` confirmed that the package loaded its bundled GDK
even with `LD_LIBRARY_PATH=/usr/lib`. The packaged executable differs from the
unpackaged binary by three bytes of bundle-type metadata. A
[screenshot](performance/tauri-startup.png) records the isolated test window.
This was an extracted-package test on Arch, not a system installation/uninstallation
test. AppImage and Windows packaging remain unverified.

These small synthetic fixtures are not the real 582-note benchmark vault or the
user's profile. Fresh profiles do not measure configured cold semantic indexing,
settled RAM, physical input latency, steady frame pacing or Windows startup.
Startup remains visible and can vary with the vault, settings, OS caches and
background load. These results do not establish instant startup or a completely
lag-free application. The packaged Electron/Tauri memory comparison remains open.

## Further startup and cached-note fixes, 2026-11-15

A restored vault could briefly be treated as empty because the first-run note
count started at zero. That put onboarding in front of a successfully prefetched
note until the complete tree scan finished. Successful visible-note reads now
establish a lower bound for the note count in the same commit as workspace
restoration. Welcome is deferred until the initial selection check finishes.
This adds no timer or fixed splash duration. Existing empty Markdown files also
open correctly; a truly unselected vault still reaches Welcome.

Prefetched notes also failed to publish the active content to the parent app
when disk revalidation found identical text. The editor displayed the note, but
its word count and outline could remain empty and Ctrl+S could refuse to save
because the parent's content path was unset. Cache hydration now publishes the
visible text once as a non-edit update. An unchanged disk response does not
publish it again, and unsaved cached text is retained. Regression checks hold
the complete tree promise pending, verify that populated and empty notes accept
edits and Ctrl+S, and confirm that merely loading them does not write a note.

Gutter alignment now uses CodeMirror's keyed read/write measurement cycle and
observes host/gutter resizing. It avoids resetting padding and immediately
forcing layout on activation and every resize. Tests cover RTL, stylesheet
padding, repeated notifications and callbacks queued before detaching a view.
The native paragraph/heading geometry check retains a maximum 0.5 CSS-pixel
position error and zero column-center offset at the top and after scrolling.
This is not a new physical frame-rate measurement.

The build now compacts the two document class-string exports before shipping
JavaScript, while Tailwind/PostCSS still read their original definitions. The
entry shrank from 294,346 to 85,222 minified bytes (209,124 bytes removed). All
existing CSS rules compare identically. The final status view adds one
`.place-items-center` utility; the class-string optimization itself originally
produced byte-identical CSS. These byte counts do not measure RAM savings.

The layout/bundle-only experiment did not establish a first-edit speedup; its
raw samples are retained in the result data. A JavaScriptCore sampling run was
also used to investigate the remaining work, using the pinned
[WebKit 2.54.2 profiler options](https://github.com/WebKit/WebKit/blob/webkitgtk-2.54.2/Source/JavaScriptCore/runtime/OptionsList.h).
Those profiler flags were confined to the diagnostic process and are absent
from the ordinary timing runs and release build.

Final timings compare the previous production binary from November 13 with the
complete new change, in **five interleaved pairs per fixture** on the same Arch
desktop. Both builds use the same private GDK and fresh XDG profiles, five
restored tabs and 80 paragraphs per generated note. The viewport was 956×1043,
DPR 1, on the 1920×1080 144.028 Hz display. No builds or tests ran during sampling;
normal desktop background load and OS caches were not controlled.

| Synthetic vault | Previous build: median launch → first accepted edit | New build | Reduction |
| --- | ---: | ---: | ---: |
| 5 Markdown notes | 1,535.4 ms | 1,395.5 ms | 9.1% |
| 582 Markdown notes | 1,629.3 ms | 1,454.0 ms | 10.8% |

All 20 timing runs confirmed the first edit reached disk through the normal
autosave path. These are new paired measurements under this session's desktop
load; do not combine them with the November 13 medians as though conditions were
identical. Samples, intermediate experiments, geometry, CSS comparisons and
binary hashes are in
[`performance/tauri-startup-followup.json`](performance/tauri-startup-followup.json).

Verification: **747 tests passed and four skipped**, with the same personal-vault
retrieval and default real-plugin-bundle exclusions noted above. Renderer and
build-tool type checks passed. Electron still builds. The Linux Debian package
builds and its extracted executable passes a Ctrl+S-before-typing check, an
unchanged-content disk comparison, and a subsequent edit/autosave check. A
separate 16-second normal launch stayed alive, used the packaged private GDK,
and rendered the note with the correct initial word count in the
[captured test window](performance/tauri-startup-followup.png). The package was
extracted on Arch; system installation/uninstallation was not exercised.

Startup remains visible. These synthetic fixtures do not establish performance
on the real benchmark vault, configured cold semantic indexing, lower RAM,
steady 144 FPS, Windows/WebView2 or AppImage installers. The full packaged
Electron/Tauri memory comparison remains required.

## Memory retention changes, 2026-11-17

The preceding Linux comparison measured roughly 452 MiB PSS for Tauri versus
548 MiB for Electron from `origin/mcp-server-backend`. That is the baseline
before these changes. The user stopped live benchmarking; no updated RAM saving
or frame-rate result has been measured for this build.

The Tauri adapter previously retained every note body after the first backlinks
request. Backlinks, tags and graphs now share a compact TypeScript index of
paths, names, links and tags. Full text is loaded only for full-text search,
using the same Fuse options and complete content. Search-body caching expires
after ten seconds without search activity; corpora over eight MiB of estimated
UTF-16 text are released as soon as the scan completes. This is a retention
budget, not a cap on transient full-text search memory. Four concurrent reads
remain the maximum for each scan. Vault switches/writes invalidate old scans.
Small metadata and result snippets are copied so substring storage cannot keep
an entire large parent note alive.

The shared tab text cache now has an eight MiB budget and each leaf's text cache
has a four MiB budget, with LRU eviction of reloadable content. Unsaved notes and
the most recent oversized note can exceed those budgets to preserve edits.
Closed-tab undo states are released even if their associated cached view had
already been disposed. Recently used live editor views and open-note undo
history retain their existing behavior.

Note and binary saves now send raw IPC bytes to Rust's `save_note_bytes`, using
percent-encoded path/vault headers. This avoids expanding each UTF-8 byte into a
JSON number on every autosave. The new command borrows the binary payload and
delegates to the existing expected-vault check, capability-scoped path validation
and atomic writer. The old save command remains available. Markdown and vault
metadata formats are unchanged.

On Linux, the main WebKit context now uses `DocumentViewer` instead of its
default `WebBrowser` cache policy. The installed WebKitGTK API documentation
recommends this policy for applications without a browser navigation interface.
It reduces browser resource/page caching and leaves acceleration and the existing
display refresh-rate configuration in place. Images/remote embeds may reload
resources after their DOM has been discarded. Explicit model files remain in
the vault cache. This native change needs live image/embedded-resource and
scrolling checks; Windows/WebView2 does not receive this Linux-specific setting.

Verification: 758 frontend tests passed and four skipped, with the same personal
retrieval/default real-plugin-bundle exclusions as earlier; all 23 Rust tests
passed. Focused coverage checks metadata-only retention, search expiration and
oversize handling, stale vault scans, bounded text caching with protected edits,
closed-tab undo cleanup and raw save bytes. Rust tests verify Unicode filenames,
byte preservation, missing metadata, JSON-body rejection, path traversal and
wrong-vault rejection. No application instance was launched for this follow-up.
Renderer type checking, the Electron production build and the normal Tauri
release/Debian package build passed. The updated executable is
`src-tauri/target/release/app`; the package is
`src-tauri/target/release/bundle/deb/OpenOnyx_1.0.5_amd64.deb`. Installer upgrade
behavior and Windows packaging were not exercised in this follow-up.

## Responsiveness and single-surface tab strip, 2026-11-17

The [follow-up report](performance/tauri-responsiveness-followup.md) records fixes
for long-note folding/context scans, outline scroll updates, frame-aligned panel
movement/graph resizing, search and graph request races, graph pointer cleanup,
and latest-edit save ordering. The tab bar now matches the editor background and
has one divider, removing the lower strip and stacked active-tab styling.
The normal Linux Tauri release passed disposable-vault checks for the actual
light-theme styles, immediate Ctrl+S, tab reopening, and Read/Edit restoration.
Frontend tests and both production builds passed. See the report for exact
test counts, the native screenshot, remaining platform checks and limitations.
