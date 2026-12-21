// @vitest-environment jsdom
import { readFileSync } from 'node:fs';
import { expect, it } from 'vitest';

it('provides a dark startup surface before the renderer executes', () => {
  const html = readFileSync('index.html', 'utf8');
  const document = new DOMParser().parseFromString(html, 'text/html');
  expect(document.querySelector('#root [role="status"]')?.textContent).toContain('Opening OpenOnyx');
  expect(document.querySelector('style')?.textContent).toMatch(/background:\s*#0a0a0a/);
  const config = JSON.parse(readFileSync('src-tauri/tauri.conf.json', 'utf8'));
  expect(config.app.windows[0].backgroundColor).toBe('#0a0a0a');
});

it('allows the Tauri binary IPC transport in the document security policy', () => {
  const document = new DOMParser().parseFromString(readFileSync('index.html', 'utf8'), 'text/html');
  const csp = document.querySelector('meta[http-equiv="Content-Security-Policy"]')!.getAttribute('content')!;
  const connections = csp.split(';').find((directive) => directive.trim().startsWith('connect-src '))!.trim().split(/\s+/);
  expect(connections).toContain('ipc:');
  expect(connections).toContain('http://ipc.localhost');
});
