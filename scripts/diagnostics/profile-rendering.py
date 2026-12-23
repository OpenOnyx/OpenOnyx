#!/usr/bin/env python3
"""Profile a desktop binary with a synthetic, isolated vault.
Linux preparation: npm run tauri:prepare:linux
Build: CARGO_BUILD_JOBS=2 cargo build --release --manifest-path src-tauri/Cargo.toml --features tauri/custom-protocol,render-profiling
Run: python scripts/diagnostics/profile-rendering.py /absolute/path/to/app
Startup: a normal release works with --native-startup-probe and startup-profile.js.
Results measure callbacks, buffer submissions and DOM-ready latency, not presentation.
"""
import argparse
import http.server
import json
import os
from pathlib import Path
import signal
import subprocess
import tempfile
import threading
import time
from render_trace import summarize_wayland_trace

parser = argparse.ArgumentParser(description=__doc__)
parser.add_argument('binary', type=Path)
parser.add_argument('--wayland-trace', action='store_true')
parser.add_argument('--trace-output', type=Path)
parser.add_argument('--fps-only', action='store_true')
parser.add_argument('--settle-ms', type=int, default=20000)
parser.add_argument('--native-log-output', type=Path)
parser.add_argument('--script', type=Path, default=Path(__file__).parent / 'render-profile.js')
parser.add_argument('--native-wheel-probe', type=Path)
parser.add_argument('--native-startup-probe', type=Path)
parser.add_argument('--paragraphs', type=int, default=80)
parser.add_argument('--note-count', type=int, default=5)
parser.add_argument('--tab-label', help='Optional synthetic tab title for font/ellipsis checks')
parser.add_argument('--canvas-fixture', type=Path, help='Copy a canvas into the disposable vault as an inactive tab')
parser.add_argument('--stylesheet', type=Path)
parser.add_argument('--screenshot', type=Path, help='Capture only the isolated test window after successful checks (Hyprland/grim)')
parser.add_argument('--timeout-seconds', type=int, default=100)
args = parser.parse_args()
if not 5 <= args.timeout_seconds <= 300:
    parser.error('--timeout-seconds must be between 5 and 300')
if not 0 <= args.settle_ms <= 60000:
    parser.error('--settle-ms must be between 0 and 60000')
if not 1 <= args.paragraphs <= 2000:
    parser.error('--paragraphs must be between 1 and 2000')
if not 1 <= args.note_count <= 2000:
    parser.error('--note-count must be between 1 and 2000')
if args.tab_label is not None and not 1 <= len(args.tab_label) <= 200:
    parser.error('--tab-label must contain between 1 and 200 characters')
if args.native_startup_probe and args.native_wheel_probe:
    parser.error('Use the startup and input probes in separate runs')
result = []
finished = threading.Event()
phase_offsets = {}
native_log = None
wheel_control = None
launch_unix_ms = 0
def render_script(port):
    script = args.script.read_text().replace('__PROFILE_PORT__', str(port))
    script = script.replace('__PROFILE_TAB_SWITCH_COUNT__', '0' if args.fps_only else '40')
    return script.replace('__PROFILE_SETTLE_MS__', str(args.settle_ms)).replace('__PROFILE_LAUNCH_UNIX_MS__', str(launch_unix_ms))
