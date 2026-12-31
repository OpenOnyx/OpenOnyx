// @vitest-environment jsdom
import React, { act } from "react";
import { createRoot } from "react-dom/client";
import { undo } from "@codemirror/commands";
import { EditorView } from "@codemirror/view";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { Editor } from "../src/components/editor/Editor";
import { sourceString } from "../src/utils/sourceFormat";

(globalThis as typeof globalThis & { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
Range.prototype.getClientRects = () => [] as unknown as DOMRectList;
Range.prototype.getBoundingClientRect = () => new DOMRect();

const note = "| Name | Qty |\n| :--- | ---: |\n| **Pear** | 10 |\n| Lime | 2 |\n| Kiwi | 8 |";
let host: HTMLElement;
let root: ReturnType<typeof createRoot>;
const change = vi.fn();
beforeEach(() => {
  host = document.createElement("div");
  host.className = "studio-app";
  document.body.append(host);
  root = createRoot(host);
  change.mockClear();
  HTMLDialogElement.prototype.showModal ??= function () { this.open = true; };
  HTMLDialogElement.prototype.close ??= function () { this.open = false; };
});
afterEach(async () => {
  await act(async () => root.unmount());
  host.remove();
  vi.restoreAllMocks();
});
function render(viewMode: "editor" | "preview", content = note) {
  return act(async () => root.render(React.createElement(Editor, {
    tabs: [{ id: "one", path: "fruit.md", name: "Fruit", isModified: false }],
    activeTabId: "one", documentPath: "fruit.md", content, viewMode,
    onAdjustFontSize: vi.fn(), onTabSelect: vi.fn(), onTabClose: vi.fn(),
    onContentChange: change, onViewModeChange: vi.fn(), onLinkClick: vi.fn(),
  })));
}
const find = (selector: string) => host.querySelector<HTMLElement>(selector)!;
const click = (el: HTMLElement) => act(() => { el.click(); });
const press = (el: HTMLElement, key: string) => act(() => {
  el.dispatchEvent(new KeyboardEvent("keydown", { key, bubbles: true, cancelable: true }));
});
const type = (el: HTMLElement, value: string) => act(() => {
  Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")!.set!.call(el, value);
  el.dispatchEvent(new Event("input", { bubbles: true }));
});

it("keeps the original row and other note bytes while sorting, searching and editing a second table in Read", async () => {
  const source = "\uFEFF# Inventory\r\n\r\n~~~\n" + note + "\n~~~\n\n" + note + "\n\n" + note.replace(/\n/g, "\r\n") + "\n";
  await render("preview", source);
  const scroller = find(".editor-preview-scroller");
  scroller.scrollTop = 214;
  const openers = host.querySelectorAll<HTMLElement>('[aria-label="Expand table"]');
  expect(openers).toHaveLength(2);
  click(openers[1]);
  expect(find("dialog [aria-label='Freeze first column']").getAttribute("aria-pressed")).toBe("true");
  click(find("dialog [aria-label='Sort ascending by Qty']"));
  expect(find("dialog tbody td").textContent).toBe("Lime");
  type(find("dialog input[type=search]"), "kiwi");
  expect(host.querySelectorAll("dialog tbody tr")).toHaveLength(1);
  expect(change).not.toHaveBeenCalled();
  click(find("dialog tbody td:nth-child(2) button"));
  type(find("dialog td input"), "12|13");
  press(find("dialog td input"), "Enter");
  click(find(".expanded-done"));
  expect(change).toHaveBeenCalledExactlyOnceWith(source.replace(/8 \|\n$/, "12\\|13 |\n"), true, "fruit.md");
  expect(scroller.scrollTop).toBe(214);
  expect(document.activeElement).toBe(openers[1]);
});

it("opens Edit actions by keyboard, discards local views and applies a single undoable source change", async () => {
  await render("editor");
  const view = EditorView.findFromDOM(find(".cm-editor"))!;
  function open() {
    const target = find(".cm-live-table td");
    act(() => { target.dispatchEvent(new KeyboardEvent("keydown", { key: "F10", shiftKey: true, bubbles: true })); });
    click(document.querySelector<HTMLElement>('.onyx-table-menu [aria-label="Expand table"]')!);
  }
  open();
  click(find("dialog [aria-label='Freeze first column']"));
  press(find("dialog"), "Escape");
  expect(sourceString(view.state)).toBe(note);
  expect(find("dialog")).toBeNull();
  open();
  for (const [selector, value] of [["thead th", "Fruit"], ["tbody td", "**Peach**"]]) {
    click(find("dialog " + selector + " .expanded-value"));
    type(find("dialog table input"), value);
    press(find("dialog table input"), "Enter");
  }
  click(find(".expanded-done"));
  expect(sourceString(view.state)).toBe(note.replace("Name", "Fruit").replace("Pear", "Peach"));
  act(() => { undo(view); });
  expect(sourceString(view.state)).toBe(note);
});

it("refuses to overwrite a changed note from a stale reading session", async () => {
  await render("preview");
  click(find('[aria-label="Expand table"]'));
  click(find("dialog td button"));
  type(find("dialog td input"), "Fig");
  press(find("dialog td input"), "Enter");
  await render("preview", "Incoming\n\n" + note);
  click(find(".expanded-done"));
  expect(find("dialog [role=alert]").textContent).toMatch(/note changed/);
  expect(change).not.toHaveBeenCalled();
});

it("routes Read changes through the matching visible writer in a split", async () => {
  const pane = (mode: "editor" | "preview") => React.createElement(Editor, {
    key: mode, tabs: [{ id: mode, path: "fruit.md", name: "Fruit", isModified: false }],
    activeTabId: mode, documentPath: "fruit.md", content: note, viewMode: mode,
    onAdjustFontSize: vi.fn(), onTabSelect: vi.fn(), onTabClose: vi.fn(),
    onContentChange: change, onViewModeChange: vi.fn(), onLinkClick: vi.fn(),
  });
  await act(async () => root.render(React.createElement("div", { className: "leaf-editor-host" }, pane("editor"), pane("preview"))));
  const view = EditorView.findFromDOM(find(".cm-editor"))!;
  click(find('[aria-label="Expand table"]'));
  click(find("dialog td button"));
  type(find("dialog td input"), "Fig");
  press(find("dialog td input"), "Enter");
  click(find(".expanded-done"));
  expect(sourceString(view.state)).toBe(note.replace("**Pear**", "Fig"));
});
