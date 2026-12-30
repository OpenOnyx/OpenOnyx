// @vitest-environment jsdom
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import type { FileEntry } from '../src/types';
import {
  enqueueJob, getQueueLength, initializeVault, isQueueRunning, resetQueueState, startProcessing,
} from '../src/utils/background-queue';
import {
  areEmbeddingsAvailable, embeddingFileName, embedNote, loadStoreAsync, renameEmbeddingPath,
  resetEmbeddingsStore, searchByQuery, simpleHash, updateAvailability,
} from '../src/utils/embeddings';
import { embeddingScheduler } from '../src/utils/embedding-scheduler';
import { embeddingWorkerClient } from '../src/utils/embedding-worker-client';

vi.mock('../src/utils/ai-core', () => ({ getAnnotation: vi.fn() }));
vi.mock('../src/utils/api', () => ({ getAPI: () => window.electronAPI }));
vi.mock('../src/utils/embedding-worker-client', () => ({
  embeddingWorkerClient: {
    ready: false, invalidate() {}, dispose() {},
    async infer(texts: string[]) {
      const values = new Float32Array(texts.length * 384);
      texts.forEach((_, i) => { values[i * 384 + 17] = 1; });
      return values;
    },
  },
}));

const note = (path: string): FileEntry => ({
  name: path.split('/').pop()!, path, absolutePath: '/A/' + path,
  isDirectory: false, extension: '.md', modifiedAt: 42, size: 12,
});
const first = note('First.md');
const next = note('Next.md');
const disk = new Map<string, string>();
const api = {
  fileExists: vi.fn(async () => false),
  fileMetadata: vi.fn(async (_path: string): Promise<{ modifiedAt: number; size: number } | null> => null),
  getFileTree: vi.fn(async () => [first]),
  readFile: vi.fn(async (_path: string) => 'A short note'),
  dataRead: async (path: string) => disk.get(path) ?? null,
  dataWrite: vi.fn(async (path: string, data: string) => { disk.set(path, data); }),
  dataDelete: async (path: string) => { disk.delete(path); },
  dataList: async (dir: string) => [...new Set([...disk.keys()]
    .filter(key => key.startsWith(dir + '/')).map(key => key.slice(dir.length + 1).split('/')[0]))],
};
let online = false;
const tick = (ms: number) => vi.advanceTimersByTimeAsync(ms);
function connect() {
  online = true;
  window.dispatchEvent(new Event('online'));
}
function delayed<T>() {
  let resolve!: (value: T) => void;
  let reject!: (reason: Error) => void;
  const promise = new Promise<T>((done, fail) => { resolve = done; reject = fail; });
  return { promise, resolve, reject };
}
async function scan(files = [first], active: string | null = null, recent: string[] = []) {
  const result = initializeVault(files, active, recent, api);
  await tick(1500);
  return result;
}

