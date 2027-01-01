import React, { useRef, useState } from "react";
import { ChevronLeft, ChevronRight, FileText, Folder, GripVertical, Pin, PinOff } from "lucide-react";
import type { FileEntry } from "../../types";
import { readStudioPreference, writeStudioPreference } from "../../utils/studioTools";
import "./FolderPins.css";

export function readPins(value: unknown): string[] {
  return Array.isArray(value) ? [...new Set(value.filter(item => typeof item === "string" && item.length > 0))] : [];
}

export function moveItem(items: string[], from: number, to: number) {
  if (!items[from] || !items[to] || from === to) return items;
  const next = items.slice();
  next.splice(to, 0, next.splice(from, 1)[0]);
  return next;
}

function label(entry: FileEntry) {
  return entry.isDirectory ? entry.name : entry.name.replace(/\.md$/i, "");
}

export function useFolderPins(key: string) {
  const [pins, setPins] = useState(() => readPins(readStudioPreference(key + ".pins", [])));
  const pinned = new Set(pins);
  const save = (next: string[]) => {
    setPins(next);
    writeStudioPreference(key + ".pins", next);
  };
  const toggle = (entry: FileEntry) => {
    save(pinned.has(entry.path) ? pins.filter(path => path !== entry.path) : [...pins, entry.path]);
  };
  const control = (entry: FileEntry) => {
    const active = pinned.has(entry.path);
    const text = (active ? "Unpin " : "Pin ") + label(entry);
    return <button type="button" className="folder-pin" data-active={active} title={text}
      aria-label={text} onClick={() => toggle(entry)}><Pin size={15} fill={active ? "currentColor" : "none"}/></button>;
  };
  return { pins, save, control };
}

interface Props {
  pins: string[];
  items: FileEntry[];
  save(next: string[]): void;
  open(entry: FileEntry, event: React.MouseEvent): void;
}

export function FolderPins({ pins, items, save, open }: Props) {
  const [arrange, setArrange] = useState(false);
  const [target, setTarget] = useState("");
  const [message, setMessage] = useState("");
  const drag = useRef<string | null>(null);
  const order = new Map(pins.map((path, index) => [path, index]));
  const visible = items.filter(item => order.has(item.path)).sort((a,b) => order.get(a.path)! - order.get(b.path)!);
  if (!visible.length) return null;

  const move = (entry: FileEntry, to: number) => {
    if (!visible[to]) return;
    const next = moveItem(pins, order.get(entry.path)!, order.get(visible[to].path)!);
    if (next !== pins) {
      save(next);
      setMessage(label(entry) + " moved to position " + (to + 1) + " of " + visible.length);
    }
  };
  return <section className="folder-section folder-collection" aria-label="Pinned">
    <div className="folder-pin-heading">
      <h2>Pinned</h2>
      {visible.length > 1 && <button type="button" aria-pressed={arrange} onClick={() => setArrange(!arrange)}>
        {arrange ? "Done" : "Arrange"}
      </button>}
    </div>
    <div className="folder-shortcuts" data-arrange={arrange}>
      {visible.map((entry, index) => {
        const Icon = entry.isDirectory ? Folder : FileText;
        const title = label(entry);
        return <div key={entry.path} className="folder-shortcut" data-target={target === entry.path}
          draggable={visible.length > 1}
          onDragStart={event => {
            event.stopPropagation();
            drag.current = entry.path;
            event.dataTransfer.effectAllowed = "move";
            event.dataTransfer.setData("application/x-openonyx-folder-pin", "pin");
          }}
          onDragOver={event => {
            if (!drag.current) return;
            event.preventDefault(); event.stopPropagation();
            setTarget(entry.path);
          }}
          onDragEnd={() => { drag.current = null; setTarget(""); }}
          onDrop={event => {
            if (!drag.current) return;
            event.preventDefault(); event.stopPropagation();
            const source = visible.find(item => item.path === drag.current);
            if (source) move(source, index);
            drag.current = null; setTarget("");
          }}>
          <button type="button" className="folder-quick-open" aria-label={title} title={title}
            aria-keyshortcuts="Alt+ArrowLeft Alt+ArrowRight" onClick={e => open(entry, e)}
            onKeyDown={event => {
              if (!event.altKey || !["ArrowLeft","ArrowRight"].includes(event.key)) return;
              event.preventDefault(); event.stopPropagation();
              move(entry, index + (event.key === "ArrowLeft" ? -1 : 1));
            }}>
            {arrange && <GripVertical size={14} />}<Icon size={17} aria-hidden="true"/><span>{title}</span>
          </button>
          {arrange && <>
            <button type="button" aria-label={"Move " + title + " earlier"} disabled={index === 0}
              onClick={() => move(entry, index - 1)}><ChevronLeft size={15}/></button>
            <button type="button" aria-label={"Move " + title + " later"} disabled={index === visible.length - 1}
              onClick={() => move(entry, index + 1)}><ChevronRight size={15}/></button>
          </>}
          <button type="button" className="folder-release" title="Unpin" aria-label={"Remove " + title + " from Pinned"}
            onClick={() => save(pins.filter(path => path !== entry.path))}><PinOff size={14}/></button>
        </div>;
      })}
    </div>
    <span className="sr-only" role="status">{message}</span>
  </section>;
}
