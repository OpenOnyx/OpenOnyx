import React, { useEffect, useLayoutEffect, useRef, useState } from "react";
import { X } from "lucide-react";
import { bookmarkIcons, BookmarkIcon } from "../layout/BookmarkIcon";
import type { BookmarkEntry, BookmarkTarget } from "../../types";
import { extractMarkdownHeadings, type MarkdownHeading } from "../../utils/markdownHeadings";

interface BookmarkModalProps {
  path: string;
  initialTitle: string;
  groups: string[];
  target?: BookmarkTarget;
  existing?: BookmarkEntry;
  editing?: boolean;
  readNote?: () => Promise<string>;
  onClose: (result: Omit<BookmarkEntry, "id" | "createdAt"> | null) => void;
}

export function BookmarkModal({
  path, initialTitle, groups, target = { path }, existing, editing, readNote, onClose,
}: BookmarkModalProps) {
  const [title, setTitle] = useState(initialTitle);
  const [group, setGroup] = useState(existing?.group ?? "");
  const [icon, setIcon] = useState(existing?.icon);
  const [headings, setHeadings] = useState<MarkdownHeading[]>([]);
  const [section, setSection] = useState(-1);
  const reader = useRef(readNote);
  reader.current = readNote;
  useEffect(() => {
    if (!reader.current || editing) return;
    let cancelled = false;
    void reader.current().then(text => {
      if (!cancelled) setHeadings(extractMarkdownHeadings(text));
    }).catch(() => { /* The entire note is still available as a bookmark. */ });
    return () => { cancelled = true; };
  }, [path, editing]);
  const heading = headings[section]?.text;
  const destination = heading ? {
    ...target, heading,
    occurrence: headings.slice(0, section).filter(h => h.text.toLowerCase() === heading.toLowerCase()).length,
  } : target;
  const titleRef = useRef<HTMLInputElement>(null);

  const dialogRef = useRef<HTMLDialogElement>(null);
  const backdropPress = useRef(false);

  useLayoutEffect(() => {
    const dialog = dialogRef.current!;
    const opener = document.activeElement;
    dialog.showModal();
    titleRef.current?.focus({ preventScroll: true });
    titleRef.current?.select();
    return () => {
      dialog.close();
      if (opener instanceof HTMLElement && opener.isConnected) opener.focus({ preventScroll: true });
    };
  }, []);

  const save = () => {
    const trimmedTitle = title.trim();
    if (trimmedTitle) onClose({ ...destination, title: trimmedTitle, group: group.trim(), icon });
  };

  return (
    <dialog
      ref={dialogRef}
      className="studio-bookmark motion-dialog-backdrop"
      aria-labelledby="bookmark-modal-title"
      aria-modal="true"
      onCancel={event => { event.preventDefault(); onClose(null); }}
      onPointerDown={event => { backdropPress.current = event.target === event.currentTarget; }}
      onClick={event => {
        if (backdropPress.current && event.target === event.currentTarget) onClose(null);
        backdropPress.current = false;
      }}
      onKeyDown={event => {
        event.stopPropagation();
        if (event.nativeEvent.isComposing || event.nativeEvent.keyCode === 229) return;
        if (event.key === "Escape") {
          event.preventDefault();
          onClose(null);
        } else if (event.key === "Enter" && event.target instanceof HTMLInputElement) {
          event.preventDefault();
          if (!event.repeat) save();
        }
      }}
    >
      <div className="motion-dialog">
        <div className="mb-2 flex items-center justify-between">
          <h2 id="bookmark-modal-title" className="m-0 text-xl font-semibold">{editing ? "Edit bookmark" : "Add bookmark"}</h2>
          <button
            className="flex h-7 w-7 items-center justify-center rounded border-0 bg-transparent text-[var(--text-muted)] hover:bg-[var(--bg-hover)] hover:text-[var(--text-primary)]"
            onClick={() => onClose(null)}
            aria-label="Close"
          >
            <X size={17} />
          </button>
        </div>

        <label className="grid grid-cols-[160px_1fr] items-center gap-4 border-b border-[var(--border-subtle)] pb-2.5 text-[13px]">
          <span>{target.kind === "search" ? "Search" : target.kind === "folder" ? "Folder" : "Path"}</span>
          <input
            value={target.query ?? (path + (target.heading ? " › " + target.heading : ""))}
            readOnly
            className="min-w-0 rounded border border-[var(--border-medium)] bg-[var(--bg-tertiary)] px-2.5 py-1.5 text-[13px] text-[var(--text-secondary)] outline-none"
          />
        </label>

        {headings.length > 0 && (
          <label className="grid items-center gap-4 border-b border-[var(--border-subtle)] py-2.5 text-[13px]">
            <span>Section</span>
            <select value={section} onChange={event => {
              const next = Number(event.target.value);
              if (title === (heading ?? initialTitle)) setTitle(headings[next]?.text ?? initialTitle);
              setSection(next);
            }}>
              <option value={-1}>Entire note</option>
              {headings.map((item, index) => (
                <option key={item.line} value={index}>{item.text} · Line {item.line}</option>
              ))}
            </select>
          </label>
        )}

        <label className="grid grid-cols-[160px_1fr] items-center gap-4 border-b border-[var(--border-subtle)] py-2.5 text-[13px]">
          <span>Title</span>
          <input
            ref={titleRef}
            value={title}
            onChange={(event) => setTitle(event.target.value)}
            className="min-w-0 rounded border border-[var(--border-medium)] bg-[var(--bg-tertiary)] px-2.5 py-1.5 text-[13px] text-[var(--text-primary)] outline-none focus:border-[var(--accent-primary)]"
          />
        </label>

        <label className="grid grid-cols-[160px_1fr] items-center gap-4 py-2.5 text-[13px]">
          <span>Bookmark group</span>
          <input
            list="bookmark-groups"
            value={group}
            onChange={(event) => setGroup(event.target.value)}
            placeholder="No group"
            className="min-w-0 rounded border border-[var(--border-medium)] bg-[var(--bg-tertiary)] px-2.5 py-1.5 text-[13px] text-[var(--text-primary)] outline-none focus:border-[var(--accent-primary)]"
          />
          <datalist id="bookmark-groups">
            {groups.map((name) => <option key={name} value={name} />)}
          </datalist>
        </label>

        <div className="bookmark-icon-options" role="group" aria-label="Bookmark icon">
          <span>Icon</span>
          <div>{[undefined, ...Object.keys(bookmarkIcons)].map(name => (
            <button type="button" key={name ?? "default"} aria-label={name ?? "Default icon"}
              title={name ?? "Default icon"} aria-pressed={icon === name} onClick={() => setIcon(name)}>
              <BookmarkIcon icon={name} target={destination} />
            </button>
          ))}</div>
        </div>

        <div className="flex justify-end gap-2 pt-0.5">
          <button
            className="rounded border border-[var(--border-medium)] bg-[var(--bg-tertiary)] px-3.5 py-1.5 text-[13px] text-[var(--text-secondary)] hover:bg-[var(--bg-hover)] hover:text-[var(--text-primary)]"
            onClick={() => onClose(null)}
          >
            Cancel
          </button>
          <button
            className="rounded border border-[var(--accent-primary)] bg-[var(--accent-primary)] px-3.5 py-1.5 text-[13px] text-[var(--text-on-accent)] disabled:opacity-50"
            disabled={!title.trim()}
            onClick={save}
          >
            Save
          </button>
        </div>
      </div>
    </dialog>
  );
}
