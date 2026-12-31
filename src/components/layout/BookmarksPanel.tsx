import React, { useEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { ArrowDown, ArrowUp, Bookmark, BookmarkPlus, ChevronDown, Columns2, MoreHorizontal, Pencil, Star, StarOff, X } from "lucide-react";
import type { BookmarkEntry } from "../../types";
import { getNoteName } from "../../utils/helpers";
import { previewExcerpt } from "../panels/LinkPreview";
import { BookmarkIcon } from "./BookmarkIcon";
import "./BookmarksPanel.css";

interface BookmarksPanelProps {
  bookmarks: BookmarkEntry[];
  starred: string[];
  activeFilePath: string | null;
  readNote: (path: string) => Promise<string>;
  onAdd: (path: string) => void;
  onEdit: (entry: BookmarkEntry) => void;
  onOpen: (entry: BookmarkEntry, beside: boolean) => void;
  onRemove: (id: string) => void;
  onUnstar: (path: string) => void;
  onMove: (id: string, targetId: string, after: boolean) => void;
  onRenameGroup: (name: string) => void;
}

interface Peek {
  item: BookmarkEntry;
  anchor: HTMLElement;
}

function PeekCard({ item, anchor, read }: Peek & { read: BookmarksPanelProps["readNote"] }) {
  const [text, setText] = useState("");
  useEffect(() => {
    let cancelled = false;
    const timer = window.setTimeout(async () => {
      try {
        const source = await read(item.path);
        if (!cancelled) setText(previewExcerpt(source, item.heading) || "No text to preview");
      } catch {
        if (!cancelled) setText("Preview unavailable");
      }
    }, 300);
    return () => { cancelled = true; window.clearTimeout(timer); };
  }, [item.path, item.heading, read]);
  if (!text || !anchor.isConnected) return null;
  const bounds = anchor.getBoundingClientRect();
  const shell = anchor.closest(".left-sidebar-shell")?.getBoundingClientRect() ?? bounds;
  const width = Math.min(320, window.innerWidth - 20);
  const left = shell.right + width + 22 <= window.innerWidth ? shell.right + 12
    : Math.max(10, shell.left - width - 12);
  const top = Math.max(10, Math.min(bounds.top, window.innerHeight - 192));
  return createPortal(
    <aside className="saved-note-peek" aria-label="Bookmark preview" style={{ left, top, width }}>
      <small>{item.path}</small>
      <strong>{item.title}</strong>
      <p>{text}</p>
    </aside>, document.body,
  );
}

export function BookmarksPanel(props: BookmarksPanelProps) {
  const { bookmarks, starred, activeFilePath, onOpen, onMove } = props;
  const [collapsed, setCollapsed] = useState(new Set<string>());
  const [actions, setActions] = useState("");
  const [peek, setPeek] = useState<Peek | null>(null);
  const dragging = useRef<string | null>(null);
  const [drop, setDrop] = useState<{ id: string; after: boolean } | null>(null);
  const groups = new Map<string, BookmarkEntry[]>();
  for (const item of bookmarks) {
    if (!groups.has(item.group)) groups.set(item.group, []);
    groups.get(item.group)!.push(item);
  }
  const canAdd = activeFilePath && !activeFilePath.startsWith("__");
  const stars: BookmarkEntry[] = starred.map(path => ({
    id: "star:" + path, title: getNoteName(path), path, group: "", createdAt: 0,
  }));

  function group(name: string, entries: BookmarkEntry[], isStarred = false) {
    const label = isStarred ? "Starred" : name || "Saved";
    const groupId = isStarred ? "stars" : "saved:" + name;
    const folded = collapsed.has(groupId);
    return (
      <section key={groupId} aria-label={label} className="saved-group">
        <div className="saved-group-heading">
          <button type="button" aria-expanded={!folded} onClick={() => {
            const next = new Set(collapsed);
            if (!next.delete(groupId)) next.add(groupId);
            setCollapsed(next);
            setPeek(null);
          }}>
            <ChevronDown size={14} /><span>{label}</span><small>{entries.length}</small>
          </button>
          {name && <button type="button" aria-label={"Rename group " + name} title="Rename group"
            onClick={() => props.onRenameGroup(name)}><Pencil size={13} /></button>}
        </div>
        {!folded && entries.map((item, index) => {
          const { id, title, path } = item;
          const note = !item.kind || item.kind === "note";
          const markdown = note && /\.md$/i.test(path) && !/\.excalidraw\.md$/i.test(path);
          const detail = item.kind === "search" ? (item.searchMode === "switcher" ? "Notes" : "Content") + " · " + item.query
            : item.heading ? getNoteName(path) + " › " + item.heading : path;
          const move = (step: number) => {
            const neighbor = entries[index + step];
            if (neighbor && !isStarred) onMove(id, neighbor.id, step > 0);
          };
          const show = (anchor: HTMLElement) => {
            if (markdown && !dragging.current && !actions) setPeek({ item, anchor });
          };
          return <div key={id} className="saved-entry" data-saved-id={id}
            data-drop={drop?.id === id ? drop.after ? "after" : "before" : undefined}
            onDragOver={event => {
              if (!dragging.current || dragging.current === id || isStarred) return;
              event.preventDefault();
              event.stopPropagation();
              event.dataTransfer.dropEffect = "move";
              const rect = event.currentTarget.getBoundingClientRect();
              const after = event.clientY > rect.top + rect.height / 2;
              if (drop?.id !== id || drop.after !== after) setDrop({ id, after });
            }}
            onDrop={event => {
              if (!dragging.current || isStarred) return;
              event.preventDefault();
              event.stopPropagation();
              const rect = event.currentTarget.getBoundingClientRect();
              onMove(dragging.current, id, event.clientY > rect.top + rect.height / 2);
              dragging.current = null;
              setDrop(null);
            }}>
            <div className="saved-row" data-current={note && activeFilePath === path} data-expanded={actions === id}>
              <button type="button" className="saved-open" title={markdown ? undefined : item.query ?? path}
                draggable={!isStarred}
                onDragStart={event => {
                  dragging.current = id;
                  setPeek(null);
                  event.dataTransfer.effectAllowed = "move";
                  event.dataTransfer.setData("application/x-openonyx-bookmark", id);
                }}
                onDragEnd={() => { dragging.current = null; setDrop(null); }}
                onMouseEnter={event => show(event.currentTarget)}
                onMouseLeave={() => setPeek(null)}
                onFocus={event => { if (event.currentTarget.matches(":focus-visible")) show(event.currentTarget); }}
                onBlur={() => setPeek(null)}
                onKeyDown={event => {
                  if (!isStarred && event.altKey && ["ArrowUp", "ArrowDown"].includes(event.key)) {
                    event.preventDefault();
                    event.stopPropagation();
                    setPeek(null);
                    move(event.key === "ArrowUp" ? -1 : 1);
                  }
                }}
                onClick={event => { setPeek(null); onOpen(item, markdown && (event.ctrlKey || event.metaKey)); }}>
                {isStarred ? <Star size={16} /> : <BookmarkIcon target={item} icon={item.icon} />}
                <span><strong>{title}</strong><small>{detail}</small></span>
              </button>
              {markdown && <button type="button" className="saved-action" aria-label={"Open " + title + " beside"}
                title="Open beside" onClick={() => onOpen(item, true)}><Columns2 size={15} /></button>}
              {isStarred
                ? <button type="button" className="saved-action" aria-label={"Unstar " + title}
                    title="Unstar" onClick={() => props.onUnstar(path)}><StarOff size={15} /></button>
                : <button type="button" className="saved-action" aria-label={"Actions for " + title} title="Bookmark actions"
                    aria-expanded={actions === id} onClick={() => setActions(actions === id ? "" : id)}>
                    <MoreHorizontal size={16} /></button>}
            </div>
            {actions === id && <div className="saved-actions" role="group" aria-label="Bookmark actions">
              <button type="button" onClick={() => props.onEdit(item)}><Pencil size={13} />Edit</button>
              <button type="button" aria-label="Move up" title="Move up (Alt + ↑)" disabled={!index}
                onClick={() => move(-1)}><ArrowUp size={15} /></button>
              <button type="button" aria-label="Move down" title="Move down (Alt + ↓)" disabled={index === entries.length - 1}
                onClick={() => move(1)}><ArrowDown size={15} /></button>
              <button type="button" aria-label={"Remove " + title + " bookmark"} title="Remove bookmark"
                onClick={() => { setActions(""); props.onRemove(id); }}><X size={15} /></button>
            </div>}
          </div>;
        })}
      </section>
    );
  }

  return (
    <div className="saved-panel" onScroll={() => setPeek(null)}
      onKeyDown={event => {
        if (event.key === "Escape" && (peek || actions)) {
          event.stopPropagation();
          setPeek(null);
          setActions("");
        }
      }}>
      {canAdd && <button type="button" className="saved-add" onClick={() => props.onAdd(activeFilePath!)}>
        <BookmarkPlus size={16} />Bookmark current note
      </button>}
      {!bookmarks.length && !stars.length && <div className="saved-empty">
        <Bookmark size={25} strokeWidth={1.5} /><strong>No bookmarks yet</strong>
        <span>Save a note or folder from the Library menu, or bookmark a search.</span>
      </div>}
      {stars.length > 0 && group("", stars, true)}
      {[...groups].map(([name, entries]) => group(name, entries))}
      {peek && <PeekCard key={peek.item.id} {...peek} read={props.readNote} />}
    </div>
  );
}
