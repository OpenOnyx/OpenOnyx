import React, { useId, useLayoutEffect, useMemo, useRef, useState } from "react";
import {
  AlignCenter, AlignLeft, AlignRight, ArrowUpDown, BookOpen, CalendarDays, Columns2,
  Copy, FilePlus2, FileSearch, FileText, Focus, FolderOpen, LayoutTemplate, Link2,
  ListTree, Maximize2, PanelLeft, PanelsTopLeft, PencilLine, Puzzle, Rows2, Save,
  Search, Settings2, SlidersHorizontal, Sparkles, SplitSquareHorizontal, SunMoon,
  Tags, Waypoints, type LucideIcon,
} from "lucide-react";
import type { Command } from "../../types";
import { filterCommands, getPrimaryModifierLabel } from "../../utils/commandFilter";
import { tablePaletteCommands } from "../editor/tableTools";
import "./CommandPalette.css";

const icons = new Map<string, LucideIcon>([
  ["quick-capture", PencilLine], ["new-note", FilePlus2], ["open-vault", FolderOpen], ["open-files", FolderOpen],
  ["save", Save], ["quick-switcher", ArrowUpDown], ["search-file", FileSearch],
  ["search-vault", Search], ["graph", Waypoints], ["graph-ai", Waypoints],
  ["focus-mode", Focus], ["sidebar", PanelLeft], ["backlinks", Link2], ["outline", ListTree],
  ["tags", Tags], ["outgoing-links", Link2], ["properties", SlidersHorizontal],
  ["daily-note", CalendarDays], ["insert-template", LayoutTemplate], ["thought-model", Sparkles],
  ["theme", SunMoon], ["settings", Settings2], ["editor-mode", PencilLine], ["preview-mode", BookOpen],
  ["split-mode", SplitSquareHorizontal], ["canvas", PanelsTopLeft], ["canvas-duplicate", Copy],
  ["canvas-save-as", Save], ["unlinked-mentions", FileText], ["table-expand", Maximize2],
  ["table-row-before", Rows2], ["table-row-after", Rows2], ["table-row-copy", Copy],
  ["table-column-before", Columns2], ["table-column-after", Columns2], ["table-column-copy", Copy],
  ["table-align-left", AlignLeft], ["table-align-center", AlignCenter], ["table-align-right", AlignRight],
]);

const recentKey = "openonyx.studio.recent-commands";
function readRecent(): string[] {
  try {
    const ids = JSON.parse(localStorage.getItem(recentKey) ?? "[]");
    if (Array.isArray(ids)) return ids.filter(id => typeof id === "string").slice(0, 4);
  } catch { /* Storage may be unavailable. */ }
  return [];
}

function groupCommands(commands: Command[], query: string, recent: string[], inNote: boolean) {
  const groups = new Map<string, Command[]>();
  const matches = filterCommands(commands, query);
  const remaining = new Set(matches);
  const add = (name: string, command: Command) => {
    if (!remaining.delete(command)) return;
    if (!groups.has(name)) groups.set(name, []);
    groups.get(name)!.push(command);
  };
  if (!query.trim()) {
    for (const id of recent) {
      const match = matches.find(cmd => cmd.id === id);
      if (match) add("Recently used", match);
    }
    if (inNote) {
      for (const cmd of matches) {
        if (["save", "search-file", "focus-mode", "outline"].includes(cmd.id)) add("Current note", cmd);
      }
    }
  }
  for (const cmd of remaining) add(cmd.category || "Commands", cmd);
  return groups;
}

function highlight(value: string, pattern: RegExp | null) {
  if (!pattern) return value;
  return value.split(pattern).map((part, i) => i % 2 ? <mark key={i}>{part}</mark> : part);
}

interface CommandPaletteProps {
  commands: Command[];
  onClose: () => void;
}

