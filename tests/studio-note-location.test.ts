// @vitest-environment jsdom
import React, { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { EditorView } from "@codemirror/view";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { Editor } from "../src/components/editor/Editor";
import { DEFAULT_SETTINGS } from "../src/types/settings";

(globalThis as typeof globalThis & { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
Range.prototype.getClientRects = () => [] as unknown as DOMRectList;
Range.prototype.getBoundingClientRect = () => new DOMRect();

const content = "# One heading\n\n*Field notes*\n\nThe tide changed.";
const change = vi.fn();
let host: HTMLDivElement;
let root: Root;

beforeEach(() => {
  change.mockClear();
  host = document.createElement("div");
  document.body.append(host);
  root = createRoot(host);
});

afterEach(async () => {
  await act(async () => root.unmount());
  host.remove();
});

function pane(id: string, path: string, overrides: Partial<React.ComponentProps<typeof Editor>> = {}) {
  return React.createElement(Editor, {
    key: id, tabs: [{ id, path, name: "Note", isModified: false }], activeTabId: id,
    vaultName: "Atlas", documentPath: path, content, viewMode: "editor",
    onAdjustFontSize: vi.fn(), onTabSelect: vi.fn(), onTabClose: vi.fn(),
    onContentChange: change, onViewModeChange: vi.fn(), onLinkClick: vi.fn(),
    disableInlineAI: true, ...overrides,
  });
}

const locations = (selector = "") => Array.from(
  host.querySelectorAll<HTMLElement>(selector + ".studio-note-location"), node => node.textContent,
);

it("scrolls the same location with each split surface, outside the editable text and rendered Markdown", async () => {
  const render = (locationPath: string) => act(async () => {
    root.render(pane("a", "Coast/Maps/Log.md", { viewMode: "split", locationPath }));
  });
  await render("Coast/Maps/Log.md");
  expect(locations(".cm-scroller > ")).toEqual(["Atlas / Coast / Maps"]);
  expect(locations(".editor-preview-scroller > ")).toEqual(["Atlas / Coast / Maps"]);
  expect(locations(".cm-content ")).toEqual([]);
  expect(locations(".markdown-preview ")).toEqual([]);
  const view = EditorView.findFromDOM(host.querySelector<HTMLElement>(".cm-editor")!)!;
  act(() => view.dispatch({ selection: { anchor: 2, head: 7 } }));
  await render("Islands/Log.md");
  expect(locations()).toEqual(["Atlas / Islands", "Atlas / Islands"]);
  expect(EditorView.findFromDOM(host.querySelector<HTMLElement>(".cm-editor")!)).toBe(view);
  expect(view.state.doc.toString()).toBe(content);
  expect(view.state.selection.main.from).toBe(2);
  expect(view.state.selection.main.to).toBe(7);
  expect(host.querySelectorAll(".cm-heading-1")).toHaveLength(1);
  expect(change).not.toHaveBeenCalled();
});

it("keeps locations local to each pane when switching and returning to a cached tab", async () => {
  const render = (path: string) => act(async () => {
    root.render(React.createElement(React.Fragment, null,
      pane("left", path), pane("right", "East/Weather.md", { viewMode: "preview" }),
    ));
  });
  await render("West/Weather.md");
  expect(locations()).toEqual(["Atlas / West", "Atlas / East"]);
  await render("Index.md");
  expect(locations()).toEqual(["Atlas", "Atlas / East"]);
  await render("West/Weather.md");
  expect(locations()).toEqual(["Atlas / West", "Atlas / East"]);
  expect(change).not.toHaveBeenCalled();
});

it("omits source and non-Markdown locations and never discloses absolute paths", async () => {
  await act(async () => root.render(pane("a", "Field/Log.md", {
    settings: { ...DEFAULT_SETTINGS, defaultEditingMode: "source" },
  })));
  expect(locations()).toEqual([]);
  await act(async () => root.render(pane("a", "Board.canvas")));
  expect(locations()).toEqual([]);
  await act(async () => root.render(pane("a", "C:\\Example\\Hidden\\Note.md", { viewMode: "preview" })));
  expect(locations()).toEqual(["Atlas"]);
  expect(host.querySelector(".studio-note-location")?.getAttribute("title")).toBe("Atlas");
});

it("mounts independent collapsed references in split view and keeps the Markdown document intact", async () => {
  const onOpenNote = vi.fn();
  await act(async () => root.render(pane("a", "Bay/Log.md", { viewMode: "split", onOpenNote })));
  const view = EditorView.findFromDOM(host.querySelector<HTMLElement>(".cm-editor")!)!;
  const edit = host.querySelector(".cm-content .note-references-toggle");
  const read = host.querySelector(".editor-preview-scroller > .note-references .note-references-toggle");
  expect(edit?.getAttribute("aria-expanded")).toBe("false");
  expect(read?.getAttribute("aria-expanded")).toBe("false");
  expect(host.querySelector(".markdown-preview .note-references")).toBeNull();
  expect(view.state.doc.toString()).toBe(content);
  expect(change).not.toHaveBeenCalled();
  await act(async () => root.render(pane("a", "Bay/Log.md", {
    viewMode: "split", onOpenNote, settings: { ...DEFAULT_SETTINGS, coreBacklinks: false },
  })));
  expect(host.querySelector(".note-references-toggle")).toBeNull();
});
