interface MarkdownStore {
  readFile(path: string): Promise<string>;
  fileExists(path: string): Promise<boolean>;
  createFile(path: string, content?: string): Promise<void>;
}

/** Recheck disk when the plugin vault index is unavailable or stale. */
export async function readOrCreateMarkdown(store: MarkdownStore, path: string, knownExisting: boolean, fallback: string): Promise<{ content: string; created: boolean }> {
  if (knownExisting || !path.toLowerCase().endsWith('.md') || await store.fileExists(path)) {
    return { content: (await store.readFile(path)) || '', created: false };
  }
  await store.createFile(path, fallback);
  // Creation may race an external writer; read the actual file rather than
  // assuming the requested placeholder was written.
  return { content: (await store.readFile(path)) || '', created: true };
}