export function CommandPalette({ commands, onClose }: CommandPaletteProps) {
  const [query, setQuery] = useState("");
  const [selected, setSelected] = useState(0);
  const [recent] = useState(readRecent);
  const [context] = useState(() => ({
    opener: document.activeElement,
    cell: tablePaletteCommands(document.activeElement),
    inNote: !!document.activeElement?.closest(".leaf-editor-host"),
  }));
  const dialog = useRef<HTMLDialogElement>(null);
  const input = useRef<HTMLInputElement>(null);
  const list = useRef<HTMLDivElement>(null);
  const listId = useId();
  const groups = useMemo(() => {
    const table = filterCommands(context.cell, query);
    const results = groupCommands(commands, query, recent, context.inNote);
    return table.length ? new Map([[table[0].category!, table], ...results]) : results;
  }, [commands, context, query, recent]);
  const rows = Array.from(groups.values()).flat();
  const active = Math.min(selected, rows.length - 1);
  const words = query.trim().split(/\s+/).filter(Boolean).map(word => word.replace(/[.*+?^$()|[\]{}\\]/g, "\\$&"));
  const pattern = words.length ? new RegExp("(" + words.join("|") + ")", "ig") : null;
  const modifier = getPrimaryModifierLabel(navigator.platform);

  useLayoutEffect(() => {
    const el = dialog.current!;
    el.showModal?.();
    input.current?.focus({ preventScroll: true });
    return () => { el.close?.(); };
  }, []);

  useLayoutEffect(() => {
    if (!list.current) return;
    if (active <= 0) list.current.scrollTop = 0;
    else list.current.querySelector('[aria-selected="true"]')?.scrollIntoView?.({ block: "nearest" });
  }, [active, query]);

  function dismiss() {
    dialog.current?.close?.();
    if (context.opener instanceof HTMLElement && context.opener.isConnected) {
      context.opener.focus({ preventScroll: true });
    }
    onClose();
  }

  function run(command: Command) {
    // Cell actions are scoped to a widget, and recent canvases use positional ids.
    if (!context.cell.includes(command) && !command.id.startsWith("canvas-recent-")) {
      try {
        localStorage.setItem(recentKey, JSON.stringify([command.id, ...recent.filter(id => id !== command.id)].slice(0, 4)));
      } catch { /* Private mode should still run the command. */ }
    }
    dismiss();
    command.action();
  }

  function handleKey(event: React.KeyboardEvent) {
    const { key, ctrlKey, metaKey, shiftKey } = event;
    // Preserve the workspace shortcut that switches directly to Quick Switcher.
    if ((ctrlKey || metaKey) && shiftKey && key.toLowerCase() === "o") return;
    event.stopPropagation();
    if (event.nativeEvent.isComposing || event.nativeEvent.keyCode === 229) return;
    if (key === "Escape") {
      event.preventDefault();
      dismiss();
    } else if (key === "Tab" || ((ctrlKey || metaKey) && ["p", "s", "f", "o", "w", "n"].includes(key.toLowerCase()))) {
      event.preventDefault();
    } else if (key === "Enter") {
      event.preventDefault();
      if (rows[active] && !event.repeat) run(rows[active]);
    } else if (key === "ArrowDown" || key === "ArrowUp") {
      event.preventDefault();
      if (rows.length) setSelected((active + (key === "ArrowDown" ? 1 : -1) + rows.length) % rows.length);
    } else if (key === "PageDown" || key === "PageUp") {
      event.preventDefault();
      setSelected(Math.max(0, Math.min(rows.length - 1, active + (key === "PageDown" ? 7 : -7))));
    }
  }

  let index = 0;
  return (
    <dialog ref={dialog} className="motion-dialog-backdrop oo-commands" aria-label="Command palette" aria-modal="true"
      onCancel={event => { event.preventDefault(); dismiss(); }}
      onClick={event => { if (event.target === event.currentTarget) dismiss(); }}
      onKeyDown={handleKey}>
      <div className="motion-dialog oo-commands-panel">
        <div className="oo-commands-field">
          <Search aria-hidden="true" size={19} strokeWidth={1.75} />
          <input ref={input} role="combobox" aria-label="Search commands" autoComplete="off" spellCheck={false}
            aria-autocomplete="list" aria-expanded="true" aria-controls={listId}
            aria-activedescendant={active >= 0 ? listId + active : undefined}
            value={query} placeholder="Search commands…"
            onChange={event => { setQuery(event.target.value); setSelected(0); }} />
          <kbd>Esc</kbd>
        </div>
        <div ref={list} id={listId} role="listbox" aria-label="Commands">
          {Array.from(groups, ([name, items]) => (
            <div key={name} role="group" aria-label={name}>
              <div className="oo-commands-heading" aria-hidden="true">{highlight(name, pattern)}</div>
              {items.map(cmd => {
                const position = index++;
                const Icon = icons.get(cmd.id) ?? (cmd.category === "Canvas" ? PanelsTopLeft : Puzzle);
                return (
                  <button type="button" key={cmd.id} role="option" id={listId + position} tabIndex={-1}
                    aria-selected={position === active} onMouseDown={event => event.preventDefault()}
                    onPointerMove={() => setSelected(position)} onClick={() => run(cmd)}>
                    <Icon aria-hidden="true" size={16} strokeWidth={1.65} />
                    <span>{highlight(cmd.label, pattern)}</span>
                    {cmd.shortcut && <kbd>{cmd.shortcut.replace(/^Ctrl\b/, modifier)}</kbd>}
                  </button>
                );
              })}
            </div>
          ))}
        </div>
        {!rows.length && <div role="status" className="oo-commands-empty">No matching commands</div>}
        <div className="oo-commands-hints" aria-hidden="true">
          <span><kbd>↑</kbd><kbd>↓</kbd> Navigate</span>
          <span><kbd>Enter</kbd> Run</span>
        </div>
      </div>
    </dialog>
  );
}
