/**
 * Template System
 *
 * Handles template insertion and variable substitution.
 * Supports template variables like {{date}}, {{title}}, {{time}}.
 */

import React, { useEffect, useId, useLayoutEffect, useMemo, useRef, useState } from "react";
import { ArrowLeft, FileText, Plus, Search, Star, X } from "lucide-react";
import { EditorView } from "@codemirror/view";
import { Lexer } from "marked";
import type { FileEntry } from "../../types";
import { DraftContext } from "../../context/DraftStatus";
import { readStudioPreference, writeStudioPreference } from "../../utils/studioTools";
import { saveTemplate, templateCatalog, templateSource } from "../../utils/templateGallery";
import { renderTokens } from "./SearchPreview";
import "./TemplateModal.css";
import { getAPI } from "../../utils/api";

interface TemplateModalProps {
  vaultPath: string;
  path?: string;
  readerSource: () => string;
  entries: FileEntry[];
  current: () => boolean;
  refresh: () => Promise<void>;
  onClose: () => void;
  onInsert: (content: string) => void;
  currentNoteName?: string;
  templatesFolder?: string;
  dateFormat?: string;
  timeFormat?: string;
}

// Template variable substitutions
function processTemplateVariables(
  content: string,
  noteName?: string,
  dateFormat = "YYYY-MM-DD",
  timeFormat = "HH:mm",
): string {
  const now = new Date();

  const variables: Record<string, string> = {
    // Date variables
    "{{date}}": formatDate(now, dateFormat),
    "{{date:YYYY-MM-DD}}": now.toISOString().split("T")[0],
    "{{date:DD-MM-YYYY}}": `${String(now.getDate()).padStart(2, "0")}-${String(now.getMonth() + 1).padStart(2, "0")}-${now.getFullYear()}`,
    "{{date:MMMM D, YYYY}}": now.toLocaleDateString("en-US", {
      month: "long",
      day: "numeric",
      year: "numeric",
    }),

    // Time variables
    "{{time}}": formatDate(now, timeFormat),
    "{{time:HH:mm}}": now.toTimeString().split(" ")[0].slice(0, 5),
    "{{time:HH:mm:ss}}": now.toTimeString().split(" ")[0],

    // Title/name
    "{{title}}": noteName || "Untitled",
    "{{name}}": noteName || "Untitled",

    // Day of week
    "{{day}}": now.toLocaleDateString("en-US", { weekday: "long" }),
    "{{weekday}}": now.toLocaleDateString("en-US", { weekday: "long" }),

    // ISO timestamp
    "{{timestamp}}": now.toISOString(),

    // Random ID
    "{{uuid}}": crypto.randomUUID
      ? crypto.randomUUID()
      : Math.random().toString(36).slice(2),
  };

  // Expand once. Titles can themselves contain replacement text or placeholders.
  return content.replace(/\{\{([^{}]+)\}\}/g, (key, name: string) =>
    variables[key] ?? (name.startsWith("date:") ? formatDate(now, name.slice(5)) : key));
}

// Simple date formatter
function formatDate(date: Date, format: string): string {
  const tokens: Record<string, string> = {
    YYYY: String(date.getFullYear()),
    YY: String(date.getFullYear()).slice(-2),
    MMMM: date.toLocaleDateString("en-US", { month: "long" }),
    MMM: date.toLocaleDateString("en-US", { month: "short" }),
    MM: String(date.getMonth() + 1).padStart(2, "0"),
    M: String(date.getMonth() + 1),
    DD: String(date.getDate()).padStart(2, "0"),
    D: String(date.getDate()),
    dddd: date.toLocaleDateString("en-US", { weekday: "long" }),
    ddd: date.toLocaleDateString("en-US", { weekday: "short" }),
    HH: String(date.getHours()).padStart(2, "0"),
    H: String(date.getHours()),
    mm: String(date.getMinutes()).padStart(2, "0"),
    m: String(date.getMinutes()),
    ss: String(date.getSeconds()).padStart(2, "0"),
    s: String(date.getSeconds()),
  };

  const pattern = Object.keys(tokens).sort((a, b) => b.length - a.length).join("|");
  return format.replace(new RegExp(pattern, "g"), key => tokens[key]);
}

