// @vitest-environment jsdom
import { afterEach, expect, it, vi } from 'vitest';
const bridge = vi.hoisted(() => ({ fileExists: vi.fn(async () => false), writeFile: vi.fn(async () => {}) }));
const createMockAPI = vi.hoisted(() => vi.fn(() => { throw new Error('browser mock must not be used'); }));
vi.mock('../src/desktop/tauri-preview-api', () => ({ createTauriPreviewApi: () => bridge }));
vi.mock('../src/utils/mockAPI', () => ({ createMockAPI }));
import { getAPI } from '../src/utils/api';

afterEach(() => {
  delete (window as any).__TAURI_INTERNALS__;
  delete (window as any).electronAPI;
  delete (window as any).__oo_vault_path;
});

it('uses the native bridge rather than the browser mock inside Tauri', async () => {
  (window as any).__TAURI_INTERNALS__ = {};
  (window as any).__oo_vault_path = '/vault';
  await getAPI().writeFile('note.md', 'saved');
  expect(bridge.writeFile).toHaveBeenCalledWith('note.md', 'saved');
  expect(createMockAPI).not.toHaveBeenCalled();
});
