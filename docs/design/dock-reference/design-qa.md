# Floating icon dock QA — 2026-11-18

final result: passed (dock scope)

Source visual truth: `reference.png`, the user's 626 × 233 screenshot. Implementation: `light.png` and `dark.png`, actual production Tauri windows captured at 1518 × 600 CSS pixels, DPR 1. `comparison.png` places the supplied reference on the left and the real light-theme dock on the right, at the same pixel density with their centerlines and top edges aligned. White padding below the cropped implementation normalizes the reference's illustrative bottom clearance; dock pixels are unscaled. The source device density is unknown, so its supplied pixels are treated as 1× for this comparison.

## Findings and corrections

- The former labeled strip had tight corners, narrow targets, visible separators and a grey fill. It now uses icon-only 48 × 48 targets, a 62-pixel surface, 17-pixel outer corners, a fine theme border, the opaque elevated surface and a medium theme shadow. The final paired capture shows the reference's floating-bar proportions and regular icon rhythm.
- Every dock item, including More tools, now has a name tooltip above it on hover and keyboard focus. Existing accessible names are preserved. The live light-theme capture shows Search's tooltip. More still opens the real searchable tool picker, dismisses with Escape and restores focus to its trigger.
- Overflow sizing now counts equal icon targets rather than estimating text widths. The regression checks exact boundaries, long labels, narrow-screen overflow and persistence of the saved pin order. Pinning, reordering, plugin callbacks and existing tool actions continue to pass.

## Fidelity surfaces

- **Typography:** labels are absent from the dock itself, as in the source. Tooltips use the existing application tooltip typography; tool-picker labels remain readable.
- **Spacing/layout:** 48-pixel target pitch, 6-pixel inner padding, 62-pixel bar height and 17-pixel corners follow the source. The source has seven sample actions (350-pixel bar); OpenOnyx's default has five pins plus More (302-pixel bar). This count-dependent width is intentional. Existing user pin choices are preserved.
- **Colors/tokens:** the light surface is white with dark outline icons, a fine border and a soft shadow. Dark mode uses the app's elevated surface, foreground and shadow tokens. The final screenshots show both themes, without adding blur or per-frame effects.
- **Assets:** built-in icons use Phosphor React 2.1.10 regular outlines via individual imports. They are real bundled vector library assets, not approximated drawings or remote runtime images. Existing plugin icons are preserved. The MIT license is included in built assets.
- **Copy/content:** the screenshot's generic music/heart/profile controls are replaced with Library, Search, Graph, Canvas, Ask Onyx and More tools. Existing workspace actions remain functional; the image is a visual reference rather than a request for unrelated features.

## Verification

22 focused dock/theme/tooltip tests passed, followed by 786 selected-suite tests with 4 skipped. Type checking, the production Tauri build and Linux Debian bundle passed. The copied Phosphor license matches the installed package's license. Native checks and binary SHA-256 are in `verification.json`.

The light-theme native run verifies styles, actual shared hover/focus tooltip handlers, opening/dismissing More and returned focus. The dark run verifies appearance and was visually inspected. Two earlier interaction attempts timed out while sharing the live desktop, including one that recorded focus in the tool picker; no assertion from those failed attempts is treated as verified. Pointer events in the successful probe are synthetic. Windows and physical mouse replay were not tested in this pass.

No P0/P1/P2 visual discrepancy remains within this dock scope. The earlier whole-studio QA and unrelated UI interactions remain outside this pass.
