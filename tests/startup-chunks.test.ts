import { mkdir, mkdtemp, writeFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import { execFileSync } from 'node:child_process';
import { rollup } from 'rollup';
import { build } from 'vite';
import { expect, it } from 'vitest';
import { desktopManualChunks } from '../scripts/build/desktop-chunks';

it('keeps styles and disabled Vim out of their JavaScript engine chunks', () => {
  expect(desktopManualChunks('/node_modules/katex/dist/katex.min.css')).toBeUndefined();
  expect(desktopManualChunks('/node_modules/katex/dist/katex.mjs')).toBe('vendor-katex');
  expect(desktopManualChunks('/node_modules/dompurify/dist/purify.es.mjs')).toBe('vendor-shared');
  expect(desktopManualChunks('/node_modules/uuid/dist/index.js')).toBe('vendor-shared');
  expect(desktopManualChunks('/node_modules/@replit/codemirror-vim/dist/index.js')).toBe('vendor-vim');
  expect(desktopManualChunks('/node_modules/@codemirror/view/dist/index.js')).toBe('vendor-codemirror');
  expect(desktopManualChunks('/node_modules/codemirror/lib/codemirror.js')).toBe('vendor-codemirror-legacy');
  expect(desktopManualChunks('/node_modules/y-codemirror.next/src/index.js')).toBe('vendor-yjs');
  expect(desktopManualChunks('/node_modules/call-bind-apply-helpers/index.js')).toBeUndefined();
  expect(desktopManualChunks('/node_modules/lucide/dist/esm/icons/key-round.js')).toBeUndefined();
});

it('evaluates the real React production runtime without a scheduler initialization cycle', async () => {
  const scratch = path.join(process.cwd(), 'scratch');
  await mkdir(scratch, { recursive: true });
  const directory = await mkdtemp(path.join(scratch, 'react-startup-test-'));
  try {
    const input = path.join(directory, 'source.mjs');
    await writeFile(input, 'import React from "react"; import {createRoot} from "react-dom/client"; export const ready = typeof createRoot === "function" && React.createElement("span").type === "span";');
    const built = await build({ configFile: false, logLevel: 'silent', build: {
      write: false, minify: false, rollupOptions: { input, preserveEntrySignatures: 'strict', output: {
        entryFileNames: 'entry.mjs', chunkFileNames: '[name].mjs',
        manualChunks: desktopManualChunks, onlyExplicitManualChunks: false,
      } },
    } });
    if (!('output' in built)) throw new Error('Expected a single production bundle');
    for (const item of built.output) if (item.type === 'chunk') await writeFile(path.join(directory, item.fileName), item.code);
    const result = execFileSync(process.execPath, ['--input-type=module', '-e',
      `const entry=await import(${JSON.stringify(pathToFileURL(path.join(directory, 'entry.mjs')).href)}); console.log(entry.ready);`,
    ], { encoding: 'utf8' });
    expect(result.trim()).toBe('true');
  } finally { await rm(directory, { recursive: true, force: true }); }
});

it('runs the entry without evaluating optional diagram code through a shared helper, and loads the feature on demand', async () => {
  const modules: Record<string, string> = {
    entry: 'import { value } from "helper"; import { sanitize } from "sanitizer"; globalThis.coreReady = sanitize(value("note")); export const open = () => import("feature");',
    '\0commonjsHelpers.js': 'export const value = x => x;',
    '/node_modules/dompurify/index.js': 'export const sanitize = x => x;',
    '/node_modules/mermaid/index.js': 'import { value } from "helper"; import { sanitize } from "sanitizer"; globalThis.diagramLoaded = sanitize(value(true)); export const diagram = true;',
  };
  const bundle = await rollup({
    input: 'entry',
    plugins: [{ name: 'fixture', resolveId: id => id === 'helper' ? '\0commonjsHelpers.js' : id === 'feature' ? '/node_modules/mermaid/index.js' : id === 'sanitizer' ? '/node_modules/dompurify/index.js' : id,
      load: id => modules[id] }],
  });
  const directory = await mkdtemp(path.join(tmpdir(), 'openonyx-chunks-'));
  try {
    const { output } = await bundle.generate({ format: 'es', entryFileNames: 'entry.mjs', chunkFileNames: '[name].mjs',
      manualChunks: desktopManualChunks, onlyExplicitManualChunks: false });
    for (const item of output) if (item.type === 'chunk') await writeFile(path.join(directory, item.fileName), item.code);
    const result = JSON.parse(execFileSync(process.execPath, ['--input-type=module', '-e',
      `const entry=await import(${JSON.stringify(pathToFileURL(path.join(directory, 'entry.mjs')).href)}); const before=globalThis.diagramLoaded===true; await entry.open(); console.log(JSON.stringify({ready:globalThis.coreReady,before,after:globalThis.diagramLoaded}));`,
    ], { encoding: 'utf8' }));
    expect(result).toEqual({ ready: 'note', before: false, after: true });
  } finally {
    await bundle.close();
    await rm(directory, { recursive: true, force: true });
  }
});
