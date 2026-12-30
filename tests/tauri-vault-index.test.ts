// @vitest-environment jsdom
import React, { act } from 'react';
import { createRoot } from 'react-dom/client';
import { afterEach, expect, it, vi } from 'vitest';
import { useTauriVaultIndex } from '../src/hooks/useTauriVaultIndex';
import type { FileEntry } from '../src/types';

(globalThis as typeof globalThis & { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
afterEach(() => { delete (window as any).__TAURI_INTERNALS__; document.body.replaceChildren(); });

it('starts a scan after the Tauri vault and file tree are available without plugin initialization', async () => {
  (window as any).__TAURI_INTERNALS__ = {};
  const initialize = vi.fn(async () => {});
  const tree = [{ name: 'note.md', path: 'note.md', absolutePath: '/vault/note.md', isDirectory: false, extension: '.md', modifiedAt: 0, size: 10 }] satisfies FileEntry[];
  const Component = ({ path, files }: { path: string | null; files: FileEntry[] }) => { useTauriVaultIndex(path, files, initialize); return null; };
  const host = document.createElement('div'); document.body.append(host);
  const root = createRoot(host);
  await act(async () => root.render(React.createElement(Component, { path: null, files: [] })));
  expect(initialize).not.toHaveBeenCalled();
  await act(async () => root.render(React.createElement(Component, { path: '/vault', files: tree })));
  expect(initialize).toHaveBeenCalledWith(tree);
  act(() => root.unmount());
});

it('does not rescan when tab selection changes the initialization callback', async () => {
  (window as any).__TAURI_INTERNALS__ = {};
  const first = vi.fn(async () => {});
  const second = vi.fn(async () => {});
  const tree = [{ name: 'note.md', path: 'note.md', absolutePath: '/vault/note.md', isDirectory: false, extension: '.md', modifiedAt: 0, size: 10 }] satisfies FileEntry[];
  const Component = ({ initialize, files }: { initialize: typeof first; files: FileEntry[] }) => { useTauriVaultIndex('/vault', files, initialize); return null; };
  const host = document.createElement('div'); document.body.append(host);
  const root = createRoot(host);
  await act(async () => root.render(React.createElement(Component, { initialize: first, files: tree })));
  await act(async () => root.render(React.createElement(Component, { initialize: second, files: tree })));
  expect(first).toHaveBeenCalledTimes(1);
  expect(second).not.toHaveBeenCalled();
  const updated = [...tree];
  await act(async () => root.render(React.createElement(Component, { initialize: second, files: updated })));
  expect(second).toHaveBeenCalledExactlyOnceWith(updated);
  act(() => root.unmount());
});

it('does not admit the previous tree while the new selection is waiting for its tree', async () => {
  (window as any).__TAURI_INTERNALS__ = {};
  const initialize = vi.fn(async (_tree: FileEntry[]) => {});
  const old = [{ name: 'same.md', path: 'same.md', absolutePath: '/A/same.md', isDirectory: false, extension: '.md', modifiedAt: 1, size: 7 }];
  const fresh = [{ ...old[0], absolutePath: '/B/same.md', size: 8 }];
  const Component = ({ path, files }: { path: string; files: FileEntry[] }) => {
    useTauriVaultIndex(path, files, initialize);
    return null;
  };
  const root = createRoot(document.createElement('div'));
  try {
    for (const path of ['/A', '/B', '/A', '/B']) {
      await act(async () => root.render(React.createElement(Component, { path, files: old })));
    }
    expect(initialize.mock.calls).toEqual([[old]]);
    await act(async () => root.render(React.createElement(Component, { path: '/B', files: fresh })));
    expect(initialize.mock.calls).toEqual([[old], [fresh]]);
  } finally { act(() => root.unmount()); }
});

it('forwards a published empty inventory but never the loading placeholder', async () => {
  (window as any).__TAURI_INTERNALS__ = {};
  const initialize = vi.fn(async (_files: FileEntry[]) => {});
  const Component = ({ tree }: { tree: FileEntry[] | null }) => {
    useTauriVaultIndex('/vault', tree, initialize);
    return null;
  };
  const root = createRoot(document.createElement('div'));
  try {
    await act(async () => root.render(React.createElement(Component, { tree: null })));
    expect(initialize).not.toHaveBeenCalled();
    await act(async () => root.render(React.createElement(Component, { tree: [] })));
    expect(initialize).toHaveBeenCalledExactlyOnceWith([]);
  } finally { act(() => root.unmount()); }
});
