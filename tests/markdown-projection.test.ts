import { expect, it, vi } from 'vitest';
import { createTauriPreviewApi } from '../src/desktop/tauri-preview-api';
const invoke = vi.hoisted(() => vi.fn());
const getFileTree = vi.hoisted(() => vi.fn());
vi.mock('@tauri-apps/api/core', () => ({ invoke }));
vi.mock('@tauri-apps/api/window', () => ({ getCurrentWindow: () => ({}) }));
vi.mock('../src/desktop/tauri-vault', () => ({
  tauriVault: { getFileTree, currentVault: async () => 'A', setVault: async () => {} },
}));

it('preserves ordered batches and uses legacy traversal only on unsupported hosts', async () => {
  const api = createTauriPreviewApi(true);
  await api.getVaultPath();
  const paths = Array.from({ length: 205 }, (_, i) => '子/' + i + '.Md');
  getFileTree.mockResolvedValue(paths.map(path => ({ path })));
  const batch = (p: string[]) => p.map(path => ({ path, tags: [], links: ['Target'] }));
  invoke.mockImplementation((cmd, args) => cmd === 'vault_markdown_paths' ? paths : batch(args.paths));
  expect(await api.getBacklinks('Target.md')).toEqual(paths);
  expect(invoke.mock.calls.map(c => c[0])).toEqual(['vault_markdown_paths','note_metadata_batch','note_metadata_batch']);
  expect(getFileTree).not.toHaveBeenCalled();
  await api.setVaultPath('B');
  invoke.mockRejectedValueOnce('Permission denied');
  await expect(api.getBacklinks('Target.md')).rejects.toBe('Permission denied');
  expect(getFileTree).not.toHaveBeenCalled();
  invoke.mockRejectedValueOnce('Command vault_markdown_paths not found');
  expect(await api.getBacklinks('Target.md')).toEqual(paths);
  expect(getFileTree).toHaveBeenCalledExactlyOnceWith('B');
});

it('rejects a pending A membership on return from B', async () => {
  const api = createTauriPreviewApi(true);
  await api.getVaultPath();
  let finish!: (paths: string[]) => void;
  invoke.mockImplementationOnce(() => new Promise(resolve => { finish = resolve; }));
  const pending = api.getBacklinks('Target.md');
  await api.setVaultPath('B');
  await api.setVaultPath('A');
  finish(['obsolete.md']);
  await expect(pending).rejects.toThrow(/Vault changed/);
});

it('rejects malformed membership and operational errors without retrying', async () => {
  const api = createTauriPreviewApi(true);
  await api.getVaultPath();
  getFileTree.mockClear();
  for (const value of [null, {}, [null], ['wrong.txt'], ['/absolute.md'], ['../bad.md']]) {
    invoke.mockResolvedValueOnce(value);
    await expect(api.getBacklinks('Target.md')).rejects.toThrow(/membership/);
  }
  for (const error of ['Vault changed', 'Cancelled', 'I/O', 'Command vault_markdown_paths not found: denied']) {
    invoke.mockRejectedValueOnce(error);
    await expect(api.getBacklinks('Target.md')).rejects.toBe(error);
  }
  expect(getFileTree).not.toHaveBeenCalled();
});

it('checks ownership on both sides of unsupported-host fallback', async () => {
  const api = createTauriPreviewApi(true);
  await api.getVaultPath();
  getFileTree.mockClear();
  const missing = 'Command vault_markdown_paths not found';
  let reject!: (error: string) => void;
  invoke.mockImplementationOnce(() => new Promise((_, fail) => { reject = fail; }));
  const old = api.getBacklinks('Target.md');
  await api.setVaultPath('B');
  reject(missing);
  await expect(old).rejects.toThrow(/Vault changed/);
  expect(getFileTree).not.toHaveBeenCalled();

  let finish!: (tree: unknown[]) => void;
  let started!: () => void;
  const entered = new Promise<void>(resolve => { started = resolve; });
  invoke.mockRejectedValueOnce(missing);
  getFileTree.mockImplementationOnce(() => new Promise(resolve => { finish = resolve; started(); }));
  const pending = api.getBacklinks('Target.md');
  await entered;
  await api.setVaultPath('A');
  await api.setVaultPath('B');
  finish([]);
  await expect(pending).rejects.toThrow(/Vault changed/);
  invoke.mockResolvedValueOnce([]);
  expect(await api.getBacklinks('Target.md')).toEqual([]);
  expect(getFileTree).toHaveBeenCalledTimes(1);
});

it.each([[0, 0], [5, 5], [25, 25], [1005, 25], [10005, 205], [1005, 875]])(
  'keeps ordered metadata and graph output for %i entries with %i notes',
  async (size, count) => {
    const paths = Array.from({ length: count }, (_, i) => '文' + i + (i % 2 ? '.Md' : '.MD'));
    const entries = Array.from({ length: size }, (_, i) => ({
      path: paths[i] ?? i + (i % 2 ? '.canvas' : '.png'),
    }));
    const run = async (project: boolean) => {
      const api = createTauriPreviewApi(project);
      await api.getVaultPath();
      getFileTree.mockResolvedValue(entries);
      expect(await api.getFileTree()).toEqual(entries);
      const batches: string[][] = [];
      invoke.mockImplementation((cmd, args) => {
        expect(args.expectedVault).toBe('A');
        if (cmd === 'vault_markdown_paths') return paths;
        expect(cmd).toBe('note_metadata_batch');
        batches.push(args.paths);
        return args.paths.map((path: string) => ({
          path, name: path.slice(0, -3), tags: ['A'], links: ['Target'],
        }));
      });
      const links = await api.getBacklinks('Target.md');
      expect(links).toEqual(paths);
      expect(batches.flat()).toEqual(paths);
      expect(batches.every(batch => batch.length <= 128)).toBe(true);
      return { batches, links, tags: await api.getAllTags(), graph: await api.getGraphData() };
    };
    expect(await run(true)).toEqual(await run(false));
  },
);
