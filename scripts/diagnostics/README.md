# Isolated desktop performance probes

### Canvas opening and saving

Use a production binary after builds/tests have finished. The canvas probe
launches only a disposable profile/vault and keeps the source canvas untouched:

```sh
python3 scripts/diagnostics/profile-rendering.py src-tauri/target/release/app \
  --script scripts/diagnostics/canvas-opening.js \
  --native-startup-probe scratch/startup-followup/startup-probe.so \
  --note-count 1 --paragraphs 5 --canvas-fixture /path/to/test-copy.canvas \
  --timeout-seconds 20 > scratch/canvas-opening.json
```

Omit `--canvas-fixture` to create a new canvas through the dock instead. Existing
fixtures appear as an inactive tab, so the check opens them from a running note.
The 50ms heartbeat records the largest event-loop interval across opening; it
does not measure display FPS or native startup. Record canvas dimensions and
compare identical fixtures and settings. Linked notes/images are not copied by
this flag, so linked-asset behavior requires separately seeding those assets.

To create a canvas, add a text card, save its complete source, switch to a note
and reopen the canvas, use `--script scripts/diagnostics/canvas-workflow.js`
without a canvas fixture. The check reads the native file back and verifies the
full text beyond the overview thumbnail. Use `--timeout-seconds 30` for that
multi-step workflow. Existing launch-authorization requirements still apply.

### Browser-shaped tab strip check

After building the normal Tauri release and compiling the document-start probe
described below, run this only when app launches are authorized:

```sh
python3 scripts/diagnostics/profile-rendering.py src-tauri/target/release/app \
  --script scripts/diagnostics/titlebar-reference.js \
  --native-startup-probe scratch/startup-followup/startup-probe.so \
  --note-count 3 --paragraphs 10 \
  --screenshot scratch/reference-tabs.png > scratch/reference-tabs.json
```

The probe uses three synthetic notes and a disposable profile, selects the third
tab, and checks its shape, separators, close buttons, single divider and shared
editor background. It defaults to the dark theme shown in the reference.
Screenshots require Hyprland/grim and stable, focused, on-screen window bounds;
the harness skips capture if that cannot be verified. Native checks still report
independently. It does not benchmark frame rate, startup or RAM.

For the floating icon dock, use `--script scripts/diagnostics/dock-reference.js`
with the same command. That probe verifies icon-only accessible buttons, equal
48-pixel targets, 22-pixel icons, a rounded 62-pixel surface, and tooltips above
the dock through the real delegated hover/focus handlers. It also opens and
dismisses More tools and verifies focus returns to the trigger. The screenshot
shows the Search hover tooltip; pointer events are synthetic.

To check tab descenders, accents and the loaded UI font, use
`--script scripts/diagnostics/tab-typography.js --note-count 1`
and `--tab-label 'Typography gypqj ÅÉ'`. The probe compares the real label's
line box with canvas glyph bounds after fonts load, checks vertical centering,
and verifies horizontal ellipsis remains enabled. Its JSON includes font
family/size, line height, glyph ascent/descent bounds and label clearance.

### Packaged Electron versus Tauri memory (Linux/Hyprland)

`compare-memory.py` launches applications: obtain the user's authorization first.
It uses disposable copies and fresh profiles, never the source vault's profile.
It requires Python 3, Node 22+, Hyprland's Lua dispatch API and a compiled
`native-startup-probe.so` (compile command below). Use production executables,
finish builds before measuring, and keep other applications/workload unchanged.

Build the requested Electron baseline in its own checkout. These commands are
for a fresh benchmark directory; retain the full commit ID in the report:

```sh
OPENONYX_REPO="$(pwd)"
git worktree add --detach scratch/ram-comparison/electron-mcp-source origin/mcp-server-backend
cd scratch/ram-comparison/electron-mcp-source
npm ci --prefer-offline --no-audit --no-fund
npm run build
npx --no-install electron-builder --linux dir --x64 --publish never \
  --config.directories.output=../electron-mcp-package \
  --config.electronDist="$OPENONYX_REPO/node_modules/electron/dist" \
  --config.npmRebuild=false
cd "$OPENONYX_REPO"
```

