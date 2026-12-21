#!/usr/bin/env python3
"""Build an app-private GDK with Wayland GL presentation feedback restored.

Requires the normal GTK3 development dependencies plus Meson, Ninja, patch and
GLib's code-generation tools (glib2-devel on Arch; libglib2.0-dev-bin on Debian).
Never installs or modifies a system library. --check performs no build/download.
"""
import argparse
import hashlib
import json
import os
from pathlib import Path
import platform
import shutil
import subprocess
import sys
import tarfile
from urllib.request import urlopen

ROOT = Path(__file__).resolve().parents[2]
VERSION = '3.24.52'
ARCHIVE = f'gtk-{VERSION}.tar.xz'
SOURCE_SHA256 = '80931fa472a77b9a164f6740e3c0b444fac6770054632d35a7ff9d679e5e7b9f'
PATCH = ROOT / 'src-tauri/native/gtk3/wayland-gl-frame-callback.patch'
OUTPUT = ROOT / '.tauri-native/gtk3'


def digest(path):
    return hashlib.sha256(path.read_bytes()).hexdigest()


def ready():
    try:
        manifest = json.loads((OUTPUT / 'manifest.json').read_text())
        return (manifest['sourceSha256'] == SOURCE_SHA256
                and manifest['patchSha256'] == digest(PATCH)
                and manifest['machine'] == platform.machine()
                and manifest['librarySha256'] == digest(OUTPUT / 'libgdk-3.so.0')
                and digest(OUTPUT / ARCHIVE) == SOURCE_SHA256
                and (OUTPUT / 'COPYING').is_file())
    except (OSError, KeyError, ValueError):
        return False


def run(*args, **kwargs):
    return subprocess.run(args, check=True, **kwargs)


def prepare():
    if ready():
        print('OpenOnyx GTK frame pacing dependency is ready.')
        return
    for tool in ['pkg-config', 'meson', 'ninja', 'patch', 'cc']:
        if not shutil.which(tool):
            raise RuntimeError(f'Missing build tool: {tool}')
    OUTPUT.mkdir(parents=True, exist_ok=True)
    archive = OUTPUT / ARCHIVE
    if not archive.exists() or digest(archive) != SOURCE_SHA256:
        print(f'Downloading GTK {VERSION} source (verified SHA-256).', flush=True)
        with urlopen(f'https://download.gnome.org/sources/gtk/3.24/{ARCHIVE}', timeout=60) as response:
            content = response.read()
        if hashlib.sha256(content).hexdigest() != SOURCE_SHA256:
            raise RuntimeError('GTK source checksum mismatch')
        archive.write_bytes(content)
    work = OUTPUT / 'work'
    work.mkdir(exist_ok=True)
    source = work / f'gtk-{VERSION}'
    # Re-extract verified pristine source so an interrupted/revised patch is safe.
    with tarfile.open(archive) as source_archive:
        source_archive.extractall(work, filter='data')
    run('patch', '--batch', '-p1', '-i', str(PATCH), cwd=source)
    build = work / 'build'
    setup = ['meson', 'setup']
    if (build / 'meson-private/coredata.dat').exists():
        setup.append('--wipe')
    run(*setup, str(build), str(source), '--buildtype=release',
        '-Dintrospection=false', '-Ddemos=false', '-Dexamples=false',
        '-Dtests=false', '-Dinstalled_tests=false', '-Dgtk_doc=false',
        '-Dman=false', '-Dprint_backends=file', '-Dcolord=no',
        '-Dprofiler=false', '-Dbroadway_backend=true')
    targets = json.loads(subprocess.check_output(['meson', 'introspect', '--targets', str(build)]))
    library = Path(next(t['filename'][0] for t in targets if t['name'] == 'gdk-3'))
    # Build only GDK, keeping peak compiler RAM and build time small.
    jobs = os.environ.get('OPENONYX_NATIVE_BUILD_JOBS', '2')
    if not jobs.isdecimal() or int(jobs) < 1:
        raise RuntimeError('OPENONYX_NATIVE_BUILD_JOBS must be a positive integer')
    run('ninja', '-C', str(build), '-j', jobs, str(library.relative_to(build)))
    temporary = OUTPUT / 'libgdk-3.so.0.tmp'
    shutil.copy2(library, temporary)
    temporary.replace(OUTPUT / 'libgdk-3.so.0')
    shutil.copy2(source / 'COPYING', OUTPUT / 'COPYING')
    (OUTPUT / 'SOURCE.txt').write_text(
        f'OpenOnyx app-private GDK {VERSION}, modified for Wayland GL frame callbacks.\n'
        'Upstream: https://gitlab.gnome.org/GNOME/gtk\n'
        f'Source archive SHA-256: {SOURCE_SHA256}\n'
        'The accompanying source archive, patch, build script and COPYING are\n'
        'provided with this library. The library remains dynamically replaceable.\n'
        'No FPS target or continuous repaint loop is added.\n')
    manifest = dict(sourceSha256=SOURCE_SHA256, patchSha256=digest(PATCH),
                    machine=platform.machine(), librarySha256=digest(OUTPUT / 'libgdk-3.so.0'))
    (OUTPUT / 'manifest.json').write_text(json.dumps(manifest, indent=2) + '\n')
    print(f'Built {OUTPUT / "libgdk-3.so.0"}', flush=True)


if __name__ == '__main__':
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('--check', action='store_true')
    args = parser.parse_args()
    if args.check:
        sys.exit(0 if ready() else 1)
    try:
        prepare()
    except (RuntimeError, OSError, subprocess.CalledProcessError) as error:
        print(f'Could not prepare OpenOnyx GTK: {error}\n'
              'Install GTK3 build dependencies and GLib code-generation tools, then retry.', file=sys.stderr)
        sys.exit(1)
