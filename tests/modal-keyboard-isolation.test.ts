// @vitest-environment jsdom
import React, { act, StrictMode } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { Modal } from "../src/components/modals/Modal";

let root: Root;
const close = vi.fn();

beforeEach(() => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  // jsdom has no top layer. Exercise the component's focus and key handling here.
  Object.assign(HTMLDialogElement.prototype, {
    showModal(this: HTMLDialogElement) { this.open = true; },
    close(this: HTMLDialogElement) { this.open = false; },
  });
  document.body.innerHTML = '<div class="studio-dock"><button aria-label="Library"></button></div><button>Open</button><main></main>';
  root = createRoot(document.querySelector("main")!);
  close.mockClear();
});

afterEach(() => {
  act(() => root.unmount());
  document.body.replaceChildren();
  Reflect.deleteProperty(HTMLDialogElement.prototype, "showModal");
  Reflect.deleteProperty(HTMLDialogElement.prototype, "close");
  vi.unstubAllGlobals();
});

function render(type: "confirm" | "prompt" = "confirm") {
  act(() => root.render(React.createElement(StrictMode, null, React.createElement(Modal, {
    type, title: "Title", message: "Message", defaultValue: "Draft", onClose: close,
  }))));
  return document.querySelector("dialog")!;
}

function press(key: string, options: KeyboardEventInit = {}, type = "keydown") {
  const event = new KeyboardEvent(type, { key, bubbles: true, cancelable: true, ...options });
  act(() => { document.activeElement!.dispatchEvent(event); });
  return event;
}

it("contains focus and shortcuts, cancels once and restores the opener", () => {
  const opener = document.querySelectorAll("button")[1];
  opener.focus();
  const dialog = render();
  expect(dialog?.open).toBe(true);
  expect(document.getElementById(dialog.getAttribute("aria-labelledby")!)?.textContent).toBe("Title");
  expect(document.getElementById(dialog.getAttribute("aria-describedby")!)?.textContent).toBe("Message");
  const [cancel, remove] = Array.from(dialog.querySelectorAll("button"));
  expect(document.activeElement).toBe(cancel);
  const workspace = vi.fn();
  window.addEventListener("keydown", workspace);
  try {
    for (const target of [remove, cancel, remove]) {
      expect(press("Tab").defaultPrevented).toBe(true);
      expect(document.activeElement).toBe(target);
    }
    press("Tab", { shiftKey: true });
    expect(document.activeElement).toBe(cancel);
    press("Tab", { ctrlKey: true });
    expect(document.activeElement).toBe(cancel);
    expect(press("p", { ctrlKey: true }).defaultPrevented).toBe(true);
    press("x");
    expect(close).not.toHaveBeenCalled();
    press("Escape");
    cancel.click();
    expect(close.mock.calls).toEqual([[false]]);
    expect(workspace).not.toHaveBeenCalled();
    act(() => root.render(null));
    expect(document.activeElement).toBe(opener);
    press("Tab");
    expect(workspace).toHaveBeenCalledOnce();
  } finally {
    window.removeEventListener("keydown", workspace);
  }
});

it("rejects repeat activation and confirms only once on explicit Delete", () => {
  const dialog = render();
  expect(press("Enter", { repeat: true }).defaultPrevented).toBe(true);
  press("Enter", {}, "keyup");
  expect(close).not.toHaveBeenCalled();
  const remove = dialog.querySelectorAll("button")[1];
  press("Tab");
  press("Enter");
  press("Enter", { repeat: true });
  expect(close).not.toHaveBeenCalled();
  press("Enter", {}, "keyup");
  expect(close.mock.calls).toEqual([[true]]);
  remove.click();
  press("Escape");
  expect(close.mock.calls).toEqual([[true]]);
});

it("keeps text editing and composition local to the prompt", () => {
  const dialog = render("prompt");
  const input = dialog.querySelector("input")!;
  expect(document.activeElement).toBe(input);
  expect(press("v", { ctrlKey: true }).defaultPrevented).toBe(false);
  press("Enter", { isComposing: true });
  press("Enter", {}, "keyup");
  expect(close).not.toHaveBeenCalled();
  press("Tab", { shiftKey: true });
  expect(document.activeElement?.textContent).toBe("OK");
  press("Tab");
  expect(document.activeElement).toBe(input);
  press("Enter");
  press("Enter", {}, "keyup");
  expect(close.mock.calls).toEqual([["Draft"]]);
});

it("returns an empty string on prompt Escape", () => {
  render("prompt");
  press("Escape");
  expect(close.mock.calls).toEqual([[""]]);
});


it("returns to Library when the menu opener disappears", async () => {
  const [library, opener] = Array.from(document.querySelectorAll("button"));
  opener.focus();
  const dialog = render();
  opener.remove();
  const panel = dialog.querySelector("div")!;
  panel.dispatchEvent(new Event("pointerdown", { bubbles: true }));
  dialog.click();
  expect(close).not.toHaveBeenCalled();
  dialog.dispatchEvent(new Event("pointerdown", { bubbles: true }));
  dialog.click();
  dialog.dispatchEvent(new Event("cancel", { cancelable: true }));
  expect(close.mock.calls).toEqual([[false]]);
  act(() => root.render(null));
  await Promise.resolve();
  expect(document.activeElement).toBe(library);
});
