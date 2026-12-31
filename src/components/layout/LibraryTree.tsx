import React, { useMemo, useRef, useState } from "react";
import { ChevronDown, ChevronRight, FileText, Folder, FolderOpen, PanelsTopLeft, Star } from "lucide-react";
import { FilePdfIcon } from "@phosphor-icons/react/dist/csr/FilePdf";
import type { FileEntry } from "../../types";
import { getNoteName } from "../../utils/helpers";
import "./LibraryTree.css";

export function parentFolder(path: string) {
  return path.slice(0, Math.max(0, path.lastIndexOf("/")));
}

// One post-order pass over the supported, filtered entries for both views.
export function folderCounts(entries: FileEntry[]) {
  const counts = new Map<string, number>();
  function visit(children: FileEntry[]): number {
    let total = 0;
    for (const child of children) {
      if (!child.isDirectory) {
        total++;
        continue;
      }
      const count = visit(child.children ?? []);
      counts.set(child.path, count);
      total += count;
    }
    return total;
  }
  const total = visit(entries);
  return { counts, total };
}

interface LibraryTreeProps {
  entries: FileEntry[];
  counts: Map<string, number>;
  expanded: Set<string>;
  activePath: string | null;
  starredNotes: string[];
  destination: string;
  dragging: string | null;
  dropTarget: string | null;
  renamePath: string | null;
  renameForm: React.ReactNode;
  onToggle: (path: string) => void;
  onOpen: (path: string) => void;
  onContext: (event: React.MouseEvent, path: string, directory: boolean) => void;
  onDragStart: (event: React.DragEvent, path: string) => void;
  onDragEnd: () => void;
  onDragOver: (event: React.DragEvent, path: string) => void;
  onDragLeave: () => void;
  onDrop: (event: React.DragEvent, path: string) => void;
}

export function LibraryTree({
  entries, counts, expanded, activePath, starredNotes, destination, dragging, dropTarget, renamePath, renameForm,
  onToggle, onOpen, onContext, onDragStart, onDragEnd, onDragOver, onDragLeave, onDrop,
}: LibraryTreeProps) {
  const [cursor, setCursor] = useState<string | null>(null);
  const stars = useMemo(() => new Set(starredNotes), [starredNotes]);
  const rows = useRef(new Map<string, HTMLDivElement>());
  const visible = useMemo(() => {
    const paths: string[] = [];
    function visit(items: FileEntry[]) {
      for (const item of items) {
        paths.push(item.path);
        if (item.children && expanded.has(item.path)) visit(item.children);
      }
    }
    visit(entries);
    return paths;
  }, [entries, expanded]);
  const tabStop = cursor && visible.includes(cursor) ? cursor
    : activePath && visible.includes(activePath) ? activePath : visible[0];

  function renderRows(items: FileEntry[], level: number): React.ReactNode {
    return items.map(({ path, name, isDirectory, children }, index) => {
      const open = isDirectory && expanded.has(path);
      const selected = path === activePath;
      const parent = parentFolder(path);
      const target = isDirectory ? path : parent;
      const label = isDirectory ? name : getNoteName(name);
      const Chevron = open ? ChevronDown : ChevronRight;
      const starred = !isDirectory && stars.has(path);
      const canvas = !isDirectory && /\.canvas$/i.test(name);
      const pdf = !isDirectory && /\.pdf$/i.test(name);
      const Icon = isDirectory ? (open ? FolderOpen : Folder) : canvas ? PanelsTopLeft : FileText;
      const editing = path === renamePath;
      const activate = () => {
        if (editing) return;
        rows.current.get(path)?.focus({ preventScroll: true });
        if (isDirectory) onToggle(path);
        else onOpen(path);
      };
      const navigate = (event: React.KeyboardEvent) => {
        if (!editing && (event.key === "ContextMenu" || (event.shiftKey && event.key === "F10"))) {
          event.preventDefault();
          event.stopPropagation();
          event.currentTarget.dispatchEvent(new MouseEvent("contextmenu", { bubbles: true, cancelable: true }));
          return;
        }
        if (editing || event.altKey || event.ctrlKey || event.metaKey || event.shiftKey) return;
        let next: string | undefined;
        switch (event.key) {
          case "ArrowDown": next = visible[visible.indexOf(path) + 1]; break;
          case "ArrowUp": next = visible[visible.indexOf(path) - 1]; break;
          case "Home": next = visible[0]; break;
          case "End": next = visible[visible.length - 1]; break;
          case "ArrowLeft":
            if (open) onToggle(path);
            else next = parent;
            break;
          case "ArrowRight":
            if (open) next = children?.[0]?.path;
            else if (isDirectory) onToggle(path);
            break;
          case "Enter":
          case " ":
            if (!event.repeat) activate();
            break;
          default: return;
        }
        event.preventDefault();
        event.stopPropagation();
        if (next) rows.current.get(next)?.focus();
      };

      return (
        <React.Fragment key={path}>
          <div
            ref={node => { if (node) rows.current.set(path, node); else rows.current.delete(path); }}
            role="treeitem" aria-label={starred ? `${label}, Starred` : label} aria-level={level}
            aria-posinset={index + 1} aria-setsize={items.length}
            aria-expanded={isDirectory ? open : undefined}
            aria-selected={isDirectory ? undefined : selected}
            data-sidebar-folder-path={isDirectory ? path : undefined}
            data-sidebar-note-path={isDirectory ? undefined : path}
            data-ancestor={isDirectory && activePath?.startsWith(path + "/") || undefined}
            data-destination={isDirectory && destination === path || undefined}
            data-dragging={dragging === path || undefined}
            data-drop={isDirectory && dropTarget === path || undefined}
            className="library-tree-row" title={path}
            tabIndex={tabStop === path ? 0 : -1}
            onFocus={() => setCursor(path)} onKeyDown={navigate} onClick={activate}
            onContextMenu={event => onContext(event, path, isDirectory)}
            draggable={!editing}
            onDragStart={event => onDragStart(event, path)} onDragEnd={onDragEnd}
            onDragOver={event => { event.stopPropagation(); onDragOver(event, target); }}
            onDragLeave={onDragLeave} onDrop={event => onDrop(event, target)}
          >
            {isDirectory && <Chevron size={14} strokeWidth={1.5} aria-hidden />}
            {pdf ? (
              <FilePdfIcon size={15} className="library-tree-icon" role="img" aria-label="PDF" />
            ) : (
              <Icon size={15} strokeWidth={1.6} className="library-tree-icon"
                role={canvas ? "img" : undefined} aria-label={canvas ? "Canvas" : undefined}
                aria-hidden={canvas ? undefined : true} />
            )}
            {editing ? renameForm : <span>{label}</span>}
            {starred && !editing && <Star size={11} fill="currentColor" role="img" aria-label="Starred" />}
            {isDirectory && !editing && <small>{counts.get(path)}</small>}
          </div>
          {open && !!children?.length && (
            <div role="none" className="library-tree-children">{renderRows(children, level + 1)}</div>
          )}
        </React.Fragment>
      );
    });
  }

  return (
    <div role="tree" aria-label="Library">
      {renderRows(entries, 1)}
    </div>
  );
}
