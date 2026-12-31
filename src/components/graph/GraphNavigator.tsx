import React, { useEffect, useId, useRef, useState } from "react";
import { Search, X } from "lucide-react";
import { getAPI } from "../../utils/api";
import "./graph-navigation.css";

interface NoteNode { id: string; name: string; path: string }

function folder(path: string) {
  return path?.split(/[\\/]/).slice(0, -1).join(" / ");
}

// Searching is local to the control. Changing the query must not restart graph physics.
export function GraphNavigator({ nodes, onPick }: {
  nodes: readonly NoteNode[];
  onPick: (id: string) => void;
}) {
  const [query, setQuery] = useState("");
  const [index, setIndex] = useState(0);
  const list = useId();
  const input = useRef<HTMLInputElement>(null);
  const term = query.trim().toLowerCase();
  const matches: NoteNode[] = [];
  if (term) {
    for (const node of nodes) {
      if (node.name.toLowerCase().includes(term) || node.path?.toLowerCase().includes(term)) matches.push(node);
      if (matches.length === 6) break;
    }
  }
  const active = Math.min(index, matches.length - 1);
  function reset() { setQuery(""); setIndex(0); }
  function pick(node: NoteNode) {
    onPick(node.id);
    reset();
    input.current?.focus();
  }
  return <div className="graph-finder" onBlur={event => {
    if (!event.currentTarget.contains(event.relatedTarget)) reset();
  }}>
    <Search size={16} aria-hidden />
    <input ref={input} role="combobox" aria-label="Find a graph note" placeholder="Find a note…"
      aria-expanded={!!term} aria-autocomplete="list" aria-controls={term ? list : undefined}
      aria-activedescendant={active >= 0 ? list + active : undefined}
      value={query} onChange={event => { setQuery(event.target.value); setIndex(0); }}
      onKeyDown={event => {
        if (event.nativeEvent.isComposing) return;
        event.stopPropagation();
        if (event.key === "Escape") reset();
        if (!matches.length) return;
        if (event.key === "Enter") { event.preventDefault(); pick(matches[active]); }
        if (event.key === "ArrowDown" || event.key === "ArrowUp") {
          event.preventDefault();
          const next = (active + (event.key === "ArrowDown" ? 1 : -1) + matches.length) % matches.length;
          setIndex(next);
          document.getElementById(list + next)?.scrollIntoView?.({ block: "nearest" });
        }
      }} />
    {query && <button type="button" aria-label="Clear graph search" onClick={() => {
      reset(); input.current?.focus();
    }}><X size={14}/></button>}
    {term && <div role="listbox" id={list} aria-label="Matching graph notes">
      {matches.map((node, i) => <div key={node.id} role="option" id={list + i}
        aria-selected={active === i} onMouseDown={event => event.preventDefault()} onClick={() => pick(node)}>
        <strong>{node.name}</strong><small>{folder(node.path)}</small>
      </div>)}
      {!matches.length && <div role="option" aria-selected={false} aria-disabled>No matching notes in view</div>}
    </div>}
  </div>;
}

// The containing pane also handles clicks. Once we open a note, bubbling
// would let it reselect the graph tab when that note was already open.
export function OpenGraphNote({ onOpen }: { onOpen: () => void }) {
  return <button type="button" className="graph-btn-primary" onClick={event => {
    event.stopPropagation();
    onOpen();
  }}>Open note</button>;
}

// Mount only for a selected node. Never render vault markup as HTML.
export function GraphExcerpt({ path }: { path: string }) {
  const [note, setNote] = useState<{ path: string; body: string }>();
  useEffect(() => {
    if (!path || !/\.md$/i.test(path)) return;
    let current = true;
    getAPI().readFile(path).then(text => {
      if (!current) return;
      const body = text.slice(0, 3000).replace(/^---\r?\n[\s\S]*?\r?\n---(?:\r?\n|$)/, "")
        .replace(/^\s*#\s+.*$/m, "").replace(/[[\]*_#\x60]/g, "").replace(/\s+/g, " ").trim();
      setNote({ path, body: body.length > 210 ? body.slice(0, 209) + "…" : body });
    }).catch(() => { if (current) setNote({ path, body: "Preview unavailable" }); });
    return () => { current = false; };
  }, [path]);
  return <>
    {folder(path) && <div className="graph-note-path">{folder(path)}</div>}
    {note?.path === path && note.body && <p className="graph-excerpt">{note.body}</p>}
  </>;
}
