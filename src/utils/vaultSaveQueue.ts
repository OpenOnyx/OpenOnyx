/** Serialize writes per vault/path while independent files keep progressing. */
export function createVaultSaveQueue<T>(write: (vault: string, path: string, content: T) => Promise<void>) {
  const pending = new Map<string, Promise<void>>();
  return (vault: string, path: string, content: T): Promise<void> => {
    const key = `${vault}\0${path}`;
    const previous = pending.get(key);
    // Vault is captured before waiting, so queued work cannot target a later
    // selection. A failed prior save must not block the next attempt.
    const operation = previous
      ? previous.catch(() => {}).then(() => write(vault, path, content))
      : Promise.resolve(write(vault, path, content));
    pending.set(key, operation);
    void operation.finally(() => {
      if (pending.get(key) === operation) pending.delete(key);
    }).catch(() => {});
    return operation;
  };
}
