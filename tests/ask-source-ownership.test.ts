// @vitest-environment jsdom
import "fake-indexeddb/auto";
import React, { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import type { EditorView } from "@codemirror/view";
import { undoDepth } from "@codemirror/commands";
import { getAPI } from "../src/utils/api";
import App from "../src/App";
import * as embeddings from "../src/utils/embeddings";
import * as rag from "../src/utils/vault-rag";
import * as settings from "../src/utils/ai-settings";

const f = vi.hoisted(() => {
  Object.defineProperty(window, "matchMedia", {
    configurable: true, value: () => ({ matches: false, addEventListener() {}, removeEventListener() {} }),
  });
  return {
    session: null as ReturnType<typeof import("../src/hooks/useVaultSession").useVaultSession> | null,
    read: vi.fn<() => Promise<string>>(), write: vi.fn(async (_path: string, _text: string) => {}),
    select: vi.fn(async (_path: string) => true),
  };
});

vi.mock("../src/utils/api", async importOriginal => {
  const { createMockAPI } = await import("../src/utils/mockAPI");
  const adapter = createMockAPI();
  adapter.getVaultPath = async () => "/A";
  adapter.setVaultPath = f.select;
  adapter.getFileTree = async () => [{ name: "same.md", path: "same.md", isDirectory: false,
    absolutePath: "/fixture/same.md", extension: ".md", size: 13, modifiedAt: 1 }];
  adapter.readFile = f.read;
  adapter.fileExists = async () => true;
  adapter.writeFile = f.write;
  adapter.dataRead = async name => name === "workspace.json" ? JSON.stringify({
    paneTree: { type: "leaf", id: "leaf", tabs: [{ id: "tab", path: "same.md", name: "same", isModified: false }], activeTabId: "tab" },
    activeTabId: "tab", focusedLeafId: "leaf",
  }) : null;
  window.electronAPI = adapter;
  return importOriginal<typeof import("../src/utils/api")>();
});
vi.mock("../src/hooks/useVaultSession", async importOriginal => {
  const actual = await importOriginal<typeof import("../src/hooks/useVaultSession")>();
  return { ...actual, useVaultSession(options: Parameters<typeof actual.useVaultSession>[0]) {
    f.session = actual.useVaultSession(options);
    return f.session;
  } };
});
vi.mock("../src/utils/background-queue", async importOriginal => ({
  ...await importOriginal<typeof import("../src/utils/background-queue")>(),
  initializeVault: async () => ({ enqueued: 0, alreadyIndexed: 0 }), enqueueJob: () => {}, startProcessing: async () => {},
}));

let host: HTMLDivElement;
let root: Root;
const source = "private fresh";
const view = () => (host.querySelector(".cm-content") as HTMLElement & {
  cmView: { rootView: { view: EditorView } };
}).cmView.rootView.view;
const input = () => host.querySelector<HTMLTextAreaElement>(".right-sidebar-shell textarea")!;
const context = () => host.querySelector(".right-sidebar-shell .studio-selection-context")?.textContent;
const send = (name: string) => act(async () => { document.dispatchEvent(new Event(name)); });
async function open(initial = true) {
  await send("studio:open-ask");
  await act(async () => { await vi.dynamicImportSettled(); });
  if (!initial) expect(input().value).toBe("draft");
  if (initial) await act(async () => {
    Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, "value")!.set!.call(input(), "draft");
    input().dispatchEvent(new Event("input", { bubbles: true }));
  });
}
const close = () => act(async () => { host.querySelector<HTMLButtonElement>('.right-sidebar-shell [aria-label="Close panel"]')!.click(); });
async function submit() {
  vi.mocked(rag.answerVaultQuestion).mockClear();
  vi.mocked(embeddings.searchByQuery).mockClear();
  vi.mocked(rag.rankVaultPassages).mockClear();
  await act(async () => { input().form!.dispatchEvent(new Event("submit", { bubbles: true, cancelable: true })); });
  expect(rag.answerVaultQuestion).toHaveBeenCalledOnce();
  return vi.mocked(rag.rankVaultPassages).mock.calls[0][1];
}
async function change(path: string) {
  await act(async () => { expect(await f.session!.handleSwitchVault(path)).toBe(true); });
  expect(Reflect.get(window, "__oo_vault_path")).toBe(path);
}
const events: string[] = [];
const record = (e: Event) => events.push((e as CustomEvent).detail.content);
beforeEach(async () => {
  localStorage.clear();
  localStorage.setItem("openonyx.studio.library-pinned", "true");
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  vi.stubGlobal("__TAURI_INTERNALS__", {});
  vi.stubGlobal("ResizeObserver", class { observe() {} unobserve() {} disconnect() {} });
  Range.prototype.getClientRects = () => [] as unknown as DOMRectList;
  Range.prototype.getBoundingClientRect = () => new DOMRect();
  f.read.mockReset().mockResolvedValue(source);
  f.write.mockClear();
  await getAPI().setVaultPath("/A");
  const synthetic = { ...settings.loadSettings(), provider: "ollama" as const };
  vi.spyOn(settings, "loadSettings").mockReturnValue(synthetic);
  vi.spyOn(settings, "loadSettingsAsync").mockResolvedValue(synthetic);
  vi.spyOn(embeddings, "loadStoreAsync").mockResolvedValue({ entries: new Map() });
  vi.spyOn(embeddings, "searchByQuery").mockResolvedValue([]);
  vi.spyOn(rag, "rankVaultPassages").mockReturnValue([{ id: 1, path: "same.md", excerpt: "fixture", title: "same", heading: null, startLine: 1, endLine: 1, score: 1 }]);
  vi.spyOn(rag, "answerVaultQuestion").mockResolvedValue({ answer: "done", citations: [] });
  host = document.createElement("div");
  document.body.append(host);
  root = createRoot(host);
  await act(async () => root.render(React.createElement(App)));
  await vi.waitFor(async () => {
    await act(async () => {});
    expect(host.querySelector('.cm-editor[data-note-path="same.md"] .cm-content')).not.toBeNull();
  });
  expect(view().state.doc.toString()).toBe(source);
  events.length = 0;
  window.addEventListener("openonyx:note-content-changed", record);
});
afterEach(async () => {
  window.removeEventListener("openonyx:note-content-changed", record);
  await act(async () => root.unmount());
  host.remove();
  vi.useRealTimers();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
  Reflect.deleteProperty(window, "__oo_vault_path");
  localStorage.clear();
});