The explicit `electronDist` reuses the installed Electron distribution; verify
its version equals the baseline's locked version. If it differs, install that
locked version in the isolated checkout and omit `electronDist`. Rebuilding
native dependencies is unnecessary for this tested baseline. Do not copy local
OAuth credentials or personal configuration into the checkout.

Build/package Tauri separately using the migration instructions, then extract its
Debian package into a scratch directory with `dpkg-deb -x`. This retains the
packaged executable's private GDK library layout; extraction also works on Arch.

```sh
python3 scripts/diagnostics/test_compare_memory.py
python3 scripts/diagnostics/compare-memory.py \
  --tauri scratch/startup-followup/debian/root/usr/bin/app \
  --electron scratch/ram-comparison/electron-mcp-package/linux-unpacked/openonyx \
  --source-vault /path/to/source-vault \
  --probe scratch/startup-followup/startup-probe.so \
  --electron-source-ref origin/mcp-server-backend@FULL_COMMIT_ID \
  --pairs 3 --settle 30 --sample-seconds 15 \
  --output scratch/ram-comparison/idle.json
```

Add `--tauri-before /path/to/saved/pre-change/app` to include a saved Tauri
baseline in the same session. Runs alternate the three build variants in reverse
order on the second pass. The harness centers each test window and checks that
it remains on-screen; the current position guard targets this laptop's
1920×1080 scale-1 display. Moving or resizing it restarts idle settling, and
repeated changes invalidate the run. Leave it fully visible during sampling.

The fixture is a deterministic 582-note subset, retaining the largest note.
It copies Markdown and timestamps only, creates a one-tab workspace and checks
the opened editor document's UTF-16 length/hash. Source settings, plugins, keys,
attachments and embeddings are excluded. The corpus hash makes runs comparable
without publishing note names or text. Both windows are 950×700 CSS pixels;
their actual viewport, scale and document visibility are recorded.

For the idle baseline the document-start probe sets identical common settings
and `navigator.onLine = false`, with no cached model. Thus this is **idle without
semantic inference**, not an indexed/model-loaded session. Worker and model
request counters verify that condition. Electron receives the script through
loopback CDP, reloads and detaches before samples; WebKit uses the opt-in preload
probe. Both have small instrumentation costs; the Electron debugging server
remains enabled. These probes do not provide comparable startup timings.

Each run waits 30 seconds after the expected note is ready, then samples every
second for 15 seconds. The report includes each process and summed PSS, RSS and
SwapPss. Descendants and tracked reparented children are included; orphaned
Crashpad helpers are identified by the unique profile path. The external CDP
companion is excluded. PSS charges shared resident pages proportionally; summed
RSS double-counts shared pages. SwapPss is separate. This does not measure total
GPU VRAM, kernel allocations or private bytes. Runs alternate order by pair;
the headline number is the median of the three per-run medians. No compiler,
development server or Electron builder is included.

To measure the beginning of cold semantic indexing, seed only the same public
MiniLM model assets into both fresh vault copies. `--model-directory` must contain
`config.json`, `tokenizer.json`, `tokenizer_config.json`,
`special_tokens_map.json` and `onnx/model_quantized.onnx` from
`Xenova/all-MiniLM-L6-v2`. The harness records their hashes; embeddings/queue state
start empty. Cached model assets exclude download variability while model loading
and inference remain cold in each application.

```sh
python3 scripts/diagnostics/compare-memory.py \
  --tauri scratch/startup-followup/debian/root/usr/bin/app \
  --electron scratch/ram-comparison/electron-mcp-package/linux-unpacked/openonyx \
  --source-vault /path/to/source-vault \
  --probe scratch/startup-followup/startup-probe.so \
  --electron-source-ref origin/mcp-server-backend@FULL_COMMIT_ID \
  --mode indexing --model-directory /path/to/all-MiniLM-L6-v2 \
  --pairs 1 --index-seconds 180 --max-memory-mib 1600 \
  --output scratch/ram-comparison/indexing.json
```

