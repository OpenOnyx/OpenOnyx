// @vitest-environment jsdom
import 'fake-indexeddb/auto';
import React, { act } from 'react';
import { createRoot } from 'react-dom/client';
import { expect, it, vi } from 'vitest';
import type { EditorView } from '@codemirror/view';

const fixture = vi.hoisted(() => {
  Object.defineProperty(window, 'matchMedia', { configurable: true, value: vi.fn(() => ({ matches: false, addEventListener() {}, removeEventListener() {} })) });
  return { tree: Promise.resolve([]) as Promise<any[]>, vault: Promise.resolve('/startup-fixture') as Promise<string | null>, note: '', welcomeMounts: 0, write: vi.fn(async (_path: string, _content: string) => {}) };
});
vi.mock('../src/utils/api', async () => {
  const { createMockAPI } = await import('../src/utils/mockAPI');
  const api = createMockAPI();
  api.getVaultPath = vi.fn(() => fixture.vault);
  api.getFileTree = vi.fn(() => fixture.tree);
  api.readFile = vi.fn(async () => fixture.note);
  api.fileExists = vi.fn(async () => true);
  api.writeFile = fixture.write;
  api.dataRead = vi.fn(async (name: string) => name === 'workspace.json' ? JSON.stringify({
    paneTree: { type: 'leaf', id: 'restored-leaf', tabs: [{ id: 'restored', path: 'restored.md', name: 'Restored', isModified: false }], activeTabId: 'restored' },
    activeTabId: 'restored', focusedLeafId: 'restored-leaf',
  }) : null);
  return { getAPI: () => api };
});
vi.mock('../src/components/settings/WelcomeScreen', () => ({ WelcomeScreen: () => { fixture.welcomeMounts++; return React.createElement('div', null, 'Welcome fixture'); } }));
import App from '../src/App';

(globalThis as typeof globalThis & { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
Range.prototype.getClientRects = () => [] as unknown as DOMRectList;
Range.prototype.getBoundingClientRect = () => new DOMRect();
vi.stubGlobal('ResizeObserver', class { observe() {} unobserve() {} disconnect() {} });

it.each(['# Restored note', ''])('accepts an edit to a restored note while its full vault tree is still pending (%j)', async note => {
  localStorage.clear(); fixture.note = note; fixture.welcomeMounts = 0;
  fixture.write.mockClear();
  fixture.vault = Promise.resolve('/startup-fixture');
  let finish!: (tree: any[]) => void;
  fixture.tree = new Promise(resolve => { finish = resolve; });
  Object.defineProperty(window, '__TAURI_INTERNALS__', { configurable: true, value: {} });
  const host = document.createElement('div'); document.body.append(host);
  const root = createRoot(host);
  try {
    await act(async () => root.render(React.createElement(App)));
    await vi.waitFor(async () => {
      await act(async () => {});
      expect(host.querySelector('.cm-editor[data-note-path="restored.md"] .cm-content')).not.toBeNull();
    });
    expect(fixture.welcomeMounts).toBe(0);
    expect(host.querySelector('.ftux-zero-state')).toBeNull();
    const content = host.querySelector('.cm-content') as HTMLElement & { cmView: { rootView: { view: EditorView } } };
    const view = content.cmView.rootView.view;
    expect(view.state.doc.toString()).toBe(note);
    expect(fixture.write).not.toHaveBeenCalled();
    await act(async () => { window.dispatchEvent(new KeyboardEvent('keydown', { key: 's', ctrlKey: true })); });
    expect(fixture.write).toHaveBeenCalledWith('restored.md', note);
    await act(async () => view.dispatch({ changes: { from: view.state.doc.length, insert: ' first edit' }, userEvent: 'input.type' }));
    expect(view.state.doc.toString()).toBe(note + ' first edit');
  } finally {
    await act(async () => root.unmount()); finish([]); host.remove();
    delete (window as any).__TAURI_INTERNALS__;
    delete (window as any).__oo_vault_path;
    localStorage.clear();
  }
});

it('shows welcome only after the initial check confirms that no vault is selected', async () => {
  localStorage.clear(); fixture.welcomeMounts = 0;
  let finish!: (path: string | null) => void;
  fixture.vault = new Promise(resolve => { finish = resolve; });
  Object.defineProperty(window, '__TAURI_INTERNALS__', { configurable: true, value: {} });
  const host = document.createElement('div'); document.body.append(host);
  const root = createRoot(host);
  try {
    await act(async () => root.render(React.createElement(App)));
    expect(host.querySelector('[role="status"]')?.textContent).toContain('Opening OpenOnyx');
    expect(fixture.welcomeMounts).toBe(0);
    await act(async () => { finish(null); });
    await vi.waitFor(() => expect(fixture.welcomeMounts).toBeGreaterThan(0));
    expect(host.textContent).toContain('Welcome fixture');
  } finally {
    finish(null); await act(async () => root.unmount()); host.remove();
    delete (window as any).__TAURI_INTERNALS__;
    delete (window as any).__oo_vault_path;
    localStorage.clear();
  }
});

import * as queue from '../src/utils/background-queue';

it('starts indexing in the surviving generation when the workspace and tree resolve together', async () => {
  fixture.vault = Promise.resolve('/startup-fixture');
  fixture.note = 'fixture';
  fixture.tree = Promise.resolve([{ path: 'restored.md', name: 'restored.md', size: 7, modifiedAt: 1 }]);
  Object.defineProperty(window, '__TAURI_INTERNALS__', { configurable: true, value: {} });
  const reset = vi.spyOn(queue, 'resetQueueState');
  const scan = vi.spyOn(queue, 'initializeVault').mockResolvedValue({ enqueued: 1, alreadyIndexed: 0 });
  const host = document.createElement('div');
  document.body.append(host);
  const root = createRoot(host);
  try {
    await act(async () => root.render(React.createElement(App)));
    await vi.waitFor(() => expect(scan).toHaveBeenCalledTimes(1));
    expect(reset.mock.invocationCallOrder.at(-1)).toBeLessThan(scan.mock.invocationCallOrder[0]);
  } finally {
    await act(async () => root.unmount());
    scan.mockRestore();
    reset.mockRestore();
    host.remove();
    delete (window as any).__TAURI_INTERNALS__;
    delete (window as any).__oo_vault_path;
    localStorage.clear();
  }
});
