import React, { useEffect, useMemo, useRef, useState } from "react";
import { Check, ChevronDown, FileText, Folder, FolderPlus, Grid2X2, List, Plus, Search, SlidersHorizontal, X } from "lucide-react";
import type { FileEntry } from "../../types";
import { getAPI } from "../../utils/api";
import { folderTabName } from "../../utils/folderTabs";
import { readStudioPreference, writeStudioPreference } from "../../utils/studioTools";
import "./FolderOverview.css";
import { FolderPins, useFolderPins } from "./FolderPins";
import { accentStyle, FolderDesigner, FolderTitle, parseDesign, type FolderDesign } from "./FolderDesign";

const byName = new Intl.Collator(undefined, { numeric: true, sensitivity: "base" });
const date = new Intl.DateTimeFormat(undefined, { day: "numeric", month: "short", year: "numeric" });
type Sort = "recent" | "name" | "oldest";

export function folderEntries(entries: FileEntry[], path: string, query = "", sort: Sort = "recent") {
  let children = entries;
  let current = "";
  for (const name of path.split("/").filter(Boolean)) {
    current = current ? current + "/" + name : name;
    const folder = children.find(item => item.isDirectory && item.path === current);
    if (!folder) return null;
    children = folder.children ?? [];
  }
  const term = query.trim().toLowerCase();
  const visible = children.filter(entry => entry.name.toLowerCase().includes(term));
  const folders = visible.filter(e => e.isDirectory).sort((a,b) => byName.compare(a.name, b.name));
  const notes = visible.filter(e => !e.isDirectory && /\.md$/i.test(e.name) && !/\.excalidraw\.md$/i.test(e.name))
    .sort((a,b) => (sort === "name" ? 0 : (sort === "oldest" ? 1 : -1) * (a.modifiedAt - b.modifiedAt))
      || byName.compare(a.name, b.name));
  return { folders, notes };
}

