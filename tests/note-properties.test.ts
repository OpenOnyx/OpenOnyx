// @vitest-environment jsdom
import React, { act } from "react";
import { createRoot } from "react-dom/client";
import { EditorState } from "@codemirror/state";
import { EditorView } from "@codemirror/view";
import { undo } from "@codemirror/commands";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { Editor } from "../src/components/editor/Editor";
import { sourceDocument, sourceString } from "../src/utils/sourceFormat";
import { addProperty, noteProperties, propertyChanges, propertyHeader } from "../src/components/editor/notePropertySource";

(globalThis as typeof globalThis & { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
Range.prototype.getClientRects = () => [] as unknown as DOMRectList;
Range.prototype.getBoundingClientRect = () => new DOMRect();

const source = "\uFEFF---\r\n# survey\nstatus: 'Draft'  # stay\r\ntags: [coast,  bay]\r\npublished: false\n" +
  "related: \"[[Map]]\"\nwhen: 2026-06-19\nnotes: |\n  status: secret\nextra: &key {count: 3}\n---\r\n# Tides\r\n\nA note.";
function apply(content: string, key: string, value: string) {
  const { doc, extension } = sourceDocument(content);
  const state = EditorState.create({ doc, extensions: [extension] });
  const header = propertyHeader(content)!.raw;
  const field = noteProperties(header).fields.find(item => item.key === key)!;
  return sourceString(state.update({ changes: propertyChanges(header, field, value) }).state);
}

it("changes only value tokens in mixed separators, comments, quoted links and lists", () => {
  expect(apply(source, "status", "Done")).toBe(source.replace("'Draft'", "'Done'"));
  expect(apply(source, "tags", "coast, cove, birds")).toBe(source.replace("  bay]", "  cove, birds]"));
  expect(apply(source, "related", "Harbor")).toBe(source.replace("[[Map]]", "[[Harbor]]"));
  expect(apply(source, "when", "2027-01-01")).toBe(source.replace("2026-06-19", "2027-01-01"));
  const list = "---\ntags:\n  - first # one\n  - 'second'\n---\n";
  expect(apply(list, "tags", "first, bay, sea")).toBe(list.replace("'second'", "'bay'\n  - sea"));
  expect(() => apply(list, "tags", "")).toThrow(/Source/);
  expect(() => apply(source, "extra", "1")).toThrow(/Source/);
  expect(() => apply(source, "notes", "1")).toThrow(/Source/);
});

it("rejects malformed headers, duplicate keys and newline injection", () => {
  for (const text of ["---\nHeading\n---\nbody", "Hello\n---\na: b\n---\n", "---\na: b\n", "# Title"]) {
    expect(propertyHeader(text)).toBeUndefined();
  }
  expect(() => addProperty(source, "Status", "anything")).toThrow(/unique/);
  expect(() => addProperty(source, "my key", "first\ninjected: true")).toThrow(/one line/);
  expect(() => apply(source, "status", "ok\n---")).toThrow(/one line/);
});

let host: HTMLElement;
let root: ReturnType<typeof createRoot>;
const change = vi.fn();
beforeEach(() => {
  host = document.createElement("div");
  host.className = "studio-app leaf-editor-host";
  document.body.append(host);
  root = createRoot(host);
  change.mockClear();
});
afterEach(async () => { await act(async () => root.unmount()); host.remove(); });
function render(viewMode: "editor" | "preview" | "split", content = source, settings?: object, readOnly = false) {
  return act(async () => root.render(React.createElement(Editor, {
    tabs: [{ id: "one", path: "Tides.md", name: "Tides", isModified: false }],
    activeTabId: "one", documentPath: "Tides.md", content, viewMode, vaultName: "Bay", readOnly,
    settings: settings as never, onAdjustFontSize: vi.fn(), onTabSelect: vi.fn(), onTabClose: vi.fn(),
    onContentChange: change, onViewModeChange: vi.fn(), onLinkClick: vi.fn(),
  })));
}
const find = (selector: string) => host.querySelector<HTMLElement>(selector)!;
const click = (selector: string) => act(() => { find(selector).click(); });
const view = () => EditorView.findFromDOM(find(".cm-content"))!;
const visibleText = () => [...host.querySelectorAll(".cm-line")].map(el => el.textContent).join("\n");

it("shows one collapsible inspector under the existing editor title and dispatches one undoable change", async () => {
  await render("editor");
  expect(host.querySelectorAll(".inline-properties")).toHaveLength(1);
  expect(visibleText()).not.toContain("status:");
  expect(visibleText()).toContain("Tides");
  expect(find(".cm-content .cm-line")).toBe(find(".cm-heading-1"));
  expect(find(".cm-heading-1").nextElementSibling?.classList.contains("cm-property-slot")).toBe(true);
  expect(visibleText()).toContain("A note.");
  expect(view().state.selection.main.head).toBe(view().state.doc.toString().indexOf("# Tides"));
  expect(find(".cm-heading-1").compareDocumentPosition(find(".inline-properties")) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
  click(".inline-property-toggle");
  click('[aria-label="published"]');
  expect(sourceString(view().state)).toBe(source.replace("false", "true"));
  act(() => { undo(view()); });
  expect(sourceString(view().state)).toBe(source);
});

it("removes YAML from reading markup and preserves source bytes in a reader without a writer", async () => {
  await render("preview");
  expect(find(".markdown-preview h1").textContent).toBe("Tides");
  expect(find(".markdown-preview h1").nextElementSibling?.querySelector(".inline-properties")).toBeTruthy();
  expect(find(".markdown-preview").textContent).not.toContain("status:");
  click(".inline-property-toggle");
  click('[aria-label="published"]');
  expect(change).toHaveBeenCalledExactlyOnceWith(source.replace("false", "true"), true, "Tides.md");
});

it("routes read edits into a split writer, refusing a stale edit after a newer change", async () => {
  await render("split");
  click(".markdown-preview .inline-property-toggle");
  click('.markdown-preview [aria-label="Edit tags"]');
  act(() => view().dispatch({ changes: { from: view().state.doc.length, insert: "x" } }));
  click('.markdown-preview [aria-label="Save property"]');
  expect(find('[role="alert"]').textContent).toContain("changed");
  expect(sourceString(view().state)).toBe(source + "x");
});

it("respects read-only, hidden and source modes and does not show controls on regular notes", async () => {
  await render("preview", source, undefined, true);
  click(".inline-property-toggle");
  expect(find('[aria-label="published"]').hasAttribute("disabled")).toBe(true);
  await render("editor", source, { propertiesInDocument: "hidden" });
  expect(find(".inline-properties")).toBeNull();
  expect(visibleText()).not.toContain("status:");
  await render("editor", source, { defaultEditingMode: "source" });
  expect(find(".inline-properties")).toBeNull();
  expect(visibleText()).toContain("status:");
  await render("preview", "# Tides");
  expect(find(".inline-properties")).toBeNull();
});

it("preserves the first paragraph without a title, blocks prefix deletion, and supports quick check/uncheck", async () => {
  const text = "---\nchecked: false\n---\nFirst paragraph.";
  await render("editor", text);
  expect(visibleText()).toContain("First paragraph.");
  const from = view().state.selection.main.head;
  act(() => view().dispatch({ changes: { from: from - 1, to: from }, userEvent: "delete.backward" }));
  expect(sourceString(view().state)).toBe(text);
  click(".inline-property-toggle");
  click("[aria-label=checked]");
  expect(sourceString(view().state)).toBe(text.replace("false", "true"));
  click("[aria-label=checked]");
  expect(sourceString(view().state)).toBe(text);
});

it("restores the inspector after leaving Source and routes preview edits into its live writer", async () => {
  await render("editor", source, { defaultEditingMode: "source" });
  await render("split", source, { defaultEditingMode: "live-preview" });
  expect(host.querySelectorAll(".inline-properties")).toHaveLength(2);
  click(".markdown-preview .inline-property-toggle");
  click('.markdown-preview [aria-label="published"]');
  expect(sourceString(view().state)).toBe(source.replace("false", "true"));
  act(() => { undo(view()); });
  expect(sourceString(view().state)).toBe(source);
});

it("keeps unmodified block items, comments and indent on removal", () => {
  const list = "---\ntags:\n  - one # preserved\n  - two\nx: y\n---\n";
  expect(apply(list, "tags", "one")).toBe(list.replace("  - two\n", ""));
});
