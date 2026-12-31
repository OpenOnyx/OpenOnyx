import { readFileSync } from 'node:fs';
import { expect, it } from 'vitest';

it('keeps the dock over a scrolling, softly fading document instead of a reserved footer row', () => {
  const app = readFileSync('src/App.tsx', 'utf8');
  const css = readFileSync('src/styles/studio.css', 'utf8');

  expect(app).toContain('className="studio-bottom-veil" aria-hidden="true"');
  expect(css).toMatch(/html\[data-theme-mode="light"\] \.studio-app\.has-wallpaper \.onyx-statusbar\s*\{[^}]*position:\s*fixed;[^}]*background:\s*transparent\s*!important;/s);
  expect(app).toMatch(/paneTree\.type === "leaf" && !hasAuxPane && \(\s*<div className="studio-bottom-veil"/);
  expect(css).toMatch(/\.studio-bottom-veil\s*\{[^}]*position:\s*absolute;[^}]*pointer-events:\s*none;[^}]*linear-gradient/s);
  expect(css).toMatch(/body:has\(> \.studio-dock\) \.editor-column:has\(\[data-studio-note\]\)[^{]*> \.studio-bottom-veil\s*\{\s*display: block;/);
  expect(css).not.toMatch(/max-height:[^;]*--note-dock-clearance/);
  expect(css).toContain('scroll-padding-bottom: var(--note-dock-clearance, 24px)');
  expect(readFileSync('src/components/editor/Editor.tsx', 'utf8')).toContain('EditorView.scrollMargins.of(noteDockMargins)');
  expect(css).toMatch(/\.studio-dock-items\s*\{[^}]*border-radius:\s*17px;[^}]*background:\s*var\(--bg-elevated\)/s);
  expect(css).toMatch(/\.studio-dock-button \+ \.studio-dock-button::before,\s*\.studio-dock-button\[aria-pressed="true"\]::after\s*\{\s*display:\s*none;/s);
  expect(css).toMatch(/\.studio-app \.cm-content,\s*\.studio-app \.markdown-preview\s*\{[^}]*padding-bottom:\s*max\(/s);
});

it('uses a themed strip and keeps an editor-colored fallback', () => {
  const css = readFileSync('src/styles/studio.css', 'utf8');
  expect(css).toMatch(/\.studio-app \.titlebar\s*\{[^}]*background:\s*var\(--studio-strip, var\(--bg-primary\)\)\s*!important/s);
});

it('bounds the only dock filter on desktop and removes it for reduced transparency', () => {
  const css = readFileSync('src/styles/studio.css', 'utf8');
  const entry = readFileSync('src/main.tsx', 'utf8');
  expect(entry).toContain("classList.add('tauri-desktop')");
  expect(css).toMatch(/\.studio-bottom-veil::before\s*\{[^}]*width: min\(calc\(var\(--dock-width\)[^}]*backdrop-filter: blur\([^}]*radial-gradient[^}]*mask-image:/s);
  expect(css).toMatch(/@media \(prefers-reduced-transparency: reduce\)\s*\{\s*\.studio-bottom-veil::before \{ content: none;/);
  expect(css).toMatch(/html\.tauri-desktop \.studio-bottom-veil\s*\{[^}]*-webkit-backdrop-filter:\s*none;[^}]*backdrop-filter:\s*none;/s);
});

it('clears the stacked status labels without filtering panels or split boundaries', () => {
  const css = readFileSync('src/styles/studio.css', 'utf8');
  for (const bottom of [36, 50]) {
    expect(css).toContain(' --dock-bottom: ' + bottom + 'px;');
    expect(css.split('--dock-bottom: ' + bottom + 'px;')[1].split('}')[0])
      .toContain('--dock-fade-end: var(--bg-primary) calc(100% - var(--dock-bottom))');
  }
  expect(css).toMatch(/\.studio-app\.has-wallpaper \.editor-container [^{]*\{[^}]*--dock-ink-mask:[^}]*transparent calc\(100% - var\(--dock-bottom\)\)/s);
  expect(css).toMatch(/body:not\(\[data-writing-focus="quiet"\]\):has\(> \.studio-dock\) \.editor-column:is\(:not\(:has\(> \.studio-bottom-veil\)\), :has\(\.editor-container > \.resizer\)\)[^{]+\{[^}]*max-height: calc\(100% - var\(--dock-bottom\) - 62px - 10px\);/s);
});
