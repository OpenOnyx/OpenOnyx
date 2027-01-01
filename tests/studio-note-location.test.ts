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

it("keeps reading controls usable without ResizeObserver when a pane is resized", async () => {
  vi.stubGlobal("ResizeObserver", undefined);
  try {
    await act(async () => root.render(pane("a", "Bay/Log.md", { viewMode: "preview" })));
    const scroller = host.querySelector<HTMLElement>(".editor-preview-scroller")!;
    const menu = host.querySelector<HTMLElement>(".reader-appearance")!;
    Object.defineProperty(scroller, "clientHeight", { value: 320 });
    window.dispatchEvent(new Event("resize"));
    expect(menu.style.getPropertyValue("--reader-height")).toBe("252px");
    await act(async () => menu.querySelector("button")!.click());
    expect(menu.querySelector("section")).not.toBeNull();
    expect(locations()).toEqual(["Atlas / Bay"]);
  } finally {
    vi.unstubAllGlobals();
  }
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

it("navigates folders and opens exact note paths from a live editor without changing its source", async () => {
  const onOpenNote = vi.fn();
  const beside = vi.fn();
  const notes = ["Bay/Log.md", "Bay/A/Log.md", "Bay/A/B/More.md", "Bay/Plan.canvas", "Bay/../Bad.md", "Bays/Other.md"]
    .map(path => ({ name: path, path }));
  const press = (key: string) => act(() => {
    document.activeElement?.dispatchEvent(new KeyboardEvent("keydown", { key, bubbles: true, cancelable: true }));
  });
  document.addEventListener("studio:open-beside", beside);
  try {
    await act(async () => root.render(pane("id", "Bay/Log.md", { onOpenNote, availableNotes: notes })));
    const crumb = host.querySelector<HTMLButtonElement>('.studio-note-location [data-folder="Bay"]')!;
    act(() => crumb.click());
    const dialog = () => document.querySelector(".note-directory");
    expect(Array.from(dialog()!.querySelectorAll("[data-entry]"), n => n.textContent)).toEqual(["A", "Log"]);
    expect(document.activeElement?.textContent).toBe("A");
    press("ArrowRight");
    expect(dialog()?.getAttribute("aria-label")).toBe("Bay/A");
    press("ArrowLeft");
    press("Escape");
    expect(dialog()).toBeNull();
    expect(document.activeElement).toBe(crumb);
    press("ArrowDown");
    press("ArrowRight");
    press("End");
    press("ArrowRight");
    expect(beside.mock.calls[0][0].detail).toEqual({ path: "Bay/A/Log.md" });
    expect(onOpenNote).not.toHaveBeenCalled();
    act(() => crumb.click());
    act(() => dialog()!.querySelector<HTMLButtonElement>("[aria-current]")!.click());
    expect(onOpenNote).toHaveBeenCalledWith("Bay/Log.md");
    expect(dialog()).toBeNull();
    expect(change).not.toHaveBeenCalled();
  } finally { document.removeEventListener("studio:open-beside", beside); }
});

it("copies only a relative note path from Read and closes its menu when switching notes", async () => {
  const { getAPI } = await import("../src/utils/api");
  const copy = vi.spyOn(getAPI(), "writeClipboardText").mockResolvedValue(undefined);
  const settings = { viewMode: "preview" as const, onOpenNote: vi.fn() };
  try {
    await act(async () => root.render(pane("id", "Bay/Study log.md", settings)));
    const crumb = host.querySelector<HTMLButtonElement>('.studio-note-location [data-folder="Bay"]')!;
    await act(async () => {
      crumb.dispatchEvent(new MouseEvent("contextmenu", { bubbles: true, cancelable: true }));
    });
    expect(copy).toHaveBeenCalledWith("Bay/Study log.md");
    expect(document.querySelector(".note-directory [role=status]")?.textContent).toBe("Note path copied");
    await act(async () => root.render(pane("id", "/private/Log.md", settings)));
    expect(document.querySelector(".note-directory")).toBeNull();
    expect(host.querySelector(".studio-note-location button")).toBeNull();
  } finally { copy.mockRestore(); }
});
