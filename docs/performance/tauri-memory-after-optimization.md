# Updated Tauri RAM snapshot — 2026-11-17

The updated Tauri build recorded approximately **400 MiB total PSS** at idle
(399.54 MiB median), with 609.71 MiB summed RSS and zero SwapPss. All three app
processes were included. This is one completed isolated launch, with 30 seconds
of settling followed by 15 seconds of sampling. It opened the same copied
582-note corpus used previously; inference was disabled and zero workers/model
requests were reported. The current executable SHA-256 is
`c6117e43a77362c2aa45ee2fc621fbbc0eda803a4806d3fa306e04786fd94a5f`.

**This is an approximate snapshot, not a validated before/after benchmark.** The
renderer viewport was 950×700 CSS pixels at scale 1, but the window was observed
partly off-screen. Its full visibility throughout sampling was not verified.
Later attempts with strict viewport and on-screen checks were discarded because
the window kept moving outside the display. Those test instances were stopped;
no user application was restarted or terminated. The source vault was unchanged.

The earlier approximately 452 MiB figure was from a different measurement
session. A reliable percentage saving cannot be inferred from comparing that
figure with this snapshot. Cold indexing memory and Windows remain unmeasured.
The [raw snapshot](tauri-memory-after-optimization.json) retains the actual
samples and this limitation. No further application changes were made during
this check.