class Receiver(http.server.BaseHTTPRequestHandler):
    def do_GET(self):
        if self.path == '/probe.css' and args.stylesheet:
            self.send_response(200)
            self.send_header('Access-Control-Allow-Origin', '*')
            self.send_header('Content-Type', 'text/css')
            self.end_headers()
            self.wfile.write(args.stylesheet.read_bytes())
            return
        if self.path != '/profile.js':
            self.send_error(404); return
        script = '' if args.native_startup_probe else render_script(self.server.server_port)
        self.send_response(200)
        self.send_header('Access-Control-Allow-Origin', '*')
        self.send_header('Content-Type', 'text/javascript')
        self.end_headers()
        self.wfile.write(script.encode())
    def do_POST(self):
        length = int(self.headers.get('Content-Length', '0'))
        if not 0 < length < 250000:
            result.append({'error': 'Profiling report exceeded the bounded message size', 'length': length})
            finished.set()
            self.send_error(400); return
        payload = json.loads(self.rfile.read(length))
        if 'phase' in payload:
            phase_offsets[payload['phase']] = native_log.stat().st_size
            if wheel_control and 'wheel' in payload:
                wheel = payload['wheel']
                mode = {'stop': 0, 'wheel': 1, 'touchpad': 2}[wheel['mode']]
                x, y = float(wheel.get('x', 0)), float(wheel.get('y', 0))
                count, period = int(wheel.get('count', 1)), int(wheel.get('period', 80))
                delta = float(wheel.get('delta', .5))
                if not (0 <= x <= 10000 and 0 <= y <= 10000 and 1 <= count <= 1000
                        and 1 <= period <= 500 and -5 <= delta <= 5):
                    self.send_error(400); return
                temporary = wheel_control.with_suffix('.new')
                temporary.write_text(f'{len(phase_offsets)} {mode} {x} {y} {count} {period} {delta}\n')
                temporary.replace(wheel_control)
        else:
            result.append(payload)
            finished.set()
        self.send_response(200)
        self.send_header('Access-Control-Allow-Origin', '*')
        self.end_headers()
    def log_message(self, *_): pass

