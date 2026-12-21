import { execFileSync } from 'node:child_process';
import { expect, it } from 'vitest';

it('counts buffer submissions separately from empty frame-callback commits', () => {
  const trace = [
    '[12:00:00.000000] {mesa} -> wl_surface#32.attach(wl_buffer#40, 0, 0)',
    '[12:00:00.000100] {mesa} -> wl_surface#32.commit()',
    '[12:00:00.000200] {Default Queue} -> wl_surface#32.commit()',
    '[12:00:00.007000] {mesa} -> wl_surface#32.attach(wl_buffer#48, 0, 0)',
    '[12:00:00.007100] {mesa} -> wl_surface#32.commit()',
    '[12:00:00.007200] {Default Queue} -> wl_surface#32.commit()',
    '[12:00:00.008000] {Default Queue} -> wl_surface#99.attach(nil, 0, 0)',
    '[12:00:00.008100] {Default Queue} -> wl_surface#99.commit()',
  ].join('\n');
  const output = execFileSync('python3', ['-c',
    'import json, sys; sys.path.insert(0, "scripts/diagnostics"); from render_trace import summarize_wayland_trace; print(json.dumps(summarize_wayland_trace(sys.stdin.read())))',
  ], { input: trace, encoding: 'utf8' });
  const result = JSON.parse(output);
  expect(result.waylandSurfaceCommits['wl_surface#32'].count).toBe(4);
  expect(result.waylandBufferCommits['wl_surface#32'].count).toBe(2);
  expect(result.waylandBufferCommits['wl_surface#32'].approxHz).toBeCloseTo(1000 / 7, 3);
  expect(result.waylandBufferCommits['wl_surface#99']).toBeUndefined();
});
