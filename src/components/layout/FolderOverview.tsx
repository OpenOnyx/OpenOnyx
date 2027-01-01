import React, { useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import { ChevronRight, Folder, Grid2X2, List, Plus, X } from "lucide-react";
import type { FileEntry } from "../../types";
import { getAPI } from "../../utils/api";
import "./FolderOverview.css";

export function folderEntries(entries: FileEntry[], path: string) {
  let children = entries;
  let current = "";
  for (const name of path.split("/").filter(Boolean)) {
    current = current ? current + "/" + name : name;
    const folder = children.find(item => item.isDirectory && item.path === current);
    if (!folder) return null;
    children = folder.children ?? [];
  }
  const folders = children.filter(e => e.isDirectory).sort((a,b) => a.name.localeCompare(b.name));
  const notes = children.filter(e => !e.isDirectory && /\.md$/i.test(e.name) && !/\.excalidraw\.md$/i.test(e.name))
    .sort((a,b) => b.modifiedAt - a.modifiedAt || a.name.localeCompare(b.name));
  return { folders, notes };
}

function NotePreview({ entry, open }: { entry: FileEntry; open(): void }) {
  const ref = useRef<HTMLButtonElement>(null);
  const [excerpt, setExcerpt] = useState("");
  useEffect(() => {
    let disposed = false;
    const observer = new IntersectionObserver(events => {
      if (disposed || !events.some(e => e.isIntersecting)) return;
      observer.disconnect();
      void getAPI().readFile(entry.path).then(text => {
        if (disposed) return;
        setExcerpt(text.slice(0,4096).replace(/^\uFEFF?---\r?\n[\s\S]*?\r?\n---\s*/, "")
          .replace(/^# .*(\r?\n|$)/m,"").replace(/[#*_~`]/g,"").replace(/\s+/g," ").trim().slice(0,200) || "Empty note");
      }).catch(() => { if (!disposed) setExcerpt("Preview unavailable"); });
    });
    observer.observe(ref.current!);
    return () => { disposed = true; observer.disconnect(); };
  }, [entry.path,entry.modifiedAt]);
  return <button type="button" ref={ref} className="folder-page" onClick={open}>
    <strong>{entry.name.replace(/\.md$/i,"")}</strong>
    <span>{excerpt}</span>
    <time>{entry.modifiedAt ? new Date(entry.modifiedAt).toLocaleDateString(undefined,{day:"numeric",month:"short",year:"numeric"}) : ""}</time>
  </button>;
}

interface Props {
  entries: FileEntry[]; initial: string;
  close(): void; open(path: string): void; create(folder: string): void;
}
export function FolderOverview({ entries, initial, close, open, create }: Props) {
  const ref = useRef<HTMLDialogElement>(null);
  const [path, setPath] = useState(initial);
  const [list, setList] = useState(() => localStorage.getItem("openonyx.folder-view") === "list");
  const data = useMemo(() => folderEntries(entries, path), [entries,path]);
  const parts = path.split("/").filter(Boolean);
  useLayoutEffect(() => {
    const dialog = ref.current!;
    dialog.showModal();
    return () => dialog.close();
  }, []);
  useLayoutEffect(() => { ref.current?.querySelector("main")?.scrollTo(0,0); }, [path]);
  return <dialog className="oo-folder-view motion-dialog" aria-label="Folder overview" ref={ref}
    onCancel={close} onKeyDown={e => e.stopPropagation()}>
    <header>
      <nav aria-label="Folder location">
        {["Library",...parts].map((name,i) => <React.Fragment key={i}>
          {i > 0 && <ChevronRight size={14}/>}
          <button type="button" disabled={i===parts.length} onClick={() => setPath(parts.slice(0,i).join("/"))}>{name}</button>
        </React.Fragment>)}
      </nav>
      <button type="button" aria-label="Close overview" onClick={close}><X size={18}/></button>
    </header>
    <main>
      <div className="folder-heading">
        <h2>{parts[parts.length-1] || "Library"}</h2>
        <button type="button" disabled={!data} onClick={() => {close();create(path);}}><Plus size={16}/>New note</button>
      </div>
      {!data ? <p>This folder is no longer available.</p> : <>
        {data.folders.length > 0 && <div className="folder-dirs">{data.folders.map(f =>
          <button type="button" key={f.path} onClick={() => setPath(f.path)}><Folder size={17}/>{f.name}</button>)}</div>}
        <div className="folder-modes"><span>{data.notes.length} {data.notes.length === 1 ? "note" : "notes"} · Recently edited</span>
          {[Grid2X2,List].map((Icon,i) => <button type="button" aria-label={i ? "List view" : "Grid view"} aria-pressed={list === !!i}
            key={i} onClick={() => {setList(!!i);localStorage.setItem("openonyx.folder-view",i ? "list" : "grid");}}><Icon size={16}/></button>)}
        </div>
        {!data.notes.length && <p>No notes directly in this folder.</p>}
        <div className={list ? "folder-pages as-list" : "folder-pages"}>{data.notes.map(n =>
          <NotePreview key={n.path} entry={n} open={() => { close();open(n.path); }}/>)}</div>
      </>}
    </main>
  </dialog>;
}
