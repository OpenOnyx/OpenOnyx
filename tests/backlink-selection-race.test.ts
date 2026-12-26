import { expect, it, vi } from 'vitest';
import { createTauriPreviewApi } from '../src/desktop/tauri-preview-api';
const invoke = vi.hoisted(() => vi.fn());
const getFileTree = vi.hoisted(() => vi.fn());
const select = vi.hoisted(() => vi.fn(async () => {}));
vi.mock('@tauri-apps/api/core', () => ({ invoke }));
vi.mock('@tauri-apps/api/window', () => ({ getCurrentWindow: () => ({}) }));
vi.mock('../src/desktop/tauri-vault', () => ({
  tauriVault: { getFileTree, currentVault: async () => 'A', setVault: select },
}));

// Characterize the pre-existing race until the selection lifetime is fixed.
// A rejection during a switch is also safe, so only assert the final owner.
it('drops old membership loaded during an unresolved switch', async () => {
  const api = createTauriPreviewApi();
  await api.getVaultPath();
  let finish!: () => void;
  select.mockImplementationOnce(() => new Promise<void>(resolve => { finish = resolve; }));
  const switching = api.setVaultPath('B');
  let source = 'A.md';
  getFileTree.mockImplementation(async () => [{ path: source }]);
  invoke.mockImplementation((cmd, args) => cmd === 'vault_markdown_paths' ? [source] :
    args.paths.map((path: string) => ({ path, tags: [], links: ['Target'] })));
  await api.getBacklinks('Target.md').catch(() => {});
  finish();
  await switching;
  source = 'B.md';
  expect(await api.getBacklinks('Target.md')).toEqual(['B.md']);
});
