/** Trailing coalescing with a maximum wait keeps continuous indexing useful. */
export function createSuggestionRefresh(run: () => void, delay = 300, maxWait = 1000) {
  let trailing: ReturnType<typeof setTimeout> | undefined;
  let deadline: ReturnType<typeof setTimeout> | undefined;
  const cancel = () => { clearTimeout(trailing); clearTimeout(deadline); trailing = undefined; deadline = undefined; };
  const flush = () => { cancel(); run(); };
  return {
    schedule() { clearTimeout(trailing); trailing = setTimeout(flush, delay); deadline ||= setTimeout(flush, maxWait); },
    cancel,
  };
}

type SuggestionText = Readonly<{ text: string; expiresAt: number }>;

export class SuggestionContentCache {
  private entries = new Map<string, SuggestionText>();
  private bytes = 0;
  private pending = new Map<string, {
    promise: Promise<SuggestionText | undefined>;
    owners: Map<string, () => boolean>;
  }>();

  // This cache belongs to one hook. delete() ends a file revision and
  // clear() ends the whole selection, including reads still in flight.
  async read(path: string, source: string, current: () => boolean, load: () => Promise<string>) {
    if (!current()) return;
    const cached = this.lookup(path);
    if (cached !== undefined) return cached;
    const existing = this.pending.get(path);
    if (existing) {
      existing.owners.set(source, current);
      return existing.promise;
    }

    const owners = new Map([[source, current]]);
    const ownsRead = () => this.pending.get(path)?.owners === owners;
    const promise = load().then(text => {
      // The initiating pane may have left while another still needs the read.
      if (!ownsRead() || ![...owners.values()].some(owns => owns())) return;
      return this.store(path, text || "");
    }).finally(() => {
      if (ownsRead()) this.pending.delete(path);
    });
    this.pending.set(path, { promise, owners });
    return promise;
  }

  release(source: string) {
    for (const [path, read] of this.pending) {
      read.owners.delete(source);
      if (!read.owners.size) this.pending.delete(path);
    }
  }

  private lookup(path: string): SuggestionText | undefined {
    const entry = this.entries.get(path);
    if (entry && Date.now() > entry.expiresAt) {
      this.delete(path);
      return undefined;
    }
    return entry;
  }

  private store(path: string, text: string): SuggestionText {
    this.delete(path);
    if (text.length > 256000) return { text, expiresAt: -Infinity };
    const entry = { text, expiresAt: Date.now() + 5000 };
    this.entries.set(path, entry);
    this.bytes += text.length * 2;
    while (this.entries.size > 48 || this.bytes > 2 * 1024 * 1024) this.delete(this.entries.keys().next().value!);
    return entry;
  }

  get(path: string): string | undefined { return this.lookup(path)?.text; }
  set(path: string, text: string): void { this.store(path, text); }
  delete(path: string): void {
    this.pending.delete(path);
    const entry = this.entries.get(path);
    if (entry) this.bytes -= entry.text.length * 2;
    this.entries.delete(path);
  }
  clear(): void { this.pending.clear(); this.entries.clear(); this.bytes = 0; }
}