function TemplatePreview({ text }: { text: string }) {
  const chunk = text.slice(0, 24000);
  const content = useMemo(() => {
    try {
      return renderTokens(new Lexer({ gfm: true, breaks: true }).lex(chunk), "");
    } catch {
      return <pre>{chunk}</pre>;
    }
  }, [chunk]);
  return <>
    {content}
    {text.length > chunk.length && <small>Preview shortened. The full template will be used.</small>}
  </>;
}

interface Preview {
  path: string;
  text: string;
  failed?: boolean;
}

export function TemplateModal({
  entries, vaultPath, path, currentNoteName, templatesFolder = "templates",
  dateFormat, timeFormat, readerSource, refresh, current, onClose, onInsert,
}: TemplateModalProps) {
  const drafts = React.useContext(DraftContext);
  const [opener] = useState(() => {
    const pane = drafts.focusedPane();
    const ready = pane && pane.path === path && !pane.busy() ? pane : null;
    const view = ready?.view();
    const reader = ready && !ready.editing ? readerSource() : "";
    return { view, state: view?.state, reader, element: document.activeElement };
  });
  const { view, state, reader } = opener;
  const editable = !!state && !state.readOnly && state.facet(EditorView.editable);
  const catalog = useMemo(() => templateCatalog(entries, templatesFolder), [entries, templatesFolder]);
  const starKey = "template-stars." + vaultPath;
  const [stars, setStars] = useState<string[]>(() => {
    const stored = readStudioPreference<unknown>(starKey, []);
    return Array.isArray(stored) ? stored.filter(value => typeof value === "string") : [];
  });
  const [query, setQuery] = useState("");
  const [category, setCategory] = useState("");
  const [favorites, setFavorites] = useState(false);
  const [choice, setChoice] = useState("");
  const [preview, setPreview] = useState<Preview>();
  const [creating, setCreating] = useState(false);
  const [selectionOnly, setSelectionOnly] = useState(!!state && !state.selection.main.empty);
  const [name, setName] = useState("");
  const [group, setGroup] = useState("");
  const [error, setError] = useState("");
  const [saving, setSaving] = useState(false);
  const locked = useRef(false);
  const panel = useRef<HTMLDialogElement>(null);
  const field = useRef<HTMLInputElement>(null);
  const chosen = useRef<HTMLButtonElement>(null);
  const title = useId();
  const suggestions = useId();
  const owner = useRef(current);
  owner.current = current;

  const sources = useMemo(() => creating && state
    ? templateSource(state) : { note: reader, selection: "" }, [creating, state, reader]);
  const source = selectionOnly ? sources.selection : sources.note;
  const matches = useMemo(() => {
    const needle = query.trim().toLowerCase();
    return catalog.items.filter(item => (!category || item.category === category)
      && (!favorites || stars.includes(item.path))
      && (item.category + "/" + item.name).toLowerCase().includes(needle));
  }, [catalog, favorites, stars, query, category]);
  const item = matches.find(item => item.path === choice) ?? matches[0];
  const selected = creating ? undefined : item?.path;
  const loaded = selected && preview?.path === selected ? preview : undefined;

  useLayoutEffect(() => {
    const dialog = panel.current!;
    dialog.showModal?.();
    return () => dialog.close?.();
  }, []);
  useLayoutEffect(() => { field.current?.focus({ preventScroll: true }); }, [creating]);
  useLayoutEffect(() => { chosen.current?.scrollIntoView?.({ block: "nearest" }); }, [selected]);

  // Only read the selected template. A late response cannot replace the current
  // preview. Insert exactly the expansion on screen, including generated IDs.
  useEffect(() => {
    setPreview(undefined);
    setError("");
    if (!selected) return;
    let cancelled = false;
    const valid = () => !cancelled && owner.current();
    void Promise.resolve().then(async () => {
      if (!valid()) return;
      try {
        const text = await getAPI().readFile(selected);
        if (valid()) setPreview({ path: selected,
          text: processTemplateVariables(text, currentNoteName, dateFormat, timeFormat) });
      } catch {
        if (valid()) setPreview({ path: selected, text: "", failed: true });
      }
    });
    return () => { cancelled = true; };
  }, [selected, currentNoteName, dateFormat, timeFormat]);

  function close() {
    if (locked.current) return;
    locked.current = true;
    panel.current?.close?.();
    onClose();
    if (!current()) return;
    if (view && view === drafts.focusedPane()?.view()) view.contentDOM.focus({ preventScroll: true });
    else if (opener.element instanceof HTMLElement && opener.element.isConnected) {
      opener.element.focus({ preventScroll: true });
    }
  }

  function stillOpen() {
    const pane = drafts.focusedPane();
    return !!panel.current && !!path && !!pane && owner.current() && pane.path === path && !pane.busy() &&
      (view ? pane.view() === view && view.state.doc === state?.doc : !pane.editing && reader === readerSource());
  }

  function insert() {
    if (locked.current || !loaded?.text || !editable) return;
    if (!stillOpen() || !view?.state.facet(EditorView.editable)) {
      return setError("The active note changed. Reopen Templates.");
    }
    try {
      onInsert(loaded.text);
      close();
    } catch {
      setError("Open the note in one editable pane to insert this template.");
    }
  }

  async function save() {
    if (locked.current || !name.trim() || !source.trim()) return;
    locked.current = true;
    setSaving(true);
    setError("");
    try {
      const saved = await saveTemplate(getAPI(), catalog, name, group, source, stillOpen);
      await refresh();
      if (!owner.current()) return;
      setChoice(saved);
      setCategory("");
      setFavorites(false);
      setQuery("");
      setCreating(false);
      setName("");
      setGroup("");
    } catch (failure) {
      setError(failure instanceof Error ? failure.message : "Could not save this template.");
    } finally {
      locked.current = false;
      setSaving(false);
    }
  }

  function navigate(event: React.KeyboardEvent) {
    if (!item || event.nativeEvent.isComposing || event.altKey || event.metaKey || event.ctrlKey) return;
    const delta = event.key === "ArrowDown" ? 1 : event.key === "ArrowUp" ? -1 : 0;
    if (!delta) return;
    event.preventDefault();
    const next = matches[Math.min(matches.length - 1, Math.max(0, matches.indexOf(item) + delta))];
    setChoice(next.path);
    if (event.target !== field.current) {
      panel.current?.querySelectorAll<HTMLButtonElement>(".tg-list button")[matches.indexOf(next)]?.focus();
    }
  }

  function toggleStar() {
    const next = stars.includes(item.path) ? stars.filter(path => path !== item.path) : [...stars, item.path];
    setStars(next);
    writeStudioPreference(starKey, next);
  }

  const canSave = !!catalog.folder && !!(reader.trim() || state?.doc.length);
  return (
    <dialog className="oo-templates" ref={panel} aria-labelledby={title}
      onCancel={event => { event.preventDefault(); close(); }}
      onClick={event => { if (event.target === event.currentTarget) close(); }}
      onKeyDown={event => {
        event.stopPropagation();
        if (event.nativeEvent.isComposing || event.nativeEvent.keyCode === 229) return;
        if (event.key === "Escape") { event.preventDefault(); close(); }
      }}>
      <section>
        <header>
          {creating && <button disabled={saving} onClick={() => setCreating(false)} aria-label="Back to templates">
            <ArrowLeft size={17} />
          </button>}
          <h2 id={title}>{creating ? "Save as template" : "Templates"}</h2>
          {!creating && <button disabled={!canSave} onClick={() => {
            setError("");
            setGroup(category);
            setCreating(true);
          }} title={canSave ? "Save the selection or current note" : "Open a nonempty note to save a template"}>
            <Plus size={16} /> Save as template
          </button>}
          <button disabled={saving} onClick={close} aria-label="Close templates"><X size={17} /></button>
        </header>
        {!creating && <div className="tg-filters">
          <label><Search size={15} />
            <input ref={field} aria-label="Search templates" placeholder="Search templates" type="search"
              value={query} onChange={event => setQuery(event.target.value)} onKeyDown={navigate} />
          </label>
          <select aria-label="Filter by category" value={category} onChange={event => setCategory(event.target.value)}>
            <option value="">All categories</option>
            {catalog.categories.map(group => <option key={group}>{group}</option>)}
          </select>
          <button aria-pressed={favorites} title="Show favorites" aria-label="Show favorites"
            onClick={() => setFavorites(!favorites)}><Star size={15} fill={favorites ? "currentColor" : "none"} /></button>
        </div>}
        <div className="tg-body">
          {creating ? <form id={title + "-form"} onSubmit={event => { event.preventDefault(); void save(); }}>
            <label>Source
              <select disabled={saving} value={selectionOnly ? "selection" : "note"}
                onChange={event => setSelectionOnly(event.target.value === "selection")}>
                <option value="selection" disabled={!sources.selection}>Selection</option>
                <option value="note">Current note</option>
              </select>
            </label>
            <label>Template name
              <input ref={field} required disabled={saving} value={name} placeholder="Field notes"
                onChange={event => { setName(event.target.value); setError(""); }} />
            </label>
            <label>Category
              <input list={suggestions} disabled={saving} value={group} placeholder="Optional folder"
                onChange={event => { setGroup(event.target.value); setError(""); }} />
              <datalist id={suggestions}>{catalog.categories.map(cat => <option key={cat} value={cat} />)}</datalist>
            </label>
            <small>{[catalog.folder, group.trim()].filter(Boolean).join(" / ")}</small>
          </form> : <div className="tg-list" role="group" aria-label="Templates" onKeyDown={navigate}>
            {matches.map(entry => <button key={entry.path} title={entry.path}
              ref={entry === item ? chosen : undefined} aria-pressed={entry === item}
              tabIndex={entry === item ? 0 : -1} onClick={() => setChoice(entry.path)}>
              <FileText size={16} />
              <span>{entry.name}<small>{entry.category || catalog.folder}</small></span>
              {stars.includes(entry.path) && <Star size={13} fill="currentColor" aria-label="Favorite" />}
            </button>)}
            {!item && <p role="status">{!catalog.folder ? "Check the templates folder in Settings."
              : !catalog.items.length ? "Save a note or selection as your first template."
              : favorites ? "No favorites match." : "No matching templates."}</p>}
          </div>}
          <article tabIndex={0} key={selected ?? "source"} aria-label="Template preview" aria-busy={!!selected && !loaded}>
            {creating ? <TemplatePreview text={source} /> : !item ? <p>Select a template to preview it here.</p>
              : !loaded ? <p>Loading preview…</p> : loaded.failed ? <p>Could not read this template.</p>
              : !loaded.text.trim() ? <p>Empty template</p> : <TemplatePreview text={loaded.text} />}
          </article>
        </div>
        <footer>
          {!creating && item && <button aria-label="Favorite template" aria-pressed={stars.includes(item.path)}
            title={stars.includes(item.path) ? "Remove from favorites" : "Add to favorites"} onClick={toggleStar}>
            <Star size={16} fill={stars.includes(item.path) ? "currentColor" : "none"} />
          </button>}
          {error ? <small role="alert">{error}</small> : <small>{creating ? "Saves a new Markdown file."
            : editable ? item?.path : "Open a Markdown note in Edit to insert."}</small>}
          {creating ? <button className="tg-primary" type="submit" form={title + "-form"}
            disabled={saving || !name.trim() || !source.trim()}>{saving ? "Saving…" : "Save template"}</button>
            : <button className="tg-primary" disabled={!editable || !loaded?.text.trim()} onClick={insert}>Insert template</button>}
        </footer>
      </section>
    </dialog>
  );
}

export { processTemplateVariables };
