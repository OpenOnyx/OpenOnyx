import React, { useLayoutEffect, useMemo, useRef, useState } from "react";
import { CalendarDays, FilePlus2, FileText, Folder, Hash, PencilLine, X } from "lucide-react";
import type { FileEntry } from "../../types";
import { getPrimaryModifierLabel } from "../../utils/commandFilter";
import { dailyNoteDetails } from "../../utils/dailyNote";
import { captureFiles, saveCapture, type CaptureContext, type CaptureDraft, type CaptureResult } from "../../utils/quickCapture";
import "./QuickCapture.css";

interface Props extends CaptureContext {
  tree: FileEntry[];
  initialText?: string;
  destination?: string;
  onClose(): void;
  onSaved(result: CaptureResult): void;
}

const modes = [
  ["new", "New note", FilePlus2],
  ["append", "Append", FileText],
  ["daily", "Daily note", CalendarDays],
] as const;

export function QuickCapture(props: Props) {
  const { settings, drafts, tree, ownsVault } = props;
  const dialog = useRef<HTMLDialogElement>(null);
  const field = useRef<HTMLTextAreaElement>(null);
  const locked = useRef(false);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState("");
  const files = useMemo(() => captureFiles(tree), [tree]);
  const [opener] = useState(() => {
    const pane = drafts.focusedPane();
    const view = pane?.view();
    return { path: pane?.path ?? "", view, state: view?.state, element: document.activeElement };
  });
  const [draft, setDraft] = useState<CaptureDraft>(() => ({
    mode: props.destination && files.notes.includes(props.destination) ? "append" : "new", text: props.initialText ?? "", title: "", tags: "", folder: "",
    path: props.destination && files.notes.includes(props.destination) ? props.destination : files.notes.includes(opener.path) ? opener.path : "",
  }));
  const update = (patch: Partial<CaptureDraft>) => {
    setError("");
    setDraft(previous => ({ ...previous, ...patch }));
  };
  const ready = !!draft.text.trim() && (draft.mode !== "append" || files.notes.includes(draft.path));

  useLayoutEffect(() => {
    const panel = dialog.current!;
    panel.showModal?.();
    field.current?.focus({ preventScroll: true });
    return () => panel.close?.();
  }, []);

  function close(result?: CaptureResult) {
    if (!result && locked.current) return;
    locked.current = true;
    dialog.current?.close?.();
    props.onClose();
    if (!ownsVault()) return;
    const { view, state, element } = opener;
    if (view && state && view === drafts.focusedPane()?.view()) {
      if (state.doc === view.state.doc && !view.state.selection.eq(state.selection)) {
        view.dispatch({ selection: state.selection, scrollIntoView: false });
      }
      view.contentDOM.focus({ preventScroll: true });
    } else {
      const target = element instanceof HTMLElement && element.isConnected && element !== document.body
        ? element : document.querySelector<HTMLElement>('.studio-dock [aria-label="More tools"]');
      target?.focus({ preventScroll: true });
    }
    if (result) props.onSaved(result);
  }

  async function save() {
    if (locked.current || !ready) return;
    locked.current = true;
    setSaving(true);
    let result: CaptureResult;
    try {
      result = await saveCapture(draft, files, props);
    } catch (failure) {
      locked.current = false;
      setSaving(false);
      setError(failure instanceof Error ? failure.message : "Could not save. Your draft is still here.");
      return;
    }
    close(result);
  }

  function key(event: React.KeyboardEvent) {
    event.stopPropagation();
    if (event.nativeEvent.isComposing || event.nativeEvent.keyCode === 229) return;
    if ((event.ctrlKey || event.metaKey) && event.key === "Enter") {
      event.preventDefault();
      if (!event.repeat) void save();
    } else if (event.key === "Escape") {
      event.preventDefault();
      close();
    }
  }

  return (
    <dialog ref={dialog} aria-label="Quick capture" aria-modal="true" className="motion-dialog-backdrop oo-capture"
      onKeyDown={key} onCancel={event => { event.preventDefault(); close(); }}
      onClick={event => { if (event.target === event.currentTarget && !draft.text && !draft.title && !draft.tags) close(); }}>
      <div className="motion-dialog oo-capture-panel" aria-busy={saving}>
        <header><PencilLine size={17} aria-hidden />Quick capture
          <button type="button" disabled={saving} aria-label="Close quick capture" onClick={() => close()}><X size={17} /></button>
        </header>
        <div role="group" aria-label="Destination">
          {modes.map(([mode, label, Icon]) => mode === "daily" && settings.coreDailyNotes === false ? null : (
            <button key={mode} type="button" disabled={saving} aria-pressed={draft.mode === mode}
              onClick={() => { update({ mode }); field.current?.focus(); }}>
              <Icon size={15} aria-hidden />{label}
            </button>
          ))}
        </div>
        {draft.mode === "new" ? (
          <input className="oo-capture-title" aria-label="Note title" placeholder="Title (optional)"
            autoComplete="off" disabled={saving} value={draft.title} onChange={event => update({ title: event.target.value })} />
        ) : draft.mode === "append" ? (
          <label><FileText size={16} aria-hidden />
            <select aria-label="Append to note" disabled={saving} value={draft.path}
              onChange={event => update({ path: event.target.value })}>
              <option value="">{files.notes.length ? "Choose a note…" : "No notes in this vault"}</option>
              {files.notes.map(note => <option key={note} value={note}>{note}</option>)}
            </select>
          </label>
        ) : <div className="oo-capture-daily"><CalendarDays size={16} aria-hidden />{dailyNoteDetails(settings).path}</div>}
        <textarea ref={field} aria-label="Capture text" placeholder="Jot something down…" rows={5}
          value={draft.text} disabled={saving} onChange={event => update({ text: event.target.value })} />
        <div className="oo-capture-details">
          <label><Hash size={16} aria-hidden />
            <input aria-label="Tags" autoComplete="off" placeholder="Add tags" value={draft.tags}
              disabled={saving} onChange={event => update({ tags: event.target.value })} />
          </label>
          {draft.mode === "new" && (
            <label><Folder size={16} aria-hidden />
              <select aria-label="Folder" disabled={saving} value={draft.folder}
                onChange={event => update({ folder: event.target.value })}>
                {files.folders.map(folder => <option key={folder} value={folder}>{folder || "Vault root"}</option>)}
              </select>
            </label>
          )}
        </div>
        {error && <p role="alert">{error}</p>}
        <footer>
          <button type="button" disabled={saving} onClick={() => close()}>Cancel</button>
          <button type="button" disabled={!ready || saving} onClick={() => void save()}>
            {saving ? "Saving…" : "Save capture"}
            <kbd aria-hidden>{getPrimaryModifierLabel(navigator.platform)} ↵</kbd>
          </button>
        </footer>
      </div>
    </dialog>
  );
}
