# Wayland GL frame pacing

GTK 3.24.52 discards `pending_commit` after GL painting because EGL commits the
buffer itself. That also skips the `after-paint` frame callback. The GDK clock
then receives no presentation timings and uses its 16,667 microsecond fallback.
WebKit waits for GTK to paint each composited frame, limiting visible animation.

The patch requests a frame callback before EGL commits an actual GL paint and
tracks its completion during `after-paint`, as GTK already does for SHM buffers.
GDK uses the compositor callback and the output's reported refresh interval. It adds no
frame-rate setting, timer, continuous repaint loop, or software rendering mode.
It affects Wayland; X11 and Windows still require separate validation.

`npm run tauri dev` and `npm run tauri build` prepare a private GDK library once.
The source build needs GTK3 development packages, Meson, Ninja, patch, and GLib
code generators (`glib2-devel` on Arch, `libglib2.0-dev-bin` on Debian). To prepare
it explicitly, run `npm run tauri:prepare:linux`. Direct Cargo invocations also
need this preparation before building. Generated files stay in `.tauri-native/`.

The ELF search paths load the library from `native/linux` beside a Cargo binary
or from `../lib/OpenOnyx/native/linux` in Linux packages. No system library or
global environment setting is changed. Explicitly preloading the system GDK
with `LD_PRELOAD` allows a comparison. Linux resources include the original verified source archive, patch,
license and build script, so the modified library can be rebuilt or replaced.
Keep this dependency current with GTK security updates and revalidate the patch
before changing the pinned version. Remove it when an upstream fix is available.

To rebuild the bundled source manually, extract `gtk-3.24.52.tar.xz`, apply the
patch from the extracted directory with `patch -p1`, then use the Meson/Ninja
commands in `prepare-gtk-frame-pacing.py`. The script is normally run from an
OpenOnyx checkout. To validate the regression without a vault:

```sh
cc scripts/diagnostics/webkit-frame-probe.c -o /tmp/webkit-frame-probe \
  $(pkg-config --cflags --libs webkit2gtk-4.1) -lm
/tmp/webkit-frame-probe
LD_LIBRARY_PATH="$PWD/.tauri-native/gtk3" /tmp/webkit-frame-probe
```

Keep the test window visible. The second run should follow the output cadence
rather than remain at 60 on a high-refresh Wayland display. Also use the isolated
production profiler with `--fps-only --wayland-trace`; compare **buffer commits**,
since empty configuration/callback commits do not contain new rendered frames.
The final patch attaches the callback to the EGL buffer commit itself.