export function noteExcerpt(source: string) {
  return source.slice(0, 4096).replace(/^\uFEFF?---\r?\n[\s\S]*?\r?\n---\s*/, "")
    .replace(/^# .*(\r?\n|$)/m, "").replace(/^\s*\|?[\s|:-]+\|[ |:-]*$/gm, "")
    .replace(/!?\[\[([^\]|]*\|)?([^\]]+)]]/g, "$2").replace(/\[([^\]]+)\]\([^)]+\)/g, "$1")
    .replace(/[#*_~\x60]/g, "").replace(/\s*\|\s*/g, " · ").replace(/\s+/g, " ").trim().slice(0, 200);
}

function NotePreview({ entry, list, compact, open }: { entry: FileEntry; list: boolean; compact: boolean; open(): void }) {
  const ref = useRef<HTMLButtonElement>(null);
  const [excerpt, setExcerpt] = useState("");
  const preview = !compact && !list;
  useEffect(() => {
    if (!preview) return;
    let disposed = false;
    const load = () => {
      void getAPI().readFile(entry.path).then(text => {
        if (!disposed) setExcerpt(noteExcerpt(text) || "Empty note");
      }).catch(() => { if (!disposed) setExcerpt("Preview unavailable"); });
    };
    const observer = typeof IntersectionObserver === "undefined" ? null : new IntersectionObserver(events => {
      if (disposed || !events.some(e => e.isIntersecting)) return;
      observer?.disconnect();
      load();
    });
    if (observer) observer.observe(ref.current!);
    else load();
    return () => { disposed = true; observer?.disconnect(); };
  }, [entry.path, entry.modifiedAt, preview]);
  const name = entry.name.replace(/\.md$/i, "");
  return <button type="button" ref={ref} className="folder-page" onClick={open} aria-label={name} title={name}>
    {list && <FileText size={17} aria-hidden="true" />}
    <strong>{name}</strong>
    {preview && <span>{excerpt}</span>}
    <time>{entry.modifiedAt && Number.isFinite(new Date(entry.modifiedAt).valueOf()) ? date.format(entry.modifiedAt) : ""}</time>
  </button>;
}

interface Props {
  entries: FileEntry[];
  path: string;
  vault: string;
  navigate(path: string, separate?: boolean): void;
  open(path: string): void;
  create(folder: string): void;
  createFolder(folder: string): void;
}

function preferredList(key: string) {
  const value = readStudioPreference<unknown>(key, null);
  if (typeof value === "boolean") return value;
  try { return localStorage.getItem("openonyx.folder-view") !== "grid"; }
  catch { return true; }
}

export function FolderOverview({ entries, path, vault, navigate, open, create, createFolder }: Props) {
  const key = "folder." + JSON.stringify([vault, path]);
  const [list, setList] = useState(() => preferredList(key + ".list"));
  const [sort, setSort] = useState<Sort>(() => {
    const value = readStudioPreference<unknown>(key + ".sort", null);
    return value === "name" || value === "oldest" ? value : "recent";
  });
  const [editing, setEditing] = useState(false);
  const customize = useRef<HTMLButtonElement>(null);
  const [design, setDesign] = useState(() => parseDesign(readStudioPreference(key + ".design", null)));
  const update = (patch: Partial<FolderDesign>) => {
    const next = { ...design, ...patch };
    setDesign(next);
    writeStudioPreference(key + ".design", next);
  };
  const { pins, save, control } = useFolderPins(key);
  const searchButton = useRef<HTMLButtonElement>(null);
  const [searching, setSearching] = useState(false);
  const searchLabel = searching ? "Close search" : "Find in this folder";
  const customizeLabel = editing ? "Done" : "Customize";
  const [query, setQuery] = useState("");
  const [limit, setLimit] = useState(60);
  const closeSearch = () => {
    setSearching(false);
    setQuery("");
    setLimit(60);
    searchButton.current?.focus();
  };
  const data = useMemo(() => folderEntries(entries, path, query, sort), [entries, path, query, sort]);
  const parts = path.split("/").filter(Boolean);
  const title = folderTabName(path);
  const follow = (e: React.MouseEvent, target: string) => navigate(target, e.metaKey || e.ctrlKey);
  const directory = (folder: FileEntry) => (
    <div className="folder-item" key={folder.path}>
      <button type="button" className="folder-link" title={folder.name} aria-label={folder.name}
        onClick={e => follow(e, folder.path)} onAuxClick={e => { if (e.button === 1) navigate(folder.path, true); }}>
        <Folder size={17} aria-hidden="true" /><span>{folder.name}</span><small>{folder.children?.length ?? 0}</small>
      </button>
      {control(folder)}
    </div>
  );
  return <section className="oo-folder-view" aria-label="Folder overview" style={accentStyle(design.accent)}
    data-compact={design.compact} onKeyDown={event => {
      if (event.key !== "Escape") return;
      if (searching) {
        event.preventDefault();
        event.stopPropagation();
        closeSearch();
      } else if (editing) {
        event.preventDefault();
        event.stopPropagation();
        setEditing(false);
        customize.current?.focus();
      }
    }}>
    <div className="folder-sheet">
      <header className="folder-top">
        {data && searching ? <label className="folder-search">
          <Search size={16} aria-hidden="true" />
          <input type="search" autoFocus value={query} placeholder="Find in this folder…" aria-label="Find in this folder"
            onChange={e => { setQuery(e.target.value); setLimit(60); }} />
        </label> : <nav aria-label="Folder location">
          {["Library", ...parts].map((name, i) => <span className="folder-crumb" key={i}>
            {i === parts.length && design.icon === "Folder" && <Folder size={15} aria-hidden="true" />}
            <button type="button" title={name} disabled={i === parts.length} aria-current={i === parts.length ? "page" : undefined}
              onClick={e => follow(e, parts.slice(0, i).join("/"))}>{name}</button>
            {i < parts.length && <span aria-hidden="true">/</span>}
          </span>)}
        </nav>}
        {data && <div className="folder-actions">
          <button type="button" ref={searchButton} title={searchLabel} aria-label={searchLabel}
            aria-expanded={searching} onClick={() => searching ? closeSearch() : setSearching(true)}>
            {searching ? <X size={16}/> : <Search size={16}/>}
          </button>
          <button type="button" className="folder-customize" aria-label={customizeLabel} title={customizeLabel}
            ref={customize} aria-expanded={editing}
            onClick={() => setEditing(!editing)}>{editing ? <Check size={16}/> : <SlidersHorizontal size={15}/>}
            <span>{customizeLabel}</span>
          </button>
          <button type="button" title="New folder" aria-label="New folder" onClick={() => createFolder(path)}><FolderPlus size={18}/></button>
          <button type="button" className="folder-new" onClick={() => create(path)}><Plus size={17}/>New note</button>
        </div>}
      </header>
      <FolderTitle design={design} title={title} />
      {data && editing && <FolderDesigner design={design} update={update} />}
      {!data ? <p role="status">This folder is no longer available. <button onClick={() => navigate("")}>Open Library</button></p> : <>
        <div className="folder-sections">
          {design.sections.filter(name => query.trim() || !design.hidden.includes(name)).map(name => {
            if (name === "Pinned") {
              if (!pins.length || query.trim()) return null;
              return <FolderPins key={name} pins={pins} items={[...data.folders, ...data.notes]} save={save}
                open={(entry, e) => entry.isDirectory ? follow(e, entry.path) : open(entry.path)} />;
            }
            if (name === "Folders") return !data.folders.length ? null : <section className="folder-section folder-collection" key={name}>
              <h2>Folders</h2>
              <div className="folder-dirs">{data.folders.map(directory)}</div>
            </section>;
            return <section className="folder-section folder-notes" key={name}>
              <div className="folder-tools">
                <h2>Notes <small>{data.notes.length}</small></h2>
                <label className="folder-sort">
                  <select value={sort} aria-label="Sort notes" onChange={e => {
                    const next = e.target.value as Sort;
                    setSort(next); writeStudioPreference(key + ".sort", next);
                  }}>
                    <option value="recent">Recently edited</option><option value="name">Name</option><option value="oldest">Oldest first</option>
                  </select>
                  <ChevronDown size={14} aria-hidden="true" />
                </label>
                <div className="folder-modes" role="group" aria-label="Note layout">
                  {[Grid2X2, List].map((Icon, i) => <button type="button" key={i} aria-label={i ? "List view" : "Grid view"}
                    title={i ? "List view" : "Grid view"} aria-pressed={list === !!i}
                    onClick={() => { setList(!!i); writeStudioPreference(key + ".list", !!i); }}><Icon size={16}/></button>)}
                </div>
              </div>
              {!data.notes.length && <p role="status">{query.trim() ? "No matching notes here." : "No notes directly in this folder."}</p>}
              <div className={list ? "folder-pages as-list" : "folder-pages"}>{data.notes.slice(0, limit).map(n =>
                <div key={n.path} className="folder-item">
                  <NotePreview entry={n} list={list} compact={design.compact} open={() => open(n.path)} />
                  {control(n)}
                </div>)}</div>
              {data.notes.length > limit && <button type="button" onClick={() => setLimit(limit + 60)}>Show more notes</button>}
            </section>;
          })}
        </div>
        {!query.trim() && design.hidden.includes("Notes") && (design.hidden.includes("Folders") || !data.folders.length)
          && (design.hidden.includes("Pinned") || ![...data.notes, ...data.folders].some(f => pins.includes(f.path))) &&
          <p role="status">Use Customize to show sections, or search for a note.</p>}
      </>}
    </div>
  </section>;
}
