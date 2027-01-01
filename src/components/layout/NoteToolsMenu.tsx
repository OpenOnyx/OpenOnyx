import React, { useId, useLayoutEffect, useRef, useState } from "react";
import { SquareCheck, ArrowDownLeft, ArrowUpRight, Check, ChevronDown, Hash, ListTree, Puzzle, SlidersHorizontal, Sparkles, Unlink } from "lucide-react";
import { noteToolNames, type NoteTool } from "../../utils/noteTools";
import "./noteTools.css";

const icons = {
  tasks: SquareCheck, outline: ListTree, backlinks: ArrowDownLeft, outgoing: ArrowUpRight,
  unlinked: Unlink, properties: SlidersHorizontal, tags: Hash, ai: Sparkles,
};

interface Props {
  active: string;
  select: (id: string) => void;
  showUnlinked: boolean;
  plugins: { viewType: string; displayText: string }[];
}

export function NoteToolsMenu({ active, select, plugins, showUnlinked }: Props) {
  const [open, setOpen] = useState(false);
  const trigger = useRef<HTMLButtonElement>(null);
  const list = useRef<HTMLDivElement>(null);
  const id = useId();
  const items = [
    ...(Object.keys(noteToolNames) as NoteTool[])
      .filter(key => key !== "unlinked" || showUnlinked)
      .map(key => ({ key, name: noteToolNames[key], Icon: icons[key] })),
    ...plugins.map(({ viewType, displayText }) => ({ key: viewType, name: displayText, Icon: Puzzle })),
  ];
  const current = items.find(item => item.key === active) ?? items[0];
  useLayoutEffect(() => {
    if (open) list.current?.querySelector<HTMLButtonElement>("[aria-checked=true]")?.focus();
  }, [open]);

  function close() {
    setOpen(false);
    trigger.current?.focus({ preventScroll: true });
  }

  return <div className="note-tools-switch" data-panel-no-drag=""
    onBlur={event => { if (!event.currentTarget.contains(event.relatedTarget)) setOpen(false); }}>
    <button type="button" ref={trigger} className="note-tools-trigger"
      aria-label={"Switch note tools, " + current.name} title="Switch note tools"
      aria-haspopup="menu" aria-expanded={open} aria-controls={open ? id : undefined}
      onClick={() => setOpen(!open)}
      onKeyDown={event => {
        if (!event.altKey && (event.key === "ArrowDown" || event.key === "ArrowUp")) {
          event.preventDefault();
          setOpen(true);
        }
      }}>
      <span>{current.name}</span><ChevronDown size={16} />
    </button>
    {open && <div ref={list} className="note-tools-menu" role="menu" id={id} aria-label="Note tools"
      onKeyDown={event => {
        const buttons = Array.from(event.currentTarget.querySelectorAll("button"));
        const index = buttons.indexOf(document.activeElement as HTMLButtonElement);
        const target = event.key === "ArrowDown" ? (index + 1) % buttons.length
          : event.key === "ArrowUp" ? (index + buttons.length - 1) % buttons.length
          : event.key === "Home" ? 0 : event.key === "End" ? buttons.length - 1 : -1;
        if (target === -1 && event.key !== "Escape") return;
        event.stopPropagation();
        event.preventDefault();
        if (target === -1) close();
        else buttons[target].focus();
      }}>
      {items.map(({ key, name, Icon }) => <button type="button" key={key}
        role="menuitemradio" aria-checked={current.key === key} tabIndex={-1}
        onClick={() => { select(key); close(); }}>
        <Icon size={16} /><span>{name}</span>{current.key === key && <Check size={15} />}
      </button>)}
    </div>}
  </div>;
}