beforeEach(async () => {
  vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout', 'Date'] });
  vi.stubGlobal('__TAURI_INTERNALS__', {});
  vi.stubGlobal('__oo_vault_path', '/A');
  vi.stubGlobal('electronAPI', api);
  vi.resetAllMocks();
  vi.spyOn(navigator, 'onLine', 'get').mockImplementation(() => online);
  online = false;
  disk.clear();
  resetQueueState();
  resetEmbeddingsStore();
  await updateAvailability();
});
afterEach(async () => {
  resetQueueState();
  // Even a failed query assertion must let the scheduler leave its zero-delay yield.
  await tick(0);
  vi.clearAllTimers();
  vi.useRealTimers();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

it('repairs a failed rename write on reconnect without a manual scan and leaves successful renames indexed', async () => {
  connect();
  const store = await loadStoreAsync();
  // Seed through the immediate lane. Recovery itself uses normal queue priorities.
  expect(await embedNote(store, first.path, 'A short note', first.modifiedAt, first.size, 0)).toBe(true);
  await tick(2100);
  const key = (file: FileEntry) => 'embeddings/' + embeddingFileName(file.path);
  expect(disk.has(key(first))).toBe(true);
  const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
  api.dataWrite.mockRejectedValueOnce(new Error('destination write rejected'));
  expect(renameEmbeddingPath(store, first.path, next.path)).toBe(true);
  await tick(2100);
  expect(warn).toHaveBeenCalledWith(expect.stringContaining(key(next)), expect.any(Error));
  expect(disk.has(key(first))).toBe(false);
  expect(disk.has(key(next))).toBe(false);

  online = false;
  resetQueueState();
  resetEmbeddingsStore();
  await updateAvailability();
  api.getFileTree.mockResolvedValue([next]);
  expect(await scan([next])).toEqual({ enqueued: 0, alreadyIndexed: 0 });
  expect(api.readFile).not.toHaveBeenCalled();
  connect();
  connect();
  await tick(5000);
  expect(api.getFileTree).toHaveBeenCalledTimes(1);
  expect(api.readFile).toHaveBeenCalledExactlyOnceWith(next.path);
  expect(getQueueLength()).toBe(0);
  expect(isQueueRunning()).toBe(false);
  resetEmbeddingsStore();
  const repaired = await loadStoreAsync();
  expect([...repaired.entries.keys()]).toEqual([next.path]);
  expect(repaired.entries.get(next.path)?.segmentVectors?.[0][17]).toBe(1);
  expect(renameEmbeddingPath(repaired, next.path, first.path)).toBe(true);
  await tick(2100);
  resetEmbeddingsStore();
  expect(await scan()).toEqual({ enqueued: 0, alreadyIndexed: 1 });
  expect(api.readFile).toHaveBeenCalledTimes(1);
});

it('uses fresh nested inventory, latest priorities and one delayed scan across repeated availability events', async () => {
  await scan();
  const active = note('Folder/Active.md');
  const recent = note('Folder/Recent.md');
  await scan([first, active, recent], active.path, [recent.path]);
  api.getFileTree.mockResolvedValue([
    next, { ...note('Folder'), isDirectory: true, children: [recent, active, note('ignore.txt')] },
  ]);
  connect();
  connect();
  await tick(1499);
  expect(api.fileMetadata).not.toHaveBeenCalled();
  await tick(2000);
  expect(api.readFile.mock.calls.map(([path]) => path)).toEqual([active.path, recent.path, next.path]);
  online = false;
  await updateAvailability();
  connect();
  await tick(3000);
  expect(api.getFileTree).toHaveBeenCalledTimes(1);
});

it('coalesces a reconnect during tree I/O and discards the returned tree after a newer inventory', async () => {
  await scan();
  const stale = delayed<FileEntry[]>();
  api.getFileTree.mockReturnValueOnce(stale.promise);
  connect();
  online = false;
  await updateAvailability();
  connect();
  expect(api.getFileTree).toHaveBeenCalledTimes(1);
  const newer = initializeVault([next], null, [], api);
  stale.resolve([first]);
  await tick(3000);
  expect(await newer).toEqual({ enqueued: 1, alreadyIndexed: 0 });
  expect(api.readFile).toHaveBeenCalledExactlyOnceWith(next.path);
});

it.each(['before reconnect', 'on refresh', 'during delay'])('honors an empty inventory %s', async when => {
  await scan();
  if (when === 'before reconnect') await initializeVault([], null, [], api);
  if (when === 'on refresh') api.getFileTree.mockResolvedValue([]);
  connect();
  await tick(100);
  if (when === 'during delay') await initializeVault([], null, [], api);
  await tick(3000);
  expect(api.getFileTree).toHaveBeenCalledTimes(when === 'before reconnect' ? 0 : 1);
  expect(api.fileMetadata).not.toHaveBeenCalled();
  expect(api.readFile).not.toHaveBeenCalled();
});

it.each(['queue reset', 'embedding reset', 'A to B to A'])('invalidates pending inventory I/O on %s', async change => {
  await scan();
  const stale = delayed<FileEntry[]>();
  api.getFileTree.mockReturnValueOnce(stale.promise);
  connect();
  expect(api.getFileTree).toHaveBeenCalledTimes(1);
  if (change === 'queue reset') resetQueueState();
  if (change === 'embedding reset') resetEmbeddingsStore();
  if (change === 'A to B to A') {
    for (const path of ['/B', '/A']) {
      window.dispatchEvent(new Event('openonyx:vault-changing'));
      (window as any).__oo_vault_path = path;
    }
    await scan([next]);
  }
  stale.resolve([first]);
  await tick(3000);
  expect(api.readFile.mock.calls).toEqual(change === 'A to B to A' ? [[next.path]] : []);
});

it('discovers an offline model cached after startup on focus, without polling or resuming twice', async () => {
  await scan();
  api.fileExists.mockClear().mockResolvedValue(true);
  await tick(60000);
  expect(api.fileExists).not.toHaveBeenCalled();
  window.dispatchEvent(new Event('focus'));
  await tick(4000);
  expect(online).toBe(false);
  expect(api.readFile).toHaveBeenCalledExactlyOnceWith(first.path);
  window.dispatchEvent(new Event('focus'));
  await tick(3000);
  expect(api.fileExists).toHaveBeenCalledTimes(1);
  expect(api.getFileTree).toHaveBeenCalledTimes(1);
});

it('accepts a ready worker even when the offline cache probe has not finished', async () => {
  await scan();
  const stale = delayed<boolean>();
  api.fileExists.mockReturnValueOnce(stale.promise);
  const probe = updateAvailability();
  embeddingWorkerClient.onState!('ready');
  stale.resolve(false);
  await probe;
  await tick(3000);
  expect(areEmbeddingsAvailable()).toBe(true);
  expect(api.readFile).toHaveBeenCalledExactlyOnceWith(first.path);
});

it('ignores stale positive and negative probes across fresh checks, reconnects and selection changes', async () => {
  await scan();
  const staleHit = delayed<boolean>();
  api.fileExists.mockReturnValueOnce(staleHit.promise);
  const firstProbe = updateAvailability();
  await updateAvailability();
  staleHit.resolve(true);
  await firstProbe;
  expect(areEmbeddingsAvailable()).toBe(false);
  expect(api.getFileTree).not.toHaveBeenCalled();

  const staleMiss = delayed<boolean>();
  api.fileExists.mockReturnValueOnce(staleMiss.promise);
  const secondProbe = updateAvailability();
  connect();
  staleMiss.resolve(false);
  await secondProbe;
  await tick(3000);
  expect(areEmbeddingsAvailable()).toBe(true);
  expect(api.readFile).toHaveBeenCalledExactlyOnceWith(first.path);

  online = false;
  api.fileExists.mockResolvedValue(true);
  await updateAvailability();
  (window as any).__oo_vault_path = '/B';
  expect(areEmbeddingsAvailable()).toBe(false);
});

it('probes the selected vault when the initial offline cache check preceded selection', async () => {
  api.fileExists.mockResolvedValue(true);
  await scan();
  await tick(3000);
  expect(online).toBe(false);
  expect(api.readFile).toHaveBeenCalledExactlyOnceWith(first.path);
  expect(api.getFileTree).toHaveBeenCalledTimes(1);
});

it('defers again if availability drops while the metadata probe is pending', async () => {
  await scan();
  const metadata = delayed<null>();
  api.fileMetadata.mockReturnValueOnce(metadata.promise);
  connect();
  await tick(1600);
  expect(api.fileMetadata).toHaveBeenCalledTimes(1);
  online = false;
  window.dispatchEvent(new Event('offline'));
  await tick(1);
  metadata.resolve(null);
  await tick(3000);
  expect(api.readFile).not.toHaveBeenCalled();
  expect(getQueueLength()).toBe(0);
  api.getFileTree.mockResolvedValue([next]);
  connect();
  await tick(3000);
  expect(api.readFile).toHaveBeenCalledExactlyOnceWith(next.path);
});

it('does not publish partial jobs when an empty inventory replaces an in-flight metadata comparison', async () => {
  connect();
  const store = await loadStoreAsync();
  expect(await embedNote(store, next.path, 'previous content', 1, 16, 0)).toBe(true);
  const delayedRead = delayed<string>();
  api.readFile.mockReturnValueOnce(delayedRead.promise);
  const running = initializeVault([first, next], null, [], api);
  await tick(1600);
  expect(api.readFile).toHaveBeenCalledExactlyOnceWith(next.path);
  await initializeVault([], null, [], api);
  delayedRead.resolve('changed content');
  expect(await running).toEqual({ enqueued: 0, alreadyIndexed: 0 });
  expect(getQueueLength()).toBe(0);
  expect(api.readFile).toHaveBeenCalledTimes(1);
});

it('retains a failed reconciliation for the next focus and clears it after success', async () => {
  await scan();
  const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
  api.fileMetadata.mockRejectedValueOnce(new Error('unavailable metadata'));
  connect();
  await tick(3000);
  expect(warn).toHaveBeenCalledWith(expect.stringContaining('Deferred vault indexing failed'), expect.any(Error));
  expect(api.readFile).not.toHaveBeenCalled();
  api.getFileTree.mockResolvedValue([next]);
  window.dispatchEvent(new Event('focus'));
  await tick(3000);
  window.dispatchEvent(new Event('focus'));
  await tick(3000);
  expect(api.getFileTree).toHaveBeenCalledTimes(2);
  expect(api.readFile).toHaveBeenCalledExactlyOnceWith(next.path);
});

it.each(['replacement', 'empty', 'vault reset'])('isolates a rejected predecessor from a newer %s', async change => {
  connect();
  const probe = delayed<null>();
  api.fileMetadata.mockReturnValueOnce(probe.promise);
  const error = new Error('prior inventory probe failed');
  const old = initializeVault([first], null, [], api).catch(reason => reason);
  await tick(1500);
  expect(api.fileMetadata).toHaveBeenCalledTimes(1);

  const replacement = initializeVault([next], null, [], api).catch(reason => reason);
  if (change === 'empty') await initializeVault([], null, [], api);
  if (change === 'vault reset') window.dispatchEvent(new Event('openonyx:vault-changing'));
  probe.reject(error);
  await tick(1499);
  expect(api.readFile).not.toHaveBeenCalled();
  await tick(3000);
  const cancelled = { enqueued: 0, alreadyIndexed: 0 };
  // A vault switch cancels the old probe. Otherwise the original caller sees its error.
  if (change === 'vault reset') expect(await old).toEqual(cancelled);
  else expect(await old).toBe(error);
  expect(await replacement).toEqual(change === 'replacement' ? { enqueued: 1, alreadyIndexed: 0 } : cancelled);
  expect(api.readFile.mock.calls).toEqual(change === 'replacement' ? [[next.path]] : []);
  expect(getQueueLength()).toBe(0);
});

it.each(['processing preflight', 'typing delay'])('recovers after a second outage during %s', async phase => {
  const probe = delayed<null>();
  const delay = vi.spyOn(embeddingScheduler, 'backgroundDelayMs', 'get').mockReturnValue(0);
  api.getFileTree.mockResolvedValue([next]);
  expect(await scan([next])).toEqual({ enqueued: 0, alreadyIndexed: 0 });
  if (phase === 'processing preflight') {
    api.fileMetadata.mockResolvedValueOnce(null).mockReturnValueOnce(probe.promise);
  } else {
    delay.mockReturnValue(750);
  }
  connect();
  await tick(1600);
  expect(api.fileMetadata).toHaveBeenCalledTimes(2);
  expect(isQueueRunning()).toBe(phase === 'typing delay');
  expect(JSON.parse(disk.get('queue.json')!).jobs.map((job: { path: string }) => job.path)).toEqual([next.path]);
  expect(api.readFile).not.toHaveBeenCalled();

  online = false;
  window.dispatchEvent(new Event('offline'));
  await tick(1);
  expect(areEmbeddingsAvailable()).toBe(false);
  probe.resolve(null);
  delay.mockReturnValue(0);
  await tick(1500);
  expect(api.readFile).not.toHaveBeenCalled();
  connect();
  connect();
  await tick(5000);
  expect(api.readFile).toHaveBeenCalledExactlyOnceWith(next.path);
  expect(getQueueLength()).toBe(0);
  expect(isQueueRunning()).toBe(false);
  const hits = async () => (await searchByQuery(await loadStoreAsync(), 'short note')).map(hit => hit.path);
  expect(await hits()).toEqual([next.path]);
  await tick(0);
  resetQueueState();
  resetEmbeddingsStore();
  expect(await hits()).toEqual([next.path]);
  await tick(0);
  expect(await scan([next])).toEqual({ enqueued: 0, alreadyIndexed: 1 });
  expect(api.readFile).toHaveBeenCalledTimes(1);
});

it.each(['replacement', 'empty', 'embedding reset', 'A to B to A'])(
  'revokes published recovery jobs on %s during the typing delay',
  async change => {
    const delay = vi.spyOn(embeddingScheduler, 'backgroundDelayMs', 'get').mockReturnValue(750);
    await scan();
    connect();
    await tick(1600);
    expect(getQueueLength()).toBe(1);
    expect(isQueueRunning()).toBe(true);
    if (change === 'replacement') void initializeVault([next], null, [], api);
    if (change === 'empty') await initializeVault([], null, [], api);
    if (change === 'embedding reset') resetEmbeddingsStore();
    if (change === 'A to B to A') {
      for (const path of ['/B', '/A']) {
        window.dispatchEvent(new Event('openonyx:vault-changing'));
        (window as any).__oo_vault_path = path;
      }
    }
    delay.mockReturnValue(0);
    await tick(4000);
    expect(api.readFile.mock.calls).toEqual(change === 'replacement' ? [[next.path]] : []);
    expect(getQueueLength()).toBe(0);
    expect(isQueueRunning()).toBe(false);
  },
);

it.each(['replacement', 'empty', 'restored job'])(
  'revalidates parked jobs against the current inventory on reconnect with %s',
  async change => {
    const delay = vi.spyOn(embeddingScheduler, 'backgroundDelayMs', 'get').mockReturnValue(750);
    if (change === 'restored job') {
      disk.set('queue.json', JSON.stringify({
        jobs: [{ id: 'embed-First.md', type: 'embed', path: first.path, priority: 2,
          enqueuedAt: Date.now(), modifiedAt: first.modifiedAt, size: first.size }],
        lastUpdated: Date.now(), processedCount: 0, totalCount: 1,
      }));
    }
    await scan();
    connect();
    await tick(1600);
    expect(getQueueLength()).toBe(1);
    online = false;
    window.dispatchEvent(new Event('offline'));
    delay.mockReturnValue(0);
    await tick(1000);
    expect(api.readFile).not.toHaveBeenCalled();
    api.getFileTree.mockResolvedValue(change === 'empty' ? [] : [next]);
    connect();
    await tick(4000);
    expect(api.getFileTree).toHaveBeenCalledTimes(2);
    expect(api.readFile.mock.calls).toEqual(change === 'empty' ? [] : [[next.path]]);
    expect(getQueueLength()).toBe(0);
    expect(JSON.parse(disk.get('queue.json')!).jobs).toEqual([]);
  },
);

it('reports a rejected processor probe and revalidates its unconsumed job on focus', async () => {
  await scan();
  const error = new Error('processor probe failed');
  const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
  api.fileMetadata.mockResolvedValueOnce(null).mockRejectedValueOnce(error);
  connect();
  await tick(3000);
  expect(warn).toHaveBeenCalledWith(expect.stringContaining('Failed to start vault indexing'), error);
  expect(api.readFile).not.toHaveBeenCalled();
  window.dispatchEvent(new Event('focus'));
  await tick(3000);
  expect(api.readFile).toHaveBeenCalledExactlyOnceWith(first.path);
  expect(getQueueLength()).toBe(0);
});

const liveSource = 'Freshly saved content for the active note';
const liveMetadata = { modifiedAt: 81, size: liveSource.length };

function enqueueSave() {
  // Match the desktop save path: supply current content, defer the stat to processing.
  enqueueJob({
    id: 'embed-' + first.path, type: 'embed', path: first.path,
    content: liveSource, priority: 0, enqueuedAt: Date.now(),
  });
  return startProcessing(api);
}

async function expectOnlySavedRevision(parked = false) {
  expect(getQueueLength()).toBe(0);
  expect(isQueueRunning()).toBe(false);
  if (parked) expect(api.readFile).toHaveBeenCalledExactlyOnceWith(first.path);
  else expect(api.readFile).not.toHaveBeenCalled();
  const key = 'embeddings/' + embeddingFileName(first.path);
  expect(api.dataWrite.mock.calls.filter(([path]) => path === key)).toHaveLength(1);
  resetQueueState();
  resetEmbeddingsStore();
  const stored = await loadStoreAsync();
  expect([...stored.entries.keys()]).toEqual([first.path]);
  expect(stored.entries.get(first.path)).toMatchObject({ ...liveMetadata, hash: simpleHash(liveSource) });
  expect((await searchByQuery(stored, 'saved content')).map(hit => hit.path)).toEqual([first.path]);
  await tick(0);
}

it.each(['queued', 'active', 'active without a persisted job'])(
  'preserves a %s live save during deferred queue restoration and missing-note reconciliation',
  async state => {
    await scan();
    const queue = delayed<string | null>();
    const metadata = delayed<typeof liveMetadata>();
    const delay = vi.spyOn(embeddingScheduler, 'backgroundDelayMs', 'get').mockReturnValue(state === 'queued' ? 750 : 0);
    const read = vi.spyOn(api, 'dataRead').mockReturnValueOnce(queue.promise);
    api.fileMetadata.mockImplementation(async path => path === first.path ? metadata.promise : null);
    connect();
    await tick(1500);
    expect(read).toHaveBeenCalledWith('queue.json');

    const saving = enqueueSave();
    await tick(10);
    expect(isQueueRunning()).toBe(true);
    expect(getQueueLength()).toBe(state === 'queued' ? 1 : 0);
    expect(api.fileMetadata.mock.calls.filter(([path]) => path === first.path)).toHaveLength(state === 'queued' ? 0 : 1);

    queue.resolve(state === 'active without a persisted job' ? null : JSON.stringify({
      jobs: [{ type: 'embed', path: first.path, id: 'embed-' + first.path, priority: 2,
        modifiedAt: first.modifiedAt, size: first.size, enqueuedAt: Date.now() - 100 }],
      lastUpdated: Date.now(), processedCount: 0, totalCount: 1,
    }));
    await tick(100);
    delay.mockReturnValue(0);
    metadata.resolve(liveMetadata);
    await tick(4000);
    await saving;
    expect(api.getFileTree).toHaveBeenCalledTimes(1);
    await expectOnlySavedRevision();
  },
);

it.each(['present', 'removed'])(
  'revalidates the last recovery slot replaced by a live save after another outage (%s)',
  async membership => {
    const delay = vi.spyOn(embeddingScheduler, 'backgroundDelayMs', 'get').mockReturnValue(750);
    api.fileMetadata.mockImplementation(async path => path === first.path ? liveMetadata : null);
    await scan();
    connect();
    await tick(1600);
    expect(getQueueLength()).toBe(1);
    expect(isQueueRunning()).toBe(true);
    await enqueueSave();
    expect(getQueueLength()).toBe(1);

    online = false;
    window.dispatchEvent(new Event('offline'));
    delay.mockReturnValue(0);
    await tick(1000);
    expect(isQueueRunning()).toBe(false);
    expect(api.readFile).not.toHaveBeenCalled();
    expect((await loadStoreAsync()).entries.size).toBe(0);

    // Even an unchanged parked snapshot needs one read to prove freshness.
    api.readFile.mockResolvedValue(liveSource);
    api.getFileTree.mockResolvedValue(membership === 'present' ? [{ ...first, ...liveMetadata }] : []);
    connect();
    connect();
    await tick(5000);
    expect(api.getFileTree).toHaveBeenCalledTimes(2);
    expect(JSON.parse(disk.get('queue.json')!).jobs).toEqual([]);
    if (membership === 'present') {
      await expectOnlySavedRevision(true);
    } else {
      expect(getQueueLength()).toBe(0);
      expect(api.readFile).not.toHaveBeenCalled();
      expect(api.fileMetadata.mock.calls.filter(([path]) => path === first.path)).toEqual([]);
      expect((await loadStoreAsync()).entries.size).toBe(0);
    }
  },
);

it.each([
  ['newer', 'same'], ['equal', 'same'], ['backdated', 'same'],
  ['equal', 'changed'], ['backdated', 'changed'],
])('replaces a parked live save with the latest offline edit before indexing and cold retrieval (%s timestamp, %s length)', async (timestamp, length) => {
  const delay = vi.spyOn(embeddingScheduler, 'backgroundDelayMs', 'get').mockReturnValue(750);
  const latest = liveSource.replace('Freshly', 'Offline') + (length === 'changed' ? ' Δ' : '');
  const bytes = new TextEncoder().encode(latest);
  if (length === 'changed') expect(bytes.length).toBeGreaterThan(liveMetadata.size);
  else expect(bytes.length).toBe(liveMetadata.size);
  // Distinguish the two revisions even when the text has the same byte length.
  vi.spyOn(embeddingWorkerClient, 'infer').mockImplementation(async texts => {
    const values = new Float32Array(texts.length * 384);
    texts.forEach((text, i) => { values[i * 384 + (text.includes('Offline') ? 23 : 17)] = 1; });
    return values;
  });
  let saved = liveSource;
  let stat = { ...liveMetadata, modifiedAt: Date.now() };
  api.readFile.mockImplementation(async () => saved);
  api.fileMetadata.mockImplementation(async path => path === first.path ? stat : null);
  await scan();
  connect();
  await tick(1600);
  const savedAt = Date.now();
  stat = { modifiedAt: savedAt, size: liveMetadata.size };
  await enqueueSave();
  expect(getQueueLength()).toBe(1);
  online = false;
  window.dispatchEvent(new Event('offline'));
  delay.mockReturnValue(0);
  await tick(1000);
  expect(areEmbeddingsAvailable()).toBe(false);
  expect(isQueueRunning()).toBe(false);
  expect(api.readFile).not.toHaveBeenCalled();

  // App skips submission while offline. The next inventory sees the newer file.
  saved = latest;
  const modifiedAt = timestamp === 'newer' ? Date.now() : timestamp === 'equal' ? savedAt : savedAt - 60_000;
  stat = { modifiedAt, size: bytes.length };
  api.getFileTree.mockResolvedValue([{ ...first, ...stat }]);
  connect();
  connect();
  await tick(5000);
  expect(getQueueLength()).toBe(0);
  expect(isQueueRunning()).toBe(false);
  expect(api.getFileTree).toHaveBeenCalledTimes(2);
  const key = 'embeddings/' + embeddingFileName(first.path);
  expect(api.dataWrite.mock.calls.filter(([path]) => path === key)).toHaveLength(1);
  resetQueueState();
  resetEmbeddingsStore();
  const cold = await loadStoreAsync();
  expect(new TextEncoder().encode(saved)).toEqual(bytes);
  expect(cold.entries.get(first.path)).toMatchObject({ ...stat, hash: simpleHash(latest) });
  expect(cold.entries.get(first.path)?.hash).not.toBe(simpleHash(liveSource));
  expect((await searchByQuery(cold, latest)).map(hit => hit.path)).toEqual([first.path]);
  await tick(0);
  expect(await searchByQuery(cold, liveSource)).toEqual([]);
  await tick(0);
  expect(await scan([{ ...first, ...stat }])).toEqual({ enqueued: 0, alreadyIndexed: 1 });
  expect(api.readFile).toHaveBeenCalledExactlyOnceWith(first.path);
});

it.each(['replacement save', 'vault reset'])(
  'discards a late parked source read after a %s',
  async change => {
    const delay = vi.spyOn(embeddingScheduler, 'backgroundDelayMs', 'get').mockReturnValue(750);
    const pending = delayed<string>();
    api.readFile.mockReturnValueOnce(pending.promise);
    api.fileMetadata.mockImplementation(async path => path === first.path ? liveMetadata : null);
    await scan();
    connect();
    await tick(1600);
    await enqueueSave();
    online = false;
    window.dispatchEvent(new Event('offline'));
    delay.mockReturnValue(0);
    await tick(1000);
    expect(api.readFile).not.toHaveBeenCalled();
    api.getFileTree.mockResolvedValue([{ ...first, ...liveMetadata }]);
    connect();
    await tick(2000);
    expect(api.readFile).toHaveBeenCalledExactlyOnceWith(first.path);
    if (change === 'replacement save') {
      // Even a save matching the old in-memory text must supersede the pending read.
      await enqueueSave();
    } else {
      window.dispatchEvent(new Event('openonyx:vault-changing'));
      resetEmbeddingsStore();
      vi.stubGlobal('__oo_vault_path', '/B');
    }
    pending.resolve(liveSource.replace('Freshly', 'Offline'));
    await tick(4000);
    expect(api.readFile).toHaveBeenCalledExactlyOnceWith(first.path);
    if (change === 'replacement save') {
      await expectOnlySavedRevision(true);
    } else {
      expect(getQueueLength()).toBe(0);
      expect(isQueueRunning()).toBe(false);
      expect(api.dataWrite.mock.calls.filter(([path]) => path === 'embeddings/' + embeddingFileName(first.path))).toEqual([]);
      expect((await loadStoreAsync()).entries.size).toBe(0);
    }
  },
);

it('rechecks a parked snapshot even when connectivity returns before the typing delay expires', async () => {
  const delay = vi.spyOn(embeddingScheduler, 'backgroundDelayMs', 'get').mockReturnValue(750);
  api.fileMetadata.mockImplementation(async path => path === first.path ? liveMetadata : null);
  await scan();
  connect();
  await tick(1600);
  await enqueueSave();
  online = false;
  window.dispatchEvent(new Event('offline'));
  const edited = liveSource.replace('Freshly', 'Offline');
  api.readFile.mockResolvedValue(edited);
  connect();
  delay.mockReturnValue(0);
  await tick(4000);
  expect(api.readFile).toHaveBeenCalledExactlyOnceWith(first.path);
  expect(getQueueLength()).toBe(0);
  expect(isQueueRunning()).toBe(false);
  resetQueueState();
  resetEmbeddingsStore();
  const cold = await loadStoreAsync();
  expect(cold.entries.get(first.path)).toMatchObject({ ...liveMetadata, hash: simpleHash(edited) });
});

it.each(['present', 'removed', 'vault reset'])(
  'retains a save replacing the last active recovery read through a second outage (%s)',
  async state => {
    const old = 'A short note';
    const pending = delayed<string>();
    const bytes = new TextEncoder().encode(liveSource);
    const key = 'embeddings/' + embeddingFileName(first.path);
    const writes = () => api.dataWrite.mock.calls.filter(([path]) => path === key);
    vi.spyOn(embeddingWorkerClient, 'infer').mockImplementation(async texts => {
      const values = new Float32Array(texts.length * 384);
      texts.forEach((text, i) => { values[i * 384 + (text.includes('Freshly') ? 23 : 17)] = 1; });
      return values;
    });
    api.readFile.mockReturnValueOnce(pending.promise).mockResolvedValue(liveSource);
    api.fileMetadata.mockImplementation(async path => path === first.path ? liveMetadata : null);
    await scan();
    connect();
    await tick(2000);
    expect(api.readFile).toHaveBeenCalledExactlyOnceWith(first.path);
    expect(isQueueRunning()).toBe(true);
    expect(getQueueLength()).toBe(0);
    await enqueueSave();
    expect(getQueueLength()).toBe(1);
    online = false;
    window.dispatchEvent(new Event('offline'));
    await tick(0);
    expect(areEmbeddingsAvailable()).toBe(false);
    pending.resolve(old);
    await tick(1500);
    const parked = getQueueLength();
    expect(isQueueRunning()).toBe(false);
    expect(api.readFile).toHaveBeenCalledExactlyOnceWith(first.path);
    expect(writes()).toHaveLength(0);
    expect((await loadStoreAsync()).entries.size).toBe(0);

    if (state === 'vault reset') {
      window.dispatchEvent(new Event('openonyx:vault-changing'));
      resetEmbeddingsStore();
      vi.stubGlobal('__oo_vault_path', '/B');
    }
    api.getFileTree.mockResolvedValue(state === 'removed' ? [] : [{ ...first, ...liveMetadata }]);
    connect();
    connect();
    await tick(5000);
    const store = await loadStoreAsync();
    const hits = (await searchByQuery(store, liveSource)).map(hit => hit.path);
    await tick(0);
    expect(hits).toEqual(state === 'present' ? [first.path] : []);
    expect(parked).toBe(1);
    expect(getQueueLength()).toBe(0);
    expect(isQueueRunning()).toBe(false);
    expect(api.getFileTree).toHaveBeenCalledTimes(state === 'vault reset' ? 1 : 2);
    if (state !== 'present') {
      expect(store.entries.size).toBe(0);
      expect(api.readFile).toHaveBeenCalledExactlyOnceWith(first.path);
      expect(writes()).toHaveLength(0);
      return;
    }
    expect(api.readFile.mock.calls).toEqual([[first.path], [first.path]]);
    expect(writes()).toHaveLength(1);
    expect(JSON.parse(disk.get('queue.json')!).jobs).toEqual([]);
    expect(await searchByQuery(store, old)).toEqual([]);
    await tick(0);
    resetQueueState();
    resetEmbeddingsStore();
    const cold = await loadStoreAsync();
    expect(new TextEncoder().encode(await api.readFile.mock.results[1].value)).toEqual(bytes);
    expect([...cold.entries.keys()]).toEqual([first.path]);
    expect(cold.entries.get(first.path)).toMatchObject({ ...liveMetadata, hash: simpleHash(liveSource) });
    expect((await searchByQuery(cold, liveSource)).map(hit => hit.path)).toEqual([first.path]);
    await tick(0);
    expect(await searchByQuery(cold, old)).toEqual([]);
    await tick(0);
  },
);
