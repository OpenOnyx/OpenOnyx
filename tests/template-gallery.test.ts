// @vitest-environment jsdom
import React, { act, createElement as h } from "react";
import { createRoot } from "react-dom/client";
import { history, undo, undoDepth } from "@codemirror/commands";
import { EditorView } from "@codemirror/view";
import { afterEach, expect, it, vi } from "vitest";
import type { FileEntry } from "../src/types";
import { DraftContext, DraftStatus } from "../src/context/DraftStatus";
import { TemplateModal, processTemplateVariables } from "../src/components/modals/TemplateModal";
import { sourceDocument, sourceString } from "../src/utils/sourceFormat";
import { insertTemplate, saveTemplate, templateCatalog, templateSource } from "../src/utils/templateGallery";

// jsdom has no layout engine. CodeMirror measures its text on the next frame.
Range.prototype.getClientRects = () => [] as unknown as DOMRectList;
Range.prototype.getBoundingClientRect = () => new DOMRect();

const api = vi.hoisted(() => ({
  readFile: vi.fn(async (_path: string) => ""),
  fileExists: vi.fn(async (_path: string) => false),
  createFile: vi.fn(async (_path: string, _body?: string) => {}),
}));
vi.mock("../src/utils/api", () => ({ getAPI: () => api }));

const path = "Fieldwork/At low water.md";
function entry(path: string, children?: FileEntry[]): FileEntry {
  return { path, name: path.split("/").pop()!, children, isDirectory: !!children,
    absolutePath: path, extension: children ? "" : ".md", size: 0, modifiedAt: 0 };
}
const a = "Templates/Logbook.md", b = "Templates/Studio/Logbook.md";
const entries = [entry("Templates", [entry(a), entry("Templates/Studio", [
  entry(b), entry("Templates/Studio/Map.excalidraw.md"), entry("Elsewhere/Note.md"),
])]), entry(path)];
const catalog = templateCatalog(entries, "/templates/");
const current = () => true;

function editor(source: string) {
  const drafts = new DraftStatus();
  const loaded = sourceDocument(source);
  const view = new EditorView({ parent: document.body, doc: loaded.doc, extensions: [loaded.extension, history()] });
  drafts.mountPane("note", { path, focused: true, editing: true, view: () => view, busy: () => false, refreshReader() {} });
  return { view, drafts };
}

afterEach(() => {
  vi.resetAllMocks();
  vi.unstubAllGlobals();
  localStorage.clear();
});

it("limits categories to the configured folder and keeps duplicate names distinct", () => {
  expect(catalog).toEqual({ folder: "Templates", categories: ["Studio"], items: [
    { path: a, name: "Logbook", category: "" }, { path: b, name: "Logbook", category: "Studio" },
  ] });
  expect(templateCatalog(entries, "../Templates").folder).toBe("");
  expect(templateCatalog(entries, "Templates/Studio").items.map(item => item.path)).toEqual([b]);
  expect(api.readFile).not.toHaveBeenCalled();
});

it("saves the exact selection or unsaved note bytes to a new category without changing the document", async () => {
  const text = "\uFEFFA\r\nwaves\r\nand\rsand\nB";
  const { view } = editor(text);
  try {
    const end = view.state.doc.line(4).to;
    view.dispatch({ selection: { anchor: end, head: 2 } });
    const { note, selection } = templateSource(view.state);
    expect(note).toBe(text);
    expect(selection).toBe("waves\r\nand\rsand");
    api.readFile.mockResolvedValueOnce(selection).mockResolvedValueOnce(note);
    await saveTemplate(api, catalog, "Waves.md", "Coast/Logs", selection, current);
    await saveTemplate(api, catalog, "Survey", "", note, current);
    expect(api.createFile.mock.calls).toEqual([
      ["Templates/Coast/Logs/Waves.md", selection], ["Templates/Survey.md", note],
    ]);
    expect(sourceString(view.state)).toBe(text);
    expect(undoDepth(view.state)).toBe(0);
  } finally { view.destroy(); }
});

it("rejects indexed duplicates, existing empty files, unsafe paths and ownership changes", async () => {
  const save = (name: string, category = "", valid = current) => saveTemplate(api, catalog, name, category, "water", valid);
  await expect(save("logbook", "studio")).rejects.toThrow(/already exists/);
  await expect(save("../Other")).rejects.toThrow(/name/);
  await expect(save("Safe", "../Other")).rejects.toThrow(/name/);
  api.fileExists.mockResolvedValueOnce(true);
  await expect(save("Empty")).rejects.toThrow(/already exists/);
  let active = true;
  api.fileExists.mockImplementationOnce(async () => { active = false; return false; });
  await expect(save("Late", "", () => active)).rejects.toThrow(/active note/);
  expect(api.createFile).not.toHaveBeenCalled();
  api.readFile.mockResolvedValueOnce("Someone else's template");
  await expect(save("Race")).rejects.toThrow(/already exists/);
  expect(api.createFile).toHaveBeenCalledTimes(1);
});

