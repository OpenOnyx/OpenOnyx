import React, { useLayoutEffect, useMemo, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { ArrowLeft, Check, ChevronRight, Copy, FileText, Folder, SplitSquareHorizontal } from "lucide-react";
import { getAPI } from "../../utils/api";
import "./noteLocation.css";

const note = (path: string) => /\.md$/i.test(path) && !/\.excalidraw\.md$/i.test(path);
const relative = (path: string) => !/^(?:[/\\]|[a-z]+:)/i.test(path) && !path.split(/[/\\]/).includes("..");

export function noteLocation(vaultName?: string, path?: string) {
  const vault = vaultName?.split(/[/\\]/).filter(Boolean).pop();
  if (!vault || !path || !note(path)) return null;
  // Imported absolute paths must never become clickable or copyable.
  const parts = relative(path) ? path.split(/[/\\]/).filter(part => part && part !== ".") : [];
  return { labels: [vault, ...parts.slice(0, -1)], path: parts.join("/") };
}

type Entry = { path: string; name: string; folder: boolean };
type Props = {
  location: NonNullable<ReturnType<typeof noteLocation>>;
  notes?: { path: string }[];
  onOpen?: (path: string) => void;
};

function children(notes: Props["notes"], folder: string) {
  const prefix = folder ? folder + "/" : "";
  const entries = new Map<string, Entry>();
  for (const { path } of notes ?? []) {
    if (!path.startsWith(prefix) || !note(path) || !relative(path)) continue;
    const rest = path.slice(prefix.length);
    const slash = rest.indexOf("/");
    if (slash < 0) entries.set(path, { path, name: rest.slice(0, -3), folder: false });
    else {
      const name = rest.slice(0, slash);
      entries.set(prefix + name, { path: prefix + name, name, folder: true });
    }
  }
  return [...entries.values()].sort((a, b) => Number(b.folder) - Number(a.folder) || a.name.localeCompare(b.name));
}

export function NoteLocation({ location: { labels, path }, notes, onOpen }: Props) {
  const [panel, setPanel] = useState<{ anchor: HTMLButtonElement; folder: string }>();
  const [result, setResult] = useState("");
  const root = useRef<HTMLDivElement>(null);
  const entries = useMemo(() => panel ? children(notes, panel.folder) : [], [notes, panel]);
  const title = labels.join(" / ");

  function dismiss() {
    setPanel(undefined);
    panel?.anchor.focus({ preventScroll: true });
  }

  useLayoutEffect(() => {
    const el = root.current;
    if (!panel || !el) return;
    const { anchor } = panel;
    const place = () => {
      const rect = anchor.getBoundingClientRect();
      el.style.left = Math.max(8, Math.min(rect.left, innerWidth - el.offsetWidth - 8)) + "px";
      el.style.top = Math.max(8, Math.min(rect.bottom + 6, innerHeight - el.offsetHeight - 8)) + "px";
    };
    const outside = (event: Event) => {
      const target = event.target as Node;
      if (!el.contains(target) && !anchor.contains(target)) setPanel(undefined);
    };
    place();
    (el.querySelector<HTMLButtonElement>("[data-entry]") ?? el.querySelector<HTMLButtonElement>("[data-copy]"))?.focus({ preventScroll: true });
    document.addEventListener("pointerdown", outside, true);
    document.addEventListener("focusin", outside, true);
    document.addEventListener("scroll", outside, true);
    window.addEventListener("resize", place);
    return () => {
      document.removeEventListener("pointerdown", outside, true);
      document.removeEventListener("focusin", outside, true);
      document.removeEventListener("scroll", outside, true);
      window.removeEventListener("resize", place);
    };
  }, [panel]);

  async function copyPath() {
    try {
      await getAPI().writeClipboardText(path);
      setResult("Note path copied");
    } catch { setResult("Could not copy path"); }
  }

  const open = (entry: Entry, beside = false) => {
    if (!panel) return;
    if (entry.folder) {
      setResult("");
      setPanel({ ...panel, folder: entry.path });
    } else {
      dismiss();
      if (beside) document.dispatchEvent(new CustomEvent("studio:open-beside", { detail: { path: entry.path } }));
      else onOpen?.(entry.path);
    }
  };

  const up = () => {
    if (!panel?.folder) return dismiss();
    setResult("");
    setPanel({ ...panel, folder: panel.folder.split("/").slice(0, -1).join("/") });
  };
  return <nav aria-label="Note location" className="studio-note-location" title={title} contentEditable={false}>
    {!path || !onOpen ? title : labels.map((label, index) => {
      const folder = labels.slice(1, index + 1).join("/");
      const show = (anchor: HTMLButtonElement) => {
        setResult("");
        setPanel({ anchor, folder });
      };
      return <React.Fragment key={folder}>
        {index > 0 && <span aria-hidden="true"> / </span>}
        <button type="button" aria-haspopup="dialog" aria-expanded={panel?.anchor.dataset.folder === folder}
          data-folder={folder} title={label}
          onClick={e => panel?.anchor === e.currentTarget ? dismiss() : show(e.currentTarget)}
          onKeyDown={e => {
            if (e.key === "ArrowDown") { e.preventDefault(); e.stopPropagation(); show(e.currentTarget); }
          }}
          onContextMenu={e => {
            e.preventDefault(); e.stopPropagation();
            show(e.currentTarget);
            void copyPath();
          }}>{label}</button>
      </React.Fragment>;
    })}
    {panel && createPortal(
      <div className="note-directory" role="dialog" aria-label={panel.folder || labels[0]} ref={root}
        onContextMenu={e => e.stopPropagation()}
        onKeyDown={e => {
          e.stopPropagation();
          const buttons = Array.from(e.currentTarget.querySelectorAll<HTMLButtonElement>("[data-entry]"));
          const active = document.activeElement as HTMLButtonElement;
          const index = buttons.indexOf(active);
          if (e.key === "Escape") dismiss();
          else if (e.key === "ArrowLeft") up();
          else if (e.key === "ArrowRight" && index >= 0) open(entries[index], true);
          else if (e.key === "Home") buttons[0]?.focus();
          else if (e.key === "End") buttons[buttons.length - 1]?.focus();
          else if (e.key === "ArrowDown") buttons[(index + 1) % buttons.length]?.focus();
          else if (e.key === "ArrowUp") buttons[index <= 0 ? buttons.length - 1 : index - 1]?.focus();
          else return;
          e.preventDefault();
        }}>
        <header>
          {panel.folder && <button type="button" aria-label="Parent folder" onClick={up}><ArrowLeft size={15} /></button>}
          <span role="status">{result || panel.folder.split("/").pop() || labels[0]}</span>
          <button type="button" data-copy="" aria-label="Copy note path" title="Copy note path" onClick={copyPath}><Copy size={14} /></button>
        </header>
        <div className="note-directory-list" key={panel.folder}>
          {!entries.length && <p>No notes here</p>}
          {entries.map(entry => <div className="note-directory-row" key={entry.path}>
            <button type="button" data-entry="" aria-current={entry.path === path ? "page" : undefined}
              title={entry.name} onClick={() => open(entry)}>
              {entry.folder ? <Folder size={15} /> : <FileText size={15} />}
              <span>{entry.name}</span>
              {entry.folder && <ChevronRight size={14} />}
              {entry.path === path && <Check size={14} />}
            </button>
            {!entry.folder && <button type="button" title="Open beside" aria-label={"Open " + entry.name + " beside"}
              onClick={() => open(entry, true)}><SplitSquareHorizontal size={15} /></button>}
          </div>)}
        </div>
      </div>, document.body)}
  </nav>;
}