it.each(["CodeMirror", "preview"])("keeps only current %s selections for Ask after same-root reselection", async mode => {
  const editor = view();
  if (mode === "preview") await send("studio:toggle-view-mode");
  const surface = host.querySelector(mode === "preview" ? ".markdown-preview p" : ".cm-content")!;
  async function select(from: number, to: number) {
    if (mode === "CodeMirror") {
      await act(async () => editor.dispatch({ selection: { anchor: from, head: to } }));
    } else {
      const range = document.createRange();
      range.setStart(surface.firstChild!, from);
      range.setEnd(surface.firstChild!, to);
      window.getSelection()!.removeAllRanges();
      window.getSelection()!.addRange(range);
      await send("selectionchange");
      expect(editor.state.selection.main.empty).toBe(true);
    }
  }
  await select(0, 7);
  await open();
  expect(context()).toContain("private");
  await close();
  await open(false);
  expect(context()).toContain("private");
  await close();
  await change("/A");
  expect(surface.isConnected).toBe(true);
  if (mode === "CodeMirror") expect(view()).toBe(editor);
  else await send("selectionchange");
  await open(false);
  expect.soft(context()).toBeUndefined();
  await submit();
  expect.soft(vi.mocked(embeddings.searchByQuery).mock.calls[0][1]).toBe("draft");
  expect.soft(vi.mocked(rag.answerVaultQuestion).mock.calls[0][0]).toBe("draft");
  await close();
  await select(8, 13);
  await open(false);
  expect(context()).toContain("fresh");
  await submit();
  expect(vi.mocked(rag.answerVaultQuestion).mock.calls[0][0]).toBe("draft\n\nSelected text from same.md:\nfresh");
});

it.each(["/A", "/B", "slow B", "unchanged"])("owns the 250 ms live edit when switching to %s", async path => {
  await open();
  vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
  await act(async () => view().dispatch({ changes: { from: 0, insert: "unsaved " }, userEvent: "input.type" }));
  const disk = "current disk";
  f.read.mockResolvedValue(disk);
  await act(async () => { await vi.advanceTimersByTimeAsync(249); });
  expect(events).toEqual([]);
  let release!: () => void;
  if (path === "slow B") {
    const loading = new Promise<string>(resolve => { release = () => resolve(disk); });
    f.read.mockImplementation(() => loading);
    await change("/B");
  } else if (path !== "unchanged") await change(path);
  await act(async () => { await vi.advanceTimersByTimeAsync(1); });
  if (path === "slow B") {
    f.read.mockResolvedValue(disk);
    await act(async () => release());
    expect(view().state.doc.toString()).toBe(disk);
  }
  const docs = await submit();
  console.log("live documents", path, JSON.stringify({ events, docs }));
  expect.soft(events).toEqual(path === "unchanged" ? ["unsaved " + source] : []);
  expect(docs.map(d => d.content)).toEqual([path === "unchanged" ? "unsaved " + source : disk]);
});

