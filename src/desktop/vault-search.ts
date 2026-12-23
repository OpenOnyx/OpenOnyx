import Fuse from 'fuse.js';
import type { VaultSearchDocument } from './vault-document-index';

export function buildSearch(documents: VaultSearchDocument[]) {
  const fuse = new Fuse(documents, {
    keys: [{ name: 'name', weight: 3 }, { name: 'tags', weight: 2 }, { name: 'content', weight: 1 }],
    includeMatches: true, includeScore: true, threshold: 0.4, minMatchCharLength: 2,
    ignoreLocation: true, findAllMatches: true,
  });
  return (query: string) => fuse.search(query, { limit: 50 }).map(result => ({
    path: result.item.path, name: result.item.name, score: result.score ?? 0,
    matches: (result.matches ?? []).map(m => ({
      key: m.key ?? '', indices: m.indices, value: (m.value ?? '').slice(0, 200),
    })),
  }));
}

export type SearchHit = ReturnType<ReturnType<typeof buildSearch>>[number];
export interface SearchRequest {
  queries: string[];
  batch?: { path: string; bytes: Uint8Array }[];
  cache: boolean;
}

export function createBatchSearch() {
  const cached: ReturnType<typeof buildSearch>[] = [];
  const decoder = new TextDecoder('utf-8', { fatal: true });
  return ({ queries, batch, cache }: SearchRequest): SearchHit[][] => {
    if (!batch) return queries.map(query => cached.reduce((hits, search) => mergeHits(hits, search(query)), [] as SearchHit[]));
    if (!cache) cached.length = 0;
    const search = buildSearch(batch.map(({ path, bytes }) => {
      const content = decoder.decode(bytes);
      const tags = new Set<string>();
      for (const m of content.matchAll(/(?:^|\s)#([a-zA-Z][a-zA-Z0-9_-]*)/g)) tags.add(m[1]);
      return { path, name: path.replace(/\.md$/i, ''), content, tags: [...tags] };
    }));
    if (cache) cached.push(search);
    return queries.map(search);
  };
}

// Fuse scores each document independently. Stable sorting preserves vault order on ties.
export function mergeHits(previous: SearchHit[], next: SearchHit[]) {
  return previous.concat(next).sort((a, b) => a.score - b.score).slice(0, 50);
}
