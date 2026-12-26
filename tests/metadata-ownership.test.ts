import { createHash } from 'node:crypto';
import { NoteSnapshot } from '../src/utils/boundedTextCache';
import { DraftStatus } from '../src/context/DraftStatus';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { createTauriPreviewApi } from '../src/desktop/tauri-preview-api';

const invoke = vi.hoisted(() => vi.fn());
const host = vi.hoisted(() => ({
  currentVault: vi.fn(), setVault: vi.fn(), getFileTree: vi.fn(), watchVault: vi.fn(),
  readNote: vi.fn(), saveNote: vi.fn(),
}));
vi.mock('@tauri-apps/api/core', () => ({
  invoke: (cmd: string, args: { expectedVault: string }) =>
    cmd === 'vault_markdown_paths'
      ? host.getFileTree(args.expectedVault).then((entries: {path: string}[]) => entries.map(e => e.path))
      : invoke(cmd, args),
}));
vi.mock('@tauri-apps/api/window', () => ({ getCurrentWindow: () => ({}) }));
vi.mock('../src/desktop/tauri-vault', () => ({ tauriVault: host }));

function deferred<T>() {
  let resolve!: (value: T) => void;
  let reject!: (reason: Error) => void;
  const promise = new Promise<T>((ok, fail) => { resolve = ok; reject = fail; });
  return { promise, resolve, reject };
}

