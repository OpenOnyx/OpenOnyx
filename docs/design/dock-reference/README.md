# Floating icon dock

The supplied reference is saved as `reference.png` (626 × 233 pixels). Its dock
has a 62-pixel height, a roughly 17-pixel corner radius, 48-pixel icon spacing,
an opaque light surface, a fine border and a soft shadow. The implementation
uses those dimensions with the application's light and dark theme tokens.

Built-in dock and tool-picker icons now use the regular outline weight from
[Phosphor React](https://github.com/phosphor-icons/react), pinned to 2.1.10.
Per-icon imports avoid importing the complete catalog. The package and icons
ship with the application; no icon requests are made at runtime. The MIT notice
is included in `public/licenses/phosphor-icons.txt` and copied into both builds.
Plugin-provided icons retain their existing renderer.

The dock shows icons only. Every button keeps an accessible name and uses the
existing shared tooltip above the dock on hover or keyboard focus. More tools
retains its search, pinning, reordering and overflow behavior. Existing saved
pins remain intact; the reference's music and social actions are replaced by
OpenOnyx's own workspace actions. The bar width follows the number of pins.
