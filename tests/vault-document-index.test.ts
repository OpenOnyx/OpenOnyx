import { afterEach, expect, it, vi } from 'vitest';
import { createVaultDocumentIndex } from '../src/desktop/vault-document-index';

afterEach(() => { vi.useRealTimers(); });

function fixture(options: Parameters<typeof createVaultDocumentIndex>[1] = {}) {
  const read = vi.fn(async (path: string) => path === 'A.md'
    ? '# A\n[[B]] [[B]] #tag\n' + 'body '.repeat(200)
    : '# B\nSearchable tail #other');
  const index = createVaultDocumentIndex({ paths: async () => ['A.md', 'folder/B.md'], read }, options);
  return { index, read };
}

it('retains links and tags without retaining full note bodies for metadata consumers', async () => {
  const { index, read } = fixture();
  const metadata = await index.metadata();
  expect(metadata).toEqual([
    { path: 'A.md', name: 'A', links: ['B'], tags: ['tag'] },
    { path: 'folder/B.md', name: 'folder/B', links: [], tags: ['other'] },
  ]);
  expect(await index.metadata()).toBe(metadata);
  expect(read).toHaveBeenCalledTimes(2);
  expect(JSON.stringify(metadata)).not.toContain('body');
  index.invalidate();
});

it('shares a search scan, preserves complete text, and releases it after search inactivity', async () => {
  vi.useFakeTimers();
  const { index, read } = fixture({ searchIdleMs: 100 });
  const first = index.searchDocuments();
  expect(index.searchDocuments()).toBe(first);
  const documents = await first;
  expect(documents[0].content).toContain('body '.repeat(200));
  expect(documents[1].content).toContain('Searchable tail');
  await index.metadata();
  expect(read).toHaveBeenCalledTimes(2);
  await vi.advanceTimersByTimeAsync(90);
  expect(await index.searchDocuments()).toBe(documents);
  await vi.advanceTimersByTimeAsync(90);
  expect(read).toHaveBeenCalledTimes(2);
  await vi.advanceTimersByTimeAsync(11);
  expect(await index.searchDocuments()).not.toBe(documents);
  expect(read).toHaveBeenCalledTimes(4);
  // Releasing search bodies does not discard the compact metadata index.
  await index.metadata();
  expect(read).toHaveBeenCalledTimes(4);
  index.invalidate();
});

it('does not keep an oversized corpus after a search finishes', async () => {
  const { index, read } = fixture({ searchCacheBytes: 16 });
  await index.searchDocuments();
  await index.searchDocuments();
  expect(read).toHaveBeenCalledTimes(4);
  expect((await index.metadata())[0].links).toEqual(['B']);
  expect(read).toHaveBeenCalledTimes(4);
  index.invalidate();
});

it('rejects stale work after a vault switch without replacing the new vault index', async () => {
  let finish!: (value: string) => void;
  const read = vi.fn(async () => '# New [[target]]');
  read.mockImplementationOnce(() => new Promise<string>(resolve => { finish = resolve; }));
  const index = createVaultDocumentIndex({ paths: async () => ['note.md'], read });
  const old = index.metadata();
  const rejected = expect(old).rejects.toThrow('Vault changed');
  await Promise.resolve();
  index.invalidate();
  const current = await index.metadata();
  finish('# Old [[stale]]');
  await rejected;
  expect(await index.metadata()).toBe(current);
  expect(current[0].links).toEqual(['target']);
  index.invalidate();
});

it('retries failed reads instead of retaining a rejected promise', async () => {
  const { index, read } = fixture();
  read.mockRejectedValueOnce(new Error('read failed'));
  await expect(index.metadata()).rejects.toThrow('read failed');
  expect(await index.metadata()).toHaveLength(2);
  index.invalidate();
});
