import React, { useLayoutEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { ArrowLeft, ArrowUpRight, BookmarkPlus, ChevronRight, FilePenLine, FolderInput, FolderPlus,
  Layers, LayoutGrid, Plus, Star, StarOff, Trash2, type LucideIcon } from "lucide-react";
import "./noteMenu.css";

interface Props {
  x: number;
  y: number;
  path: string;
  opener: HTMLElement;
  isDir: boolean;
  starred: boolean;
  groups: { name: string; id: string }[];
  close: () => void;
  open: () => void;
  star: () => void;
  bookmark: () => void;
  group: (id?: string) => void;
  rename: () => void;
  move: () => void;
  overview?: () => void;
  subfolder: () => void;
  remove: () => void;
}

export function NoteMenu(props: Props) {
  const { x, y, path, opener, isDir, starred, close } = props;
  const [choosingGroup, setChoosingGroup] = useState(false);
  const root = useRef<HTMLDivElement>(null);
  const returnToGroup = useRef(false);

  useLayoutEffect(() => {
    const el = root.current!;
    const place = () => {
      const pos = el.getBoundingClientRect();
      el.style.left = Math.max(8, Math.min(x, innerWidth - pos.width - 8)) + "px";
      el.style.top = Math.max(8, Math.min(y, innerHeight - pos.height - 8)) + "px";
    };
    place();
    const active = !choosingGroup && returnToGroup.current ? "[aria-haspopup]" : "button";
    el.querySelector<HTMLElement>(active)?.focus({ preventScroll: true });
    window.addEventListener("resize", place);
    return () => window.removeEventListener("resize", place);
  }, [choosingGroup, x, y]);

  function dismiss() {
    close();
    if (opener.isConnected) opener.focus({ preventScroll: true });
  }
  function item(label: string, Icon: LucideIcon, action: () => void, shortcut?: string, submenu = false) {
    return (
      <button type="button" role="menuitem" data-shortcut={shortcut} aria-keyshortcuts={shortcut}
        aria-haspopup={submenu ? "menu" : undefined} className={action === props.remove ? "destructive" : ""}
        onClick={() => {
          if (submenu) { returnToGroup.current = true; setChoosingGroup(true); return; }
          dismiss();
          action();
        }}>
        <Icon size={16} strokeWidth={1.65} aria-hidden /><span>{label}</span>
        {submenu && <ChevronRight size={14} aria-hidden />}
      </button>
    );
  }
  const panel = <>
    <div className="note-menu-backdrop" onClick={dismiss} onContextMenu={event => { event.preventDefault(); dismiss(); }} />
    <div className="note-menu" ref={root} role="menu" aria-label={choosingGroup ? "Add to group" : "Library actions"}
      onKeyDown={event => {
        const keys = ["Escape", "Tab", "Home", "End", "ArrowDown", "ArrowUp", "ArrowLeft", "ArrowRight", "F2", "Delete"];
        event.stopPropagation();
        if (!keys.includes(event.key)) return;
        event.preventDefault();
        if (event.key === "Escape" || event.key === "ArrowLeft") {
          if (choosingGroup) setChoosingGroup(false);
          else dismiss();
          return;
        }
        if (event.key === "Tab") return dismiss();
        const buttons = Array.from(event.currentTarget.querySelectorAll("button"));
        const i = buttons.indexOf(document.activeElement as HTMLButtonElement);
        if (event.key === "ArrowRight") { if (buttons[i]?.hasAttribute("aria-haspopup")) buttons[i].click(); return; }
        if (event.key === "F2" || event.key === "Delete") {
          if (!event.repeat) buttons.find(b => b.dataset.shortcut === event.key)?.click();
          return;
        }
        const index = event.key === "Home" ? 0 : event.key === "End" ? buttons.length - 1 :
          (i + (event.key === "ArrowDown" ? 1 : -1) + buttons.length) % buttons.length;
        buttons[index]?.focus();
      }}>
      {choosingGroup ? <>
        <button role="menuitem" onClick={() => setChoosingGroup(false)}><ArrowLeft size={16} /> Add to group</button>
        <hr />
        {props.groups.map(g => <button key={g.id} role="menuitem" onClick={() => { dismiss(); props.group(g.id); }}>
          <Layers size={16} /><span>{g.name}</span></button>)}
        {item("Create new group", Plus, () => props.group())}
      </> : <>
        <div className="note-menu-title" title={path}>{path.split("/").pop()}</div>
        {!isDir ? <>
          {item("Open", ArrowUpRight, props.open)}
          {item(starred ? "Unstar" : "Star", starred ? StarOff : Star, props.star)}
          {item("Add bookmark", BookmarkPlus, props.bookmark)}
          {item("Add to group", Layers, props.group, undefined, true)}
        </> : <>
          {props.overview && item("Folder overview", LayoutGrid, props.overview)}
          {item("New Subfolder", FolderPlus, props.subfolder)}
          {item("Bookmark folder", BookmarkPlus, props.bookmark)}
          {item("Create group from folder", Layers, props.group)}
        </>}
        <hr />
        {item("Rename", FilePenLine, props.rename, "F2")}
        {item("Move to…", FolderInput, props.move)}
        <hr />
        {item("Delete", Trash2, props.remove, "Delete")}
      </>}
    </div>
  </>;
  const shell = opener.closest(".studio-app");
  return shell ? createPortal(panel, shell) : panel;
}
