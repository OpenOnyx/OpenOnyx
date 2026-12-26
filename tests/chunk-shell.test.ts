// @vitest-environment jsdom
import 'fake-indexeddb/auto';
import React, { act } from 'react';
import { createRoot } from 'react-dom/client';
import { expect, it, vi } from 'vitest';
import { WelcomeScreen } from '../src/components/settings/WelcomeScreen';
import { DEFAULT_SETTINGS } from '../src/types/settings';

vi.mock('../src/lib/auth', () => ({ authManager: { getUser: () => null, subscribe: () => () => {} } }));

it('mounts a fresh welcome screen and opens the settings module on demand', async () => {
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
  const host = document.createElement('div');
  const root = createRoot(host);
  const open = vi.fn();
  try {
    await act(async () => root.render(React.createElement(WelcomeScreen, { onOpenVault: open })));
    expect(host.textContent).toContain('Open Vault');
    await act(async () => host.querySelector('button')!.click());
    expect(open).toHaveBeenCalledWith('open');
    const { SettingsPage } = await import('../src/components/settings/SettingsPage');
    await act(async () => root.render(React.createElement(SettingsPage, {
      settings: DEFAULT_SETTINGS, onSettingsChange: vi.fn(), onClose: vi.fn(), initialSection: 'general',
    })));
    expect(host.querySelector('[data-tab-id="system"]')).toBeTruthy();
  } finally {
    await act(async () => root.unmount());
    vi.unstubAllGlobals();
  }
});
