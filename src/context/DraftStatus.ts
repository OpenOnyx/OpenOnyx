import type { EditorView } from "@codemirror/view";
import { createContext, useContext, useSyncExternalStore } from "react";
import type { NoteSnapshot } from "../utils/boundedTextCache";

interface CapturePane {
  path: string;
  focused: boolean;
  editing: boolean;
  view(): EditorView | null;
  busy(): boolean;
  refreshReader(content: string): void;
}

// Only the tab dot and save indicator need to render on the first keystroke.
// The immutable snapshot doubles as a version for in-flight writes.
export class DraftStatus {
  // Resolve the actual mounted writer at submission time. Inactive tabs can
  // still own dirty drafts, but their cached editors must never be edited.
  private panes = new Map<string, CapturePane>();

  mountPane(id: string, pane: CapturePane) {
    this.panes.set(id, pane);
    return () => { if (this.panes.get(id) === pane) this.panes.delete(id); };
  }

  focusedPane() { return Array.from(this.panes.values()).find(pane => pane.focused); }
  panesAt(path: string) { return Array.from(this.panes.values()).filter(pane => pane.path === path); }

  private drafts = new Map<string, NoteSnapshot>();
  private readers = new Map<string, (snapshot: NoteSnapshot) => void>();
  private frame: number | null = null;
  private listeners = new Set<() => void>();

  subscribe = (listener: () => void) => {
    this.listeners.add(listener);
    return () => { this.listeners.delete(listener); };
  };

  // CodeMirror has already scheduled its selection measurement. Give the
  // edit a frame before changing tab and footer geometry.
  private notify() {
    if (this.frame !== null || !this.listeners.size) return;
    this.frame = requestAnimationFrame(() => {
      this.frame = null;
      this.listeners.forEach(listener => listener());
    });
  }

  get(id: string) { return this.drafts.get(id); }

  // Each split has its own tab id. Only mounted reading panes need every
  // version, while tab dots still subscribe just to dirty state changes.
  watchPreview(id: string, receive: (snapshot: NoteSnapshot) => void) {
    this.readers.set(id, receive);
    const current = this.get(id);
    if (current) receive(current);
    return () => { this.readers.delete(id); };
  }

  edit(id: string, snapshot: NoteSnapshot) {
    const wasDirty = this.drafts.has(id);
    this.drafts.set(id, snapshot);
    this.readers.get(id)?.(snapshot);
    if (!wasDirty) this.notify();
  }

  saved(id: string, snapshot: NoteSnapshot | undefined) {
    if (!snapshot || this.drafts.get(id) !== snapshot) return;
    this.drafts.delete(id);
    this.notify();
  }

  retain(tabs: readonly { id: string }[]) {
    for (const id of this.drafts.keys()) {
      if (!tabs.some(tab => tab.id === id)) this.drafts.delete(id);
    }
  }
}

export const DraftContext = createContext(new DraftStatus());

export function useDraftModified(id?: string) {
  const drafts = useContext(DraftContext);
  const read = () => !!id && !!drafts.get(id);
  return useSyncExternalStore(drafts.subscribe, read, read);
}
