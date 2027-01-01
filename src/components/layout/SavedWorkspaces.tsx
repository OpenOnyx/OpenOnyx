import React, { useMemo, useRef, useState, useSyncExternalStore } from "react";
import { folderTabPath } from "../../utils/folderTabs";
import { WorkspacePreview } from "./WorkspacePreview";
import type { FileEntry } from "../../types";
import { Plus, Trash2 } from "lucide-react";
import { layoutNotes, type SavedWorkspace } from "../../utils/savedWorkspaces";

export type WorkspaceActions = {
  vault: string;
  files?: FileEntry[];
  capture: (name: string) => SavedWorkspace;
  restore: (workspace: SavedWorkspace, notes: ReadonlyMap<string, unknown>) => void;
};

function subscribe(refresh: () => void) {
  window.addEventListener("storage", refresh);
  window.addEventListener("studio:workspaces", refresh);
  return () => {
    window.removeEventListener("storage", refresh);
    window.removeEventListener("studio:workspaces", refresh);
  };
}

function read(key: string) {
  try { return localStorage.getItem(key) ?? "[]"; }
  catch { return null; }
}

function parse(raw: string | null) {
  try {
    const saved: SavedWorkspace[] = JSON.parse(raw ?? "null");
    if (!Array.isArray(saved)) return null;
    return saved.map(item => {
      if (typeof item?.name !== "string" || !item.name.trim()) throw new Error();
      return { item, count: layoutNotes(item.layout).length };
    });
  } catch { return null; }
}

export function SavedWorkspaces({ actions, notes }: {
  actions: WorkspaceActions; notes: ReadonlyMap<string, unknown>;
}) {
  const key = "openonyx.studio.workspaces." + actions.vault;
  const raw = useSyncExternalStore(subscribe, () => read(key));
  const entries = useMemo(() => parse(raw), [raw]);
  const available = useMemo(() => {
    const all = new Map(notes);
    all.set(folderTabPath(""), true);
    const collect = (files: FileEntry[]) => {
      for (const f of files) {
        if (f.isDirectory) {
          all.set(folderTabPath(f.path), f);
          collect(f.children ?? []);
        }
        else if (/\.pdf$/i.test(f.path)) all.set(f.path, f);
      }
    };
    collect(actions.files ?? []);
    return all;
  },[notes, actions.files]);
  const [name, setName] = useState("");
  const [remove, setRemove] = useState<string>();
  const [error, setError] = useState("");
  const field = useRef<HTMLInputElement>(null);

  function run(action: () => void) {
    setError("");
    try { action(); }
    catch (reason) {
      setError(reason instanceof Error ? reason.message : "Could not open this workspace.");
    }
  }

  function write(items: SavedWorkspace[]) {
    if (read(key) !== raw) throw new Error("Your workspaces changed. Try again.");
    try { localStorage.setItem(key, JSON.stringify(items)); }
    catch { throw new Error("Could not save workspaces on this device."); }
    window.dispatchEvent(new Event("studio:workspaces"));
    setRemove(undefined);
    field.current?.focus();
  }

  if (!entries) return <p role="alert">Saved workspaces are unavailable on this device.</p>;
  const items = entries.map(entry => entry.item);
  return (
    <div className="nt-workspaces">
      <form onSubmit={event => {
        event.preventDefault();
        if (!name.trim()) return;
        run(() => {
          const title = name.trim();
          if (items.some(item => item.name.toLowerCase() === title.toLowerCase())) {
            throw new Error("Choose a different workspace name.");
          }
          const snapshot = actions.capture(title);
          if (layoutNotes(snapshot.layout).some(path => !available.has(path))) {
            throw new Error("Wait for all open notes to appear in this vault.");
          }
          write([snapshot, ...items]);
          setName("");
        });
      }}>
        <input ref={field} aria-label="Workspace name" placeholder="Name this workspace…" maxLength={64}
          value={name} onChange={event => setName(event.target.value)} />
        <button type="submit" disabled={!name.trim()}><Plus size={16} />Save</button>
      </form>
      {error && <p role="alert">{error}</p>}
      {!entries.length && <p>Save open Markdown notes, PDFs, folder dashboards, splits and sidebars for this vault on this device.</p>}
      {entries.map(({ item, count }) => (
        <div className="nt-workspace" key={item.name}>
          <button type="button" className="nt-row" title={"Open " + item.name}
            onKeyDown={event => {
              if (!["ArrowDown","ArrowUp"].includes(event.key)) return;
              event.preventDefault();
              const rows = Array.from(event.currentTarget.closest(".nt-workspaces")!.querySelectorAll<HTMLButtonElement>(".nt-row"));
              const offset = event.key === "ArrowDown" ? 1 : -1;
              rows[(rows.indexOf(event.currentTarget) + rows.length + offset) % rows.length]?.focus();
            }}
            onClick={() => run(() => actions.restore(item, available))}>
            <WorkspacePreview item={item}/>
            <span className="nt-folder">{count} {count === 1 ? "tab" : "tabs"}</span>
          </button>
          {remove === item.name ? <>
            <button type="button" autoFocus onClick={() => setRemove(undefined)}>Cancel</button>
            <button type="button" aria-label={"Confirm removal of " + item.name}
              onClick={() => run(() => write(items.filter(other => other !== item)))}>Remove</button>
          </> : (
            <button type="button" aria-label={"Remove workspace " + item.name} title="Remove saved workspace"
              onClick={() => setRemove(item.name)}><Trash2 size={15} /></button>
          )}
        </div>
      ))}
    </div>
  );
}