with tempfile.TemporaryDirectory(prefix='openonyx-render-profile-') as directory:
    root = Path(directory)
    vault = root / 'vault'; vault.mkdir()
    metadata = vault / '.openonyx'; metadata.mkdir()
    tabs = []
    for i in range(args.note_count):
        path = f'profile-{i}.md'
        (vault / path).write_text(f'# PROFILE_NOTE_{i}\n\n' + '\n\n'.join(f'Paragraph {n}. A synthetic note with **formatting** and [[profile-{(i+1)%5}]] links.' for n in range(args.paragraphs)))
        if i < 5:
            tabs.append(dict(id=f'profile-{i}', path=path, name=args.tab_label or f'Profile {i}', isModified=False))
    if args.canvas_fixture:
        (vault / 'canvas-fixture.canvas').write_bytes(args.canvas_fixture.read_bytes())
        tabs.append(dict(id='canvas-fixture', path='canvas-fixture.canvas', name='Canvas fixture', isModified=False))
    (metadata / 'workspace.json').write_text(json.dumps(dict(paneTree=dict(type='leaf',id='profile-leaf',tabs=tabs,activeTabId='profile-0'),activeTabId='profile-0',focusedLeafId='profile-leaf')))
    identifier = json.loads((Path(__file__).resolve().parents[2] / 'src-tauri/tauri.conf.json').read_text())['identifier']
    data = root / 'data'; profile = data / identifier; profile.mkdir(parents=True)
    (profile / 'vault-history.json').write_text(json.dumps(dict(currentVaultPath=str(vault),previousVaultPaths=[str(vault)])))
    server = http.server.HTTPServer(('127.0.0.1',0),Receiver)
    threading.Thread(target=server.serve_forever,daemon=True).start()
    env = dict(os.environ, XDG_DATA_HOME=str(data), XDG_CACHE_HOME=str(root/'cache'), XDG_CONFIG_HOME=str(root/'config'), OPENONYX_RENDER_PROFILE_PORT=str(server.server_port))
    if args.native_wheel_probe:
        wheel_control = root / 'wheel-command'
        env['LD_PRELOAD'] = str(args.native_wheel_probe.resolve())
        env['OPENONYX_SCROLL_PROBE_TARGET'] = str(args.binary.resolve())
        env['OPENONYX_SCROLL_CONTROL_FILE'] = str(wheel_control)
        private_gdk = args.binary.resolve().parent / 'native/linux'
        if (private_gdk / 'libgdk-3.so.0').exists():
            env['LD_LIBRARY_PATH'] = str(private_gdk) + (':' + env['LD_LIBRARY_PATH'] if env.get('LD_LIBRARY_PATH') else '')
    if args.native_startup_probe:
        env['LD_PRELOAD'] = str(args.native_startup_probe.resolve())
        env['OPENONYX_STARTUP_PROBE_TARGET'] = str(args.binary.resolve())
        env['OPENONYX_STARTUP_PROBE_SCRIPT'] = str(root / 'startup-probe.js')
        private_gdk = args.binary.resolve().parent / 'native/linux'
        if (private_gdk / 'libgdk-3.so.0').exists():
            env['LD_LIBRARY_PATH'] = str(private_gdk)
    if args.wayland_trace: env['WAYLAND_DEBUG'] = 'client'
    native_log = root/'native.log'
    try:
        with (root/'native.log').open('w') as log:
            launch_unix_ms = time.time() * 1000
            if args.native_startup_probe:
                (root / 'startup-probe.js').write_text(render_script(server.server_port))
            app = subprocess.Popen([str(args.binary.resolve())],env=env,stdout=log,stderr=log,start_new_session=True)
            try:
                for _ in range(args.timeout_seconds):
                    if finished.wait(1): break
                    if app.poll() is not None: raise RuntimeError(f'Test application exited with status {app.returncode} before reporting')
                else: raise TimeoutError(f'No renderer report within {args.timeout_seconds} seconds')
                if args.wayland_trace:
                    trace = native_log.read_bytes()[phase_offsets.get('frames-start',0):phase_offsets.get('frames-end',native_log.stat().st_size)].decode(errors='replace')
                    if args.trace_output: args.trace_output.write_text(trace)
                    result[0].update(summarize_wayland_trace(trace))
                    native_trace = native_log.read_bytes()
                    result[0]['nativePhases'] = {
                        phase[:-6]: summarize_wayland_trace(native_trace[offset:phase_offsets[phase[:-6]+'-end']].decode(errors='replace'))
                        for phase, offset in phase_offsets.items()
                        if phase.endswith('-start') and phase[:-6]+'-end' in phase_offsets
                    }
                if args.screenshot and not result[0].get('error'):
                    clients = json.loads(subprocess.check_output(['hyprctl', 'clients', '-j']))
                    client = next((item for item in clients if item['pid'] == app.pid), None)
                    if client:
                        selector = json.dumps('address:' + client['address'])
                        subprocess.run(['hyprctl', 'dispatch', 'hl.dsp.focus({window=' + selector + '})'], check=True, capture_output=True)
                        # Focusing or maximizing can change the window's position.
                        # Never capture stale bounds that might include other apps.
                        previous_bounds = None
                        stable = 0
                        for _ in range(20):
                            time.sleep(.1)
                            active = json.loads(subprocess.check_output(['hyprctl', 'activewindow', '-j']))
                            if active.get('pid') != app.pid:
                                break
                            bounds = (*active['at'], *active['size'])
                            stable = stable + 1 if bounds == previous_bounds else 0
                            previous_bounds = bounds
                            if stable >= 4:
                                break
                        if stable >= 4:
                            x, y, width, height = previous_bounds
                            monitors = json.loads(subprocess.check_output(['hyprctl', 'monitors', '-j']))
                            inside = any(x >= monitor['x'] and y >= monitor['y']
                                         and x + width <= monitor['x'] + monitor['width'] / monitor['scale']
                                         and y + height <= monitor['y'] + monitor['height'] / monitor['scale']
                                         for monitor in monitors)
                            if inside:
                                args.screenshot.parent.mkdir(parents=True, exist_ok=True)
                                subprocess.run(['grim', '-g', f'{int(x)},{int(y)} {int(width)}x{int(height)}', str(args.screenshot)], check=True, capture_output=True)
                                result[0]['screenshot'] = str(args.screenshot)
                                result[0]['screenshotBounds'] = dict(x=x, y=y, width=width, height=height)
                    if 'screenshot' not in result[0]:
                        result[0]['screenshotUnavailable'] = 'Test window was not fully on-screen and focused'
                print(json.dumps(result[0],indent=2))
                if result[0].get('error'):
                    raise RuntimeError(result[0]['error'])
            finally:
                try: os.killpg(app.pid,signal.SIGTERM)
                except ProcessLookupError: pass
                try: app.wait(timeout=5)
                except subprocess.TimeoutExpired: os.killpg(app.pid,signal.SIGKILL); app.wait()
                if args.native_log_output: args.native_log_output.write_bytes(native_log.read_bytes())
    finally: server.shutdown(); server.server_close()
