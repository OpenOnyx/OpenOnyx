/** A small LRU for reloadable note text, measured conservatively as UTF-16.
 * Unsaved notes and the most recent entry may exceed the budget: cache limits
 * must never discard the only current copy of an edit or an oversized note.
 */
export class BoundedTextCache extends Map<string, string> {
  private bytes = 0;
  constructor(private readonly limits: {
    maxBytes: number;
    maxEntries: number;
    protect?: (path: string) => boolean;
  }) { super(); }

  get retainedBytes(): number { return this.bytes; }

  override get(path: string): string | undefined {
    const content = super.get(path);
    if (content !== undefined) {
      super.delete(path);
      super.set(path, content);
    }
    return content;
  }

  override set(path: string, content: string): this {
    this.delete(path);
    super.set(path, content);
    this.bytes += content.length * 2;
    for (const candidate of this.keys()) {
      if (this.size <= this.limits.maxEntries && this.bytes <= this.limits.maxBytes) break;
      if (candidate !== path && !this.limits.protect?.(candidate)) this.delete(candidate);
    }
    return this;
  }

  override delete(path: string): boolean {
    const content = super.get(path);
    if (content !== undefined) this.bytes -= content.length * 2;
    return super.delete(path);
  }

  override clear(): void { super.clear(); this.bytes = 0; }
}
