// @vitest-environment jsdom
import React, { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { installGlobalTooltips } from "../src/lib/tooltips";
import { Toast } from "../src/components/layout/Toast";
import { BookmarkModal } from "../src/components/modals/BookmarkModal";
import { EditorHeader } from "../src/components/editor/EditorHeader";

let root: Root;
let cleanupTooltip: (() => void) | undefined;
const key = (target: Element, value: string, composing = false) => {
  act(() => {
    target.dispatchEvent(new KeyboardEvent("keydown", { key: value, isComposing: composing, bubbles: true, cancelable: true }));
  });
};

beforeEach(() => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  document.body.innerHTML = '<button aria-label="Document menu"></button><main></main>';
  root = createRoot(document.querySelector("main")!);
});

afterEach(() => {
  cleanupTooltip?.();
  cleanupTooltip = undefined;
  act(() => root.unmount());
  document.body.replaceChildren();
  vi.restoreAllMocks();
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

it("supports menu keyboard navigation, skipping unavailable commands and returning focus", () => {
  const opener = document.querySelector("button")!;
  const copy = vi.fn();
  act(() => root.render(React.createElement(EditorHeader, {
    filePath: "Demo.md", isFocused: true, viewMode: "preview", onViewModeChange: vi.fn(),
    onCopyRelativePath: copy, onDeleteFile: vi.fn(),
  })));
  const open = () => act(() => {
    document.dispatchEvent(new CustomEvent("editor:format", { detail: { command: "more", anchor: { x: 20, y: 30 } } }));
  });
  open();
  const menu = document.querySelector<HTMLElement>('[role="menu"]')!;
  expect(menu.style.left).toBe("8px");
  expect(document.activeElement?.getAttribute("aria-checked")).toBe("true");
  key(document.activeElement!, "ArrowUp");
  expect(document.activeElement?.textContent).toBe("Delete file");
  key(document.activeElement!, "Home");
  key(document.activeElement!, "ArrowDown");
  expect(document.activeElement?.textContent).toBe("Copy relative path");
  key(document.activeElement!, "Escape");
  expect(document.activeElement).toBe(opener);
  expect(menu.isConnected).toBe(false);
  open();
  key(document.activeElement!, "ArrowDown");
  act(() => (document.activeElement as HTMLButtonElement).click());
  expect(copy).toHaveBeenCalledTimes(1);
  expect(document.activeElement).toBe(opener);
});

it("anchors shortcut hints to the active dialog without losing existing descriptions", async () => {
  vi.useFakeTimers();
  document.body.insertAdjacentHTML("beforeend", '<dialog open><button aria-describedby="detail" data-tooltip-position="auto" title="Bold (Ctrl+B)"></button></dialog>');
  const target = document.querySelector<HTMLButtonElement>("dialog button")!;
  cleanupTooltip = installGlobalTooltips();
  target.focus();
  vi.advanceTimersByTime(400);
  const hint = document.querySelector<HTMLElement>("dialog [role=tooltip]")!;
  expect(hint.querySelector("kbd")?.textContent).toBe("Ctrl+B");
  expect(target.getAttribute("aria-describedby")).toBe("detail openonyx-tooltip");
  key(target, "Escape");
  expect(target.getAttribute("aria-describedby")).toBe("detail");
  expect(hint.classList.contains("is-visible")).toBe(false);
  target.dispatchEvent(new Event("pointerover", { bubbles: true }));
  vi.advanceTimersByTime(400);
  target.remove();
  await Promise.resolve();
  expect(hint.classList.contains("is-visible")).toBe(false);
});

it("keeps a focused notification available and gives a replacement its own timeout", () => {
  vi.useFakeTimers();
  const onDismiss = vi.fn();
  const entry = { message: "Saved", type: "success" } as const;
  const error = { message: "Cannot save", type: "error" } as const;
  act(() => root.render(React.createElement(Toast, { notification: entry, onDismiss })));
  expect(document.querySelector('[role="status"]')?.textContent).toBe("Saved");
  const button = document.querySelector<HTMLButtonElement>(".studio-toast button")!;
  act(() => button.focus());
  act(() => vi.advanceTimersByTime(5000));
  expect(onDismiss).not.toHaveBeenCalled();
  act(() => button.blur());
  act(() => vi.advanceTimersByTime(2900));
  act(() => root.render(React.createElement(Toast, { notification: error, onDismiss })));
  expect(document.querySelector('[role="alert"]')?.textContent).toBe("Cannot save");
  act(() => vi.advanceTimersByTime(5999));
  expect(onDismiss).not.toHaveBeenCalled();
  act(() => vi.advanceTimersByTime(1));
  expect(onDismiss).toHaveBeenCalledExactlyOnceWith(error);
});

it("keeps Enter on Cancel and composing input from saving a bookmark", () => {
  const close = vi.fn();
  const opener = document.querySelector("button")!;
  opener.focus();
  Object.assign(HTMLDialogElement.prototype, {
    showModal(this: HTMLDialogElement) { this.open = true; },
    close(this: HTMLDialogElement) { this.open = false; },
  });
  try {
    act(() => root.render(React.createElement(BookmarkModal, {
      path: "Draft.md", initialTitle: "Draft", groups: [], onClose: close,
    })));
    const title = document.activeElement!;
    expect(title.tagName).toBe("INPUT");
    key(title, "Enter", true);
    const cancel = Array.from(document.querySelectorAll("dialog button")).find(button => button.textContent === "Cancel")!;
    key(cancel, "Enter");
    expect(close).not.toHaveBeenCalled();
    act(() => (cancel as HTMLButtonElement).click());
    expect(close).toHaveBeenCalledExactlyOnceWith(null);
    act(() => root.render(null));
    expect(document.activeElement).toBe(opener);
  } finally {
    Reflect.deleteProperty(HTMLDialogElement.prototype, "showModal");
    Reflect.deleteProperty(HTMLDialogElement.prototype, "close");
  }
});
