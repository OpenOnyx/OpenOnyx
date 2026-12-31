import React, { useId, useLayoutEffect, useMemo, useRef, useState } from "react";
import { Check, ChevronRight, Folder, FolderPlus, Search, X } from "lucide-react";
import type { FileEntry } from "../../types";
import "./movePicker.css";

const parent = (path: string) => path.slice(0, Math.max(0, path.lastIndexOf("/")));
const join = (path: string, name: string) => path ? path + "/" + name : name;
const nameOf = (path: string) => path.split("/").pop() || "Vault root";

export function moveTargets(entries: FileEntry[], source: string, added: string[] = []) {
  const folders = new Set([""]);
  const occupied = new Set<string>();
  function walk(items: FileEntry[]) {
    for (const item of items) {
      occupied.add(item.path.toLowerCase());
      if (!item.isDirectory || item.path === source || item.path.startsWith(source + "/")) continue;
      folders.add(item.path);
      if (item.children) walk(item.children);
    }
  }
  walk(entries);
  for (const path of added) {
    folders.add(path);
    occupied.add(path.toLowerCase());
  }
  return { folders, occupied };
}

export function folderNameError(value: string) {
  if (!value.trim() || /[. ]$/.test(value) || /[\\/:*?"<>|\u0000-\u001f]/.test(value) ||
      /^(con|prn|aux|nul|com[1-9]|lpt[1-9])(?:\.|$)/i.test(value)) return "Choose a valid folder name.";
  return "";
}

type Props = {
  vault: string;
  source: string;
  entries: FileEntry[];
  exists: (path: string) => Promise<boolean>;
  create: (path: string) => Promise<void>;
  move: (from: string, to: string) => Promise<void>;
  current: () => boolean;
  close: () => void;
};

function readRecent(key: string): string[] {
  try {
    const value = JSON.parse(localStorage.getItem(key) || "[]");
    return Array.isArray(value) ? Array.from(new Set<string>(value.filter(s => typeof s === "string"))).slice(0, 4) : [];
  } catch { return []; }
}

export function MovePicker({ vault, source, entries, exists, create, move, current, close }: Props) {
  const key = "openonyx.move-folders." + vault;
  const id = useId();
  const dialog = useRef<HTMLDialogElement>(null);
  const input = useRef<HTMLInputElement>(null);
  const [recent] = useState(() => readRecent(key));
  const [added, setAdded] = useState<string[]>([]);
  const [hidden, setHidden] = useState(new Set<string>());
  const [query, setQuery] = useState("");
  const [creating, setCreating] = useState<string | null>(null);
  const [pending, setPending] = useState(false);
  const [error, setError] = useState("");
  const [picked, setPicked] = useState<string | null>(null);
  const [fromTree, setFromTree] = useState(false);
  const { folders, occupied } = useMemo(() => moveTargets(entries, source, added), [entries, source, added]);
  const term = query.trim().toLowerCase();
  const { rows, count } = useMemo(() => {
    const last = term ? [] : recent.filter(p => folders.has(p) && p !== parent(source));
    const paths = Array.from(folders).filter(p => {
      if (term) return (p || "Vault root").toLowerCase().includes(term);
      for (let a = parent(p); a; a = parent(a)) if (hidden.has(a)) return false;
      return true;
    });
    return { rows: [...last, ...paths], count: last.length };
  }, [term, recent, folders, hidden, source]);
  const selected = picked !== null && rows.includes(picked) ? picked : rows[0];
  const index = fromTree ? rows.lastIndexOf(selected) : rows.indexOf(selected);
  const target = selected === undefined ? "" : join(selected, nameOf(source));
  const conflict = target && source !== target && occupied.has(target.toLowerCase());
  const disabled = !target || source === target || pending || !!conflict;
  const creationParent = selected ?? "";
  const children = useMemo(() => new Set(Array.from(folders, parent)), [folders]);

  useLayoutEffect(() => {
    const node = dialog.current!;
    const opener = document.activeElement;
    node.showModal();
    input.current?.focus();
    return () => {
      node.close();
      if (opener instanceof HTMLElement && opener.isConnected) opener.focus({ preventScroll: true });
    };
  }, []);
  useLayoutEffect(() => {
    document.getElementById(id + index)?.scrollIntoView?.({ block: "nearest" });
  }, [index, id, query]);

  function expand(path: string) {
    setHidden(prev => {
      const next = new Set(prev);
      if (!next.delete(path)) next.add(path);
      return next;
    });
  }
  function select(path: string, i = rows.lastIndexOf(path)) {
    setFromTree(i >= count);
    setPicked(path);
    setError("");
    input.current?.focus();
  }
  async function submit() {
    if (pending || !current()) return;
    const name = creating?.trim();
    if (creating === null && disabled) return;
    if (creating !== null && folderNameError(name!)) return setError(folderNameError(name!));
    const path = creating !== null ? join(creationParent, name!) : target;
    setPending(true);
    setError("");
    try {
      if (occupied.has(path.toLowerCase()) || await exists(path)) {
        setError("That name is already taken in this folder.");
        return;
      }
      if (!current()) return;
      if (creating !== null) {
        await create(path);
        if (!current()) return;
        setAdded(prev => [...prev, path]);
        setCreating(null);
        setHidden(new Set());
        setQuery("");
        setPicked(path);
        requestAnimationFrame(() => input.current?.focus());
      } else {
        await move(source, path);
        if (!current()) return;
        try { localStorage.setItem(key, JSON.stringify([selected, ...recent.filter(x => x !== selected)].slice(0, 4))); }
        catch { /* Recent destinations are optional. */ }
        close();
      }
    } catch {
      setError(creating !== null ? "Could not create this folder." : "Could not move this item. Check the destination.");
    } finally { setPending(false); }
  }

  return <dialog ref={dialog} className="move-picker" aria-labelledby={id + "title"}
    onCancel={e => { e.preventDefault(); if (!pending) close(); }}
    onKeyDown={e => {
      e.stopPropagation();
      if (e.nativeEvent.isComposing) return;
      if (e.key === "Escape") {
        e.preventDefault();
        if (pending) return;
        if (creating !== null) { setCreating(null); setError(""); input.current?.focus(); }
        else close();
      }
      if (e.key === "Enter" && e.repeat) e.preventDefault();
    }}>
    <form onSubmit={e => { e.preventDefault(); void submit(); }}>
      <header><h2 id={id + "title"}>Move “{nameOf(source)}”</h2>
        <button type="button" disabled={pending} aria-label="Close" onClick={close}><X size={17}/></button></header>
      <label className="move-query"><Search size={16}/><input ref={input} type="text" role="combobox"
        aria-label="Search folders" aria-controls={id} aria-expanded="true" autoComplete="off"
        aria-activedescendant={index >= 0 ? id + index : undefined}
        placeholder="Search folders…" value={query} disabled={creating !== null || pending}
        onChange={e => { setQuery(e.target.value); setPicked(null); setFromTree(false); setError(""); }}
        onKeyDown={e => {
          if (e.nativeEvent.isComposing || !rows.length) return;
          if (e.key === "ArrowUp" || e.key === "ArrowDown") {
            e.preventDefault();
            const i = (index + (e.key === "ArrowUp" ? -1 : 1) + rows.length) % rows.length;
            select(rows[i], i);
          } else if (!query && (e.key === "ArrowRight" || e.key === "ArrowLeft") && selected) {
            e.preventDefault();
            if (children.has(selected) && hidden.has(selected) === (e.key === "ArrowRight")) expand(selected);
            else if (e.key === "ArrowLeft") select(parent(selected));
          }
        }}/></label>
      <div role="listbox" id={id} aria-label="Destinations" className="move-destinations">
        {!rows.length && <p>No matching folders</p>}
        {rows.map((path, i) => <React.Fragment key={(i < count ? "recent-" : "folder-") + path}>
          {count > 0 && i === 0 && <small>Recent</small>}
          {i === count && !term && <small>All folders</small>}
          <div className="move-row" style={{ paddingInlineStart: !term && i >= count && path ? Math.min(5, path.split("/").length - 1) * 15 : 0 }}>
            {!term && i >= count && path && children.has(path) ?
              <button type="button" tabIndex={-1} disabled={pending || creating !== null} aria-label={(hidden.has(path) ? "Expand " : "Collapse ") + path}
                onClick={() => expand(path)}><ChevronRight size={14} style={{ transform: hidden.has(path) ? "" : "rotate(90deg)" }}/></button> : <i/>}
            <button type="button" id={id + i} role="option" tabIndex={-1} aria-selected={index === i}
              aria-label={path || "Vault root"} title={path || "Vault root"} disabled={pending || creating !== null}
              onClick={() => select(path, i)}>
              <Folder size={16}/><span>{term || i < count ? path || "Vault root" : nameOf(path)}</span>
              {path === parent(source) && <small>Current</small>}{index === i && <Check size={15}/>}
            </button>
          </div>
        </React.Fragment>)}
      </div>
      <p className="move-location" title={creationParent}>To &nbsp; {creationParent || "Vault root"}</p>
      {creating !== null && <input aria-label="New folder name" autoFocus placeholder="Folder name"
        value={creating} disabled={pending} onChange={e => { setError(""); setCreating(e.target.value); }}/>}
      {(error || (conflict && creating === null)) && <p role="alert">{error || "An item with this name already exists here."}</p>}
      <footer>
        {creating === null && <button type="button" disabled={pending}
          onClick={() => { setCreating(""); setError(""); }}><FolderPlus size={16}/>New folder</button>}
        <button type="button" disabled={pending} onClick={() => {
          if (creating === null) close();
          else { setCreating(null); setError(""); requestAnimationFrame(() => input.current?.focus()); }
        }}>Cancel</button>
        <button type="submit" disabled={creating !== null ? pending || !creating.trim() : disabled}>
          {creating === null ? "Move" : "Create folder"}</button>
      </footer>
    </form>
  </dialog>;
}
