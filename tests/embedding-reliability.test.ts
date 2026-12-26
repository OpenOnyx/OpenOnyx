// @vitest-environment jsdom
import { beforeEach, describe, expect, it, vi } from 'vitest';
const fake = vi.hoisted(() => ({ truncate: false, calls: 0, chunks: 0, batches: [] as string[][], delay: null as null | (() => Promise<void>), disk: new Map<string, any>() }));
vi.mock('../src/utils/disk-store', () => ({
  readData: async (path: string) => fake.disk.get(path) || null,
  listData: async (path: string) => [...new Set([...fake.disk.keys()].filter((key) => key.startsWith(`${path}/`)).map((key) => key.slice(path.length + 1).split('/')[0]))],
  deleteData: async (path: string) => { fake.disk.delete(path); },
  writeData: async (path: string, data: unknown) => { fake.disk.set(path, data); },
  createDebouncedWriter: () => Object.assign((path: string, data: unknown) => { fake.disk.set(path, data); }, { cancel: () => {}, flush: async () => {} }),
}));
vi.mock('../src/utils/embedding-worker-client', () => ({ embeddingWorkerClient: {
  ready: true, dispose: () => {}, invalidate: () => {},
  infer: async (texts: string[]) => {
    fake.calls++; fake.chunks += texts.length; fake.batches.push([...texts]);
    if (fake.delay) await fake.delay();
    const output = new Float32Array(texts.length * 384);
    for (let i = 0; i < texts.length; i++) output[i * 384 + (/dog|canine/.test(texts[i]) ? 1 : 0)] = 1;
    return fake.truncate ? output.subarray(1) : output;
  },
} }));
import { chunkTextForEmbedding, embedNote, embeddingFileName, EMBEDDING_SCHEMA_VERSION, getEmbeddingGeneration, invalidateEmbeddingPath, loadStoreAsync, resetEmbeddingsStore, searchByQuery, simpleHash, type EmbeddingStore } from '../src/utils/embeddings';

beforeEach(() => {
  fake.truncate = false; fake.disk.clear(); fake.calls = 0; fake.chunks = 0; fake.batches = []; fake.delay = null;
  resetEmbeddingsStore();
});

