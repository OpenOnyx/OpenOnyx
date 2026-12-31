/**
 * Custom Modal Component
 *
 * Replaces native prompt() and confirm() which are not supported in Electron.
 * Provides a unified modal interface that works in both browser and Electron environments.
 */

import React, { useState, useId, useLayoutEffect, useRef } from "react";

interface ModalProps {
  type: "prompt" | "confirm";
  title: string;
  message: string;
  defaultValue?: string;
  onClose: (result: string | boolean) => void;
}

export function Modal({
  type,
  title,
  message,
  defaultValue = "",
  onClose,
}: ModalProps) {
  const [value, setValue] = useState(defaultValue);
  const dialogRef = useRef<HTMLDialogElement>(null);
  const titleId = useId();
  const messageId = useId();
  const finished = useRef(false);
  const enterTarget = useRef<EventTarget | null>(null);
  const backdropPress = useRef(false);

  useLayoutEffect(() => {
    const dialog = dialogRef.current!;
    const opener = document.activeElement;
    dialog.showModal();
    dialog.querySelector<HTMLElement>("input, button")!.focus({ preventScroll: true });

    return () => {
      dialog.close();
      // The Library context menu unmounts as it opens this confirmation.
      if (opener instanceof HTMLElement && opener.isConnected && opener !== document.body) {
        opener.focus({ preventScroll: true });
      }
      // Wait for React to remove the focused button. Skip StrictMode reopens.
      queueMicrotask(() => {
        if (dialog.open || document.activeElement !== document.body) return;
        const dock = document.querySelector(".studio-dock");
        const fallback = dock?.querySelector<HTMLElement>('button[aria-label="Library"]')
          ?? dock?.querySelector<HTMLElement>('button[aria-label="More tools"]');
        fallback?.focus({ preventScroll: true });
      });
    };
  }, []);

  const finish = (result: string | boolean) => {
    if (finished.current) return;
    finished.current = true;
    onClose(result);
  };
  const handleConfirm = () => finish(type === "confirm" ? true : value);
  const handleCancel = () => finish(type === "confirm" ? false : "");

  const handleKeyDown = (e: React.KeyboardEvent<HTMLDialogElement>) => {
    e.stopPropagation();
    if (e.nativeEvent.isComposing || e.nativeEvent.keyCode === 229) return;

    if (e.key === "Tab") {
      e.preventDefault();
      if (e.ctrlKey || e.metaKey || e.altKey) return;
      const controls = Array.from(e.currentTarget.querySelectorAll<HTMLElement>("input, button"));
      const index = controls.indexOf(document.activeElement as HTMLElement);
      const next = e.shiftKey ? Math.max(index, 0) - 1 : index + 1;
      controls[(next + controls.length) % controls.length].focus();
    } else if (e.key === "Escape") {
      e.preventDefault();
      handleCancel();
    } else if (e.key === "Enter") {
      // Commit on release so holding Enter cannot also activate the restored opener.
      e.preventDefault();
      if (!e.repeat) enterTarget.current = e.target;
    } else if ((e.ctrlKey || e.metaKey) && ["p", "f", "s", "o"].includes(e.key.toLowerCase())) {
      e.preventDefault();
    }
  };

  return (
    <dialog
      ref={dialogRef}
      className="motion-dialog-backdrop oo-modal"
      style={styles.overlay}
      aria-labelledby={titleId}
      aria-describedby={messageId}
      aria-modal="true"
      onKeyDown={handleKeyDown}
      onBlur={() => { enterTarget.current = null; }}
      onKeyUp={(e) => {
        if (e.key !== "Enter" || enterTarget.current !== e.target) return;
        enterTarget.current = null;
        if (e.nativeEvent.isComposing) return;
        if (e.target instanceof HTMLInputElement) handleConfirm();
        if (e.target instanceof HTMLButtonElement) e.target.click();
      }}
      onCancel={(e) => { e.preventDefault(); handleCancel(); }}
      onPointerDown={(e) => { backdropPress.current = e.target === e.currentTarget; }}
      onClick={(e) => {
        if (backdropPress.current && e.target === e.currentTarget) handleCancel();
      }}
    >
      <style>{`
        dialog.oo-modal::backdrop { background: transparent; }
        dialog.oo-modal button:focus, dialog.oo-modal input:focus {
          outline: 2px solid var(--text-primary) !important;
          outline-offset: 2px;
        }
      `}</style>
      <div className="motion-dialog" style={styles.modal}>
        <h2 id={titleId} style={styles.title}>{title}</h2>
        <p id={messageId} style={styles.message}>{message}</p>

        {type === "prompt" && (
          <input
            aria-labelledby={titleId}
            type="text"
            value={value}
            onChange={(e) => setValue(e.target.value)}
            style={styles.input}
          />
        )}

        <div style={styles.actions}>
          <button onClick={handleCancel} style={styles.cancelBtn}>
            Cancel
          </button>
          <button
            onClick={handleConfirm}
            style={type === "confirm" ? styles.dangerBtn : styles.confirmBtn}
          >
            {type === "confirm" ? "Delete" : "OK"}
          </button>
        </div>
      </div>
    </dialog>
  );
}

