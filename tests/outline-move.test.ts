// @vitest-environment jsdom
import React, { act, createElement as h } from "react";
import { createRoot } from "react-dom/client";
import { EditorView } from "@codemirror/view";
import { history, undo, undoDepth } from "@codemirror/commands";
import { afterEach, expect, it, vi } from "vitest";
import { DraftContext, DraftStatus } from "../src/context/DraftStatus";
import { OutlinePane } from "../src/components/panels/OutlinePane";
import { moveOutlineSection, sectionMove } from "../src/utils/outlineMove";
import { sourceDocument, sourceString } from "../src/utils/sourceFormat";

const path = "Fieldwork/Logbook.md";
function setup(source: string, editable = true) {
  const loaded = sourceDocument(source);
  const view = new EditorView({ parent: document.body, doc: loaded.doc,
    extensions: [loaded.extension, history(), EditorView.editable.of(editable)] });
  const drafts = new DraftStatus();
  const pane = { path, focused: true, editing: true, view: () => view, busy: () => false, refreshReader() {} };
  drafts.mountPane("A", pane);
  return { drafts, pane, view };
}
afterEach(() => { vi.unstubAllGlobals(); });

it("moves a duplicate heading with its nested Markdown and undoes only that move", () => {
  const intro = "\uFEFF---\r\ntitle: Bay\r\n---\r\n# Fieldwork\r\n";
  const one = "## Pier\r\n| A | B |\r\n| --- | --- |\r\n| 1 | 2 |\r\n### Child\r\n~~~md\r\n## Fake\r\n~~~";
  const two = "## Pier\r\nDock";
  const original = intro + one + "\r\n\r\n" + two;
  const { drafts, view } = setup(original);
  try {
    view.dispatch({ changes: { from: view.state.doc.length, insert: "!" }, userEvent: "input.type" });
    expect(moveOutlineSection(drafts, path, original + "!", 5, 14, true)).toBe(8);
    expect(sourceString(view.state)).toBe(intro + two + "!\r\n\r\n" + one);
    expect(undoDepth(view.state)).toBe(2);
    expect(undo(view)).toBe(true);
    expect(sourceString(view.state)).toBe(original + "!");
  } finally { view.destroy(); }
});

it("preserves a Setext title, mixed separators and trailing newline when moving up", () => {
  const source = "Bay\n===\r\nFirst\r---\nA\n## Second\r\nB\n";
  const { drafts, view } = setup(source);
  try {
    expect(moveOutlineSection(drafts, path, source, 6, 3, false)).toBe(3);
    expect(sourceString(view.state)).toBe("Bay\n===\r\n## Second\rB\nFirst\n---\r\nA\n");
    expect(undo(view)).toBe(true);
    expect(sourceString(view.state)).toBe(source);
  } finally { view.destroy(); }
});

it("rejects unsafe boundaries, self drops and descendant targets", () => {
  const text = "# Note\n## Pier\n### Sand\n## Dock\n~~~\n## Example";
  expect(sectionMove(text, 4, 2, false)).toBeNull();
  expect(sectionMove(text, 2, 2, true)).toBeNull();
  expect(sectionMove(text, 2, 3, true)).toBeNull();
  expect(sectionMove(text, 6, 2, false)).toBeNull();
});

it("ignores a stale outline, a switched note, multiple writers and a read-only editor", () => {
  const source = "# A\n# B";
  const { drafts, pane, view } = setup(source);
  const readOnly = setup(source, false);
  try {
    expect(moveOutlineSection(drafts, path, "# A\n# Old", 1, 2, true)).toBeNull();
    expect(moveOutlineSection(drafts, "Elsewhere.md", source, 1, 2, true)).toBeNull();
    drafts.mountPane("B", { ...pane, focused: false });
    expect(moveOutlineSection(drafts, path, source, 1, 2, true)).toBeNull();
    expect(moveOutlineSection(readOnly.drafts, path, source, 1, 2, true)).toBeNull();
    expect(undoDepth(view.state) + undoDepth(readOnly.view.state)).toBe(0);
  } finally { view.destroy(); readOnly.view.destroy(); }
});

it.each(["drag", "keyboard"])("reorders from the expanded tree by %s without invoking navigation", method => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  const text = "# A\none\n# B\ntwo";
  const { view, drafts } = setup(text);
  const host = document.body.appendChild(document.createElement("div"));
  const root = createRoot(host);
  const go = vi.fn();
  try {
    act(() => root.render(h(DraftContext.Provider, { value: drafts },
      h(OutlinePane, { content: text, visible: true, documentPath: path, onHeadingClick: go }))));
    const [a, b] = host.querySelectorAll<HTMLButtonElement>("[data-outline-line]");
    if (method === "keyboard") {
      act(() => { a.dispatchEvent(new KeyboardEvent("keydown", { key: "ArrowDown", altKey: true, bubbles: true })); });
    } else {
      const dataTransfer = { setData: vi.fn() };
      const fire = (el: HTMLElement, type: string) => act(() => {
        const event = new MouseEvent(type, { bubbles: true, cancelable: true, clientY: 10 });
        el.dispatchEvent(Object.assign(event, { dataTransfer }));
      });
      fire(a, "dragstart");
      fire(b, "dragover");
      fire(b, "drop");
    }
    expect(sourceString(view.state)).toBe("# B\ntwo\n# A\none");
    expect(go).not.toHaveBeenCalled();
    expect(undoDepth(view.state)).toBe(1);
  } finally { act(() => root.unmount()); host.remove(); view.destroy(); }
});