it.each(["/A", "/B"])("excludes a late manual save after switching to %s", async path => {
  await open();
  let finish!: () => void;
  f.write.mockImplementationOnce(() => new Promise<void>(resolve => { finish = resolve; }));
  await act(async () => { window.dispatchEvent(new KeyboardEvent("keydown", { key: "s", ctrlKey: true })); });
  expect(f.write).toHaveBeenCalledWith("same.md", source);
  f.read.mockResolvedValue("current disk");
  await change(path);
  await act(async () => finish());
  const docs = await submit();
  console.log("save documents", path, JSON.stringify({ events, docs }));
  expect.soft(events).toEqual([]);
  expect(docs.map(d => d.content)).toEqual(["current disk"]);
});

it("rejects redelivery of a previous live event after same-root reselection", async () => {
  await open();
  vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
  let saved!: Event;
  window.addEventListener("openonyx:note-content-changed", e => { saved = e; }, { once: true });
  await act(async () => view().dispatch({ changes: { from: 0, insert: "old " }, userEvent: "input.type" }));
  await act(async () => { await vi.advanceTimersByTimeAsync(250); });
  expect(events).toEqual(["old " + source]);
  f.read.mockResolvedValue("current disk");
  await change("/A");
  await act(async () => { window.dispatchEvent(saved); });
  expect((await submit()).map(d => d.content)).toEqual(["current disk"]);
});

it("drops pending delivery while the native selection is suspended", async () => {
  await open();
  vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
  await act(async () => view().dispatch({ changes: { from: 0, insert: "old " }, userEvent: "input.type" }));
  let finish!: () => void;
  f.select.mockImplementationOnce(() => new Promise(resolve => { finish = () => resolve(true); }));
  let switching!: Promise<boolean>;
  await act(async () => { switching = f.session!.handleSwitchVault("/B"); });
  await act(async () => { await vi.advanceTimersByTimeAsync(250); });
  await act(async () => { finish(); await switching; });
  expect(events).toEqual([]);
});

it.each([true, false])("uses the buffer owner for a manual save, reselected=%s", async reselected => {
  await open();
  if (reselected) await change("/A");
  f.read.mockResolvedValue("current disk");
  await act(async () => { window.dispatchEvent(new KeyboardEvent("keydown", { key: "s", ctrlKey: true })); });
  expect(f.write).toHaveBeenCalledWith("same.md", source);
  expect.soft(events).toEqual(reselected ? [] : [source]);
  expect((await submit()).map(d => d.content)).toEqual([reselected ? "current disk" : source]);
});

it("keeps undo history and accepts new edits from the retained editor", async () => {
  await open();
  const editor = view();
  vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
  await act(async () => editor.dispatch({ changes: { from: 0, insert: "first " }, userEvent: "input.type" }));
  const depth = undoDepth(editor.state);
  expect(depth).toBeGreaterThan(0);
  await change("/A");
  expect(view()).toBe(editor);
  expect(undoDepth(editor.state)).toBe(depth);
  await act(async () => editor.dispatch({
    changes: { from: 0, to: editor.state.doc.length, insert: "fresh unsaved" }, userEvent: "input.type",
  }));
  await act(async () => { await vi.advanceTimersByTimeAsync(250); });
  expect(events).toEqual(["fresh unsaved"]);
  expect((await submit()).map(d => d.content)).toEqual(["fresh unsaved"]);
});

async function libraryCard(path: string) {
  const card = () => host.querySelector<HTMLElement>('[data-sidebar-note-path="' + path + '"]');
  if (!card()) await act(async () => { host.querySelector<HTMLElement>('[data-sidebar-folder-path=""]')!.click(); });
  expect(card()).toBeTruthy();
  return card()!;
}

