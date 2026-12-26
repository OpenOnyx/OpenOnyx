// @vitest-environment jsdom
import React, { act } from 'react';
import { createRoot } from 'react-dom/client';
import { expect, it, vi } from 'vitest';
import { MarkdownPreview } from '../src/components/editor/MarkdownPreview';

vi.mock('../src/utils/mermaid-layout-engine', () => ({ initializeInteractiveMermaid: vi.fn() }));

const block = (name: string) => ['~~~mermaid', 'graph LR', name + '-->End', '~~~'].join('\n');
const preview = (id: string, content: string) =>
  React.createElement(MarkdownPreview, { key: id, documentId: id, content, onLinkClick: vi.fn() });

it('isolates late layout from a replacement preview and a second pane', async () => {
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
  const host = document.createElement('div');
  document.body.append(host);
  const root = createRoot(host);
  let release!: (value: { svg: string }) => void;
  const held = new Promise<{ svg: string }>(resolve => { release = resolve; });
  const initialize = vi.fn();
  const render = vi.fn(async (_id: string, source: string) => {
    if (source.includes('Old')) return held;
    return { svg: '<svg><text>current</text></svg>' };
  });
  vi.doMock('mermaid', () => ({ default: { initialize, render, parse: async () => true } }));
  try {
    await act(async () => root.render(preview('A', block('Old'))));
    await vi.waitFor(() => expect(render).toHaveBeenCalledTimes(1));
    await act(async () => root.render(preview('B', 'Ordinary')));
    expect(host.textContent).toContain('Ordinary');
    await act(async () => {
      document.documentElement.setAttribute('data-theme-mode', 'dark');
      root.render([preview('A', block('New') + '\n\n' + block('Two')), preview('split', block('Other'))]);
    });
    await vi.waitFor(() => expect(host.querySelectorAll('.mermaid-canvas-wrapper')).toHaveLength(3));
    expect(initialize).toHaveBeenCalledWith(expect.objectContaining({ theme: 'dark' }));
    await act(async () => { release({ svg: '<svg><text>obsolete</text></svg>' }); });
    expect(host.textContent).not.toContain('obsolete');
    expect(host.querySelectorAll('.mermaid-canvas-wrapper')).toHaveLength(3);
  } finally {
    await act(async () => root.unmount());
    host.remove();
    document.documentElement.removeAttribute('data-theme-mode');
    vi.doUnmock('mermaid');
    vi.unstubAllGlobals();
  }
});

it('leaves a preview replaceable after a rejected Mermaid import', async () => {
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
  const host = document.createElement('div');
  const root = createRoot(host);
  const log = vi.spyOn(console, 'error').mockImplementation(() => {});
  vi.doMock('mermaid', () => { throw new Error('synthetic load rejection'); });
  try {
    await act(async () => root.render(preview('fail', block('Node'))));
    await vi.waitFor(() => expect(log).toHaveBeenCalledWith(
      '[MarkdownPreview] Mermaid initialization error:', expect.anything()));
    await act(async () => root.render(preview('other', 'Ordinary')));
    expect(host.textContent).toContain('Ordinary');
  } finally {
    await act(async () => root.unmount());
    log.mockRestore();
    vi.doUnmock('mermaid');
    vi.unstubAllGlobals();
  }
});