Indexing records startup and one-second samples, worker results/errors and
persisted queue counts. A 180-second limit or 1600 MiB PSS+SwapPss limit stops
only the test instance. Increase limits deliberately on a machine with capacity
to finish the full corpus. A truncated run reports an **observed peak**, never
a complete indexing peak or a percentage saving. Queue completion alone does
not prove successful semantic inference: inspect worker results/errors and stored
semantic versus lexical entries. Completed runs also attempt 30 seconds of
settling followed by 15 seconds of post-index idle sampling.

On Windows, build/package the same revisions, use two independent disposable
vault copies/profiles with the same settings and model/cache state, and record
the entire Electron/WebView2 process trees. Use Process Explorer's Private Bytes
and Working Set columns and save one-second samples (including msedgewebview2,
GPU and utility children). Repeat three times after 30 seconds of settled idle;
record a separate maximum through fully completed cold indexing. Report those
metrics as Windows measurements, not Linux PSS. This Linux harness does not
automate that Windows procedure.

### Rendering probes

For the functional responsiveness/tab-bar check on a normal production build:

```sh
python3 scripts/diagnostics/profile-rendering.py src-tauri/target/release/app \
  --script scripts/diagnostics/responsiveness-smoke.js \
  --native-startup-probe scratch/startup-followup/startup-probe.so \
  --paragraphs 40 --screenshot scratch/responsiveness.png
```

This uses five generated notes and a fresh profile. It verifies the actual light
theme's flat title-bar surface/divider, same-turn typing/Ctrl+S with Rust disk
readback, tab reopening, and Read/Edit restoration. Keyboard events are synthetic.
It does not measure sustained FPS or constitute physical keyboard/scroll testing.
Screenshot capture uses Hyprland/grim, targets only the test window, and requires
that window to be fully on-screen and focused. The launch authorization rule
above also applies to this check.

The rendering probes launch a production test binary with five synthetic notes, temporary
vault metadata and a fresh XDG profile. They do not open your vault. The renderer
injection exists only when the optional `render-profiling` Cargo feature is built
and the harness supplies its loopback receiver port. Normal releases omit it.

Keep the test window visible on the monitor being measured. Do not run compilers
or tests during timing samples. Avoid wheel input over the test window; a
programmatic phase with `unexpectedPhysicalWheel: true` is contaminated. The
harness stops only the process group it created and removes its temporary data.

On Linux with the project's GTK/WebKit development packages installed:

```sh
npm run tauri:prepare:linux
npm run tauri:frontend:build
CARGO_BUILD_JOBS=2 cargo build --release --manifest-path src-tauri/Cargo.toml --features tauri/custom-protocol,render-profiling
mkdir -p scratch/render-profiling
cc -shared -fPIC scripts/diagnostics/native-wheel-probe.c -o scratch/render-profiling/native-wheel-probe.so $(pkg-config --cflags --libs webkit2gtk-4.1)
python3 scripts/diagnostics/profile-rendering.py src-tauri/target/release/app --paragraphs 800 --script scripts/diagnostics/scroll-profile.js --native-wheel-probe scratch/render-profiling/native-wheel-probe.so --wayland-trace --native-log-output scratch/render-profiling/native.log > scratch/render-profiling/scroll.json
python3 scripts/diagnostics/profile-rendering.py src-tauri/target/release/app --paragraphs 800 --script scripts/diagnostics/scroll-geometry.js > scratch/render-profiling/geometry.json
```

Run builds and measurements sequentially on machines with limited RAM. See
[the private GTK build notes](../../src-tauri/native/gtk3/README.md) for native
frame pacing setup and its system-library comparison.

`scroll-profile.js` samples editing and reading separately. It exercises discrete
wheel input and two smooth-axis input rates via GTK events delivered directly to
that instance's own WebKit widget. These are simulated events; WebKit can mark
them trusted. They do not constitute physical mouse/touchpad validation. GTK may
not expose a touchpad source device, in which case the probe uses the master
pointer. No OS input device or other window receives injected input.

The programmatic phase moves at 2,000 CSS pixels per second, independently of the
observed frame rate. Its zero-delta synthetic wheel signals keep the app's normal
foreground priority active, as real scrolling does. All phases use the native
scroll mechanism; the product contains no benchmark animation or FPS preset.
Discard phases that hit the bottom (`reachedBottom`) when comparing scroll rates.

