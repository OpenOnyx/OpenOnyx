#!/usr/bin/env python3
"""Linux production memory comparison. Only launches fresh profiles/vault copies.

Requires explicit user authorization to launch apps, Hyprland, Node >=22 and the
compiled native-startup-probe.so. Does not modify the source vault or binaries.
PSS includes shared pages proportionally; RSS sums can double-count shared pages.
"""
import argparse
import hashlib
import http.server
import json
import os
import resource
from pathlib import Path
import shutil
import signal
import socket
import statistics
import subprocess
import tempfile
import threading
import time


def process_table():
    table = {}
    for entry in Path('/proc').iterdir():
        if not entry.name.isdigit():
            continue
        try:
            stat = (entry / 'stat').read_text()
            fields = stat[stat.rfind(')') + 2:].split()
            table[int(entry.name)] = {
                'parent': int(fields[1]), 'start': int(fields[19]),
                'command': (entry / 'cmdline').read_bytes().replace(b'\0', b' ').decode(errors='replace'),
                'comm': (entry / 'comm').read_text().strip(),
            }
        except (OSError, ValueError, IndexError):
            pass
    return table


def select_processes(table, root_pid, marker, known):
    selected = {pid for pid, item in table.items()
                if pid == root_pid or known.get(pid) == item['start']
                or (marker in item['command'] and 'crashpad' in item['command'])}
    while True:
        children = {pid for pid, item in table.items() if item['parent'] in selected}
        if children <= selected:
            break
        selected |= children
    return selected


def memory_sample(pid, marker, known):
    table = process_table()
    selected = select_processes(table, pid, marker, known)
    processes, missing = [], []
    for child in sorted(selected):
        item = table[child]
        known[child] = item['start']
        try:
            values = {}
            for line in Path('/proc', str(child), 'smaps_rollup').read_text().splitlines():
                key, _, value = line.partition(':')
                if key in ('Pss', 'Rss', 'SwapPss'):
                    values[key] = float(value.split()[0]) / 1024
            if 'Pss' not in values:
                raise ValueError('Missing PSS')
            command, comm = item['command'], item['comm']
            role = ('main' if child == pid else 'renderer/webview' if 'WebKitWeb' in comm or '--type=renderer' in command
                    else 'gpu' if '--type=gpu-process' in command or 'GPUProcess' in comm
                    else 'network' if 'WebKitNetwork' in comm else 'helper')
            processes.append({'pid': child, 'name': comm, 'role': role,
                              'pssMiB': values['Pss'], 'rssMiB': values.get('Rss', 0),
                              'swapPssMiB': values.get('SwapPss', 0)})
        except (OSError, ValueError):
            # Exiting helpers are normal; inaccessible living processes are not.
            if Path('/proc', str(child), 'exe').exists():
                missing.append(child)
    return {'pssMiB': sum(p['pssMiB'] for p in processes),
            'rssMiB': sum(p['rssMiB'] for p in processes),
            'swapPssMiB': sum(p['swapPssMiB'] for p in processes),
            'processes': processes, 'inaccessiblePids': missing}


def hash_doc(text):
    value = 2166136261
    encoded = text.encode('utf-16-le')
    for offset in range(0, len(encoded), 2):
        value = ((value ^ int.from_bytes(encoded[offset:offset + 2], 'little')) * 16777619) & 0xffffffff
    return value


