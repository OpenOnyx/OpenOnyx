import { serializeSource, sourceString, sourceValue } from "./sourceFormat";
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

// One exact comparison witnesses one immutable pair. Weak membership keeps
// neither an evicted view's Text nor its separator history alive.
class VerifiedSource {
  private readonly pair: WeakSet<object>;
  constructor(readonly text: string, doc: Text, format: object) {
    this.pair = new WeakSet([doc, format]);
  }
  matches(doc: Text, format: object) { return this.pair.has(doc) && this.pair.has(format); }
  get length() { return this.text.length; }
  toString() { return this.text; }
}

/** A small LRU for reloadable note text, measured conservatively as UTF-16.
 * Unsaved notes and the most recent entry may exceed the budget: cache limits
 * must never discard the only current copy of an edit or an oversized note.
 */
export class BoundedTextCache {
  private entries = new Map<string, NoteContent | VerifiedSource>();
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

  // Called only by the owning clean pane. Always compare incoming string
  // values exactly, even when a parent prefetch supplies the prop.
  matchesSource(path: string, state: EditorState, expected: string): boolean {
    const entry = this.entries.get(path);
    const format = sourceValue(state);
    if (format && entry instanceof VerifiedSource && entry.text === expected &&
        entry.matches(state.doc, format)) return true;
    if (sourceString(state) !== expected) return false;
    if (format && (entry === expected || (entry instanceof VerifiedSource && entry.text === expected))) {
      this.entries.set(path, new VerifiedSource(expected, state.doc, format));
    }
    return true;
  }

  // Only a successful, unchanged disk validation may preserve the witness.
  confirm(path: string, text: string): void {
    const entry = this.entries.get(path);
    this.store(path, entry instanceof VerifiedSource && entry.text === text ? entry : text);
  }

  set(path: string, content: NoteContent): this {
    return this.store(path, content);
  }

  private store(path: string, content: NoteContent | VerifiedSource): this {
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
