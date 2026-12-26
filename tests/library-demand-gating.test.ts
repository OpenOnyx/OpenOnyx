// @vitest-environment jsdom
import "fake-indexeddb/auto";
import React, { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import type { FileEntry } from "../src/types";
import { Sidebar } from "../src/components/layout/Sidebar";
import App from "../src/App";

const fixture = vi.hoisted(() => {
  Object.defineProperty(window, "matchMedia", {
    configurable: true,
    value: () => ({ matches: false, addEventListener() {}, removeEventListener() {} }),
  });
  return {
    restored: true,
    tree: [] as FileEntry[],
    read: vi.fn(async (_path: string) => "Preview"),
    select: vi.fn(async (_path: string) => true),
  };
});

vi.mock("../src/utils/api", async () => {
  const { createMockAPI } = await import("../src/utils/mockAPI");
  const api = createMockAPI();
  api.getVaultPath = async () => fixture.restored ? "/fixture" : null;
  api.openVaultDialog = async () => "/fixture";
  api.setVaultPath = fixture.select;
  api.getFileTree = async () => fixture.tree;
  api.readFile = fixture.read;
  api.dataRead = async () => null;
  return { getAPI: () => api };
});
vi.mock("../src/utils/background-queue", async importOriginal => ({
  ...await importOriginal<typeof import("../src/utils/background-queue")>(),
  initializeVault: async () => ({ enqueued: 0, alreadyIndexed: 0 }),
}));
vi.mock("../src/components/layout/LeafPaneEditor", () => ({ LeafPaneEditor: () => null }));
vi.mock("../src/components/settings/WelcomeScreen", () => ({
  WelcomeScreen: ({ onOpenVault }: { onOpenVault: (action: string) => void }) =>
    React.createElement("button", { id: "choose", onClick: () => onOpenVault("open") }, "Choose vault"),
}));
vi.mock("../src/components/modals/SearchModal", () => ({
  SearchModal: ({ fileTree }: { fileTree: FileEntry[] }) =>
    React.createElement("div", { id: "search-tree" }, fileTree.map(entry => entry.path).join(",")),
}));

(globalThis as typeof globalThis & { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const note = (path: string, modifiedAt = 0): FileEntry => ({
  path, name: path.split("/").pop()!, absolutePath: "/fixture/" + path,
  isDirectory: false, extension: ".md", modifiedAt, size: 12,
});
const folder = (path: string, children: FileEntry[]): FileEntry => ({
  ...note(path), isDirectory: true, extension: "", children,
});

// Observe actual traversal and grouping, even if the resulting rows never reach the DOM.
// A folder count needs only a Markdown file's extension, not its parent path or date.
function observedTree(name: string) {
  const reads = { children: 0, directoryName: 0, notePath: 0, date: 0 };
  const path = name + "/Nested.md";
  const child = { ...note(path), get path() { reads.notePath++; return path; } };
  const tree: FileEntry[] = [{
    ...folder(name, []),
    get name() { reads.directoryName++; return name; },
    get children() { reads.children++; return [child]; },
  }, {
    ...note("Root.md"),
    get modifiedAt() { reads.date++; return 0; },
  }];
  return { tree, reads };
}

let host: HTMLDivElement;
let root: Root;
type Props = React.ComponentProps<typeof Sidebar>;
let props: Props;

beforeEach(() => {
  localStorage.clear();
  fixture.restored = true;
  fixture.tree = [folder("Projects", [note("Projects/Plan.md")])];
  fixture.read.mockReset().mockResolvedValue("Preview");
  fixture.select.mockClear();
  vi.stubGlobal("ResizeObserver", class { observe() {} unobserve() {} disconnect() {} });
  Object.defineProperty(window, "__TAURI_INTERNALS__", { configurable: true, value: {} });
  host = document.createElement("div");
  document.body.append(host);
  root = createRoot(host);
  props = {
    visible: true, isOpen: true, fileTree: fixture.tree, vaultPath: "/fixture",
    activeFilePath: null, starredNotes: [], onFileSelect: vi.fn(), onNewNote: vi.fn(),
    onNewFolder: vi.fn(), onDeleteFile: vi.fn(), onRenameFile: vi.fn(), onMoveFile: vi.fn(),
    onRefresh: vi.fn(), onToggleStar: vi.fn(), onCollapse: vi.fn(),
  };
});

afterEach(async () => {
  await act(async () => root.unmount());
  host.remove();
  Reflect.deleteProperty(window, "__TAURI_INTERNALS__");
  Reflect.deleteProperty(window, "__oo_vault_path");
  vi.useRealTimers();
  vi.unstubAllGlobals();
  localStorage.clear();
});

function render(changes: Partial<Props> = {}) {
  props = { ...props, ...changes };
  act(() => root.render(React.createElement(Sidebar, props)));
}
const find = (selector: string) => host.querySelector<HTMLElement>(selector);
const click = (selector: string) => act(() => find(selector)!.click());
const paths = (kind: "folder" | "note") => {
  const attribute = "data-sidebar-" + kind + "-path";
  return Array.from(host.querySelectorAll("[" + attribute + "]"), el => el.getAttribute(attribute));
};
const rootFolder = '[data-sidebar-folder-path=""]';

it("skips both preparations while closed and synchronously opens the latest folders only", () => {
  const old = observedTree("Old");
  const current = observedTree("New");
  render({ isOpen: false, fileTree: old.tree, activeFilePath: "Old/Nested.md" });
  render({ fileTree: current.tree, activeFilePath: "New/Nested.md" });
  for (const { reads } of [old, current]) expect(Object.values(reads)).toEqual([0, 0, 0, 0]);
  expect(find(rootFolder)).toBeNull();
  render({ isOpen: true });
  expect(paths("folder")).toEqual(["", "New"]);
  expect(current.reads.children).toBeGreaterThan(0);
  expect(current.reads.directoryName).toBeGreaterThan(0);
  expect(current.reads.notePath).toBe(0);
  expect(current.reads.date).toBe(0);
  expect(fixture.read).not.toHaveBeenCalled();
});

it("collects and groups the sorted notes only on first drill-down, without building folder rows", async () => {
  vi.useFakeTimers({ toFake: ["Date"] });
  vi.setSystemTime(new Date(2026, 2, 18, 12));
  const { tree, reads } = observedTree("Nested");
  render({ fileTree: [...tree, note("Z.md", Date.now()), note("A.md", Date.now())] });
  expect(reads.date).toBe(0);
  const names = reads.directoryName;
  await act(async () => find(rootFolder)!.click());
  expect(reads.directoryName).toBe(names);
  expect(reads.notePath).toBeGreaterThan(0);
  expect(reads.date).toBeGreaterThan(0);
  expect(paths("note")).toEqual(["A.md", "Z.md", "Root.md"]);
  expect(Array.from(host.querySelectorAll(".nn-section-header"), el => el.textContent)).toEqual(["Today", "Older"]);
  expect(fixture.read.mock.calls.map(([path]) => path)).toEqual(["A.md", "Z.md", "Root.md"]);
});

it("retains the local search across closing and filters only the replacement tree on reopen", () => {
  render({ fileTree: [folder("Old", [note("Old/Plan.md")])] });
  const input = find('[aria-label="Quick search"]')!;
  act(() => {
    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")!.set!.call(input, "Plan");
    input.dispatchEvent(new Event("input", { bubbles: true }));
  });
  render({ isOpen: false });
  const other = observedTree("Other");
  render({ fileTree: [...other.tree, folder("New", [folder("New/Sub", [note("New/Sub/Plan.md")])])] });
  expect(other.reads.children).toBe(0);
  render({ isOpen: true });
  expect(paths("folder")).toEqual(["", "New", "New/Sub"]);
  expect(fixture.read).not.toHaveBeenCalled();
});

it("keeps expansion, scroll position and folder navigation through closing and hidden updates", async () => {
  const tree = (file: string) => [folder("Top", [folder("Top/Sub", [note("Top/Sub/" + file)])])];
  render({ fileTree: tree("Old.md") });
  click('[data-sidebar-folder-path="Top"]');
  const pane = find(".nn-folders-pane")!;
  pane.scrollTop = 71;
  act(() => { pane.dispatchEvent(new Event("scroll")); });
  render({ isOpen: false });
  render({ isOpen: true });
  expect(find(".nn-folders-pane")?.scrollTop).toBe(71);
  await act(async () => find('[data-sidebar-folder-path="Top/Sub"]')!.click());
  expect(paths("note")).toEqual(["Top/Sub/Old.md"]);
  render({ isOpen: false });
  render({ fileTree: tree("New.md") });
  expect(paths("note")).toEqual([]);
  expect(fixture.read).toHaveBeenCalledTimes(1);
  await act(async () => render({ isOpen: true }));
  expect(paths("note")).toEqual(["Top/Sub/New.md"]);
  click(".nn-back-btn");
  expect(paths("folder")).toEqual(["", "Top", "Top/Sub"]);
});

it("expands the active ancestors and waits for a visible explorer before consuming a reveal", async () => {
  const filePath = "Top/Sub/Plan.md";
  const request = { path: "Top/Sub", filePath, nonce: 1 };
  const handled = vi.fn();
  const frames = new Map<number, FrameRequestCallback>();
  let id = 0;
  vi.stubGlobal("requestAnimationFrame", (callback: FrameRequestCallback) => {
    frames.set(++id, callback);
    return id;
  });
  vi.stubGlobal("cancelAnimationFrame", (key: number) => frames.delete(key));
  render({ isOpen: false, fileTree: [folder("Top", [folder(request.path, [note(filePath)])])], activeFilePath: filePath });
  render({ isOpen: true });
  expect(find(".nn-folder-item.active")?.dataset.sidebarFolderPath).toBe(request.path);
  render({ isOpen: false, revealFolderRequest: request, onRevealFolderHandled: handled });
  expect(handled).not.toHaveBeenCalled();
  expect(fixture.read).not.toHaveBeenCalled();
  await act(async () => render({ isOpen: true }));
  const card = find(".nn-note-card.active")!;
  expect(card.dataset.sidebarNotePath).toBe(filePath);
  card.scrollIntoView = vi.fn();
  act(() => { for (const callback of [...frames.values()]) callback(0); });
  expect(card.scrollIntoView).toHaveBeenCalled();
  expect(handled).toHaveBeenCalledTimes(1);
});

it("does not lock navigation to a reveal whose target disappeared", () => {
  let next: FrameRequestCallback | undefined;
  vi.stubGlobal("requestAnimationFrame", (callback: FrameRequestCallback) => {
    next = callback;
    return 1;
  });
  vi.stubGlobal("cancelAnimationFrame", () => { next = undefined; });
  const handled = vi.fn();
  render({
    revealFolderRequest: { path: "Gone", filePath: "Gone/Missing.md", nonce: 1 },
    onRevealFolderHandled: handled,
  });
  click(".nn-back-btn");
  expect(paths("folder")).toEqual(["", "Projects"]);
  act(() => {
    for (let i = 0; next && i < 30; i++) {
      const callback: FrameRequestCallback = next;
      next = undefined;
      callback(0);
    }
  });
  expect(handled).toHaveBeenCalledTimes(1);
});

it("leaves the plugin host attached without traversing the explorer, then restores keyboard focus", () => {
  const { tree, reads } = observedTree("Plugin");
  const containerEl = document.createElement("div");
  render({ fileTree: tree, pluginViews: [{ viewType: "example", displayText: "Example", icon: "", containerEl }] });
  expect(host.contains(containerEl)).toBe(true);
  expect(Object.values(reads)).toEqual([0, 0, 0, 0]);
  render({ pluginViews: [] });
  expect(paths("folder")).toEqual(["", "Plugin"]);
  const options = '[aria-label="Library options"]';
  click(options);
  const key = (key: string) => act(() => {
    document.activeElement!.dispatchEvent(new KeyboardEvent("keydown", { key, bubbles: true }));
  });
  key("ArrowDown");
  expect(document.activeElement?.textContent).toContain("File name (Z to A)");
  key("Escape");
  expect(find('[role="menu"]')).toBeNull();
  expect(document.activeElement).toBe(find(options));
});

it("retries a cancelled preview on demand, ignores its late result and refreshes changed metadata", async () => {
  let finish!: (text: string) => void;
  const pending = new Promise<string>(resolve => { finish = resolve; });
  fixture.read.mockResolvedValueOnce("Initial").mockImplementationOnce(() => pending)
    .mockResolvedValueOnce("Current");
  render({ fileTree: [note("Plan.md", 1)] });
  await act(async () => find(rootFolder)!.click());
  expect(find(".nn-card-snippet")?.textContent).toBe("Initial");
  render({ isOpen: false });
  render({ fileTree: [note("Plan.md", 2)] });
  expect(fixture.read).toHaveBeenCalledTimes(1);
  render({ isOpen: true });
  expect(find(".nn-card-snippet")).toBeNull();
  expect(fixture.read).toHaveBeenCalledTimes(2);
  render({ isOpen: false });
  await act(async () => render({ isOpen: true }));
  await act(async () => { finish("Obsolete"); });
  expect(find(".nn-card-snippet")?.textContent).toBe("Current");
});

it("does not reuse rows or snippets while a new vault publishes its tree", async () => {
  fixture.read.mockResolvedValueOnce("First vault").mockResolvedValueOnce("Second vault");
  render({ fileTree: [folder("Old", []), note("Plan.md")] });
  await act(async () => find(rootFolder)!.click());
  expect(find(".nn-card-snippet")?.textContent).toBe("First vault");
  render({ vaultPath: "/second" });
  expect(paths("note")).toEqual([]);
  expect(paths("folder")).not.toContain("Old");
  expect(host.textContent).not.toContain("First vault");
  render({ fileTree: [folder("New", []), note("Plan.md")] });
  expect(paths("folder")).toEqual(["", "New"]);
  await act(async () => find(rootFolder)!.click());
  expect(find(".nn-card-snippet")?.textContent).toBe("Second vault");
});

// Exercise the real session, panel visibility and routing logic. Only the
// desktop API and unrelated surfaces above are replaced by fixture controls.
const dock = (label: string) =>
  document.querySelector<HTMLButtonElement>('.studio-dock-button[aria-label="' + label + '"]')!;

async function mountApp() {
  localStorage.setItem("openonyx.studio.dock", JSON.stringify(["library", "search", "bookmarks", "home"]));
  await act(async () => root.render(React.createElement(App)));
}

it.each([false, true])("honors pinned=%s on automatic restoration", async pinned => {
  localStorage.setItem("openonyx.studio.library-pinned", JSON.stringify(pinned));
  await mountApp();
  const panel = find(".left-sidebar-shell")!;
  expect(panel.classList.contains("is-pinned")).toBe(pinned);
  expect(panel.getAttribute("aria-hidden")).toBe(String(!pinned));
  expect(paths("folder")).toEqual(pinned ? ["", "Projects"] : []);
  expect(fixture.read).not.toHaveBeenCalled();
  if (!pinned) {
    act(() => dock("Library").click());
    expect(paths("folder")).toEqual(["", "Projects"]);
  }
  act(() => {
    find('[aria-label="Quick search"]')!.focus();
    document.activeElement!.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true }));
  });
  expect(find(rootFolder)).toBeNull();
  expect(document.activeElement).toBe(dock("Library"));
});

it("opens the Library on explicit selection and serves search and bookmarks without explorer rows", async () => {
  fixture.restored = false;
  localStorage.setItem("openonyx-bookmarks:/fixture", JSON.stringify([{
    id: "saved", path: "Projects/Plan.md", title: "Saved plan", group: "", createdAt: 0,
  }]));
  await mountApp();
  await act(async () => find("#choose")!.click());
  expect(fixture.select).toHaveBeenCalledWith("/fixture");
  expect(find(".left-sidebar-shell")?.getAttribute("aria-hidden")).toBe("false");
  expect(paths("folder")).toEqual(["", "Projects"]);
  await act(async () => dock("Search").click());
  await vi.waitFor(() => expect(find("#search-tree")?.textContent).toBe("Projects"));
  expect(find(rootFolder)).toBeNull();
  act(() => dock("Bookmarks").click());
  expect(find('.left-sidebar-shell [title="Projects/Plan.md"]')?.textContent).toContain("Saved plan");
  expect(find(rootFolder)).toBeNull();
  act(() => dock("Home").click());
  expect(paths("folder")).toEqual(["", "Projects"]);
});
