import { mergeHits, type SearchHit, type SearchRequest } from './vault-search';

export function createSearchSession(source: {
  paths: () => Promise<string[]>;
  readBinary: (path: string) => Promise<Uint8Array>;
}) {
  let worker: Worker | undefined;
  let idle: ReturnType<typeof setTimeout> | undefined;
  let cached = false;
  let generation = 0;
  let pending: ((error: Error) => void) | undefined;
  let queue = Promise.resolve();
  let group: { queries: string[]; result: Promise<SearchHit[][]> } | undefined;
  const dispose = () => {
    clearTimeout(idle);
    worker?.terminate();
    worker = undefined;
    cached = false;
    pending?.(new Error('Vault changed during search'));
    pending = undefined;
  };

  async function run(queries: string[], revision: number) {
    const check = () => {
      if (revision !== generation) throw new Error('Vault changed during search');
    };
    check();
    clearTimeout(idle);
    const active = worker ??= new Worker(new URL('./searchWorker.ts', import.meta.url), { type: 'module' });
    let failure: Error | undefined;
    active.onerror = event => {
      if (active !== worker) return;
      failure = new Error(event.message || 'Search worker failed');
      pending?.(failure);
    };
    function request(message: SearchRequest) {
      check();
      if (failure) throw failure;
      return new Promise<SearchHit[][]>((resolve, reject) => {
        pending = reject;
        active.onmessage = ({ data }) => {
          if (active !== worker || pending !== reject) return;
          pending = undefined;
          if (data.error) reject(new Error(data.error));
          else resolve(data.hits);
        };
        active.postMessage(message, message.batch?.map(note => note.bytes.buffer as ArrayBuffer) ?? []);
      });
    }
    try {
      if (cached) return await request({ queries, cache: true });
      const paths = await source.paths();
      check();
      let hits: SearchHit[][] = queries.map(() => []);
      let totalBytes = 0;
      let batchBytes = 0;
      let batch: NonNullable<SearchRequest['batch']> = [];
      for (let i = 0; i < paths.length; i += 4) {
        const notes = await Promise.all(paths.slice(i, i + 4).map(async path =>
          ({ path, bytes: await source.readBinary(path) })));
        check();
        for (const note of notes) {
          batch.push(note);
          totalBytes += note.bytes.byteLength;
          batchBytes += note.bytes.byteLength;
        }
        // Wait for the worker before reading more. Never queue an entire large vault.
        if (batchBytes >= 512 * 1024 || batch.length >= 128 || i + 4 >= paths.length) {
          const cache = totalBytes <= 4 * 1024 * 1024 && i < 4096;
          const results = await request({ queries, batch, cache });
          hits = hits.map((previous, index) => mergeHits(previous, results[index]));
          check();
          cached = cache;
          batch = [];
          batchBytes = 0;
        }
      }
      return hits;
    } catch (error) {
      if (worker === active) dispose();
      throw error;
    } finally {
      if (worker === active) {
        if (cached) idle = setTimeout(dispose, 10_000);
        else dispose();
      }
    }
  }

  return {
    search(query: string) {
      // The AI panel searches a question and its keywords together. Read
      // and index each batch once, even for vaults larger than the cache.
      if (!group) {
        const revision = generation;
        const queries: string[] = [];
        const result = queue.then(() => {
          if (group?.queries === queries) group = undefined;
          return run(queries, revision);
        });
        group = { queries, result };
        queue = result.then(() => {}, () => {});
      }
      const index = group.queries.push(query) - 1;
      return group.result.then(results => results[index]);
    },
    invalidate() {
      group = undefined;
      generation++;
      dispose();
      queue = Promise.resolve();
    },
  };
}
