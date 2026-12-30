import { readFileSync } from 'node:fs';
import { expect, it } from 'vitest';

it('keeps the dock over a scrolling, softly fading document instead of a reserved footer row', () => {
  const app = readFileSync('src/App.tsx', 'utf8');
  const css = readFileSync('src/styles/studio.css', 'utf8');

  expect(app).toContain('className="studio-bottom-veil" aria-hidden="true"');
  expect(css).toMatch(/html\[data-theme-mode="light"\] \.studio-app\.has-wallpaper \.onyx-statusbar\s*\{[^}]*position:\s*fixed;[^}]*background:\s*transparent\s*!important;/s);
  expect(css).toMatch(/\.studio-bottom-veil\s*\{[^}]*pointer-events:\s*none;[^}]*backdrop-filter:\s*blur\(/s);
  expect(css).toMatch(/\.studio-dock-items\s*\{[^}]*border-radius:\s*17px;[^}]*background:\s*var\(--bg-elevated\)/s);
  expect(css).toMatch(/\.studio-dock-button \+ \.studio-dock-button::before,\s*\.studio-dock-button\[aria-pressed="true"\]::after\s*\{\s*display:\s*none;/s);
  expect(css).toMatch(/\.studio-app \.cm-content,\s*\.studio-app \.markdown-preview\s*\{[^}]*padding-bottom:\s*max\(/s);
});

it('uses a themed strip and keeps an editor-colored fallback', () => {
  const css = readFileSync('src/styles/studio.css', 'utf8');
  expect(css).toMatch(/\.studio-app \.titlebar\s*\{[^}]*background:\s*var\(--studio-strip, var\(--bg-primary\)\)\s*!important/s);
});

it('keeps the gradient without blurring the document in the Tauri webview', () => {
  const css = readFileSync('src/styles/studio.css', 'utf8');
  const entry = readFileSync('src/main.tsx', 'utf8');
  expect(entry).toContain("classList.add('tauri-desktop')");
  expect(css).toMatch(/html\.tauri-desktop \.studio-bottom-veil\s*\{[^}]*-webkit-backdrop-filter:\s*none;[^}]*backdrop-filter:\s*none;/s);
});
