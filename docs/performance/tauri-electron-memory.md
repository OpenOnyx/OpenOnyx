# Electron and Tauri RAM comparison — 2026-11-16

These measurements predate the 2026-11-17 memory-retention changes described in
the [migration audit](../tauri-migration-audit.md). A later
[approximate snapshot](tauri-memory-after-optimization.md) recorded about 400 MiB
PSS, but a fully visible before/after benchmark remains incomplete. The figures
below must not be presented as the updated build's RAM usage.

On this Arch Linux/Hyprland laptop, the valid idle samples put Tauri at roughly
**452 MiB PSS**, versus **548 MiB PSS** for Electron: about **97 MiB (18%) less**.
This is a modest reduction. It does not establish a substantially lightweight
application or lower memory during semantic indexing.

| Build | Valid runs | Per-run median PSS (MiB) | Median (MiB) | SwapPss (MiB) |
| --- | ---: | --- | ---: | ---: |
| Electron, `origin/mcp-server-backend` at `da1cfd8` | 3 | 556.4, 548.2, 542.9 | 548.2 | 0 |
| Current Tauri migration, extracted Debian package | 2 | 453.2, 450.0 | 451.6 | 0 |

The user stopped the benchmark. One additional Tauri run had the wrong viewport
(826×726 instead of 950×700); it is excluded and retained with its reason in the
[raw results](tauri-electron-memory.json). It was not replaced. Consequently
these are three valid Electron runs and two valid Tauri runs, not three completed
matched pairs. The earlier existing-package results are recorded separately in
[the archived baseline](tauri-electron-memory-archived.json); they are not the
headline branch comparison.

Both builds used fresh profiles, the same deterministic disposable 582-note
subset (13,521,452 Markdown bytes, largest note 5,681,942 bytes), one identical
open note, common settings and a 950×700 CSS viewport at scale 1. The original
vault and installed profiles were not opened or modified. Idle semantic inference
was disabled with a document-start offline override and no cached model. All
valid runs reported zero workers/model requests and the expected document hash.
Each run settled for 30 seconds, then sampled for 15 seconds at one-second
intervals. PSS includes main, renderer/webview, GPU/network/utility/helper
processes; worker memory is part of its host process. Shared resident pages are
charged proportionally. GPU VRAM and kernel allocations are outside this metric.

Hardware: AMD Ryzen 7 4800H with Radeon Graphics, 7,520,716 KiB OS-visible RAM,
1920×1080 display at 144.028 Hz. Kernel: `7.2.14-arch1-1`. Electron: 41.10.7;
WebKitGTK: 2.54.2. Electron was installed from its locked dependencies, built and
packaged in a separate clean checkout. Tauri used its existing production
Debian executable and private GDK. Executable and Electron ASAR hashes are in
the raw report. These are different application revisions, including frontend
changes, so the difference cannot be attributed solely to Rust or the framework.

The harness uses small document-start probes: WebKit through an opt-in preload
library, Electron through loopback CDP with the client detached before idle
sampling. The Electron debugging server remains enabled. Other applications
were left running. No builds, tests or development servers ran during sampling.

Cold semantic indexing started with identical preseeded public MiniLM assets and
empty embedding stores. Electron produced vectors, but the user stopped the test
before a matched Tauri run. **No completed indexing peak or indexing memory saving
is established.** See [indexing status](tauri-electron-indexing-memory.json).
Windows RAM usage was not measured. All isolated test processes were stopped.

The benchmark and reproduction commands are in the
[diagnostics guide](../../scripts/diagnostics/README.md). Four focused Python
checks passed for process selection, PID reuse, excluding the CDP companion,
fixture isolation and document hashing. No application runtime code changed in
this measurement task.
