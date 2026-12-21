// @vitest-environment jsdom
import 'fake-indexeddb/auto';
import React, { act } from 'react';
import { createRoot } from 'react-dom/client';
import { expect, it, vi } from 'vitest';

const boot = vi.hoisted(() => {
  let finish!: () => void;
  const pending = new Promise<void>(resolve => { finish = resolve; });
  Object.defineProperty(window, 'matchMedia', { configurable: true, value: vi.fn(() => ({ matches: false, addEventListener() {}, removeEventListener() {} })) });
  return { pending, finish, discover: vi.fn(async () => {}), enabled: vi.fn(async () => {}), views: vi.fn(async () => {}) };
});
vi.mock('../src/utils/api', async () => {
  const { createMockAPI } = await import('../src/utils/mockAPI');
  const api = createMockAPI();
  api.getVaultPath = vi.fn(async () => '/startup-fixture');
  api.getFileTree = vi.fn(async () => []);
  return { getAPI: () => api };
});
vi.mock('../src/lib/obsidian-api/app', () => ({ OOApp: class {
  workspace = { on() {}, initializeViews: boot.views, leftSplit: { collapsed: false }, rightSplit: { collapsed: true } };
  initialize = vi.fn(async () => {});
} }));
vi.mock('../src/lib/pluginManager', async () => {
  await boot.pending;
  return { PluginManager: class { discoverPlugins = boot.discover; loadEnabledPlugins = boot.enabled; } };
});
import App from '../src/App';

(globalThis as typeof globalThis & { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
vi.stubGlobal('ResizeObserver', class { observe() {} unobserve() {} disconnect() {} });

it('activates Electron plugins when their runtime finishes loading after vault restoration', async () => {
  localStorage.clear();
  const host = document.createElement('div'); document.body.append(host);
  const root = createRoot(host);
  try {
    await act(async () => root.render(React.createElement(App)));
    await vi.waitFor(() => expect((window as any).__oo_vault_path).toBe('/startup-fixture'));
    expect(boot.discover).not.toHaveBeenCalled();
    await act(async () => { boot.finish(); await boot.pending; });
    await vi.waitFor(() => expect(boot.enabled).toHaveBeenCalledOnce());
    expect(boot.discover).toHaveBeenCalledOnce();
    expect(boot.views).toHaveBeenCalledOnce();
  } finally {
    boot.finish();
    await act(async () => root.unmount()); host.remove();
    delete (window as any).__oo_vault_path;
    localStorage.clear();
  }
});
