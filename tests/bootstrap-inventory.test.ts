import { beforeEach, expect, it, vi } from 'vitest';
import type { VaultEntry, VaultChange } from '../src/desktop/tauri-vault';
import { createTauriPreviewApi } from '../src/desktop/tauri-preview-api';

const core = vi.hoisted(() => ({
  getFileTree: vi.fn<() => Promise<VaultEntry[]>>(),
  setVaultPath: vi.fn(async () => true),
  onVaultFileChanges: vi.fn((_fn: (changes: VaultChange[]) => void) => () => {}),
  readMetadataBatch: vi.fn(async (paths: string[]) => paths.map(path => ({
    path, name: path.slice(0,-3), links: ['Target'], tags: ['one'],
  }))),
}));
vi.mock('../src/desktop/tauri-core-api', () => ({ createTauriCoreApi: () => core }));
vi.mock('@tauri-apps/api/window', () => ({ getCurrentWindow: () => ({}) }));
const entry = (path: string, children?: VaultEntry[]): VaultEntry => ({
  path, name: path.split('/').pop()!, isDirectory: !!children, absolutePath: '/fixture/'+path,
  extension: children ? '' : path.slice(path.lastIndexOf('.')), modifiedAt: 1, size: 1, children,
});
const initial = () => [
  entry('Dir',[entry('Dir/文.MD'),entry('Dir/board.canvas')]), entry('Empty',[]),
  entry('alpha.md'),entry('photo.png'),entry('Target.md'),
];
beforeEach(() => {
  vi.clearAllMocks();
  core.getFileTree.mockReset().mockResolvedValue(initial());
});

it('keeps plugin tree shape, backlink order and case-sensitive consumer differences', async () => {
  const api = createTauriPreviewApi();
  const first = await api.getFileTree();
  expect(first).toEqual(initial());
  expect(await api.getBacklinks('Target.md')).toEqual(['Dir/文.MD','alpha.md']);
  expect(core.readMetadataBatch).toHaveBeenCalledWith(['Dir/文.MD','alpha.md','Target.md']);
  expect(await api.listFiles('Dir')).toEqual(initial()[0].children);
  expect(await api.listFiles('Empty')).toEqual([]);
  expect(await api.getBacklinks('Target.md')).toEqual(['Dir/文.MD','alpha.md']);
  expect(core.readMetadataBatch).toHaveBeenCalledTimes(1);
});

for (const [mutation, replacement] of [
  ['create', 'added.md'], ['rename', 'ALPHA.Md'], ['move', 'nested/moved.md'], ['delete', ''],
]) {
  it('observes '+mutation+' between consumers without a watcher callback', async () => {
    const api = createTauriPreviewApi();
    const first = await api.getFileTree();
    const tree = replacement.includes('/') ? [entry('nested',[entry(replacement)])]
      : replacement ? [entry(replacement)] : [];
    core.getFileTree.mockResolvedValue(tree);
    const current = await api.getBacklinks('Target.md');
    expect(current).toEqual(replacement ? [replacement] : []);
    expect(first).toEqual(initial());
    expect(current).not.toEqual(['Dir/文.MD','alpha.md']);
  });
}

it('rejects an interrupted membership read and refreshes across duplicate, delayed and reordered events', async () => {
  const api = createTauriPreviewApi();
  const stop = api.onVaultFileChanges!(() => {});
  const deliver = core.onVaultFileChanges.mock.calls[0][0];
  let resolve!: (tree: VaultEntry[]) => void;
  core.getFileTree.mockReturnValueOnce(new Promise<VaultEntry[]>(ok => { resolve = ok; }));
  const pending = api.getBacklinks('Target.md');
  const changed = { type:'rename' as const, path:'folder', isDirectory:true, timestamp:2 };
  deliver([changed,changed]);
  deliver([{...changed,timestamp:1}]);
  resolve(initial());
  await expect(pending).rejects.toThrow('Vault changed');
  core.getFileTree.mockResolvedValue([entry('fresh.md')]);
  expect(await api.getBacklinks('Target.md')).toEqual(['fresh.md']);
  stop();
});

it('discards a delayed first-A metadata result after B and returning to A', async () => {
  const api = createTauriPreviewApi();
  await api.setVaultPath('/A');
  let resolve!: (items: Awaited<ReturnType<typeof core.readMetadataBatch>>) => void;
  core.getFileTree.mockResolvedValue([entry('same.md')]);
  core.readMetadataBatch.mockReturnValueOnce(new Promise(ok => { resolve = ok; }));
  const prior = api.getBacklinks('Target.md');
  await vi.waitFor(() => expect(core.readMetadataBatch).toHaveBeenCalledTimes(1));
  await api.setVaultPath('/B');
  expect(await api.getBacklinks('Target.md')).toEqual(['same.md']);
  await api.setVaultPath('/A');
  core.getFileTree.mockResolvedValue([entry('current.md')]);
  resolve([{path:'same.md',name:'same',links:['Target'],tags:[]}]);
  await expect(prior).rejects.toThrow('Vault changed');
  expect(await api.getBacklinks('Target.md')).toEqual(['current.md']);
});
