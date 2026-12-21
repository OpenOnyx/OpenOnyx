# Tab typography — latest scoped QA

final result: passed (tab typography scope)

A native before/after check reproduced the clipped line box and verified the
fix with descenders and accented capitals. The final tab uses 13px regular UI
text in a 22px line box; the measured glyph height is 17px. Screenshot, paired
comparison and raw measurements are in `docs/design/tab-typography/`. All 788
selected tests, 18 focused checks, type checking and the Linux Tauri release/
Debian bundle passed. Details: `docs/design/tab-typography/README.md`.

---

## Previous scoped QA and historical reports

# Tab edge spacing — latest scoped QA

final result: passed (tab inset scope)

The first tab is inset 16 pixels so its curved left join is visible instead of
being clipped against the window edge. The final production screenshot and
paired before/after comparison are in `docs/design/tab-inset/`. The native Linux
check confirmed the geometry, shared editor background and single divider.
787 tests passed with 4 skipped; 17 final focused checks and the Linux Tauri
release/Debian bundle also passed. Details: `docs/design/tab-inset/README.md`.

---

## Previous scoped QA and historical reports

# Floating icon dock — latest scoped QA

final result: passed (dock scope)

The supplied reference and final production screenshots were compared together
in `docs/design/dock-reference/comparison.png`. Detailed findings, intentional
app-specific differences and verification limits are recorded in
`docs/design/dock-reference/design-qa.md`. Native light-theme hover/focus and
More-menu checks passed; dark-theme appearance was checked separately. The
selected test suite passed 786 tests with 4 skipped, and the type check and
Linux Tauri release/Debian bundle passed.

---

## Previous scoped QA and historical studio reports

# Reference tab strip QA — 2026-11-18

final result: passed (scoped dark-theme tab design)

Source visual truth: the user's supplied browser tab-strip attachment, originally `/tmp/codex-clipboard-TkHg36.png`, 1518 × 44 pixels. The attachment was opened and measured before implementation; its temporary filesystem copy has since expired. The supplied conversation image remains the visual reference. This pass does not certify the earlier full-studio redesign.

Implementation: `docs/performance/tauri-reference-tabs-dark.png`, actual Linux Tauri production app, 1519 × 600 CSS/pixel viewport at DPR 1. Compare its top 40 pixels with the tab portion of the supplied 44-pixel crop; the reference also includes a few pixels of the browser's content surface. Both states have three open tabs with the third selected. A narrow 956-pixel run also confirmed tabs compress together without hiding app controls. No source image scaling was assumed; its original device density is unknown.

## Findings and corrections

- The former selected pill floated above the baseline. It now has 10-pixel top corners, inverse lower corners, and a 36-pixel body beginning 3 pixels below the top of the 40-pixel strip. The final native screenshot shows the joined silhouette with no second chrome row.
- Transparent paint initially made the corner joins lighter than the selected body. The final build uses one opaque theme-derived surface and a transparent inner element. The final screenshot shows a uniform selected surface and curved joins.
- Normal document tabs use a 240-pixel maximum width, a thin separator between adjacent inactive tabs, compact document icons, visible 14-pixel close icons and an adjacent new-tab button. Native checks confirmed all three tabs at 240 pixels in the wide fixture. Selection, keyboard navigation, closing, and group controls retain their existing behavior and regression coverage.

## Fidelity surfaces

- **Typography:** 14-pixel tab labels and compact icons match the reference's scale. Bundled app typography remains in use; the source browser's exact font is not established.
- **Spacing/layout:** the selected-tab silhouette, baseline, top inset, tab widths, separator height and control spacing follow the reference. The one-pixel overall viewport difference is compositor rounding. App-specific controls remain at the right edge; synthetic note names replace the source's website titles.
- **Colors:** the bar retains the editor background, as requested earlier. The selected surface uses opaque `color-mix` from the current theme; it follows the reference's contrast and silhouette without forcing browser colors onto other themes. There is one bottom divider.
- **Assets:** existing vector document icons represent notes; website favicons and the source PDF favicon are source content rather than application chrome. No raster assets were added.
- **Copy/content:** synthetic fixture names are intentional. This change does not rename real notes or alter vault contents.

## Verification and gaps

783 tests passed with 4 skipped using the existing plugin/personal-retrieval exclusions; the final paint-only correction passed the 16 focused titlebar, tab-group and single-surface tests. Type checking, production Tauri build, and Debian bundling passed. Native isolated checks passed in dark and light themes: active third tab, dimensions/radii, curved corners, visible close buttons, single divider, editor-colored background and inactive separator. Detailed results and binary SHA-256 are in `docs/performance/tauri-reference-tabs.json`.

The light-theme screenshot was declined by the focus/visibility guard, so only its live DOM geometry was checked. Windows and physical native dragging were not rerun for this CSS change. Whole-studio findings below are historical and remain outside this scoped visual pass.

---

## Earlier whole-studio QA (historical)

# Writing studio design QA

final result: code complete; visual validation pending

The five supplied images were inspected directly. They represent floating Library, selected-text AI (images 2 and 3 are duplicates), split-tab dragging, and the searchable tools menu. They were used as complementary states of one desktop workspace.

Earlier captures at 1672 × 941 were inspected during implementation. Findings addressed included the dock's footer placement, title wrapping, editor/pane spacing, compact formatting controls disappearing when tooltip titles were removed, and selection tools needing pane and viewport bounds. The final code includes shared neutral tokens, bundled Inter typography, restrained panel borders, contextual outline, and responsive spacing.

A final paired reference/implementation capture and complete visual QA pass were not performed: the user explicitly requested that the application no longer be run. The application and preview were stopped. This report does not claim final visual approval or verified native drag/drop and graph/canvas interaction coverage. Earlier intermediate screenshots and the action map are in docs/design/studio-redesign/README.md.

The latest correction adds movable and resizable floating panels, a compact single-row selection toolbar, automatic focused-note outline, and a shorter More menu with dock customization. Static checks passed, including 584 tests and the production build. The user requested no application launch, so these latest states have no rendered comparison screenshot or native pointer verification.

A later correction removed the generated path label above reading view, removed the vault breadcrumb from the tab bar, placed the reading/editing switcher in the title bar, anchored the document menu to its title-bar trigger, and made H1/H2 sizes scale with Ctrl+scroll. Automated checks passed; the app remains unlaunched as requested.

The tab strip width cap was removed after the vault breadcrumb was removed, allowing open tabs to use the full available title-bar width. The regression test, type check, full suite, and build passed without launching the application.