The report separates JavaScript animation callback intervals, positions observed
by those callbacks, and Wayland **new-buffer submissions**. Empty commits are
counted separately. Neither callbacks nor submissions prove physical presentation
at that rate. The native scrolling compositor can continue while the editor's
JavaScript thread is busy updating virtualized content.

`scroll-geometry.js` checks the rendered line boxes against CodeMirror's position
map at the start and partway through the synthetic note. It fails if drift exceeds
one CSS pixel, or if the writing column's center differs from its host by more
than one CSS pixel. It covers this paragraph/heading fixture; media, tables, lists,
callouts, custom themes, zoom and other displays need additional checks.

After profiling, rebuild a normal release without the optional hook:

```sh
CARGO_BUILD_JOBS=2 cargo build --release --manifest-path src-tauri/Cargo.toml --features tauri/custom-protocol
```

The native input probe and Wayland tracing are Linux-specific. Windows/WebView2
and physical device input need their own live verification. No Electron/Tauri
memory savings can be inferred from these rendering probes.

### Process launch to first editable note (Linux)

For a module inventory, prefix a frontend build with `OPENONYX_BUNDLE_AUDIT=1`.
The inventory is written to `scratch/bundle/startup-analysis.json`, outside the
desktop assets, so the report is not included in the release binary.

Use a normal production binary for this probe. The opt-in `LD_PRELOAD` library
adds a document-start measurement script only to the exact executable named by
the harness. It does not modify a user's installed WebKit or application profile.

```sh
npm run tauri:prepare:linux
npm run tauri:frontend:build
CARGO_BUILD_JOBS=2 cargo build --release --manifest-path src-tauri/Cargo.toml --features tauri/custom-protocol
mkdir -p scratch/startup-profile
cc -shared -fPIC scripts/diagnostics/native-startup-probe.c \
  -o scratch/startup-profile/startup-probe.so \
  $(pkg-config --cflags --libs webkit2gtk-4.1) -ldl
python3 scripts/diagnostics/profile-rendering.py src-tauri/target/release/app \
  --script scripts/diagnostics/startup-profile.js \
  --native-startup-probe scratch/startup-profile/startup-probe.so \
  --native-log-output scratch/startup-profile/native.log \
  > scratch/startup-profile/startup.json
```

Each run creates five synthetic Markdown notes with 80 paragraphs each, a saved
five-tab workspace and fresh XDG data/config/cache directories. It waits for the
restored first note to be editable, waits two animation frames, dispatches an
editor transaction and reads the note through Rust until the edit reaches disk.
`saved: true` is required. No personal vault or installed profile is opened.
Use `--note-count 582` for a larger generated vault with the same five open tabs.
It is a synthetic scaling check, not the project's real 582-note benchmark vault.

`launchToEditableMs` includes native process and webview initialization, module
loading, workspace restoration and the first edit. Stage times ending in `Ms`
are relative to the web document's performance time origin. Save readback also
includes the application's existing autosave debounce; it is reported separately
and is not counted as startup delay. The script changes no save policy.

Use `--note-count 582` for a larger synthetic vault with the same five restored
tabs. This is generated diagnostic data, not the existing 582-note benchmark
vault; do not label it as measurements of that vault.

For before/after comparisons, copy each normal binary **and its adjacent
`native/linux/` directory** to separate locations, then run at least three paired
samples on the same desktop, monitor and window configuration. Stop builds and
tests before sampling. These are fresh-process/profile launches with the OS file
cache left intact, not cold-boot or dropped-cache benchmarks. Record background
load and use medians; this small fixture does not establish large-vault or cold
semantic-indexing performance. The diagnostic script and local HTTP receiver add
some overhead to both builds. A physical user input and actual presentation time
are not measured. Windows needs a corresponding WebView2 measurement.

The document-start injector also works for geometry checks in a normal release,
without the optional Rust profiling feature:

```sh
python3 scripts/diagnostics/profile-rendering.py src-tauri/target/release/app \
  --script scripts/diagnostics/scroll-geometry.js \
  --native-startup-probe scratch/startup-profile/startup-probe.so \
  --paragraphs 800 --settle-ms 500
```