const styles: Record<string, React.CSSProperties> = {
  overlay: {
    position: "fixed",
    top: 0,
    left: 0,
    right: 0,
    bottom: 0,
    backgroundColor: "rgba(0, 0, 0, 0.6)",
    display: "flex",
    alignItems: "center",
    justifyContent: "center",
    margin: 0,
    padding: 0,
    border: 0,
    width: "100%",
    height: "100%",
    maxWidth: "none",
    maxHeight: "none",
    color: "inherit",
  },
  modal: {
    backgroundColor: "var(--bg-elevated, var(--bg-secondary))",
    borderRadius: "16px",
    padding: "clamp(16px, 4vw, 24px)",
    width: "min(400px, calc(100vw - 24px))",
    maxHeight: "calc(100dvh - 24px)",
    overflowY: "auto",
    overflowWrap: "anywhere",
    overscrollBehavior: "contain",
    boxShadow: "var(--shadow-md)",
    border: "1px solid var(--border-medium)",
  },
  title: {
    margin: "0 0 8px",
    lineHeight: 1.35,
    fontWeight: 600,
    letterSpacing: "-0.035em",
    fontSize: "18px",
    color: "var(--text-primary, #ffffff)",
  },
  message: {
    lineHeight: 1.55,
    overflowWrap: "anywhere",
    margin: "0 0 20px 0",
    fontSize: "14px",
    color: "var(--text-secondary, #a0a0b0)",
  },
  input: {
    width: "100%",
    padding: "10px 12px",
    marginBottom: "20px",
    borderRadius: "8px",
    border: "1px solid var(--border-medium, #3e3e50)",
    backgroundColor: "var(--bg-tertiary, #14141f)",
    color: "var(--text-primary, #ffffff)",
    fontSize: "14px",
    outline: "none",
  },
  actions: {
    display: "flex",
    justifyContent: "flex-end",
    gap: "10px",
  },
  cancelBtn: {
    padding: "8px 16px",
    fontWeight: 500,
    minHeight: "36px",
    borderRadius: "8px",
    border: "none",
    backgroundColor: "var(--bg-secondary, #1e1e2e)",
    color: "var(--text-secondary, #a0a0b0)",
    cursor: "pointer",
    fontSize: "14px",
  },
  confirmBtn: {
    padding: "8px 16px",
    fontWeight: 500,
    minHeight: "36px",
    borderRadius: "8px",
    border: "none",
    backgroundColor: "var(--accent-primary)",
    color: "var(--text-on-accent)",
    cursor: "pointer",
    fontSize: "14px",
  },
  dangerBtn: {
    padding: "8px 16px",
    fontWeight: 500,
    minHeight: "36px",
    borderRadius: "8px",
    border: "none",
    backgroundColor: "var(--danger, #ef4444)",
    color: "#ffffff",
    cursor: "pointer",
    fontSize: "14px",
  },
};