it.each(["/B", "/A", "uninterrupted"])("Library Markdown open owns its save and Ask content across %s", async target => {
  await open();
  const card = await libraryCard("same.md");
  const old = "A pending revision\n";
  const current = target === "uninterrupted" ? old : "current β revision\n";
  let disk = old;
  const writes: string[] = [];
  f.write.mockImplementationOnce(async (path, content) => {
    expect(path).toBe("same.md");
    writes.push(content);
    disk = content;
  });
  let release!: () => void;
  const pending = new Promise<string>(resolve => { release = () => resolve(old); });
  f.read.mockClear().mockReturnValueOnce(pending).mockImplementation(async () => disk);
  await act(async () => { card.click(); });
  expect(f.read).toHaveBeenCalledWith("same.md");
  if (target !== "uninterrupted") {
    disk = current;
    const previous = view();
    await change(target);
    if (target === "/A") {
      // Same-root restoration intentionally keeps the mounted editor. Make
      // a fresh edit in this lifetime and settle its own content notification.
      expect(view()).toBe(previous);
      vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
      await act(async () => previous.dispatch({
        changes: { from: 0, to: previous.state.doc.length, insert: current }, userEvent: "input.type",
      }));
      await act(async () => { await vi.advanceTimersByTimeAsync(250); });
      expect(events.at(-1)).toBe(current);
    }
    expect(view().state.doc.toString()).toBe(current);
  }
  expect(writes).toEqual([]);
  events.length = 0;
  const backlinks = vi.spyOn(getAPI(), "getBacklinks");
  await act(async () => release());
  expect.soft(backlinks.mock.calls.length).toBe(target === "uninterrupted" ? 1 : 0);
  await act(async () => { window.dispatchEvent(new KeyboardEvent("keydown", { key: "s", ctrlKey: true })); });
  const docs = await submit();
  console.log("Library delivery", target, JSON.stringify({ writes, disk, events, docs }));
  expect.soft(writes).toEqual([current]);
  expect.soft(new TextEncoder().encode(disk)).toEqual(new TextEncoder().encode(current));
  expect.soft(events).toEqual([current]);
  expect(docs.map(d => [d.path, d.content])).toEqual([["same.md", current]]);
});

it.each(["new tab", "group exit"])("Library Markdown open discards late %s work", async branch => {
  const { localDB } = await import("../src/lib/localdb");
  const grouped = branch === "group exit";
  const other = { name: "other.md", path: "other.md", isDirectory: false, absolutePath: "/A/other.md", extension: ".md", size: 12, modifiedAt: 1 };
  const api = getAPI();
  const tree = await api.getFileTree();
  vi.spyOn(api, "getFileTree").mockResolvedValueOnce([...tree, other]);
  if (grouped) {
    vi.spyOn(localDB, "getGroups").mockResolvedValueOnce([{
      id: "group", name: "Fixture group", vault_path: "/start", auto_save_enabled: false,
      created_at: "", updated_at: "", color: "blue", layout_state: {
        paneTree: { type: "leaf", id: "group-leaf", tabs: [
          { id: "group-tab", path: "other.md", name: "other", groupId: "group", isModified: false },
        ], activeTabId: "group-tab" },
      },
    }]);
  }
  await change("/start");
  if (grouped) {
    const group = Array.from(host.querySelectorAll<HTMLButtonElement>(".nn-folder-item button"))
      .find(el => el.textContent === "Fixture group")!;
    await act(async () => { group.click(); });
    expect(group.closest(".nn-folder-item")?.classList.contains("active")).toBe(true);
  }
  const path = grouped ? "same.md" : "other.md";
  const card = await libraryCard(path);
  let release!: () => void;
  const pending = new Promise<string>(resolve => { release = () => resolve("obsolete open"); });
  // Exiting a group also mounts the target leaf immediately. Hold both
  // reads so the editor load cannot accidentally consume the open's delay.
  f.read.mockClear().mockReturnValue(pending);
  await act(async () => { card.click(); });
  expect(f.read).toHaveBeenCalledWith(path);
  const reads = f.read.mock.calls.length;
  console.log("Library pending reads", branch, reads);
  expect(reads).toBeGreaterThanOrEqual(grouped ? 2 : 1);
  f.read.mockResolvedValue("B current");
  await change("/B");
  expect(view().state.doc.toString()).toBe("B current");
  const backlinks = vi.spyOn(api, "getBacklinks");
  await act(async () => release());
  expect.soft(backlinks).not.toHaveBeenCalled();
  expect.soft(host.querySelector('.cm-editor[data-note-path="other.md"]')).toBeNull();
  await act(async () => { window.dispatchEvent(new KeyboardEvent("keydown", { key: "s", ctrlKey: true })); });
  expect(f.write.mock.calls).toEqual([["same.md", "B current"]]);
});

it("Library Markdown open cannot publish during a pending native switch", async () => {
  const card = await libraryCard("same.md");
  let release!: () => void;
  const pending = new Promise<string>(resolve => { release = () => resolve("stale"); });
  f.read.mockClear().mockReturnValueOnce(pending);
  await act(async () => { card.click(); });
  expect(f.read).toHaveBeenCalledWith("same.md");
  let finish!: () => void;
  f.select.mockImplementationOnce(() => new Promise(resolve => { finish = () => resolve(true); }));
  let switching!: Promise<boolean>;
  await act(async () => { switching = f.session!.handleSwitchVault("/B"); });
  const backlinks = vi.spyOn(getAPI(), "getBacklinks");
  await act(async () => release());
  expect.soft(backlinks).not.toHaveBeenCalled();
  await act(async () => { finish(); expect(await switching).toBe(true); });
});