describe('embedding reliability and compatibility', () => {
  it('shares identical saves and retains the latest revision', async () => {
    const store: EmbeddingStore = { entries: new Map() };
    await Promise.all(Array.from({ length: 10 }, () => embedNote(store, 'note.md', 'cat feline content')));
    expect(fake.calls).toBe(1);
    let release!: () => void;
    const gate = new Promise<void>((resolve) => { release = resolve; });
    fake.delay = () => gate;
    const old = embedNote(store, 'note.md', 'cat older revision');
    await vi.waitFor(() => expect(fake.calls).toBe(2));
    const latest = embedNote(store, 'note.md', 'dog canine latest revision');
    release();
    expect(await old).toBe(false);
    expect(await latest).toBe(true);
    expect(store.entries.get('note.md')!.hash).toBe(simpleHash('dog canine latest revision'));
  });

  it('combines independent note chunks into one bounded worker request', async () => {
    const store: EmbeddingStore = { entries: new Map() };
    await Promise.all([
      embedNote(store, 'first.md', 'first independent note about woodland ecology'),
      embedNote(store, 'second.md', 'second independent note about distributed systems'),
    ]);
    expect(fake.calls).toBe(1);
    expect(fake.batches).toEqual([[expect.stringContaining('first independent'), expect.stringContaining('second independent')]]);
  });

  it('does not persist deleted notes or old-vault results', async () => {
    const store: EmbeddingStore = { entries: new Map() };
    let release!: () => void; const gate = new Promise<void>((resolve) => { release = resolve; }); fake.delay = () => gate;
    const old = embedNote(store, 'old.md', 'old vault content');
    await vi.waitFor(() => expect(fake.calls).toBe(1));
    const generation = getEmbeddingGeneration(); resetEmbeddingsStore();
    expect(getEmbeddingGeneration()).toBeGreaterThan(generation);
    release(); expect(await old).toBe(false); expect(store.entries.size).toBe(0);
    fake.delay = null;
    const deleted = embedNote(store, 'deleted.md', 'deleted content');
    invalidateEmbeddingPath('deleted.md');
    expect(await deleted).toBe(false);
  });

  it('reuses paragraph chunks across edits, insertions, formatting, and restarts', async () => {
    let store: EmbeddingStore = { entries: new Map() };
    const content = Array.from({ length: 120 }, (_, i) => `Paragraph ${i} discusses unique subject ${i} with examples and supporting reasoning.\n\n`).join('');
    await embedNote(store, 'long.md', content);
    const total = fake.chunks;
    expect(total).toBeGreaterThan(4);
    const edited = content.replace('unique subject 50', 'novel subject 50');
    await embedNote(store, 'long.md', edited);
    expect(fake.chunks - total).toBeLessThan(total / 2);
    const beforeInsert = fake.chunks;
    const inserted = edited.replace('Paragraph 60', 'An inserted paragraph adds detail.\n\nParagraph 60');
    await embedNote(store, 'long.md', inserted);
    expect(fake.chunks - beforeInsert).toBeLessThan(total / 2);
    const beforeFormatting = fake.chunks;
    await embedNote(store, 'long.md', `---\ntitle: Example\n---\n${inserted}`);
    expect(fake.chunks).toBe(beforeFormatting);
    resetEmbeddingsStore(); store = await loadStoreAsync();
    await embedNote(store, 'long.md', inserted.replace('subject 90', 'context 90'));
    expect(fake.chunks - beforeFormatting).toBeLessThan(total / 2);
  });

  it('keeps legacy schema-2 embeddings and recovers modern files without an index', async () => {
    const content = 'legacy compatible note';
    fake.disk.set('embeddings/legacy.json', { path: 'legacy.md', hash: simpleHash(content), vector: [1, 0], schemaVersion: EMBEDDING_SCHEMA_VERSION, updatedAt: 1 });
    const store = await loadStoreAsync();
    expect(await embedNote(store, 'legacy.md', content)).toBe(false);
    expect(fake.calls).toBe(0);
    await embedNote(store, 'a/b.md', 'cat content');
    await embedNote(store, 'a_b.md', 'dog content');
    expect(embeddingFileName('a/b.md')).not.toBe(embeddingFileName('a_b.md'));
    fake.disk.delete('embeddings/_index.json'); resetEmbeddingsStore();
    const loaded = await loadStoreAsync();
    expect(loaded.entries.has('a/b.md')).toBe(true);
    expect(loaded.entries.has('a_b.md')).toBe(true);
  });

  it('invalidates incompatible chunk identities without invalidating existing note vectors', async () => {
    const store: EmbeddingStore = { entries: new Map() };
    const content = 'content about a cat '.repeat(150);
    await embedNote(store, 'version.md', content);
    const cache = fake.disk.get(`embedding-chunks/${embeddingFileName('version.md')}`);
    cache.identity = 'incompatible-model'; resetEmbeddingsStore();
    const loaded = await loadStoreAsync(); const prior = fake.chunks;
    await embedNote(loaded, 'version.md', `---\ntitle: Changed\n---\n${content}`);
    expect(fake.chunks - prior).toBe(new Set(chunkTextForEmbedding(content)).size);
  });

  it('preserves dimensions, normalization, chunk aggregation and search ranking', async () => {
    const store: EmbeddingStore = { entries: new Map() };
    await embedNote(store, 'cat.md', 'cat feline subject');
    await embedNote(store, 'dog.md', 'dog canine subject');
    const vector = store.entries.get('cat.md')!.vector;
    expect(vector.length).toBe(384);
    expect(vector.reduce((sum, value) => sum + value * value, 0)).toBeCloseTo(1);
    expect((await searchByQuery(store, 'cat feline question'))[0].path).toBe('cat.md');
    expect((await searchByQuery(store, 'dog canine question'))[0].path).toBe('dog.md');
  });
});

vi.mock('../src/utils/ai-core', () => ({ getAnnotation: async () => {} }));
import { enqueueJob, getQueueLength, isQueueRunning, resetQueueState, setQueueStatusCallback, startProcessing } from '../src/utils/background-queue';

function syntheticChunks(n: number, letter = 'x') {
  return Array.from({ length: n }, (_, i) => String(i).padStart(6, '0') + letter.repeat(1074)).join('');
}

const api = { fileMetadata: async () => ({ modifiedAt: 1, size: 1 }) };
function queue(path: string, content: string) {
  enqueueJob({ id: path, path, content, type: 'embed', priority: 2, enqueuedAt: 1 });
}

it.each([255, 256, 257])('publishes all %i distinct chunks before reporting completion', async count => {
  resetQueueState();
  const source = syntheticChunks(count);
  const chunks = chunkTextForEmbedding(source);
  expect(new Set(chunks).size).toBe(count);
  const messages: string[] = [];
  setQueueStatusCallback(status => messages.push(status.message));
  queue('large.md', source);
  await startProcessing(api);
  setQueueStatusCallback(null);
  const entry = (await loadStoreAsync()).entries.get('large.md');
  expect({ queued: getQueueLength(), running: isQueueRunning(), status: messages.at(-1),
    indexed: Boolean(entry), inferred: fake.chunks }).toEqual({
    queued: 0, running: false, status: 'Analysis complete', indexed: true, inferred: count,
  });
  expect(entry?.hash).toBe(simpleHash(source));
  expect(entry?.vector[0]).toBeCloseTo(1);
  expect(entry?.segmentVectors).toHaveLength(8);
  expect(fake.batches.every(batch => batch.length <= 4)).toBe(true);
  expect(fake.batches.flat()).toEqual(chunks);
});

import { cancelNoteJobs, cancelProcessing } from '../src/utils/background-queue';

