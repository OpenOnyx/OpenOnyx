import React, { useLayoutEffect, useRef, useState } from "react";
import { X } from "lucide-react";

interface BookmarkModalProps {
  path: string;
  initialTitle: string;
  groups: string[];
  onClose: (result: { title: string; group: string } | null) => void;
}

export function BookmarkModal({ path, initialTitle, groups, onClose }: BookmarkModalProps) {
  const [title, setTitle] = useState(initialTitle);
  const [group, setGroup] = useState("");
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
    if (trimmedTitle) onClose({ title: trimmedTitle, group });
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
          <h2 id="bookmark-modal-title" className="m-0 text-xl font-semibold">Add bookmark</h2>
          <button
            className="flex h-7 w-7 items-center justify-center rounded border-0 bg-transparent text-[var(--text-muted)] hover:bg-[var(--bg-hover)] hover:text-[var(--text-primary)]"
            onClick={() => onClose(null)}
            aria-label="Close"
          >
            <X size={17} />
          </button>
        </div>

        <label className="grid grid-cols-[160px_1fr] items-center gap-4 border-b border-[var(--border-subtle)] pb-2.5 text-[13px]">
          <span>Path</span>
          <input
            value={path.replace(/\.[^/.]+$/, "")}
            readOnly
            className="min-w-0 rounded border border-[var(--border-medium)] bg-[var(--bg-tertiary)] px-2.5 py-1.5 text-[13px] text-[var(--text-secondary)] outline-none"
          />
        </label>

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
