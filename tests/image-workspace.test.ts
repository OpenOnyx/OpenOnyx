// @vitest-environment jsdom
import React, { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { undo } from "@codemirror/commands";
import { EditorView } from "@codemirror/view";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { Editor } from "../src/components/editor/Editor";
import { assetPath, resolveAsset, reviseImage } from "../src/components/editor/mediaSource";
import { getAPI } from "../src/utils/api";
import { sourceString } from "../src/utils/sourceFormat";

(globalThis as typeof globalThis & { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
Range.prototype.getClientRects = () => [] as unknown as DOMRectList;
Range.prototype.getBoundingClientRect = () => new DOMRect();

let host: HTMLElement;
let root: Root;
const open = vi.fn();
const reveal = vi.fn();
const pdf = vi.fn();
const change = vi.fn();
const error = vi.fn();
const doc = "# Tides\n\n![[files/bay.png|West|400]]\n\n![[files/chart.pdf|Chart]]\n\n![Station log](files/log.csv)";
const files = ["files/bay.png", "files/High water.jpg", "files/chart.pdf", "files/log.csv", "files/test.exe"];
beforeEach(() => {
  host = document.createElement("div");
  host.className = "studio-app";
  document.body.append(host);
  root = createRoot(host);
  vi.clearAllMocks();
  vi.spyOn(getAPI(), "getFileTree").mockResolvedValue(files.map(path => ({ path })));
  HTMLDialogElement.prototype.showModal ??= function () { this.open = true; };
  HTMLDialogElement.prototype.close ??= function () { this.open = false; };
});
afterEach(async () => {
  await act(async () => root.unmount());
  host.remove();
  vi.restoreAllMocks();
});
async function render(viewMode: "editor" | "preview", content = doc) {
  await act(async () => root.render(React.createElement(Editor, {
    tabs: [{ id: "one", path: "Survey.md", name: "Survey", isModified: false }],
    activeTabId: "one", documentPath: "Survey.md", content, viewMode,
    onAdjustFontSize: vi.fn(), onTabSelect: vi.fn(), onTabClose: vi.fn(),
    onContentChange: change, onViewModeChange: vi.fn(), onLinkClick: vi.fn(),
    onOpenNote: pdf, onOpenOriginal: open, onRevealMedia: reveal, onMediaError: error,
  })));
}
const find = (selector: string) => host.querySelector<HTMLElement>(selector)!;
const click = async (selector: string) => act(async () => { find(selector).click(); });
const type = (selector: string, value: string) => act(() => {
  const el = find(selector);
  Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")!.set!.call(el, value);
  el.dispatchEvent(new Event("input", { bubbles: true }));
});
const key = (el: HTMLElement, value: string) => act(() => {
  el.dispatchEvent(new KeyboardEvent("keydown", { key: value, bubbles: true, cancelable: true }));
});

it("changes only image metadata and source without rewriting titles, angle paths or wiki aliases", () => {
  expect(reviseImage('![Map|400](<files/a b.png> "Map of lake")', { width: 456, alignment: "right" }))
    .toBe('![Map|456](<files/a b.png> "Map of lake align=right")');
  expect(reviseImage('![Bay](<files/a.png> "Diagram width=400 crop=cover ox=1")', { width: 444, replacement: "files/new.png" }))
    .toBe('![Bay](<files/new.png> "Diagram width=444 crop=cover ox=1")');
  expect(reviseImage("![[old.png|Bay|400|align=center]]", { replacement: "files/High water.jpg", caption: "A | B", width: 380 }))
    .toBe("![[files/High water.jpg|Bay|380|align=center|caption=A%20%7C%20B]]");
  expect(reviseImage("![[old.png|Bay|380|align=center|caption=Scene]]", { caption: "", alignment: "left" }))
    .toBe("![[old.png|Bay|380]]");
});

it("rejects remote, ambiguous, encoded, executable and traversing asset paths", () => {
  for (const path of ["https://example.org/a.png", "/etc/a.png", "a/../b.png", "file:///etc/a.png",
    "x%2Ffoo.png", "a\\b.png", "x.exe", "assets/test.png) [x](evil.svg", "vault://remote/a.jpg"]) {
    expect(assetPath(path)).toBeNull();
    expect(reviseImage("![[photo.png]]", { replacement: path })).toBeNull();
  }
  expect(resolveAsset("a.png", ["x/a.png", "y/a.png"])).toBeNull();
  expect(resolveAsset("a.png", ["x/a.png"])).toBe("x/a.png");
});

it("resizes with the keyboard, aligns, captions and replaces the reference in one undoable edit", async () => {
  await render("editor");
  const view = EditorView.findFromDOM(find(".cm-editor"))!;
  key(find(".cm-image-widget-resize"), "ArrowRight");
  const resized = doc.replace("|400", "|410");
  expect(sourceString(view.state)).toBe(resized);
  await click('[aria-label="Image options"]');
  await click('[aria-label="Align center"]');
  type('[aria-label="Caption"]', "Flood tide");
  await click(".image-source button");
  expect(host.querySelectorAll(".image-options-list button")).toHaveLength(2);
  type('[aria-label="Search Library images"]', "High");
  await click(".image-options-list button");
  await click("dialog footer button:last-child");
  expect(sourceString(view.state)).toBe(resized.replace("files/bay.png|West|410", "files/High water.jpg|West|410|align=center|caption=Flood%20tide"));
  expect(find(".cm-image-widget").dataset.align).toBe("center");
  expect(find(".note-media-caption").textContent).toBe("Flood tide");
  act(() => { undo(view); });
  expect(sourceString(view.state)).toBe(resized);
});

it.each(["editor", "preview"] as const)("keeps matching attachment cards and resolves vault actions in %s", async mode => {
  await render(mode);
  expect(host.querySelectorAll(".note-attachment")).toHaveLength(2);
  await click('.note-attachment[data-kind="pdf"] [aria-label="Open original"]');
  expect(pdf).toHaveBeenCalledWith("files/chart.pdf");
  await click('.note-attachment[data-kind="file"] [aria-label="Reveal in Library"]');
  expect(reveal).toHaveBeenCalledWith("files/log.csv");
  await click('[aria-label="Open original"]');
  expect(open).toHaveBeenCalledWith("files/bay.png");
  expect(error).not.toHaveBeenCalled();
  expect(change).not.toHaveBeenCalled();
});

it("renders caption text without executing HTML and supports full-screen keys from Read", async () => {
  await render("preview", "![[files/bay.png|West|400|align=right|caption=%3Cem%3EWave%3C%2Fem%3E]]");
  expect(find(".note-media-figure").dataset.align).toBe("right");
  expect(find(".note-media-caption").textContent).toBe("<em>Wave</em>");
  expect(find(".note-media-caption em")).toBeNull();
  await click("img[data-preview-image]");
  key(find("dialog"), "f");
  expect(find(".note-image-viewer").dataset.immersive).toBe("true");
  key(find("dialog"), "Escape");
  expect(find(".note-image-viewer")).toBeNull();
  expect(document.activeElement).toBe(find("img[data-preview-image]"));
});

it("does not apply stale image edits to a changed note", async () => {
  await render("editor");
  const view = EditorView.findFromDOM(find(".cm-editor"))!;
  await click('[aria-label="Image options"]');
  type('[aria-label="Caption"]', "Old draft");
  act(() => { view.dispatch({ changes: { from: 0, insert: "New draft\n" } }); });
  await click("dialog footer button:last-child");
  expect(find("dialog [role=alert]").textContent).toMatch(/image changed/);
  expect(sourceString(view.state)).toBe("New draft\n" + doc);
});

it("keeps code examples inert even when they use image and attachment syntax", async () => {
  await render("editor", "# Examples\n\n~~~md\n![[files/chart.pdf]]\n~~~\n\n`![x](files/bay.png)`");
  expect(find(".note-attachment")).toBeNull();
  expect(find(".cm-image-widget")).toBeNull();
});

it("keeps browser fixture attachments distinct from notes in the Library", async () => {
  const { createMockAPI, seedMockFiles } = await import("../src/utils/mockAPI");
  seedMockFiles({ "Chart.SVG": "", "Readings.csv": "", "Tide.md": "" });
  try {
    expect((await createMockAPI().getFileTree()).map(item => item.extension)).toEqual([".svg", ".csv", ".md"]);
  } finally { seedMockFiles({}); }
});
