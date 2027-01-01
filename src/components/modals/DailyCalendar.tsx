import React, { useId, useLayoutEffect, useMemo, useRef, useState } from "react";
import { CalendarDays, ChevronLeft, ChevronRight, FilePlus2, FileText, X } from "lucide-react";
import type { AppSettings } from "../../types/settings";
import { changeMonth, dailyNoteDetails } from "../../utils/dailyNote";
import "./DailyCalendar.css";

interface Props {
  settings: AppSettings;
  notes: readonly { path: string }[];
  onOpen: (date: Date, create: boolean) => Promise<void>;
  onClose: () => void;
}

function today() {
  const day = new Date();
  day.setHours(12, 0, 0, 0);
  return day;
}

const heading = new Intl.DateTimeFormat(undefined, { month: "long", year: "numeric" });
const fullDate = new Intl.DateTimeFormat(undefined, { dateStyle: "full" });
const weekday = new Intl.DateTimeFormat(undefined, { weekday: "short" });

export function DailyCalendar({ notes, settings, onOpen, onClose }: Props) {
  const [selected, setSelected] = useState(today);
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const dialog = useRef<HTMLDialogElement>(null);
  const current = useRef<HTMLButtonElement>(null);
  const focusDay = useRef(true);
  const locked = useRef(false);
  const title = useId();
  const paths = useMemo(() => new Set(notes.map(note => note.path)), [notes]);
  const path = dailyNoteDetails(settings, selected).path;
  const existing = paths.has(path);
  const year = selected.getFullYear(), month = selected.getMonth();
  const first = new Date(year, month, 1, 12);
  const count = new Date(year, month + 1, 0, 12).getDate();
  const now = today();
  const Action = existing ? FileText : FilePlus2;

  useLayoutEffect(() => {
    const panel = dialog.current!;
    const opener = document.activeElement;
    panel.showModal?.();
    current.current?.focus({ preventScroll: true });
    return () => {
      panel.close?.();
      if (!locked.current) {
        const target = opener instanceof HTMLElement && opener.isConnected && opener !== document.body
          ? opener : document.querySelector<HTMLElement>('.studio-dock [aria-label="More tools"]');
        target?.focus({ preventScroll: true });
      }
    };
  }, []);
  useLayoutEffect(() => {
    if (focusDay.current) current.current?.focus({ preventScroll: true });
    focusDay.current = false;
  }, [selected]);

  function choose(day: Date, focus = false) {
    if (locked.current || day.getFullYear() < 1000 || day.getFullYear() > 9999) return;
    focusDay.current = focus;
    setError("");
    setSelected(day);
  }

  function navigate(event: React.KeyboardEvent) {
    if (event.altKey || event.metaKey || event.ctrlKey) return;
    const step: Record<string, number> = {
      ArrowLeft: -1, ArrowRight: 1, ArrowUp: -7, ArrowDown: 7,
      Home: -selected.getDay(), End: 6 - selected.getDay(),
    };
    if (event.key === "PageUp" || event.key === "PageDown") {
      choose(changeMonth(selected, event.key === "PageUp" ? -1 : 1), true);
    } else if (Object.prototype.hasOwnProperty.call(step, event.key)) {
      choose(new Date(year, month, selected.getDate() + step[event.key], 12), true);
    } else return;
    event.preventDefault();
  }

  async function open() {
    if (locked.current) return;
    locked.current = true;
    setBusy(true);
    setError("");
    try {
      await onOpen(selected, !existing);
      onClose();
    } catch (failure) {
      locked.current = false;
      setBusy(false);
      setError(failure instanceof Error ? failure.message : "Could not open this daily note.");
    }
  }

  return (
    <dialog ref={dialog} className="oo-daily-calendar" aria-labelledby={title}
      onCancel={event => { event.preventDefault(); if (!locked.current) onClose(); }}
      onClick={event => { if (event.target === event.currentTarget && !locked.current) onClose(); }}
      onKeyDown={event => {
        event.stopPropagation();
        if (event.key === "Escape") {
          event.preventDefault();
          if (!locked.current) onClose();
        }
      }}>
      <section>
        <header>
          <CalendarDays size={18} aria-hidden />
          <h2 id={title}>Daily notes</h2>
          <button type="button" aria-label="Close calendar" disabled={busy} onClick={onClose}><X size={17} /></button>
        </header>
        <div className="daily-month">
          <strong aria-live="polite">{heading.format(first)}</strong>
          <button type="button" disabled={busy} onClick={() => choose(today(), true)}>Today</button>
          <button type="button" aria-label="Previous month" disabled={busy}
            onClick={() => choose(changeMonth(selected, -1))}><ChevronLeft size={16} /></button>
          <button type="button" aria-label="Next month" disabled={busy}
            onClick={() => choose(changeMonth(selected, 1))}><ChevronRight size={16} /></button>
        </div>
        <div className="daily-days" role="group" aria-label={heading.format(first)} onKeyDown={navigate}>
          {Array.from({ length: 7 }, (_, i) => (
            <span key={i} aria-hidden="true">{weekday.format(new Date(2023, 0, i + 1))}</span>
          ))}
          {Array.from({ length: count }, (_, i) => {
            const date = new Date(year, month, i + 1, 12);
            const note = dailyNoteDetails(settings, date).path;
            const marked = paths.has(note);
            const active = date.getDate() === selected.getDate();
            return (
              <button type="button" key={i} title={note} disabled={busy}
                style={i === 0 ? { gridColumnStart: first.getDay() + 1 } : undefined}
                aria-current={date.getTime() === now.getTime() ? "date" : undefined}
                aria-pressed={active} aria-label={fullDate.format(date) + (marked ? ", has note" : "")}
                data-has-note={marked || undefined} tabIndex={active ? 0 : -1}
                ref={active ? current : undefined} onClick={() => choose(date)}>{i + 1}</button>
            );
          })}
        </div>
        <div className="daily-legend"><span aria-hidden="true" /> Existing note</div>
        {error && <p role="alert">{error}</p>}
        <footer>
          <span title={path} aria-live="polite">{path}</span>
          <button type="button" disabled={busy} onClick={() => void open()}>
            <Action size={15} aria-hidden />{busy ? "Opening…" : existing ? "Open note" : "Create note"}
          </button>
        </footer>
      </section>
    </dialog>
  );
}
