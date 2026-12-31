// @vitest-environment jsdom
import "fake-indexeddb/auto";
import React, { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import type { FileEntry } from "../src/types";
import type { VaultFileChangeEvent } from "../src/types/desktop";
import { Sidebar } from "../src/components/layout/Sidebar";
import App from "../src/App";

const fixture = vi.hoisted(() => {
  Object.defineProperty(window, "matchMedia", {
    configurable: true,
    value: () => ({ matches: false, addEventListener() {}, removeEventListener() {} }),
  });
  return {
    session: null as ReturnType<typeof import("../src/hooks/useVaultSession").useVaultSession> | null,
    watchers: new Set<(changes: VaultFileChangeEvent[]) => void>(),
    scan: vi.fn<() => Promise<FileEntry[]>>(),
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
  api.getFileTree = fixture.scan;
  api.onVaultFileChanges = listener => {
    fixture.watchers.add(listener);
    return () => { fixture.watchers.delete(listener); };
  };
  api.readFile = fixture.read;
  api.dataRead = async () => null;
  return { getAPI: () => api };
});
// Exercise the actual selection callbacks, including the asynchronous
// gap between selection and the hook's initial tree publication.
vi.mock("../src/hooks/useVaultSession", async importOriginal => {
  const original = await importOriginal<typeof import("../src/hooks/useVaultSession")>();
  return {
    ...original,
    useVaultSession(options: Parameters<typeof original.useVaultSession>[0]) {
      fixture.session = original.useVaultSession(options);
      return fixture.session;
    },
  };
});
vi.mock("../src/utils/background-queue", async importOriginal => ({
  ...await importOriginal<typeof import("../src/utils/background-queue")>(),
  initializeVault: async () => ({ enqueued: 0, alreadyIndexed: 0 }),
  // File events also enqueue embedding jobs. Without inline content the
  // worker would read the same note through the preview fixture's API.
  enqueueJob: () => {},
  startProcessing: async () => {},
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
  // Begin in the explicit folder picker for the two-stage Cards explorer.
  localStorage.setItem("openonyx.studio.library-view", JSON.stringify("folders"));
  fixture.restored = true;
  fixture.scan.mockReset().mockImplementation(async () => fixture.tree);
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
  fixture.session = null;
  fixture.watchers.clear();
  Reflect.deleteProperty(window, "__TAURI_INTERNALS__");
  Reflect.deleteProperty(window, "__oo_vault_path");
  vi.useRealTimers();
  vi.unstubAllGlobals();
  localStorage.clear();
});

function render(changes: Partial<Props> = {}) {
  props = { ...props, ...changes };
  const headingRef = React.createRef<HTMLSpanElement>();
  act(() => root.render(React.createElement(React.Fragment, null,
    React.createElement("span", { ref: headingRef }),
    React.createElement(Sidebar, { ...props, headingRef }),
  )));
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
  // Date groups determine display order only. Count every preview request.
  expect(fixture.read).toHaveBeenCalledTimes(3);
  expect(fixture.read.mock.calls.map(([path]) => path).sort()).toEqual(["A.md", "Root.md", "Z.md"]);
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
  click('[aria-label="Back to folders"]');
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
  click('[aria-label="Back to folders"]');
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

it("rejects the old read when metadata changes during an interruption", async () => {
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
  render({ fileTree: [note("Plan.md", 3)] });
  await act(async () => render({ isOpen: true }));
  await act(async () => { finish("Obsolete"); });
  expect(find(".nn-card-snippet")?.textContent).toBe("Current");
});

it("does not reuse rows or snippets while a new vault publishes its tree", async () => {
  await openFixture(treeWith("Old"));
  fixture.read.mockResolvedValueOnce("First vault").mockResolvedValueOnce("Second vault");
  await act(async () => find(rootFolder)!.click());
  expect(find(".nn-card-snippet")?.textContent).toBe("First vault");
  const delayed = deferred<FileEntry[]>();
  fixture.scan.mockReturnValueOnce(delayed.promise);
  let opening!: Promise<boolean>;
  await act(async () => { opening = fixture.session!.handleSwitchVault("/second"); });
  expect(paths("note")).toEqual([]);
  expect(paths("folder")).not.toContain("Old");
  expect(host.textContent).not.toContain("First vault");
  await act(async () => { delayed.resolve(treeWith("New")); await opening; });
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

it("opens the default tree without previews and clears search before closing Library", async () => {
  localStorage.removeItem("openonyx.studio.library-view");
  localStorage.setItem("openonyx.studio.library-pinned", "true");
  fixture.tree = [...fixture.tree, note("Readme.md")];
  await mountApp();
  expect(find('[role="tree"][aria-label="Library"]')).toBeTruthy();
  expect(paths("note")).toEqual(["Readme.md"]);
  const projects = '[data-sidebar-folder-path="Projects"]';
  click(projects);
  expect(paths("note")).toEqual(["Projects/Plan.md", "Readme.md"]);
  const search = find('[aria-label="Quick search"]') as HTMLInputElement;
  act(() => {
    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")!.set!.call(search, "Plan");
    search.dispatchEvent(new Event("input", { bubbles: true }));
  });
  expect(paths("note")).toEqual(["Projects/Plan.md"]);
  expect(host.querySelectorAll('.onyx-quick-search button[aria-label="Clear"]')).toHaveLength(1);
  click(projects);
  expect(paths("note")).toEqual([]);
  const escape = (isComposing = false) => act(() => {
    search.focus();
    search.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true, cancelable: true, isComposing }));
  });
  escape(true);
  expect(search.value).toBe("Plan");
  expect(find('[role="tree"]')).toBeTruthy();
  escape();
  expect(search.value).toBe("");
  expect(document.activeElement).toBe(search);
  expect(paths("note")).toEqual(["Projects/Plan.md", "Readme.md"]);
  expect(fixture.read).not.toHaveBeenCalled();
  escape();
  expect(find('[role="tree"]')).toBeNull();
  expect(document.activeElement).toBe(dock("Library"));
  await act(async () => dock("Library").click());
  expect(paths("note")).toEqual(["Projects/Plan.md", "Readme.md"]);
  await act(async () => dock("Library").click());
  expect(find('[role="tree"]')).toBeNull();
  await act(async () => {
    for (const listener of fixture.watchers) listener([modified("Readme.md")]);
  });
  expect(fixture.read).not.toHaveBeenCalled();
});

it("only commits a manual Library width after a horizontal drag", async () => {
  localStorage.setItem("openonyx.studio.library-pinned", "true");
  await mountApp();
  const panel = find(".left-sidebar-shell")!;
  const handle = find(".left-sidebar-shell > .resizer")!;
  const width = () => find(".studio-app")!.style.getPropertyValue("--sidebar-width");
  const resize = (x?: number) => act(() => {
    handle.dispatchEvent(new MouseEvent("mousedown", { bubbles: true, clientX: 299 }));
    if (x !== undefined) document.dispatchEvent(new MouseEvent("mousemove", { clientX: x, clientY: 90 }));
    document.dispatchEvent(new MouseEvent("mouseup"));
  });
  Object.defineProperty(panel, "offsetWidth", { value: 286, configurable: true });
  const responsive = width();
  expect(responsive).toContain("var(");
  resize();
  expect(width()).toBe(responsive);
  resize(299);
  expect(width()).toBe(responsive);
  resize(256);
  expect(width()).toBe("243px");
  Object.defineProperty(panel, "offsetWidth", { value: 243 });
  resize();
  expect(width()).toBe("243px");
});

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
  const coreTitle = () => find(".left-sidebar-shell[data-core-panel] .studio-panel-header")?.textContent;
  expect(coreTitle()).toBe("Library");
  await act(async () => dock("Search").click());
  expect(coreTitle()).toBe("Search");
  await vi.waitFor(() => expect(find("#search-tree")?.textContent).toBe("Projects"));
  expect(find(rootFolder)).toBeNull();
  act(() => dock("Bookmarks").click());
  expect(coreTitle()).toBe("Bookmarks");
  const saved = find('.left-sidebar-shell [data-saved-id="saved"] .saved-open');
  expect(saved?.querySelector("strong")?.textContent).toBe("Saved plan");
  expect(saved?.querySelector("small")?.textContent).toBe("Projects/Plan.md");
  expect(saved?.hasAttribute("title")).toBe(false);
  expect(find(rootFolder)).toBeNull();
  act(() => dock("Home").click());
  expect(paths("folder")).toEqual(["", "Projects"]);
});

function deferred<T>() {
  let resolve!: (value: T) => void;
  const promise = new Promise<T>(done => { resolve = done; });
  return { promise, resolve };
}

function treeWith(name: string) {
  return [folder(name, [note(name + "/Item.md")]), note("Plan.md")];
}

async function openFixture(tree: FileEntry[]) {
  fixture.tree = tree;
  localStorage.setItem("openonyx.studio.library-pinned", "true");
  await mountApp();
  expect(find(rootFolder)).not.toBeNull();
}

async function select(path: string, tree: FileEntry[]) {
  fixture.tree = tree;
  await act(async () => { await fixture.session!.handleSwitchVault(path); });
}

function refreshTree() {
  act(() => { window.dispatchEvent(new Event("openonyx:directory-created")); });
}

const modified = (path: string): VaultFileChangeEvent =>
  ({ type: "modify", path, isDirectory: false, timestamp: Date.now() });

it.each([
  { scenario: "A to B", steps: ["/second"] },
  { scenario: "A to B to A", steps: ["/second", "/fixture"] },
  { scenario: "close and reopen A", steps: [null, "/fixture"] },
  { scenario: "reselect A directly", steps: ["/fixture"] },
])("rejects a late refresh after $scenario", async ({ steps }) => {
  await openFixture(treeWith("Original"));
  const delayed = deferred<FileEntry[]>();
  fixture.scan.mockClear().mockReturnValueOnce(delayed.promise);
  refreshTree();
  expect(fixture.scan).toHaveBeenCalledTimes(1);
  for (const path of steps) {
    if (path === null) {
      await act(async () => { await fixture.session!.handleCloseVault(); });
    } else {
      await select(path, treeWith("Current"));
    }
  }
  expect(paths("folder")).toEqual(["", "Current"]);
  await act(async () => { delayed.resolve(treeWith("Obsolete")); });
  expect(paths("folder")).toEqual(["", "Current"]);
});

it("publishes a delayed refresh that still belongs to the current selection", async () => {
  await openFixture(treeWith("Original"));
  const delayed = deferred<FileEntry[]>();
  fixture.scan.mockReturnValueOnce(delayed.promise);
  refreshTree();
  expect(paths("folder")).toEqual(["", "Original"]);
  await act(async () => { delayed.resolve(treeWith("Updated")); });
  expect(paths("folder")).toEqual(["", "Updated"]);
});

it("ignores an earlier session's initial tree if another selection finishes first", async () => {
  await openFixture(treeWith("Original"));
  const delayed = deferred<FileEntry[]>();
  fixture.scan.mockReturnValueOnce(delayed.promise);
  let first!: Promise<boolean>;
  await act(async () => { first = fixture.session!.handleSwitchVault("/second"); });
  expect(paths("folder")).not.toContain("Original");
  await select("/fixture", treeWith("Returned"));
  await act(async () => { delayed.resolve(treeWith("Obsolete")); await first; });
  expect(paths("folder")).toEqual(["", "Returned"]);
});

it("does not attribute untagged results from overlapping opens through one callback", async () => {
  await openFixture(treeWith("Original"));
  const firstTree = deferred<FileEntry[]>();
  const secondTree = deferred<FileEntry[]>();
  const open = fixture.session!.handleSwitchVault;
  // The second open admits a separately owned read alongside the two
  // untagged session reads. Only that owned result can be published.
  fixture.scan.mockReturnValueOnce(firstTree.promise)
    .mockResolvedValueOnce(treeWith("Current"))
    .mockReturnValueOnce(secondTree.promise);
  let first!: Promise<boolean>;
  let second!: Promise<boolean>;
  await act(async () => { first = open("/second"); });
  await act(async () => { second = open("/third"); });
  expect(paths("folder")).toEqual(["", "Current"]);
  await act(async () => {
    secondTree.resolve(treeWith("Unattributed"));
    firstTree.resolve(treeWith("Obsolete"));
    await Promise.all([first, second]);
  });
  expect(paths("folder")).toEqual(["", "Current"]);
});

it.each(["watcher", "write"])("invalidates only the changed hidden snippet via %s, without tree work", async source => {
  const { tree, reads } = observedTree("Nested");
  await openFixture([...tree, note("Plan.md")]);
  fixture.read.mockImplementation(async path => "Before " + path);
  await act(async () => find(rootFolder)!.click());
  expect(fixture.read).toHaveBeenCalledTimes(2);
  act(() => dock("Library").click());
  const before = { ...reads };
  fixture.read.mockResolvedValue("Updated snippet");
  fixture.scan.mockClear();
  await act(async () => {
    if (source === "watcher") {
      for (const listener of fixture.watchers) listener([modified("Plan.md")]);
    } else {
      window.dispatchEvent(new CustomEvent("openonyx:file-written", { detail: { path: "Plan.md" } }));
    }
  });
  expect(fixture.scan).not.toHaveBeenCalled();
  expect(reads).toEqual(before);
  expect(fixture.read).toHaveBeenCalledTimes(2);
  await act(async () => dock("Library").click());
  expect(fixture.read.mock.calls.map(([path]) => path)).toEqual(["Plan.md", "Root.md", "Plan.md"]);
  expect(find('[data-sidebar-note-path="Plan.md"] .nn-card-snippet')?.textContent).toBe("Updated snippet");
  expect(find('[data-sidebar-note-path="Root.md"] .nn-card-snippet')?.textContent).toBe("Before Root.md");
});

it("ignores a detached watcher even after returning to the same vault and relative path", async () => {
  const sameTree = treeWith("Same");
  await openFixture(sameTree);
  const oldListeners = [...fixture.watchers];
  expect(oldListeners.length).toBeGreaterThan(0);
  await select("/second", sameTree);
  await select("/fixture", sameTree);
  await act(async () => find(rootFolder)!.click());
  act(() => dock("Library").click());
  act(() => { for (const listener of oldListeners) listener([modified("Plan.md")]); });
  await act(async () => dock("Library").click());
  expect(fixture.read).toHaveBeenCalledTimes(1);
  expect(find(".nn-card-snippet")?.textContent).toBe("Preview");
});

it("rejects a previous selection's detached write listener", async () => {
  const registrations = vi.spyOn(window, "addEventListener");
  let listeners: EventListenerOrEventListenerObject[];
  try {
    await openFixture(treeWith("Original"));
    listeners = registrations.mock.calls
      .filter(([event]) => event === "openonyx:file-written")
      .map(([, listener]) => listener);
  } finally {
    registrations.mockRestore();
  }
  expect(listeners.length).toBeGreaterThan(0);
  await select("/second", treeWith("Current"));
  await act(async () => find(rootFolder)!.click());
  act(() => dock("Library").click());
  act(() => {
    const event = new CustomEvent("openonyx:file-written", { detail: { path: "Plan.md" } });
    for (const listener of listeners) {
      if (typeof listener === "function") listener.call(window, event);
      else listener.handleEvent(event);
    }
  });
  await act(async () => dock("Library").click());
  expect(fixture.read).toHaveBeenCalledTimes(1);
  expect(find(".nn-card-snippet")?.textContent).toBe("Preview");
});

it("revokes a pending revision without allowing its completion to remove the replacement", async () => {
  await openFixture(treeWith("First"));
  const obsolete = deferred<string>();
  const current = deferred<string>();
  fixture.read.mockReturnValueOnce(obsolete.promise).mockReturnValueOnce(current.promise);
  await act(async () => find(rootFolder)!.click());
  act(() => { for (const listener of fixture.watchers) listener([modified("Plan.md")]); });
  expect(fixture.read).toHaveBeenCalledTimes(2);
  await act(async () => { obsolete.resolve("Obsolete"); });
  expect(find(".nn-card-snippet")).toBeNull();
  fixture.tree = treeWith("Unrelated");
  await act(async () => { refreshTree(); });
  expect(fixture.read).toHaveBeenCalledTimes(2);
  await act(async () => { current.resolve("Replacement"); });
  expect(find(".nn-card-snippet")?.textContent).toBe("Replacement");
});

it("adopts the same pending read across tree updates and a visibility interruption", async () => {
  const delayed = deferred<string>();
  fixture.read.mockReturnValueOnce(delayed.promise);
  render({ fileTree: treeWith("Original") });
  click(rootFolder);
  for (const unrelated of ["Other", "Renamed", "New"]) render({ fileTree: treeWith(unrelated) });
  render({ isOpen: false });
  render({ isOpen: true });
  expect(fixture.read).toHaveBeenCalledTimes(1);
  await act(async () => { delayed.resolve("Shared result"); });
  expect(find(".nn-card-snippet")?.textContent).toBe("Shared result");
});

it("retries on demand if a read finished while there was no consumer", async () => {
  const old = deferred<string>();
  fixture.read.mockReturnValueOnce(old.promise).mockResolvedValueOnce("Retry");
  render({ fileTree: [note("Plan.md")] });
  click(rootFolder);
  render({ isOpen: false });
  await act(async () => { old.resolve("No consumer"); });
  expect(fixture.read).toHaveBeenCalledTimes(1);
  await act(async () => render({ isOpen: true }));
  expect(fixture.read).toHaveBeenCalledTimes(2);
  expect(find(".nn-card-snippet")?.textContent).toBe("Retry");
});

it("revokes a completed sibling before the rest of its preview batch resolves", async () => {
  await openFixture([note("A.md"), note("B.md")]);
  const slow = deferred<string>();
  fixture.read.mockResolvedValueOnce("Old A").mockReturnValueOnce(slow.promise)
    .mockResolvedValueOnce("Fresh A");
  await act(async () => find(rootFolder)!.click());
  await act(async () => {
    window.dispatchEvent(new CustomEvent("openonyx:file-written", { detail: { path: "A.md" } }));
  });
  await act(async () => { slow.resolve("Current B"); });
  expect(fixture.read.mock.calls.map(([path]) => path)).toEqual(["A.md", "B.md", "A.md"]);
  expect(find('[data-sidebar-note-path="A.md"] .nn-card-snippet')?.textContent).toBe("Fresh A");
  expect(find('[data-sidebar-note-path="B.md"] .nn-card-snippet')?.textContent).toBe("Current B");
});

it("allows a later retry after a failed read", async () => {
  fixture.read.mockRejectedValueOnce(new Error("Unavailable")).mockResolvedValueOnce("Retry");
  render({ fileTree: [note("Plan.md")] });
  await act(async () => find(rootFolder)!.click());
  expect(find(".nn-card-snippet")).toBeNull();
  render({ isOpen: false });
  await act(async () => render({ isOpen: true }));
  expect(fixture.read).toHaveBeenCalledTimes(2);
  expect(find(".nn-card-snippet")?.textContent).toBe("Retry");
});

it("does not share a pending read across selections of the same vault", async () => {
  const sameTree = treeWith("Same");
  await openFixture(sameTree);
  const old = deferred<string>();
  fixture.read.mockReturnValueOnce(old.promise).mockResolvedValueOnce("Current");
  await act(async () => find(rootFolder)!.click());
  await select("/fixture", sameTree);
  await act(async () => find(rootFolder)!.click());
  expect(fixture.read).toHaveBeenCalledTimes(2);
  await act(async () => { old.resolve("Obsolete"); });
  expect(find(".nn-card-snippet")?.textContent).toBe("Current");
});

it.each(["/second", "/fixture"])("discards Ask selection on a new lifetime of %s", async path => {
  const embeddings = await import("../src/utils/embeddings");
  const rag = await import("../src/utils/vault-rag");
  const settings = await import("../src/utils/ai-settings");
  const synthetic = { ...settings.loadSettings(), provider: "ollama" as const };
  const search = vi.spyOn(embeddings, "searchByQuery").mockResolvedValue([]);
  const answer = vi.spyOn(rag, "answerVaultQuestion").mockResolvedValue({ answer: "ok", citations: [] });
  vi.spyOn(settings, "loadSettings").mockReturnValue(synthetic);
  vi.spyOn(settings, "loadSettingsAsync").mockResolvedValue(synthetic);
  vi.spyOn(rag, "rankVaultPassages").mockReturnValue([{ id: 1, path: "same.md", excerpt: "synthetic", title: "same", heading: null, startLine: 1, endLine: 1, score: 1 }]);
  try {
    await openFixture([note("same.md")]);
    const open = async () => {
      await act(async () => { document.dispatchEvent(new Event("studio:open-ask")); });
      await act(async () => { await vi.dynamicImportSettled(); });
    };
    await open();
    await act(async () => {
      document.dispatchEvent(new CustomEvent("studio:selection-context", { detail: { text: "private selection", path: "same.md" } }));
    });
    const input = find(".right-sidebar-shell textarea") as HTMLTextAreaElement;
    await act(async () => {
      Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, "value")!.set!.call(input, "draft");
      input.dispatchEvent(new Event("input", { bubbles: true }));
    });
    expect(find(".studio-selection-context")?.textContent).toContain("private selection");
    click('.right-sidebar-shell [aria-label="Close panel"]');
    await select(path, [note("same.md")]);
    await open();
    expect(input.value).toBe("draft");
    expect.soft(find(".studio-selection-context")).toBeNull();
    await act(async () => { input.form!.dispatchEvent(new Event("submit", { bubbles: true, cancelable: true })); });
    expect.soft(search.mock.calls.at(-1)?.[1]).toBe("draft");
    expect(answer.mock.calls.at(-1)?.[0]).toBe("draft");
  } finally {
    vi.restoreAllMocks();
  }
});