let selected: string;
const tree = (root: string) => [{ path: 'same.md' }, { path: root + '.md' }];
const batch = (root: string, paths: string[]) => paths.map(path => ({
  path, name: path.slice(0, -3), tags: [root], links: [path === 'same.md' ? root : 'Target'],
}));
let api: ReturnType<typeof createTauriPreviewApi>;
describe.each([false, true])('projected membership %s', projected => {
beforeEach(async () => {
  vi.resetAllMocks();
  selected = 'A';
  host.currentVault.mockImplementation(async () => selected || null);
  host.setVault.mockImplementation(async root => { selected = root; });
  host.getFileTree.mockImplementation(async root => tree(root));
  host.readNote.mockImplementation(async (root, path) => root + ' searchable ' + path);
  host.watchVault.mockResolvedValue(() => {});
  invoke.mockImplementation(async (cmd, args) => {
    expect(cmd).toBe('note_metadata_batch');
    expect(args.expectedVault).toBe(selected);
    return batch(selected, args.paths);
  });
  api = createTauriPreviewApi(projected);
  await api.getVaultPath();
});

const links = () => api.getBacklinks('Target.md');

it('blocks every new metadata owner across both sides of a pending commit', async () => {
  expect(await links()).toEqual(['A.md']);
  const wait = deferred<void>();
  host.setVault.mockImplementationOnce(async () => { await wait.promise; });
  const switching = api.setVaultPath('B');
  for (const root of ['A', 'B']) {
    selected = root;
    for (const operation of [links, api.getAllTags, api.getGraphData, api.rebuildIndex,
      () => api.search('searchable'), () => api.listFiles()]) {
      await expect(operation()).rejects.toThrow(/Vault changed/);
    }
  }
  expect(host.getFileTree).toHaveBeenCalledTimes(1);
  wait.resolve();
  await switching;
  const [paths, tags, graph] = await Promise.all([links(), api.getAllTags(), api.getGraphData()]);
  expect(paths).toEqual(['B.md']);
  expect(tags).toEqual({ B: ['same.md', 'B.md'] });
  expect(graph.edges).toContainEqual({ source: 'same', target: 'b' });
  expect(host.getFileTree).toHaveBeenCalledTimes(2);
});

it.each(['A', 'B'])('rejects an already cached result across reselection of %s', async root => {
  await links();
  const pending = api.getAllTags();
  const change = api.setVaultPath(root);
  await expect(pending).rejects.toThrow(/Vault changed/);
  await change;
  expect(await links()).toEqual([root + '.md']);
  expect(host.getFileTree).toHaveBeenCalledTimes(2);
});

it('serializes selection commands even when C is ready before B', async () => {
  const b = deferred<void>(), c = deferred<void>(), started = deferred<void>();
  host.setVault.mockImplementation(async root => {
    if (root === 'B') started.resolve();
    await (root === 'B' ? b : c).promise;
    selected = root;
  });
  const first = api.setVaultPath('B');
  const last = api.setVaultPath('C');
  c.resolve();
  await started.promise;
  expect(host.setVault).toHaveBeenCalledTimes(1);
  await expect(links()).rejects.toThrow(/Vault changed/);
  b.resolve();
  await Promise.all([first, last]);
  expect(selected).toBe('C');
  expect(await links()).toEqual(['C.md']);
});

it('reconciles a lost reply and fails closed if reconciliation fails', async () => {
  await links();
  host.setVault.mockImplementationOnce(async () => { selected = 'B'; throw Error('lost'); });
  await expect(api.setVaultPath('B')).rejects.toThrow('lost');
  expect(await links()).toEqual(['B.md']);
  host.setVault.mockRejectedValueOnce(Error('denied'));
  host.currentVault.mockRejectedValueOnce(Error('unknown'));
  await expect(api.setVaultPath('C')).rejects.toThrow('denied');
  await expect(links()).rejects.toThrow(/Vault changed/);
  expect(await api.getVaultPath()).toBe('B');
  expect(await links()).toEqual(['B.md']);
});

it('discards empty results while switching and recovers from a failed switch', async () => {
  const empty = deferred<never[]>();
  host.getFileTree.mockReturnValueOnce(empty.promise);
  const prior = links();
  host.setVault.mockRejectedValueOnce(Error('denied'));
  const change = api.setVaultPath('B');
  empty.resolve([]);
  await expect(prior).rejects.toThrow(/Vault changed/);
  await expect(change).rejects.toThrow('denied');
  expect(await links()).toEqual(['A.md']);
  await api.setVaultPath('B');
  expect(await links()).toEqual(['B.md']);
  await api.setVaultPath('');
  await expect(links()).rejects.toThrow('No vault selected');
});

it.each(['error', 'empty', 'success'])('does not mix batches or evict newer work on late %s', async mode => {
  const delayed = deferred<unknown[]>(), started = deferred<void>();
  host.getFileTree.mockResolvedValueOnce(Array.from({ length: 129 }, (_, i) => ({ path: i + '.md' })));
  invoke.mockImplementationOnce(async (_, args) => batch('A', args.paths))
    .mockImplementationOnce(() => { started.resolve(); return delayed.promise; });
  const prior = links();
  await started.promise;
  await api.setVaultPath('B');
  await api.setVaultPath('A');
  const fresh = deferred<unknown[]>();
  host.getFileTree.mockReturnValueOnce(fresh.promise);
  const current = links();
  if (mode === 'error') delayed.reject(Error('old error'));
  else delayed.resolve(mode === 'empty' ? [] : batch('A', ['128.md']));
  await expect(prior).rejects.toThrow();
  const again = links();
  fresh.resolve(tree('new'));
  expect(await Promise.all([current, again])).toEqual([['new.md'], ['new.md']]);
  expect(host.getFileTree).toHaveBeenCalledTimes(2);
});

it('keeps successful empty observations distinct from a rejected scan', async () => {
  host.getFileTree.mockResolvedValueOnce([]);
  expect(await links()).toEqual([]);
  expect(await api.getAllTags()).toEqual({});
  expect(invoke).not.toHaveBeenCalled();
  await api.setVaultPath('B');
  invoke.mockRejectedValueOnce(Error('access'));
  await expect(links()).rejects.toThrow('access');
  invoke.mockResolvedValueOnce([]);
  expect(await links()).toEqual([]);
  await api.rebuildIndex();
  expect(await links()).toEqual(['B.md']);
  await api.setVaultPath('B');
  expect(await links()).toEqual(['B.md']);
  expect(host.getFileTree).toHaveBeenCalledTimes(5);
});

it('rejects stale watcher callbacks across reopen and invalidates active scans', async () => {
  const listener = vi.fn();
  const unsubscribe = api.onVaultFileChanges!(listener);
  const old = host.watchVault.mock.calls[0][0];
  await api.setVaultPath('A');
  const current = host.watchVault.mock.calls[1][0];
  const change = [{ path: 'same.md', type: 'modify', isDirectory: false }];
  old(change);
  expect(listener).not.toHaveBeenCalled();
  const membership = deferred<unknown[]>();
  host.getFileTree.mockReturnValueOnce(membership.promise);
  const pending = links();
  current(change);
  current(change);
  membership.resolve([]);
  await expect(pending).rejects.toThrow('Vault changed');
  const batchStarted = deferred<void>(), result = deferred<unknown[]>();
  invoke.mockImplementationOnce(() => { batchStarted.resolve(); return result.promise; });
  const tags = api.getAllTags();
  await batchStarted.promise;
  current([{ ...change[0], type: 'rename' }]);
  current(change);
  result.resolve([]);
  await expect(tags).rejects.toThrow('Vault changed');
  expect(await api.getAllTags()).toEqual({ A: ['same.md', 'A.md'] });
  unsubscribe();
  current(change);
  expect(listener).toHaveBeenCalledTimes(4);
});

it('rejects search and plugin list results when their selection closes', async () => {
  const listing = deferred<unknown[]>(), reading = deferred<string>(), started = deferred<void>();
  host.getFileTree.mockReturnValueOnce(listing.promise);
  const files = api.listFiles();
  host.readNote.mockImplementationOnce(() => { started.resolve(); return reading.promise; });
  const search = api.search('searchable');
  await started.promise;
  await api.setVaultPath('');
  listing.resolve(tree('A'));
  reading.resolve('A searchable');
  await expect(files).rejects.toThrow('Vault changed');
  await expect(search).rejects.toThrow('Vault changed');
  await api.setVaultPath('C');
  const hits = await api.search('searchable');
  expect(hits.map(hit => hit.path)).toContain('C.md');
  expect(hits.map(hit => hit.path)).not.toContain('A.md');
  await api.setVaultPath('');
});

it('keeps selection reads ordered and invalidates when trusted current changes', async () => {
  expect(await links()).toEqual(['A.md']);
  const reading = deferred<string>();
  host.currentVault.mockReturnValueOnce(reading.promise);
  const read = api.getVaultPath();
  const switched = api.setVaultPath('B');
  reading.resolve('A');
  await Promise.all([read, switched]);
  expect(await links()).toEqual(['B.md']);
  selected = 'C';
  expect(await api.getVaultPath()).toBe('C');
  expect(await links()).toEqual(['C.md']);
});

it('does not let a failed switch or late save consume another draft', async () => {
  const bytes = '\uFEFFone\r\n二\n👩‍💻e\u0301\rend';
  const draft = new NoteSnapshot(bytes);
  const a = new DraftStatus(), b = new DraftStatus();
  a.edit('same', draft);
  const other = new NoteSnapshot('other');
  b.edit('same', other);
  const held = deferred<void>();
  host.saveNote.mockReturnValueOnce(held.promise).mockResolvedValue(undefined);
  const pending = api.writeFile('same.md', draft.toString());
  await api.setVaultPath('B');
  await links();
  held.reject(Error('failed write'));
  await expect(pending).rejects.toThrow('failed write');
  expect(a.get('same')).toBe(draft);
  host.setVault.mockRejectedValueOnce(Error('rejected'));
  await expect(api.setVaultPath('A')).rejects.toThrow('rejected');
  expect(await links()).toEqual(['B.md']);
  await api.setVaultPath('A');
  await api.writeFile('same.md', a.get('same')!.toString());
  for (const [root, path, body] of host.saveNote.mock.calls) {
    expect([root, path]).toEqual(['A', 'same.md']);
    expect(Buffer.from(body)).toEqual(Buffer.from(bytes));
    const hash = (s: string) => createHash('sha256').update(s).digest('hex');
    expect(hash(body)).toBe(hash(bytes));
  }
  expect(host.saveNote).toHaveBeenCalledTimes(2);
  expect(b.get('same')).toBe(other);
  expect(a.get('same')).toBe(draft);
});
});
