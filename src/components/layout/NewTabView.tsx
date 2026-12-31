import React, { useEffect, useId, useMemo, useRef, useState } from "react";
import { ArrowUpDown, Clock, CornerDownLeft, FileText, FolderOpen, PanelsTopLeft, Plus, Search, Star, X } from "lucide-react";
import { quickSwitcherCommand } from "../../keybindings/fileCommands";
import { SavedWorkspaces, type WorkspaceActions } from "./SavedWorkspaces";
import "./NewTabView.css";

type Note = { name: string; path: string };

interface NewTabViewProps {
  vaultName: string;
  workspaces?: WorkspaceActions;
  getResumeHeading?: (path: string) => string | undefined;
  notes: Note[];
  recentFiles: string[];
  starredNotes: string[];
  isFocused: boolean;
  quickSwitcherEnabled: boolean;
  onFocusPane: () => void;
  onOpen: (path: string) => Promise<void>;
  onNewNote: (name?: string) => Promise<void>;
}

function validTitle(title: string) {
  return !!title && !/^[.]|[.]$|[\\/:*?"<>|\u0000-\u001f]|\.canvas$/i.test(title)
    && !/^(con|prn|aux|nul|com[1-9]|lpt[1-9])(\.|$)/i.test(title)
    && new TextEncoder().encode(title).length <= 252;
}

export function NewTabView({
  vaultName, notes, recentFiles, starredNotes, isFocused, quickSwitcherEnabled,
  onFocusPane, onOpen, onNewNote, workspaces, getResumeHeading,
}: NewTabViewProps) {
  const input = useRef<HTMLInputElement>(null);
  const pending = useRef(false);
  const listId = useId();
  const [query, setQuery] = useState("");
  const [filter, setFilter] = useState("Recent");
  const stars = filter === "Starred";
  const [cursor, setCursor] = useState(0);
  const [error, setError] = useState("");
  const term = query.trim();
  const browsing = !!workspaces && !term && filter === "Workspaces";
  const title = term.replace(/\.md$/i, "").trim();
  const byPath = useMemo(() => new Map(notes.map(note => [note.path, note])), [notes]);
  const matches = useMemo(() => {
    if (browsing) return [];
    if (!term) {
      const items = (stars ? starredNotes : recentFiles).flatMap(path => byPath.get(path) ?? []);
      return stars ? items : items.slice(0, 5);
    }
    const words = term.toLowerCase().split(/\s+/);
    return notes.filter(note => {
      const path = note.path.toLowerCase();
      return words.every(word => path.includes(word));
    });
  }, [term, notes, byPath, stars, starredNotes, recentFiles, browsing]);
  const resumePath = !term && !stars ? matches[0]?.path : undefined;
  const heading = useMemo(() => resumePath ? getResumeHeading?.(resumePath) : undefined, [getResumeHeading, resumePath]);
  const canCreate = validTitle(title) && !matches.some(note =>
    note.name.toLowerCase() === title.toLowerCase());
  // Only an explicit click or arrow selection can arm creation. A failed search
  // followed by Enter must never write, even if the file tree changes.
  const selected = cursor === -1 ? (canCreate ? matches.length : -1)
    : matches.length ? Math.min(cursor, matches.length - 1) : -1;
  const count = matches.length + Number(canCreate);
  const activeId = selected < 0 ? undefined : listId + "-" + selected;

  useEffect(() => {
    if (isFocused) input.current?.focus({ preventScroll: true });
  }, [isFocused]);

  function reset(value: string) {
    setQuery(value);
    setCursor(0);
    setError("");
  }

  async function choose(note?: Note, name?: string) {
    if (pending.current) return;
    pending.current = true;
    setError("");
    try {
      if (note) await onOpen(note.path);
      else await onNewNote(name);
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : "Could not open this note.");
    } finally {
      pending.current = false;
    }
  }

  function navigate(event: React.KeyboardEvent<HTMLInputElement>) {
    if (event.nativeEvent.isComposing || event.altKey || event.ctrlKey || event.metaKey) return;
    if (event.key === "Escape" && query) reset("");
    else if (event.key === "Enter" && selected >= 0) {
      if (!event.repeat) void choose(matches[selected], title);
    } else if (count && (event.key === "ArrowUp" || event.key === "ArrowDown")) {
      const next = selected < 0 ? 0 : (selected + (event.key === "ArrowUp" ? -1 : 1) + count) % count;
      setCursor(next === matches.length ? -1 : next);
      document.getElementById(listId + "-" + next)?.scrollIntoView?.({ block: "nearest" });
    } else return;
    event.preventDefault();
    event.stopPropagation();
  }

  function row(note: Note | undefined, index: number) {
    const resume = !!note && index === 0 && !!resumePath;
    const folder = note?.path.split("/").slice(0, -1).join(" / ") || vaultName;
    return (
      <button key={note?.path ?? "create"} className="nt-row" type="button" role="option"
        id={listId + "-" + index} tabIndex={-1} aria-selected={selected === index}
        title={note?.path ?? "Create in " + vaultName}
        onMouseDown={event => event.preventDefault()} onClick={() => void choose(note, title)}>
        {note ? <FileText size={17} /> : <Plus size={17} />}
        <span>{resume && <small>Continue where you left off</small>}{note ? note.name : "Create “" + title + "”"}</span>
        <span className="nt-folder">{resume && heading && heading !== note?.name ? heading : folder}</span>
        <CornerDownLeft size={16} />
      </button>
    );
  }

  return (
    <div className="onyx-new-tab-view" onFocusCapture={isFocused ? undefined : onFocusPane}
      onKeyDown={event => {
        if ((event.ctrlKey || event.metaKey) && !event.shiftKey && !event.altKey &&
          event.key === "n" && !event.nativeEvent.isComposing) {
          event.preventDefault();
          event.stopPropagation();
          if (!event.repeat) void choose();
        }
      }}>
      <section aria-label="New tab">
        <div className="nt-header">
          <h1><FolderOpen size={28} strokeWidth={1.45} /><span title={vaultName}>{vaultName}</span></h1>
          <button type="button" onClick={() => void choose()}><Plus size={17} />New note <kbd>Ctrl N</kbd></button>
        </div>
        <div className="nt-field">
          {quickSwitcherEnabled ? (
            <button type="button" aria-label={quickSwitcherCommand.label}
              title={quickSwitcherCommand.label + " (" + quickSwitcherCommand.shortcut + ")"}
              onClick={quickSwitcherCommand.action}>
              <Search size={19} /><span className="sr-only">{quickSwitcherCommand.shortcut}</span>
            </button>
          ) : <Search size={19} />}
          <input ref={input} role="combobox" aria-label="Find a note or type a new title"
            placeholder="Find a note or type a new title…" autoComplete="off" spellCheck={false}
            aria-autocomplete="list" aria-expanded={!browsing} aria-controls={browsing ? undefined : listId}
            aria-activedescendant={activeId} value={query} onChange={event => reset(event.target.value)}
            onKeyDown={navigate} />
          {query && <button type="button" aria-label="Clear search" onClick={() => {
            reset(""); input.current?.focus();
          }}><X size={17} /></button>}
        </div>
        <div className="nt-filter">
          {term ? <span role="status">{matches.length} {matches.length === 1 ? "match" : "matches"}</span>
            : (workspaces ? ["Recent", "Starred", "Workspaces"] : ["Recent", "Starred"]).map(label => (
              <button type="button" key={label} aria-pressed={filter === label}
                onClick={() => { setFilter(label); reset(""); if (label !== "Workspaces") input.current?.focus(); }}>
                {label === "Workspaces" ? <PanelsTopLeft size={15} /> : label === "Starred" ? <Star size={15} /> : <Clock size={15} />}{label}
              </button>
            ))}
          {!!matches.length && <span className="nt-keys" aria-hidden="true">
            <ArrowUpDown size={13} /> to move <CornerDownLeft size={13} /> to open
          </span>}
        </div>
        {error && <p role="alert">{error}</p>}
        {browsing && <SavedWorkspaces actions={workspaces} notes={byPath} />}
        {!browsing && !matches.length && <p role="status">{term ? "No notes match this search."
          : stars ? "Star a note to keep it here." : "No recent notes. Start with a new note above."}</p>}
        {!browsing && <div id={listId} role="listbox" aria-label={term ? "Matching notes" : stars ? "Starred notes" : "Recent notes"}>
          {matches.map(row)}
          {canCreate && row(undefined, matches.length)}
        </div>}
      </section>
    </div>
  );
}
