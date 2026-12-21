# Tab typography regression — 2026-11-18

final result: passed (tab typography scope)

`reference.png` preserves the user's dark-theme clipping report. `comparison.png`
places its top 48 pixels on the left and the updated production app's top strip
on the right, using equal pixel density and crop width. `preview.png` is the
full 1518 × 600 Linux production capture at DPR 1, with a real synthetic tab
named “Typography gypqj ÅÉ”. The different note title is intentional: it exercises
both descending lowercase letters and accented capitals.

The native baseline reproduced the problem before the fix: the 14px text had
a 14px line box but the sample's glyph bounds were 18px high. The title's
`overflow-hidden` for ellipsis therefore clipped its vertical ink. These actual
WebKit measurements are preserved in `before.json`. The font family was already
Inter; this change retains the UI family and refines its size and line box.

The label now uses 13px regular UI text and a 22px line box. The updated native
capture measures 17px glyph height, 22px label height, and equal 7px clearance
above/below the label inside the 36px tab. The screenshot shows complete g/y/p/q/j
descenders and Å/É accents. The existing label, close icon and tab geometry remain
aligned. Horizontal ellipsis, the 16px outer inset, theme colors and single
bottom divider are retained. No new font or image assets were required.

The focused regression renders an accented/descending long title, checks the
line box and inherited regular UI font, and protects horizontal ellipsis and
minimum flex sizing. All 18 focused tests and 788 selected-suite tests passed,
with 4 skips under the existing real-plugin/personal-retrieval exclusions.
Type checking, the Tauri release and Linux Debian bundle passed.

`verification.json` records the final native font metrics, geometry checks and
binary SHA-256. Native checks verify the font family, line box, glyph clearance,
vertical centering and ellipsis after fonts load. Windows and physical HiDPI
hardware were not rerun for this fix. This pass concerns tab typography only.
