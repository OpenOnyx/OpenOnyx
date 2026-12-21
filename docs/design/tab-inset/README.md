# Tab edge spacing QA — 2026-11-18

final result: passed (tab inset scope)

The user's `reference.png` shows the first selected tab flush with the left
window edge, which clips its outer curve. `preview.png` is the final Linux
production capture with a single selected synthetic note. `comparison.png`
shows the supplied crop on the left and the updated tab strip on the right,
at equal pixel density and crop width. Only the top 56 pixels are compared;
note content and test note names differ intentionally.

The first tab now begins 16 pixels from the title bar's left edge. Its 10-pixel
lower curve fits inside the scrolling container. Matching scroll padding keeps
that clearance when selecting an overflowing tab, and grouped tabs no longer
reset the inset. The native fixture confirms left=16, top=3, width=240 and
height=36 CSS pixels at DPR 1 in a 1518 × 600 viewport.

The existing typography, theme colors, curved tab shape and one bottom divider
remain consistent. No assets or additional controls were added. The paired
capture shows the requested edge breathing room and visible lower-left join.

787 selected-suite tests passed with 4 skipped under the existing plugin and
personal retrieval exclusions. The 17 final targeted tab/group/divider checks
also passed. The Linux Tauri release and Debian bundle built successfully.
Native checks confirm the first tab is selected and inset, its curve is inside
the scroller, the divider is single and the bar background matches the editor.
Results and the binary SHA-256 are in `verification.json`. Windows was not rerun
for this CSS change.