def fixture(source, destination, count):
    notes = sorted(p for p in source.rglob('*.md')
                   if not any(part.startswith('.') or part == 'node_modules' for part in p.relative_to(source).parts))
    if len(notes) < count:
        raise ValueError(f'Need {count} notes; found {len(notes)}')
    chosen = notes[:count]
    largest = max(notes, key=lambda p: p.stat().st_size)
    if largest not in chosen:
        chosen[-1] = largest
    digest = hashlib.sha256()
    active = None
    for note in chosen:
        relative = note.relative_to(source)
        target = destination / relative
        target.parent.mkdir(parents=True, exist_ok=True)
        shutil.copy2(note, target)
        data = target.read_bytes()
        digest.update(str(relative).encode() + b'\0' + hashlib.sha256(data).digest())
        text = data.decode('utf-8', errors='replace')
        if active is None and 512 < len(data) < 16000 and not any(s in text for s in ('![[', '![', '<iframe', '$$')):
            # CodeMirror normalizes file line separators to LF.
            active = relative, text.replace('\r\n', '\n').replace('\r', '\n')
    if active is None:
        raise ValueError('No suitable active note')
    relative, text = active
    metadata = destination / '.openonyx'
    metadata.mkdir(exist_ok=True)
    tab = {'id': 'bench-note', 'path': str(relative), 'name': 'RAM comparison', 'isModified': False}
    (metadata / 'workspace.json').write_text(json.dumps({
        'paneTree': {'type': 'leaf', 'id': 'bench-leaf', 'tabs': [tab], 'activeTabId': tab['id']},
        'activeTabId': tab['id'], 'focusedLeafId': 'bench-leaf'}))
    return {'noteCount': len(chosen), 'markdownBytes': sum(p.stat().st_size for p in chosen),
            'largestNoteBytes': largest.stat().st_size, 'corpusSha256': digest.hexdigest(),
            'activeUtf16Length': len(text.encode('utf-16-le')) // 2, 'activeFnv1a': hash_doc(text)}


SETTINGS = {'theme': 'dark', 'fontFamily': 'Inter', 'fontSize': 15, 'editorFontSize': 15,
            'previewFontSize': 15, 'lineHeight': 1.6, 'readingViewWidth': 800,
            'defaultView': 'editor', 'defaultFileToOpen': 'last-opened', 'autoUpdates': False,
            'spellcheck': False, 'vimMode': False, 'backlinksOpenByDefault': False}


def probe_source(port, corpus, offline):
    return """(() => {
      window.__openonyxMemoryProbeInstalled = true;
      const offline = OFFLINE;
      if (offline) Object.defineProperty(navigator, 'onLine', {get: () => false, configurable: true});
      localStorage.setItem('openonyx-settings', JSON.stringify(SETTINGS));
      let workers = 0, modelRequests = 0;
      let workerResults = 0, workerErrors = 0, chunks = 0, workerState = null;
      const OriginalWorker = window.Worker;
      window.Worker = class extends OriginalWorker { constructor(...args) {
        super(...args); workers++;
        this.addEventListener('message', event => {
          const data = event.data;
          if (data?.type === 'result' && data.vectors) { workerResults++; chunks += data.vectors.length / 384; }
          if (data?.type === 'error') workerErrors++;
          if (data?.type === 'state') workerState = data.state;
        });
      } };
      const originalFetch = window.fetch;
      window.fetch = function(input, ...args) {
        if (/model_quantized|huggingface|\\.onnx/.test(String(input?.url || input))) modelRequests++;
        return originalFetch.call(this, input, ...args);
      };
      function hash(s) { let h=2166136261; for(let i=0;i<s.length;i++) h=Math.imul(h^s.charCodeAt(i),16777619); return h>>>0; }
      let ready = false;
      setInterval(() => {
        const content = document.querySelector('.cm-editor .cm-content');
        const view = content?.cmView?.rootView?.view;
        const doc = view?.state.doc.toString();
        const matches = doc !== undefined && doc.length === LENGTH && hash(doc) === HASH;
        ready ||= matches;
        fetch('http://127.0.0.1:PORT/report', { method: 'POST', mode: 'no-cors',
          headers: {'Content-Type':'text/plain'}, body: JSON.stringify({ready, matches,
            online:navigator.onLine, workers, modelRequests, workerResults, workerErrors, chunks, workerState,
            viewport:[innerWidth,innerHeight],
            dpr:devicePixelRatio, visibility:document.visibilityState,
            status:document.querySelector('[data-testid="queue-status"]')?.textContent || null}) }).catch(()=>{});
      }, 2000);
    })();""".replace('OFFLINE', json.dumps(offline)).replace('SETTINGS', json.dumps(SETTINGS)).replace('LENGTH', str(corpus['activeUtf16Length'])).replace('HASH', str(corpus['activeFnv1a'])).replace('PORT', str(port))


def configure_window(pid):
    clients = json.loads(subprocess.check_output(['hyprctl', 'clients', '-j']))
    client = next((c for c in clients if c['pid'] == pid), None)
    if client is None:
        return False
    selector = json.dumps('address:' + client['address'])
    commands = []
    if not client['floating']:
        commands.append('hl.dsp.window.float({action="toggle",window=' + selector + '})')
    commands.extend(['hl.dsp.window.resize({x=950,y=700,window=' + selector + '})',
                     'hl.dsp.window.center({window=' + selector + '})'])
    if not client['pinned']:
        commands.append('hl.dsp.window.pin({action="toggle",window=' + selector + '})')
    commands.append('hl.dsp.focus({window=' + selector + '})')
    for command in commands:
        subprocess.run(['hyprctl', 'dispatch', command], capture_output=True, check=True)
    return True


def window_geometry(pid):
    clients = json.loads(subprocess.check_output(['hyprctl', 'clients', '-j']))
    client = next((c for c in clients if c['pid'] == pid), None)
    if client is None:
        return None
    return {key: client[key] for key in ('at', 'size', 'floating', 'pinned')}


def window_on_screen(geometry):
    if not geometry:
        return False
    x, y = geometry['at']
    w, h = geometry['size']
    # This harness targets the recorded 1920x1080 scale-1 laptop display.
    return x >= 0 and y >= 33 and x + w <= 1920 and y + h <= 1080


def run_one(kind, binary, master, corpus, args, ordinal):
    reports = []
    class Receiver(http.server.BaseHTTPRequestHandler):
        def do_POST(self):
            data = json.loads(self.rfile.read(int(self.headers['Content-Length'])))
            reports.append((time.monotonic(), data))
            self.send_response(204)
            self.send_header('Access-Control-Allow-Origin', '*')
            self.end_headers()
        def log_message(self, *_):
            pass
    server = http.server.ThreadingHTTPServer(('127.0.0.1', 0), Receiver)
    threading.Thread(target=server.serve_forever, daemon=True).start()
    with tempfile.TemporaryDirectory(prefix='openonyx-ram-run-') as directory:
        root = Path(directory)
        vault = root / 'vault'
        shutil.copytree(master, vault)
        if args.mode == 'indexing':
            model_target = vault / '.openonyx/models/Xenova/all-MiniLM-L6-v2'
            for asset in MODEL_ASSETS:
                destination = model_target / asset
                destination.parent.mkdir(parents=True, exist_ok=True)
                shutil.copy2(args.model_directory / asset, destination)
        history = json.dumps({'currentVaultPath': str(vault), 'previousVaultPaths': [str(vault)]})
        for profile in (root / 'data/com.openonyx.tauri-preview', root / 'electron-profile',
                        root / 'config/OpenOnyx', root / 'config/openonyx'):
            profile.mkdir(parents=True, exist_ok=True)
            (profile / 'vault-history.json').write_text(history)
        script = root / 'probe.js'
        script.write_text(probe_source(server.server_port, corpus, args.mode == 'idle'))
        env = dict(os.environ, XDG_DATA_HOME=str(root / 'data'), XDG_CONFIG_HOME=str(root / 'config'),
                   XDG_CACHE_HOME=str(root / 'cache'))
        for key in ('LD_PRELOAD', 'OPENONYX_RENDER_PROFILE_PORT', 'WAYLAND_DEBUG', 'OPENONYX_DEBUG_PORT'):
            env.pop(key, None)
        command = [str(binary)]
        if kind.startswith('tauri'):
            env.update(LD_PRELOAD=str(args.probe.resolve()), OPENONYX_STARTUP_PROBE_TARGET=str(binary),
                       OPENONYX_STARTUP_PROBE_SCRIPT=str(script))
        else:
            with socket.socket() as sock:
                sock.bind(('127.0.0.1', 0))
                debug_port = sock.getsockname()[1]
            env['OPENONYX_DEBUG_PORT'] = str(debug_port)
            command += ['--user-data-dir=' + str(root / 'electron-profile')]
            if args.electron_no_sandbox:
                command.append('--no-sandbox')
        log_path = args.logs / f'{ordinal:02d}-{kind}-{args.mode}.log'
        with log_path.open('w') as log:
            launched = time.monotonic()
            process = subprocess.Popen(command, env=env, stdout=log, stderr=log, start_new_session=True)
            companion = None
            known, samples, startup_samples = {}, [], []
            try:
                if kind == 'electron':
                    companion = subprocess.Popen(['node', str(Path(__file__).with_name('memory-cdp.mjs')),
                                                  str(debug_port), str(script)], stdout=log, stderr=log)
                configured = False
                ready_at = None
                deadline = launched + args.ready_timeout
                while time.monotonic() < deadline:
                    if process.poll() is not None:
                        raise RuntimeError(f'{kind} exited {process.returncode}; see {log_path}')
                    if (not configured or not window_on_screen(window_geometry(process.pid))
                            or (reports and reports[-1][1]['viewport'] != [950, 700])):
                        configured = configure_window(process.pid)
                    # Discover process descendants early, including helpers that may reparent.
                    startup_sample = memory_sample(process.pid, str(root), known)
                    startup_sample['secondsAfterLaunch'] = round(time.monotonic() - launched, 3)
                    if args.mode == 'indexing':
                        startup_samples.append(startup_sample)
                    if (reports and reports[-1][1]['matches'] and reports[-1][1]['viewport'] == [950, 700]
                            and window_on_screen(window_geometry(process.pid))):
                        ready_at = reports[-1][0]
                        break
                    time.sleep(.2)
                if ready_at is None:
                    raise RuntimeError(f'{kind} did not restore expected note; probe={reports[-1][1] if reports else None}; see {log_path}')
                print(json.dumps({'event':'ready', 'build':kind, 'run':ordinal,
                                  'seconds':round(ready_at-launched,2)}), flush=True)
                end = ready_at + (args.settle + args.sample_seconds if args.mode == 'idle' else args.index_seconds)
                completion_at, stop_reason, last_progress = None, 'time-limit', 0
                geometry_resets = 0
                while time.monotonic() < end:
                    if process.poll() is not None:
                        raise RuntimeError(f'{kind} exited during measurement')
                    latest = reports[-1][1]
                    geometry = window_geometry(process.pid)
                    if args.mode == 'idle' and (latest['viewport'] != [950, 700] or not window_on_screen(geometry)):
                        geometry_resets += 1
                        print(json.dumps({'event': 'geometry-reset', 'build': kind,
                                          'observed': latest['viewport'], 'nativeGeometry': geometry,
                                          'reset': geometry_resets}), flush=True)
                        if geometry_resets > 3:
                            raise RuntimeError('Window repeatedly resized during the test; no valid sample')
                        resized_at = time.monotonic()
                        configured = configure_window(process.pid)
                        while time.monotonic() - resized_at < 8:
                            if (reports[-1][0] > resized_at and reports[-1][1]['viewport'] == [950, 700]
                                    and window_on_screen(window_geometry(process.pid))):
                                break
                            if process.poll() is not None:
                                raise RuntimeError(f'{kind} exited while resizing')
                            time.sleep(.2)
                        else:
                            raise RuntimeError(f'Could not restore benchmark viewport: {reports[-1][1]["viewport"]}')
                        ready_at = reports[-1][0]
                        end = ready_at + args.settle + args.sample_seconds
                        samples.clear()
                        continue
                    sample = memory_sample(process.pid, str(root), known)
                    sample['windowGeometry'] = geometry
                    sample['secondsAfterReady'] = round(time.monotonic() - ready_at, 3)
                    if sample['secondsAfterReady'] >= args.settle or args.mode == 'indexing':
                        samples.append(sample)
                    if args.mode == 'indexing':
                        queue = queue_counts(vault)
                        sample['queue'] = queue
                        if sample['secondsAfterReady'] - last_progress >= 15:
                            last_progress = sample['secondsAfterReady']
                            print(json.dumps({'event': 'index-progress', 'build': kind,
                                              'seconds': round(last_progress), 'pssMiB': round(sample['pssMiB'], 1),
                                              'queue': queue,
                                              'workerResults': reports[-1][1].get('workerResults', 0)}), flush=True)
                        if sample['pssMiB'] + sample['swapPssMiB'] > args.max_memory_mib:
                            stop_reason = 'memory-limit'
                            break
                        if (completion_at is None and queue and queue['total'] >= corpus['noteCount']
                                and queue['processed'] >= queue['total'] and queue['pending'] == 0):
                            completion_at = time.monotonic()
                            end = min(end, completion_at + args.settle + args.sample_seconds)
                            stop_reason = 'complete'
                    time.sleep(1)
                latest = reports[-1][1]
                if args.mode == 'idle' and (latest['online'] or latest['modelRequests']):
                    raise RuntimeError('Idle run performed model requests or was online')
                if not latest['matches'] or latest['visibility'] != 'visible':
                    raise RuntimeError('Measured note changed or became hidden')
                if latest['viewport'] != [950, 700] or latest['dpr'] != 1:
                    raise RuntimeError('Window geometry or scale changed; discard and repeat the run')
                measured_reports = [data for timestamp, data in reports if timestamp >= ready_at + args.settle]
                if any(data['viewport'] != [950, 700] or data['dpr'] != 1 or not data['matches']
                       or data['visibility'] != 'visible' for data in measured_reports):
                    raise RuntimeError('Window or note changed during samples; discard and repeat the run')
                if any(sample['inaccessiblePids'] for sample in samples):
                    raise RuntimeError('Incomplete process memory accounting')
                result = {'build': kind, 'run': ordinal, 'probe': latest, 'geometryResets': geometry_resets,
                          'launchToProbeReadySeconds': ready_at - launched, 'samples': samples}
                if args.mode == 'indexing':
                    result.update(startupSamples=startup_samples, stopReason=stop_reason,
                                  indexingComplete=completion_at is not None,
                                  queue=queue_counts(vault),
                                  storedEmbeddings=embedding_counts(vault),
                                  completedAfterReadySeconds=None if completion_at is None else completion_at-ready_at)
                for key in ('pssMiB', 'rssMiB', 'swapPssMiB'):
                    result['median' + key[0].upper() + key[1:]] = statistics.median(s[key] for s in samples)
                result['peakPssMiB'] = max(s['pssMiB'] for s in startup_samples + samples)
                if args.mode == 'indexing' and completion_at is not None:
                    post = [s for s in samples if s['secondsAfterReady'] >= completion_at-ready_at+args.settle]
                    result['postIndexIdlePssMiB'] = statistics.median(s['pssMiB'] for s in post) if post else None
                print(json.dumps({k:v for k,v in result.items() if k not in ('samples', 'startupSamples', 'probe')}), flush=True)
                return result
            finally:
                remaining = process_table()
                for child, start in known.items():
                    if remaining.get(child, {}).get('start') != start:
                        continue
                    try:
                        os.kill(child, signal.SIGTERM)
                    except ProcessLookupError:
                        pass
                try:
                    os.killpg(process.pid, signal.SIGTERM)
                except ProcessLookupError:
                    pass
                try:
                    process.wait(timeout=5)
                except subprocess.TimeoutExpired:
                    os.killpg(process.pid, signal.SIGKILL)
                    process.wait()
                if companion and companion.poll() is None:
                    companion.terminate()
                    companion.wait(timeout=5)
                server.shutdown()
                server.server_close()


MODEL_ASSETS = ('config.json', 'tokenizer.json', 'tokenizer_config.json', 'special_tokens_map.json', 'onnx/model_quantized.onnx')


def queue_counts(vault):
    try:
        state = json.loads((vault / '.openonyx/queue.json').read_text())
        return {'processed': state['processedCount'], 'total': state['totalCount'], 'pending': len(state['jobs'])}
    except (OSError, ValueError, KeyError):
        return None


def embedding_counts(vault):
    counts = {'semantic': 0, 'lexical': 0, 'invalid': 0}
    for path in (vault / '.openonyx/embeddings').rglob('*.json'):
        if path.name == '_index.json':
            continue
        try:
            entry = json.loads(path.read_text())
            if isinstance(entry.get('vector'), list):
                key = 'lexical' if entry.get('vectorType') == 'lexical-v1' else 'semantic'
                counts[key] += 1
        except (OSError, ValueError, AttributeError):
            counts['invalid'] += 1
    return counts


def main():
    # Diagnostic teardown should never create multi-gigabyte core dumps.
    resource.setrlimit(resource.RLIMIT_CORE, (0, 0))
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('--tauri', type=Path, required=True)
    parser.add_argument('--electron', type=Path, required=True)
    parser.add_argument('--tauri-before', type=Path, help='Optional saved pre-change Tauri build measured on this same machine')
    parser.add_argument('--source-vault', type=Path, required=True)
    parser.add_argument('--probe', type=Path, required=True)
    parser.add_argument('--output', type=Path, required=True)
    parser.add_argument('--logs', type=Path, default=Path('scratch/ram-comparison/logs'))
    parser.add_argument('--notes', type=int, default=582)
    parser.add_argument('--pairs', type=int, default=3)
    parser.add_argument('--only', choices=['electron', 'tauri'])
    parser.add_argument('--settle', type=float, default=30)
    parser.add_argument('--sample-seconds', type=float, default=15)
    parser.add_argument('--ready-timeout', type=float, default=60)
    parser.add_argument('--mode', choices=['idle', 'indexing'], default='idle')
    parser.add_argument('--model-directory', type=Path)
    parser.add_argument('--index-seconds', type=float, default=180)
    parser.add_argument('--max-memory-mib', type=float, default=1600)
    parser.add_argument('--electron-no-sandbox', action='store_true')
    parser.add_argument('--electron-source-ref', default='unspecified')
    args = parser.parse_args()
    if args.mode == 'indexing' and (args.model_directory is None or any(not (args.model_directory / p).is_file() for p in MODEL_ASSETS)):
        parser.error('Indexing needs --model-directory containing the five public MiniLM assets')
    args.logs.mkdir(parents=True, exist_ok=True)
    args.output.parent.mkdir(parents=True, exist_ok=True)
    binaries = {'electron': args.electron.resolve(), 'tauri': args.tauri.resolve()}
    if args.tauri_before:
        binaries['tauri-before'] = args.tauri_before.resolve()
    result = {'dateUtc': time.strftime('%Y-%m-%dT%H:%M:%SZ', time.gmtime()),
              'platform': subprocess.check_output(['uname', '-srmo'], text=True).strip(),
              'mode': args.mode, 'settings': SETTINGS, 'settleSeconds': args.settle,
              'sampleSeconds': args.sample_seconds, 'electronNoSandbox': args.electron_no_sandbox,
              'electronSourceRef': args.electron_source_ref,
              'binaries': {kind: {'sha256': hashlib.sha256(path.read_bytes()).hexdigest(),
                                  'bytes': path.stat().st_size} for kind, path in binaries.items()}, 'runs': []}
    archive = binaries['electron'].parent / 'resources/app.asar'
    if archive.is_file():
        # The Electron launcher is shared between apps; the ASAR identifies the UI/backend.
        with archive.open('rb') as stream:
            result['binaries']['electron']['appAsarSha256'] = hashlib.file_digest(stream, 'sha256').hexdigest()
    result['hardware'] = {
        'cpu': next((line.split(':', 1)[1].strip() for line in Path('/proc/cpuinfo').read_text().splitlines() if line.startswith('model name')), 'unknown'),
        'memoryKiB': next(line.split()[1] for line in Path('/proc/meminfo').read_text().splitlines() if line.startswith('MemTotal:')),
        'monitors': [{key: monitor[key] for key in ('name', 'width', 'height', 'scale', 'refreshRate')}
                     for monitor in json.loads(subprocess.check_output(['hyprctl', 'monitors', '-j']))],
    }
    if args.mode == 'indexing':
        result.update(indexSeconds=args.index_seconds, maxMemoryMiB=args.max_memory_mib,
                      modelAssets={asset: hashlib.sha256((args.model_directory/asset).read_bytes()).hexdigest() for asset in MODEL_ASSETS})
    with tempfile.TemporaryDirectory(prefix='openonyx-ram-fixture-') as directory:
        master = Path(directory) / 'vault'
        result['fixture'] = fixture(args.source_vault.resolve(), master, args.notes)
        print(json.dumps({'event':'fixture', **result['fixture']}), flush=True)
        for pair in range(args.pairs):
            if args.tauri_before:
                order = ('tauri', 'tauri-before', 'electron') if pair % 2 == 0 else ('electron', 'tauri-before', 'tauri')
            else:
                order = ('electron', 'tauri') if pair % 2 == 0 else ('tauri', 'electron')
            if args.only:
                order = (args.only,)
            for kind in order:
                result['runs'].append(run_one(kind, binaries[kind], master, result['fixture'], args, pair + 1))
                args.output.write_text(json.dumps(result, indent=2) + '\n')
        result['summary'] = {}
        for kind in binaries:
            runs = [r for r in result['runs'] if r['build'] == kind]
            if not runs:
                continue
            if args.mode == 'idle':
                result['summary'][kind] = {key: statistics.median(r[key] for r in runs)
                                          for key in ('medianPssMiB', 'medianRssMiB', 'medianSwapPssMiB')}
            else:
                result['summary'][kind] = {'observedPeakPssMiB': max(r['peakPssMiB'] for r in runs),
                                          'allIndexesComplete': all(r['indexingComplete'] for r in runs)}
        if args.mode == 'idle' and not args.only:
            electron = result['summary']['electron']['medianPssMiB']
            tauri = result['summary']['tauri']['medianPssMiB']
            result['summary']['residentSavingsMiB'] = electron - tauri
            result['summary']['residentSavingsPercent'] = 100 * (electron - tauri) / electron
            if args.tauri_before:
                before = result['summary']['tauri-before']['medianPssMiB']
                result['summary']['beforeAfterSavingsMiB'] = before - tauri
                result['summary']['beforeAfterSavingsPercent'] = 100 * (before - tauri) / before
        args.output.write_text(json.dumps(result, indent=2) + '\n')
        print(json.dumps(result['summary'], indent=2), flush=True)


if __name__ == '__main__':
    main()