it('finishes concurrent documents above the shared cap without a notification', async () => {
  resetQueueState();
  const a = syntheticChunks(160);
  const b = syntheticChunks(160, 'z');
  for (const [name, text] of [['a', a], ['b', b], ['ordinary', 'dog content'], ['repeat', a],
    ['empty', ''], ['excluded', '<tag>']]) queue(name + '.md', text);
  await startProcessing({ ...api, readFile: async () => '' });
  const store = await loadStoreAsync();
  expect(fake.chunks).toBe(321);
  expect(store.entries.size).toBe(6);
  expect(store.entries.get('repeat.md')?.vector).toEqual(store.entries.get('a.md')?.vector);
  for (const name of ['empty.md', 'excluded.md']) {
    expect(store.entries.get(name)?.segmentVectors).toEqual([]);
    expect(store.entries.get(name)?.vector).toEqual(Array(384).fill(0));
  }
  expect(fake.batches.every(b => b.length <= 4)).toBe(true);
});

it.each(['delete','edit','cancel','switch'])('revokes an admitted continuation on %s', async action => {
  resetQueueState();
  const store = await loadStoreAsync();
  let release!: () => void, enter!: () => void;
  const started = new Promise<void>(ok => { enter = ok; });
  const held = new Promise<void>(ok => { release = ok; });
  fake.delay = async () => { enter(); await held; };
  queue('same.md', syntheticChunks(257));
  const work = startProcessing(api);
  await started;
  expect(store.entries.has('same.md')).toBe(false);
  expect(isQueueRunning()).toBe(true);
  if (action === 'edit') queue('same.md', 'dog replacement');
  if (action === 'delete') cancelNoteJobs('same.md');
  if (action === 'cancel') cancelProcessing();
  if (action === 'switch') {
    for (const root of ['B', 'A']) {
      window.dispatchEvent(new CustomEvent('openonyx:vault-changing'));
      queue('same.md', 'different ' + root);
    }
  }
  fake.delay = null;
  release();
  await work;
  if (action === 'edit') expect(store.entries.get('same.md')?.hash).toBe(simpleHash('dog replacement'));
  else expect(store.entries.has('same.md')).toBe(false);
  if (action === 'switch') {
    await startProcessing(api);
    expect((await loadStoreAsync()).entries.get('same.md')?.hash).toBe(simpleHash('different A'));
  }
  expect(fake.chunks).toBeLessThan(257);
});

it('reports failed source acquisition separately from successful completion', async () => {
  resetQueueState();
  const messages: string[] = [];
  setQueueStatusCallback(s => messages.push(s.message));
  queue('missing.md', '');
  await startProcessing({ ...api, readFile: async () => { throw Error('synthetic failure'); } });
  setQueueStatusCallback(null);
  expect(messages.at(-1)).toMatch(/1 failed/);
  expect((await loadStoreAsync()).entries.has('missing.md')).toBe(false);
});

it.each([1, 6])('uses a complete lexical fallback on failure in batch %i', async fail => {
  const store = await loadStoreAsync();
  fake.delay = async () => { if (fake.calls === fail) throw Error('synthetic worker error'); };
  const source = syntheticChunks(36);
  expect(await embedNote(store, 'fallback.md', source)).toBe(true);
  expect(store.entries.get('fallback.md')?.vectorType).toBe('lexical-v1');
  expect(store.entries.get('fallback.md')?.segmentVectors).toHaveLength(8);
});

it('keeps the other owner of a shared chunk after the first is cancelled', async () => {
  let release!: () => void, enter!: () => void;
  const started = new Promise<void>(ok => { enter = ok; });
  const held = new Promise<void>(ok => { release = ok; });
  fake.delay = async () => { enter(); await held; };
  const store = await loadStoreAsync();
  const first = embedNote(store, 'first.md', 'shared phrase');
  const other = embedNote(store, 'other.md', 'shared phrase');
  await started;
  invalidateEmbeddingPath('first.md');
  release();
  expect(await first).toBe(false);
  expect(await other).toBe(true);
  expect(store.entries.get('other.md')?.vector[0]).toBe(1);
});

it('keeps all eight segment boundaries and includes the final signal after eviction', async () => {
  const store = await loadStoreAsync();
  const text = syntheticChunks(2049).slice(0, -3) + 'dog';
  expect(await embedNote(store, 'beyond.md', text)).toBe(true);
  const entry = store.entries.get('beyond.md')!;
  expect(fake.chunks).toBe(2049);
  expect(entry.vector[1] / entry.vector[0]).toBeCloseTo(1 / 2048, 10);
  expect(entry.segmentVectors?.[7][1]).toBeCloseTo(1 / Math.sqrt(256 ** 2 + 1), 10);
  expect(entry.segmentVectors?.slice(0, 7).every(v => v[1] === 0)).toBe(true);
}, 20000);

it('does not publish a truncated worker batch as a semantic entry', async () => {
  fake.truncate = true;
  const store = await loadStoreAsync();
  await embedNote(store, 'short.md', syntheticChunks(17));
  expect(store.entries.get('short.md')).toMatchObject({ vectorType: 'lexical-v1' });
  expect(store.entries.get('short.md')?.segmentVectors).toHaveLength(8);
});
