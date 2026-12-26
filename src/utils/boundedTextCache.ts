import { serializeSource, sourceValue } from "./sourceFormat";
import type { EditorState, Text } from "@codemirror/state";

// CodeMirror Text is immutable. Keep the precise version for saves without
// joining every line on every input event. All consumers share one string.
export class NoteSnapshot {
  private format?: ReturnType<typeof sourceValue>;
  private readonly logicalLength: number;
  constructor(private value: Text | string) { this.logicalLength = value.length; }
  static fromState(state: EditorState): NoteSnapshot {
    const snapshot = new NoteSnapshot(state.doc);
    snapshot.format = sourceValue(state);
    return snapshot;
  }
  get length() { return this.logicalLength; }
  toString(): string {
    if (typeof this.value !== "string") {
      this.value = serializeSource(this.value, this.format);
      this.format = undefined;
    }
    return this.value;
  }
}

export type NoteContent = string | NoteSnapshot;

export class NoteTextRef {
  private value: NoteContent = "";
  get current(): string { return this.value.toString(); }
  set current(value: NoteContent) { this.value = value; }
}

/** A small LRU for reloadable note text, measured conservatively as UTF-16.
 * Unsaved notes and the most recent entry may exceed the budget: cache limits
 * must never discard the only current copy of an edit or an oversized note.
 */
export class BoundedTextCache {
  private entries = new Map<string, NoteContent>();
  get size() { return this.entries.size; }
  keys() { return this.entries.keys(); }
  has(path: string) { return this.entries.has(path); }
  private bytes = 0;
  constructor(private readonly limits: {
    maxBytes: number;
    maxEntries: number;
    protect?: (path: string) => boolean;
  }) {}

  get retainedBytes(): number { return this.bytes; }

  get(path: string): string | undefined {
    const content = this.entries.get(path);
    if (content !== undefined) {
      this.entries.delete(path);
      this.entries.set(path, content);
    }
    return content?.toString();
  }

  set(path: string, content: NoteContent): this {
    this.delete(path);
    this.entries.set(path, content);
    this.bytes += content.length * 2;
    for (const candidate of this.keys()) {
      if (this.size <= this.limits.maxEntries && this.bytes <= this.limits.maxBytes) break;
      if (candidate !== path && !this.limits.protect?.(candidate)) this.delete(candidate);
    }
    return this;
  }

  delete(path: string): boolean {
    const content = this.entries.get(path);
    if (content !== undefined) this.bytes -= content.length * 2;
    return this.entries.delete(path);
  }

  clear(): void { this.entries.clear(); this.bytes = 0; }
}
