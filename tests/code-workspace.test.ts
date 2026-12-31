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

const note = "# Station\n\n~~~ts name=survey\nconst tide = 2;\nconst fog = false;\n~~~\n";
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
    tabs: [{ id: "one", path: "station.md", name: "Station", isModified: false }],
    activeTabId: "one", documentPath: "station.md", content, viewMode,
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

it("changes only the chosen fence token in Read and preserves metadata, mixed line endings and a BOM", async () => {
  const source = "\uFEFF" + note + "\n" + note.replace(/\n/g, "\r\n");
  await render("preview", source);
  const openers = host.querySelectorAll<HTMLElement>(".note-code-language");
  expect(openers).toHaveLength(2);
  click(openers[1]);
  const input = find("dialog input");
  expect(document.activeElement).toBe(input);
  type(input, "nonsense");
  expect(find("dialog [role=status]").textContent).toMatch(/No matching/);
  type(input, "py");
  press(input, "Enter");
  expect(change).toHaveBeenCalledExactlyOnceWith(
    source.replace("~~~ts name=survey\r\n", "~~~python name=survey\r\n"), true, "station.md");
});

it("keeps display toggles local and applies a single undoable language edit in Edit", async () => {
  await render("editor", note + "\n" + note);
  const view = EditorView.findFromDOM(find(".cm-editor"))!;
  const number = () => find('[aria-label="Show line numbers"]');
  click(number());
  expect(number().getAttribute("aria-pressed")).toBe("true");
  expect([...host.querySelectorAll(".cm-line[data-code-line]")].map(el => el.getAttribute("data-code-line"))).toEqual(["1", "2"]);
  const wrap = () => find('[aria-label="Wrap lines"]');
  const before = wrap().getAttribute("aria-pressed");
  click(wrap());
  expect(wrap().getAttribute("aria-pressed")).not.toBe(before);
  expect(sourceString(view.state)).toBe(note + "\n" + note);
  act(() => { view.dispatch({ changes: { from: 0, insert: "Above\n" } }); });
  expect(number().getAttribute("aria-pressed")).toBe("true");
  click(find(".note-code-language"));
  const input = find("dialog input");
  type(input, "java");
  press(input, "ArrowDown");
  press(input, "Enter");
  expect(sourceString(view.state)).toBe("Above\n" + note.replace("~~~ts", "~~~java") + "\n" + note);
  act(() => { undo(view); });
  expect(sourceString(view.state)).toBe("Above\n" + note + "\n" + note);
});

it("renders safe highlighted code with unchanged text and line counts through expansion and collapse", async () => {
  const text = 'def tide():\n\n    return "<img src=x>"\n';
  await render("preview", "~~~py\n" + text + "~~~\n");
  expect(find("pre .tok-keyword").textContent).toBe("def");
  click(find('[aria-label="Show line numbers"]'));
  expect(host.querySelectorAll("pre [data-code-line]")).toHaveLength(3);
  expect(find("pre").textContent).toBe(text);
  const opener = find('[aria-label="Expand code block"]');
  click(opener);
  expect(find("dialog pre").textContent).toBe(text);
  expect(find("dialog pre img")).toBeNull();
  click(find('dialog [aria-label="Wrap lines"]'));
  expect(find("dialog pre").dataset.wrap).toBe("true");
  press(find("dialog"), "Escape");
  expect(document.activeElement).toBe(opener);
  click(find(".note-code-fold"));
  expect(find(".reading-block-scroll").hidden).toBe(true);
  click(find(".note-code-fold"));
  expect(find("pre").textContent).toBe(text);
  expect(change).not.toHaveBeenCalled();
});

it("refuses stale writes while the picker is open", async () => {
  await render("preview");
  click(find(".note-code-language"));
  await render("preview", "# New draft\n" + note);
  type(find("dialog input"), "rust");
  press(find("dialog input"), "Enter");
  expect(find("dialog [role=status]").textContent).toMatch(/note changed/);
  expect(change).not.toHaveBeenCalled();
});

it("leaves raw HTML code read-only and keeps Markdown outside the block intact", async () => {
  await render("preview", "<pre><code>const n = 10;</code></pre>\n\n" + note);
  click(find(".note-code-language"));
  expect(find("dialog [role=status]").textContent).toMatch(/unavailable/);
  expect(change).not.toHaveBeenCalled();
});

it("applies Read language changes through the matching split writer and rejects divergent drafts", async () => {
  const pane = (mode: "editor" | "preview") => React.createElement(Editor, {
    key: mode, tabs: [{ id: mode, path: "station.md", name: "Station", isModified: false }],
    activeTabId: mode, documentPath: "station.md", content: note, viewMode: mode,
    onAdjustFontSize: vi.fn(), onTabSelect: vi.fn(), onTabClose: vi.fn(),
    onContentChange: change, onViewModeChange: vi.fn(), onLinkClick: vi.fn(),
  });
  await act(async () => root.render(React.createElement("div", { className: "leaf-editor-host" }, pane("editor"), pane("preview"))));
  const view = EditorView.findFromDOM(find(".cm-editor"))!;
  click(find(".markdown-preview .note-code-language"));
  type(find("dialog input"), "rust");
  press(find("dialog input"), "Enter");
  expect(sourceString(view.state)).toBe(note.replace("~~~ts", "~~~rust"));
  act(() => { undo(view); });
  expect(sourceString(view.state)).toBe(note);
  click(find(".markdown-preview .note-code-language"));
  act(() => { view.dispatch({ changes: { from: view.state.doc.length, insert: "\nNew entry" } }); });
  type(find("dialog input"), "python");
  press(find("dialog input"), "Enter");
  expect(find("dialog [role=status]").textContent).toMatch(/note changed/);
  expect(sourceString(view.state)).toBe(note + "\nNew entry");
});

it("treats a shorter inner fence as literal code and expands the complete editable block", async () => {
  const text = "const a = 1;\n~~~\nconst b = 2;\n";
  const source = "# Gauge\n\n~~~~ts\n" + text + "~~~~\n";
  await render("editor", source);
  const view = EditorView.findFromDOM(find(".cm-editor"))!;
  click(find('[aria-label="Show line numbers"]'));
  expect(host.querySelectorAll(".cm-line[data-code-line]")).toHaveLength(3);
  click(find('[aria-label="Expand code block"]'));
  expect(find("dialog pre").textContent).toBe(text);
  press(find("dialog"), "Escape");
  expect(sourceString(view.state)).toBe(source);
});
