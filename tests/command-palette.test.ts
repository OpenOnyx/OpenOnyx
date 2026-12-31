// @vitest-environment jsdom
import React, { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { CommandPalette } from "../src/components/modals/CommandPalette";
import { installTableTools, removeTableTools } from "../src/components/editor/tableTools";

(globalThis as any).IS_REACT_ACT_ENVIRONMENT = true;
let root: Root;
let host: HTMLDivElement;
const close = vi.fn();
const commands = [
  { id: "new-note", category: "File", label: "New note", shortcut: "Ctrl+N", action: vi.fn() },
  { id: "plugin", category: "Plugin", label: "Send (copy)", action: vi.fn() },
  { id: "save", category: "File", label: "Save note", action: vi.fn() },
];

beforeEach(() => {
  localStorage.clear();
  host = document.createElement("div");
  document.body.append(host);
  root = createRoot(host);
});
afterEach(() => {
  act(() => root.unmount());
  host.remove();
  vi.clearAllMocks();
  localStorage.clear();
});

function show() {
  act(() => root.render(React.createElement(CommandPalette, { commands, onClose: close })));
  return host.querySelector("input")!;
}
function type(value: string) {
  const input = host.querySelector("input")!;
  act(() => {
    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")!.set!.call(input, value);
    input.dispatchEvent(new Event("input", { bubbles: true }));
  });
}
function key(key: string, options: KeyboardEventInit = {}) {
  act(() => { document.activeElement?.dispatchEvent(new KeyboardEvent("keydown", { key, bubbles: true, ...options })); });
}
const selected = () => host.querySelector<HTMLElement>('[aria-selected="true"]')!;

it("groups commands, wraps keyboard selection and highlights literal words without duplicating recents", () => {
  const input = show();
  expect(document.activeElement).toBe(input);
  expect(input.getAttribute("aria-activedescendant")).toBe(selected().id);
  expect(host.querySelectorAll('[aria-label="File"] button')).toHaveLength(2);
  key("ArrowUp");
  expect(selected().textContent).toBe("Send (copy)");
  type("copy) send");
  expect(Array.from(host.querySelectorAll("mark"), mark => mark.textContent)).toEqual(["Send", "copy)"]);
  key("Enter", { isComposing: true });
  expect(close).not.toHaveBeenCalled();
  key("Enter");
  expect(commands[1].action).toHaveBeenCalledTimes(1);
  act(() => root.render(null));
  show();
  expect(host.querySelector('[aria-label="Recently used"] button')).toBe(selected());
  expect(host.querySelectorAll("button")).toHaveLength(3);
  type("zzzz");
  key("Enter");
  expect(close).toHaveBeenCalledTimes(1);
  expect(host.querySelector('[role="status"]')?.textContent).toContain("No matching");
});

it("restores the opener on Escape without letting workspace shortcuts leak out", () => {
  const opener = document.createElement("button");
  document.body.prepend(opener);
  const workspace = vi.fn();
  window.addEventListener("keydown", workspace);
  try {
    opener.focus();
    show();
    key("s", { ctrlKey: true });
    key("Escape");
    expect(workspace).not.toHaveBeenCalled();
    expect(close).toHaveBeenCalledTimes(1);
    expect(document.activeElement).toBe(opener);
  } finally {
    window.removeEventListener("keydown", workspace);
    opener.remove();
  }
});

it("targets the cell where the palette opened and invalidates commands if that table goes away", () => {
  const wrapper = document.createElement("div");
  wrapper.innerHTML = "<table><tr><th>A</th><th>B</th></tr><tr><td>1</td><td tabindex='0'>2</td></tr></table>";
  document.body.prepend(wrapper);
  const table = wrapper.querySelector("table")!;
  const run = vi.fn();
  const open = vi.fn();
  window.addEventListener("oo:command-palette", open);
  try {
    installTableTools(wrapper, table, run);
    table.rows[1].cells[1].focus();
    key("p", { ctrlKey: true });
    expect(open).toHaveBeenCalledOnce();
    show();
    expect(selected().closest('[role="group"]')?.getAttribute("aria-label")).toContain("Row 1 · Column 2");
    type("align right");
    act(() => selected().click());
    expect(run).toHaveBeenCalledExactlyOnceWith("align-right", 1, 1);
    act(() => root.render(null));
    show();
    type("row below");
    removeTableTools(wrapper);
    key("Enter");
    expect(run).toHaveBeenCalledTimes(1);
  } finally {
    window.removeEventListener("oo:command-palette", open);
    removeTableTools(wrapper);
    wrapper.remove();
  }
});
