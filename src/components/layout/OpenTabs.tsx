import "./OpenTabs.css";
import React, { useEffect, useId, useLayoutEffect, useRef, useState } from "react";
import { Calendar, Check, ChevronDown, FileText, PanelsTopLeft, Search, Waypoints } from "lucide-react";
import type { Tab } from "../../types";
import { matchesTab, type TabLabel } from "../../utils/tab-labels";

export function TabIcon({ tab, day, size = 14 }: { tab: Tab; day: boolean; size?: number }) {
  const Icon = day ? Calendar : tab.path === "__graph__.view" ? Waypoints
    : tab.path.endsWith(".canvas") ? PanelsTopLeft : FileText;
  return <Icon size={size} strokeWidth={1.6} aria-hidden="true" />;
}

interface OpenTabsProps {
  tabs: Tab[];
  labels: Map<string, TabLabel>;
  activeId?: string | null;
  onSelect: (tab: Tab) => void;
}

export function OpenTabs({ tabs, labels, activeId, onSelect }: OpenTabsProps) {
  const [open, setOpen] = useState(false);
  const [query, setQuery] = useState("");
  const [highlight, setHighlight] = useState<string | null>(null);
  const trigger = useRef<HTMLButtonElement>(null);
  const panel = useRef<HTMLElement>(null);
  const id = useId();
  const results = open ? tabs.filter(tab => matchesTab(labels.get(tab.id)!, query)) : [];
  const current = Math.max(0, results.findIndex(tab => tab.id === (highlight ?? activeId)));

  useEffect(() => {
    if (!open) return;
    const dismiss = (event: Event) => {
      const target = event.target as Node;
      if (!panel.current?.contains(target) && !trigger.current?.contains(target)) setOpen(false);
    };
    document.addEventListener("pointerdown", dismiss, true);
    document.addEventListener("focusin", dismiss, true);
    return () => {
      document.removeEventListener("pointerdown", dismiss, true);
      document.removeEventListener("focusin", dismiss, true);
    };
  }, [open]);

  useLayoutEffect(() => {
    if (open) panel.current?.querySelector('[aria-selected="true"]')?.scrollIntoView?.({ block: "nearest" });
  }, [open, current, query]);

  function select(tab: Tab) {
    setOpen(false);
    onSelect(tab);
  }

  return (
    <>
      <button
        ref={trigger}
        className="open-tabs-trigger"
        type="button"
        aria-label={`Find an open tab, ${tabs.length} open`}
        data-tooltip="Find an open tab"
        aria-expanded={open}
        aria-controls={open ? id : undefined}
        onClick={() => {
          setQuery("");
          setHighlight(null);
          setOpen(!open);
        }}
      >
        {tabs.length}<ChevronDown size={15} aria-hidden="true" />
      </button>
      {open && (
        <section ref={panel} id={id} aria-label="Open tabs" className="open-tabs-panel">
          <label className="open-tabs-search">
            <Search size={16} aria-hidden="true" />
            <input
              autoFocus
              autoComplete="off"
              role="combobox"
              aria-label="Find an open tab"
              aria-autocomplete="list"
              aria-expanded="true"
              aria-controls={id + "-list"}
              aria-activedescendant={results.length ? id + "-" + current : undefined}
              placeholder="Find a note, date or folder…"
              value={query}
              onChange={event => {
                setQuery(event.target.value);
                setHighlight(null);
              }}
              onKeyDown={event => {
                if (event.nativeEvent.isComposing) return;
                const { key } = event;
                if (key === "Escape" || key === "Tab") {
                  if (key === "Escape") event.preventDefault();
                  event.stopPropagation();
                  setOpen(false);
                  trigger.current?.focus();
                } else if (key === "Enter" || key === "ArrowDown" || key === "ArrowUp") {
                  event.preventDefault();
                  event.stopPropagation();
                  if (!results.length) return;
                  if (key === "Enter") select(results[current]);
                  else setHighlight(results[(current + (key === "ArrowDown" ? 1 : -1) + results.length) % results.length].id);
                }
              }}
            />
          </label>
          <div className="open-tabs-list" id={id + "-list"} role="listbox" aria-label="Open tabs">
            {results.map((tab, index) => {
              const label = labels.get(tab.id)!;
              return (
                <button
                  key={tab.id}
                  type="button"
                  role="option"
                  id={id + "-" + index}
                  tabIndex={-1}
                  aria-selected={index === current}
                  aria-current={tab.id === activeId || undefined}
                  title={label.path}
                  onMouseDown={event => event.preventDefault()}
                  onClick={() => select(tab)}
                >
                  <TabIcon tab={tab} day={label.day} size={16} />
                  <span>
                    <span>{label.day ? label.active : tab.name}</span>
                    <small>{label.path}</small>
                  </span>
                  {tab.id === activeId && <Check size={16} aria-hidden="true" />}
                </button>
              );
            })}
          </div>
          <div className="open-tabs-count" role="status">
            {results.length ? `${results.length} of ${tabs.length} open · ↑ ↓ to move · Enter to open` : "No matching tabs"}
          </div>
        </section>
      )}
    </>
  );
}
