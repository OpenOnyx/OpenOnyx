import { afterEach, it, vi, expect } from 'vitest';
import { createSearchSession } from '../src/desktop/search-session';
import { buildSearch, createBatchSearch, type SearchRequest } from '../src/desktop/vault-search';

afterEach(() => { vi.unstubAllGlobals(); vi.useRealTimers(); });

it('matches whole-vault ranking with transferable batches, reuses the index, and releases idle memory', async () => {
  vi.useFakeTimers();
  const terminate = vi.fn();
  const batches: number[] = [];
  vi.stubGlobal('Worker', class {
    terminate = terminate;
    search = createBatchSearch();
    onmessage!: (event: unknown) => void;
    postMessage(request: SearchRequest, transfer: ArrayBuffer[]) {
      const copy = structuredClone(request, { transfer });
      batches.push(transfer.length);
      this.onmessage({ data: { hits: this.search(copy) } });
    }
  });
  const documents = Array.from({ length: 280 }, (_, i) => ({
    name: String(i), path: i + '.md', content: i > 240 ? 'example' : 'example of a longer note #tag', tags: i > 240 ? [] : ['tag'],
  }));
  const readBinary = vi.fn(async (path: string) => new TextEncoder().encode(documents[parseInt(path)].content));
  const session = createSearchSession({ paths: async () => documents.map(doc => doc.path), readBinary });
  const search = buildSearch(documents);
  expect(await session.search('example')).toEqual(search('example'));
  expect(await session.search('tag')).toEqual(search('tag'));
  expect(batches).toEqual([128, 128, 24, 0]);
  expect(readBinary).toHaveBeenCalledTimes(280);
  vi.advanceTimersByTime(10001);
  expect(terminate).toHaveBeenCalledTimes(1);
});

it('rejects pending queries and releases the worker on vault changes', async () => {
  const terminate = vi.fn();
  let started!: () => void;
  const ready = new Promise<void>(resolve => { started = resolve; });
  vi.stubGlobal('Worker', class { terminate = terminate; postMessage = started; });
  const session = createSearchSession({ paths: async () => ['a.md'], readBinary: async () => new Uint8Array() });
  const result = session.search('test');
  await ready;
  session.invalidate();
  await expect(result).rejects.toThrow('Vault changed');
  expect(terminate).toHaveBeenCalledTimes(1);
});

it('shares one scan for simultaneous queries even when a vault exceeds the cache budget', async () => {
  const terminate = vi.fn();
  vi.stubGlobal('Worker', class {
    terminate = terminate;
    onmessage!: (event: unknown) => void;
    postMessage(request: SearchRequest) {
      this.onmessage({ data: { hits: request.queries.map(path => [{ path, score: 0 }]) } });
    }
  });
  const readBinary = vi.fn(async () => new Uint8Array(1024 * 1024 + 1));
  const session = createSearchSession({ paths: async () => ['a', 'b', 'c', 'd'], readBinary });
  const results = await Promise.all([session.search('one'), session.search('two')]);
  expect(results.map(hits => hits[0].path)).toEqual(['one', 'two']);
  expect(readBinary).toHaveBeenCalledTimes(4);
  expect(terminate).toHaveBeenCalledTimes(1);
});

it('ignores queued callbacks from a terminated selection worker', async () => {
  const workers: Array<{ onmessage: (event: unknown) => void; onerror: (event: unknown) => void }> = [];
  let begin!: () => void;
  vi.stubGlobal('Worker', class {
    terminate = vi.fn();
    onmessage!: (event: unknown) => void;
    onerror!: (event: unknown) => void;
    postMessage() { workers.push(this); begin(); }
  });
  const session = createSearchSession({
    paths: async () => ['same.md'], readBinary: async () => new Uint8Array(1),
  });
  const ready = () => new Promise<void>(resolve => { begin = resolve; });
  const a = ready();
  const old = session.search('first');
  await a;
  session.invalidate();
  await expect(old).rejects.toThrow('Vault changed');
  const b = ready();
  const current = session.search('second');
  await b;
  workers[0].onerror({ message: 'late error' });
  workers[0].onmessage({ data: { hits: [[]] } });
  workers[1].onmessage({ data: { hits: [[{ path: 'B.md' }]] } });
  expect(await current).toEqual([{ path: 'B.md' }]);
  session.invalidate();
});
