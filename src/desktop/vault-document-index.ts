export interface VaultDocumentMetadata {
  path: string;
  name: string;
  links: string[];
  tags: string[];
}

export interface VaultSearchDocument {
  path: string;
  name: string;
  content: string;
  tags: string[];
}

const READ_CONCURRENCY = 4;
const SEARCH_CACHE_BYTES = 8 * 1024 * 1024;
const SEARCH_CACHE_IDLE_MS = 10_000;

/** Backlinks/graphs retain metadata only. Full text belongs to active search. */
export function createVaultDocumentIndex(source: {
  paths: () => Promise<string[]>;
  read: (path: string) => Promise<string>;
  readMetadataBatch?: (paths: string[]) => Promise<VaultDocumentMetadata[]>;
}, options: { searchCacheBytes?: number; searchIdleMs?: number } = {}) {
  let revision = 0;
  let metadata: Promise<VaultDocumentMetadata[]> | null = null;
  let ready: VaultDocumentMetadata[] | undefined;
  const changed = new Set<string>();
  let search: Promise<VaultSearchDocument[]> | null = null;
  let searchTimer: ReturnType<typeof setTimeout> | undefined;

  const clearSearch = () => {
    if (searchTimer !== undefined) clearTimeout(searchTimer);
    searchTimer = undefined;
    search = null;
  };
  const invalidate = (path?: string) => {
    revision++;
    metadata = null;
    clearSearch();
    if (path && ready && source.readMetadataBatch) changed.add(path);
    else {
      ready = undefined;
      changed.clear();
    }
  };
  const check = (generation: number) => {
    if (generation !== revision) throw new Error('Vault changed during indexing');
  };
  const read = async <T>(generation: number, project: (path: string, content: string) => T): Promise<T[]> => {
    const paths = await source.paths();
    check(generation);
    const result: T[] = new Array(paths.length);
    let next = 0;
    let failed = false;
    await Promise.all(Array.from({ length: Math.min(READ_CONCURRENCY, paths.length) }, async () => {
      try {
        while (!failed && next < paths.length) {
          check(generation);
          const index = next++;
          const path = paths[index];
          const content = await source.read(path);
          check(generation);
          if (failed) return;
          result[index] = project(path, content);
        }
      } catch (error) {
        failed = true;
        throw error;
      }
    }));
    check(generation);
    return result;
  };
  const projectMetadata = (path: string, content: string): VaultDocumentMetadata => {
    const links = new Set<string>();
    const tags = new Set<string>();
    for (const match of content.matchAll(/\[\[([^\]]+)\]\]/g)) links.add(match[1].trim());
    for (const match of content.matchAll(/(?:^|\s)#([a-zA-Z][a-zA-Z0-9_-]*)/g)) tags.add(match[1]);
    // Reparse this small object so substring-backed matches cannot retain an
    // entire large note through one short link or tag.
    return JSON.parse(JSON.stringify({
      path, name: path.replace(/\.md$/i, ''),
      links: [...links], tags: [...tags],
    }));
  };
  const scanMetadata = async (generation: number, membership: () => Promise<string[]>) => {
    if (!source.readMetadataBatch) return read(generation, projectMetadata);
    // A completed index can be patched after ordinary note saves. A new
    // path or structural change needs a fresh tree to preserve vault order.
    const previous = ready;
    const partial = previous && changed.size > 0 &&
      previous.reduce((count, note) => count + Number(changed.has(note.path)), 0) === changed.size;
    const paths = partial ? [...changed] : await membership();
    check(generation);
    const summaries: VaultDocumentMetadata[] = [];
    for (let i = 0; i < paths.length; i += 128) {
      const batch = await source.readMetadataBatch(paths.slice(i, i + 128));
      check(generation);
      summaries.push(...batch);
    }
    if (partial && previous) {
      const replacements = new Map(summaries.map(note => [note.path, note]));
      ready = previous.map(note => replacements.get(note.path) ?? note);
    } else ready = summaries;
    changed.clear();
    return ready;
  };
  const getMetadata = (membership = source.paths) => {
    if (!metadata) {
      const generation = revision;
      metadata = scanMetadata(generation, membership).catch(error => {
        if (generation === revision) metadata = null;
        throw error;
      });
    }
    return metadata;
  };
  const getSearchDocuments = () => {
    if (searchTimer !== undefined) clearTimeout(searchTimer);
    if (!search) {
      const generation = revision;
      let bytes = 0;
      const summaries = new Map<string, VaultDocumentMetadata>();
      const pending = read(generation, (path, content): VaultSearchDocument => {
        bytes += content.length * 2;
        const summary = projectMetadata(path, content);
        summaries.set(path, summary);
        return { path, name: summary.name, content, tags: summary.tags };
      });
      search = pending;
      void pending.then(documents => {
        if (search !== pending) return;
        // Reuse the scan's metadata without retaining its content objects.
        if (!metadata) metadata = Promise.resolve(documents.map(note => summaries.get(note.path)!));
        if (bytes > (options.searchCacheBytes ?? SEARCH_CACHE_BYTES)) clearSearch();
        else searchTimer = setTimeout(clearSearch, options.searchIdleMs ?? SEARCH_CACHE_IDLE_MS);
      }, () => { if (search === pending) clearSearch(); });
    } else {
      const pending = search;
      // Extend the lifetime only for actual search activity, never backlinks.
      void pending.then(() => {
        if (search !== pending) return;
        if (searchTimer !== undefined) clearTimeout(searchTimer);
        searchTimer = setTimeout(clearSearch, options.searchIdleMs ?? SEARCH_CACHE_IDLE_MS);
      }, () => {});
    }
    return search;
  };
  return { metadata: getMetadata, searchDocuments: getSearchDocuments, invalidate };
}