it("renders inert Markdown, ignores a previous read, persists favorites per vault and inserts the exact preview once", async () => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  const { view, drafts } = editor("Unpublished");
  const host = document.body.appendChild(document.createElement("div"));
  const root = createRoot(host);
  const onInsert = vi.fn((content: string) => insertTemplate(drafts, path, content));
  const show = async (vault: string) => {
    await act(async () => {
      root.render(h(DraftContext.Provider, { value: drafts }, h(TemplateModal, {
        key: vault, vaultPath: vault, path, entries, current, readerSource: () => "",
        onInsert, onClose: vi.fn(), refresh: async () => {}, currentNoteName: "Estuary",
      })));
    });
  };
  const button = (selector: string) => host.querySelector<HTMLButtonElement>(selector)!;
  const click = async (selector: string) => { await act(async () => button(selector).click()); };
  let finish!: (value: string) => void;
  const delayed = new Promise<string>(resolve => { finish = resolve; });
  const markdown = "# {{title}}\n\n**Tides** [link](javascript:alert) ![image](remote.png)\n\n<img onerror=alert(1)>\n\n{{uuid}}";
  api.readFile.mockReturnValueOnce(delayed).mockResolvedValue(markdown);
  try {
    await show("Tides");
    expect(api.readFile).toHaveBeenCalledExactlyOnceWith(a);
    expect(button(".tg-primary").disabled).toBe(true);
    const search = host.querySelector("input")!;
    await act(async () => { search.dispatchEvent(new KeyboardEvent("keydown", { key: "ArrowDown", bubbles: true })); });
    await act(async () => { finish("# Previous"); });
    const article = host.querySelector("article")!;
    expect(article.querySelector("h2")?.textContent).toBe("Estuary");
    expect(article.querySelector("strong")?.textContent).toBe("Tides");
    expect(article.querySelector("a,img,script,iframe")).toBeNull();
    expect(article.textContent).not.toContain("Previous");
    await click('[aria-label="Favorite template"]');
    await click('[aria-label="Show favorites"]');
    expect(host.querySelectorAll(".tg-list button")).toHaveLength(1);
    expect(button(".tg-list button").title).toBe(b);
    expect(api.readFile).toHaveBeenCalledTimes(2);
    await show("Other");
    await click('[aria-label="Show favorites"]');
    expect(host.querySelectorAll(".tg-list button")).toHaveLength(0);
    await show("Tides");
    await click('[aria-label="Show favorites"]');
    expect(button(".tg-list button").title).toBe(b);
    const id = host.querySelector("article p:last-child")!.textContent!;
    await click(".tg-primary");
    const expanded = markdown.replace("{{title}}", "Estuary").replace("{{uuid}}", id);
    expect(onInsert).toHaveBeenCalledExactlyOnceWith(expanded);
    expect(sourceString(view.state)).toBe("Unpublished\n" + expanded);
    expect(undoDepth(view.state)).toBe(1);
    expect(undo(view)).toBe(true);
    expect(sourceString(view.state)).toBe("Unpublished");
    expect(api.createFile).not.toHaveBeenCalled();
  } finally { act(() => root.unmount()); host.remove(); view.destroy(); }
});

it("does not expand variables or replacement syntax inside a note title", () => {
  expect(processTemplateVariables("# {{title}}", "$& {{time}}")).toBe("# $& {{time}}");
});

it("offers the current selection first and requires an explicit save without inserting it", async () => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  const { view, drafts } = editor("Tide report");
  view.dispatch({ selection: { anchor: 0, head: 4 } });
  const host = document.body.appendChild(document.createElement("div"));
  const root = createRoot(host);
  const refresh = vi.fn(async () => {});
  const onInsert = vi.fn();
  try {
    await act(async () => {
      root.render(h(DraftContext.Provider, { value: drafts }, h(TemplateModal, {
        path, vaultPath: "Tides", entries: [], readerSource: () => "", current,
        refresh, onClose: vi.fn(), onInsert,
      })));
    });
    act(() => host.querySelector<HTMLButtonElement>("header button")!.click());
    expect(host.querySelector<HTMLSelectElement>("form select")?.value).toBe("selection");
    expect(host.querySelector("article")?.textContent).toBe("Tide");
    const name = host.querySelector<HTMLInputElement>("form input")!;
    act(() => {
      Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")!.set!.call(name, "Survey");
      name.dispatchEvent(new Event("input", { bubbles: true }));
    });
    expect(api.createFile).not.toHaveBeenCalled();
    api.readFile.mockResolvedValueOnce("Tide");
    await act(async () => host.querySelector<HTMLButtonElement>("button[type=submit]")!.click());
    expect(api.createFile).toHaveBeenCalledExactlyOnceWith("templates/Survey.md", "Tide");
    expect(refresh).toHaveBeenCalledTimes(1);
    expect(onInsert).not.toHaveBeenCalled();
    expect(sourceString(view.state)).toBe("Tide report");
  } finally { act(() => root.unmount()); host.remove(); view.destroy(); }
});
