// @vitest-environment jsdom
import React, { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { Sidebar } from "../src/components/layout/Sidebar";
import type { FileEntry } from "../src/types";

const api = vi.hoisted(() => ({ readFile: vi.fn(), startFileDrag: vi.fn() }));
vi.mock("../src/utils/api", () => ({ getAPI: () => api }));
vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);

const note = (path: string): FileEntry => ({
  path, name: path.split("/").pop()!, absolutePath: path, extension: ".md",
  isDirectory: false, size: 12, modifiedAt: 1,
});
const folder = (path: string, children: FileEntry[]): FileEntry => ({
  ...note(path), isDirectory: true, extension: "", children,
});
const deep = "Archive/Plans/Index.md";
const entries = [
  note("Readme.md"), folder("Empty", []),
  folder("Archive", [note("Archive/Brief.md"), folder("Archive/Plans", [note(deep)])]),
];
let host: HTMLElement;
let root: Root;
let props: React.ComponentProps<typeof Sidebar>;
const preference = "openonyx.studio.library-view";
const find = (selector: string) => host.querySelector<HTMLElement>(selector)!;
const item = (path: string) => find(`[role="treeitem"][title="${path}"]`);
const button = (name: string) => find(`[aria-label="${name}"]`);
const click = (element: HTMLElement) => act(() => element.click());
const paths = () => Array.from(host.querySelectorAll<HTMLElement>('[role="treeitem"]'), row => row.title);
function key(key: string, repeat = false) {
  const event = new KeyboardEvent("keydown", { key, bubbles: true, cancelable: true, repeat });
  act(() => { document.activeElement!.dispatchEvent(event); });
  return event.defaultPrevented;
}
function filter(value: string) {
  const input = button("Quick search");
  act(() => {
    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")!.set!.call(input, value);
    input.dispatchEvent(new Event("input", { bubbles: true }));
  });
}
function render(update: Partial<typeof props> = {}) {
  props = { ...props, ...update };
  act(() => root.render(React.createElement(Sidebar, props)));
}

beforeEach(() => {
  localStorage.removeItem(preference);
  api.readFile.mockReset().mockResolvedValue("Card excerpt");
  host = document.createElement("div");
  const heading = document.createElement("span");
  const content = document.createElement("div");
  host.append(heading, content);
  document.body.append(host);
  root = createRoot(content);
  props = {
    headingRef: { current: heading }, visible: true, fileTree: entries, activeFilePath: null,
    starredNotes: [], onFileSelect: vi.fn(), onNewNote: vi.fn(), onNewFolder: vi.fn(),
    onDeleteFile: vi.fn(), onRenameFile: vi.fn(), onMoveFile: vi.fn(), onUploadFiles: vi.fn(),
    onRefresh: vi.fn(), onToggleStar: vi.fn(), onCollapse: vi.fn(),
  };
});

afterEach(() => {
  act(() => root.unmount());
  host.remove();
  localStorage.removeItem(preference);
  vi.restoreAllMocks();
});

it("defers traversal while hidden and opens active ancestors without preview reads", () => {
  const children = vi.fn(() => entries);
  const branch = { ...folder("Hidden", []), get children() { return children(); } };
  render({ visible: false, fileTree: [branch] });
  expect(children).not.toHaveBeenCalled();
  expect(find("[data-sidebar-folder-path]")).toBeNull();
  render({ visible: true, fileTree: entries, activeFilePath: deep });
  expect(paths()).toEqual(["Archive", "Archive/Plans", deep, "Archive/Brief.md", "Empty", "Readme.md"]);
  expect(item("Archive").querySelector("small")?.textContent).toBe("2");
  expect(item(deep).getAttribute("aria-level")).toBe("3");
  expect(item(deep).getAttribute("aria-selected")).toBe("true");
  expect(item(deep).dataset.sidebarNotePath).toBe(deep);
  expect(item("Archive").dataset.sidebarFolderPath).toBe("Archive");
  expect(api.readFile).not.toHaveBeenCalled();
});

it("roves through visible rows, keeps selection separate and activates only once", () => {
  render({ activeFilePath: "Readme.md" });
  const selected = item("Readme.md");
  act(() => selected.focus());
  key("Home");
  expect(document.activeElement).toBe(item("Archive"));
  key("ArrowRight");
  key("ArrowRight");
  expect(document.activeElement).toBe(item("Archive/Plans"));
  key(" ");
  key("ArrowDown");
  expect(document.activeElement).toBe(item(deep));
  expect(selected.getAttribute("aria-selected")).toBe("true");
  expect(host.querySelectorAll('[role="treeitem"][tabindex="0"]')).toHaveLength(1);
  key("Enter");
  key("Enter", true);
  expect(props.onFileSelect).toHaveBeenCalledExactlyOnceWith(deep);
  key("ArrowLeft");
  key("ArrowLeft");
  expect(item(deep)).toBeNull();
  expect(document.activeElement).toBe(item("Archive/Plans"));
  key("End");
  key("ArrowUp");
  expect(document.activeElement).toBe(item("Empty"));
  expect(key("Tab")).toBe(false);
  click(item("Archive/Brief.md"));
  click(item("Archive"));
  expect(document.activeElement).toBe(item("Archive"));
  expect(props.onFileSelect).toHaveBeenCalledTimes(2);
});

it("allows collapsing filtered ancestors without changing the normal expansion", () => {
  render();
  click(item("Empty"));
  filter("   inDEX  ");
  expect(paths()).toEqual(["Archive", "Archive/Plans", deep]);
  click(item("Archive"));
  expect(paths()).toEqual(["Archive"]);
  click(find('[title="Clear"]'));
  expect(paths()).toEqual(["Archive", "Empty", "Readme.md"]);
  expect(item("Empty").getAttribute("aria-expanded")).toBe("true");
  filter(" Plans ");
  expect(paths()).toEqual(["Archive", "Archive/Plans"]);
  expect(api.readFile).not.toHaveBeenCalled();
});

it("switches to the current card and back without opening the file or losing other branches", async () => {
  const drag = vi.fn();
  render({ activeFilePath: deep, onHeadingPointerDown: drag });
  click(item("Empty"));
  click(item("Archive"));
  const toggle = button("Show note cards");
  expect(toggle.title).toBe("Show note cards");
  toggle.dispatchEvent(new MouseEvent("pointerdown", { bubbles: true }));
  expect(drag).not.toHaveBeenCalled();
  expect(api.readFile).not.toHaveBeenCalled();
  await act(async () => toggle.click());
  expect(localStorage.getItem(preference)).toBe('"cards"');
  expect(find(".nn-note-card.active").dataset.sidebarNotePath).toBe(deep);
  expect(find(".nn-card-snippet").textContent).toBe("Card excerpt");
  expect(api.readFile).toHaveBeenCalledExactlyOnceWith(deep);
  click(button("Back to folders"));
  click(button("Show file tree"));
  expect(localStorage.getItem(preference)).toBe('"tree"');
  expect(item("Empty").getAttribute("aria-expanded")).toBe("true");
  expect(item(deep).getAttribute("aria-selected")).toBe("true");
  expect(props.onFileSelect).not.toHaveBeenCalled();
});

it("restores Cards after a late active note without reading the wrong folder", async () => {
  localStorage.setItem(preference, '"cards"');
  render();
  expect(find(".nn-folders-pane")).toBeTruthy();
  render({ isOpen: false, activeFilePath: "Readme.md" });
  render({ activeFilePath: deep });
  expect(api.readFile).not.toHaveBeenCalled();
  render({ isOpen: true, fileTree: [note("Readme.md")] });
  expect(api.readFile).not.toHaveBeenCalled();
  await act(async () => render({ fileTree: entries }));
  expect(find(".nn-note-card.active").dataset.sidebarNotePath).toBe(deep);
  expect(find(".nn-card-snippet").textContent).toBe("Card excerpt");
  expect(api.readFile).toHaveBeenCalledExactlyOnceWith(deep);
  expect(props.onFileSelect).not.toHaveBeenCalled();
  click(button("Back to folders"));
  act(() => root.render(null));
  render();
  expect(find(".nn-folders-pane")).toBeTruthy();
  expect(find(".nn-note-card")).toBeNull();
  expect(api.readFile).toHaveBeenCalledTimes(1);
});

it("restores a root card when the active tab arrives after the folder picker", async () => {
  localStorage.setItem(preference, '"cards"');
  render();
  expect(api.readFile).not.toHaveBeenCalled();
  await act(async () => render({ activeFilePath: "Readme.md" }));
  expect(find(".nn-note-card.active").dataset.sidebarNotePath).toBe("Readme.md");
  expect(api.readFile).toHaveBeenCalledExactlyOnceWith("Readme.md");
});

it("reveals a filtered-out note once, expanding collapsed ancestors without reading it", () => {
  const frames: FrameRequestCallback[] = [];
  vi.spyOn(window, "requestAnimationFrame").mockImplementation(callback => frames.push(callback));
  const handled = vi.fn();
  render({ activeFilePath: deep, onRevealFolderHandled: handled });
  click(item("Archive"));
  filter("Readme");
  render({ revealFolderRequest: { path: "Archive/Plans", filePath: deep, nonce: 1 } });
  const scroll = vi.fn();
  item(deep).scrollIntoView = scroll;
  act(() => frames.shift()!(0));
  expect(scroll).toHaveBeenCalledOnce();
  expect(handled).toHaveBeenCalledOnce();
  expect(api.readFile).not.toHaveBeenCalled();
  expect(props.onFileSelect).not.toHaveBeenCalled();
});

it("targets creation and drops explicitly, including root with an active nested file", () => {
  render({ activeFilePath: deep });
  click(item("Empty"));
  for (const name of ["New note", "New folder", "Upload files"]) click(button(name));
  for (const callback of [props.onNewNote, props.onNewFolder, props.onUploadFiles]) {
    expect(callback).toHaveBeenCalledWith("Empty");
  }
  click(button("Library options"));
  click(Array.from(host.querySelectorAll<HTMLElement>('[role="menuitem"]')).find(
    entry => entry.textContent === "Create in vault root")!);
  click(button("New note"));
  expect(props.onNewNote).toHaveBeenLastCalledWith("");
  const drop = new Event("drop", { bubbles: true, cancelable: true });
  Object.defineProperty(drop, "dataTransfer", { value: { getData: () => deep } });
  act(() => { find('[data-sidebar-folder-path=""]').dispatchEvent(drop); });
  expect(props.onMoveFile).toHaveBeenCalledExactlyOnceWith(deep, "Index.md");
});

it("keeps folders first, applies sort at each level and respects supported file types", () => {
  render({ fileTree: [...entries, ...[".canvas", ".pdf", ".bin"].map(extension => ({
    ...note("Map" + extension), extension,
  }))] });
  expect(paths()).toEqual(["Archive", "Empty", "Map.canvas", "Map.pdf", "Readme.md"]);
  click(item("Archive"));
  click(button("Library options"));
  click(Array.from(host.querySelectorAll<HTMLElement>('[role="menuitemradio"]')).find(
    entry => entry.textContent === "File name (Z to A)")!);
  expect(paths()).toEqual(["Empty", "Archive", "Archive/Plans", "Archive/Brief.md", "Readme.md", "Map.pdf", "Map.canvas"]);
  render({ showAllFileTypes: true });
  expect(item("Map.bin")).toBeTruthy();
  click(item("Map.pdf"));
  expect(props.onFileSelect).toHaveBeenCalledExactlyOnceWith("Map.pdf");
  expect(api.readFile).not.toHaveBeenCalled();
});

it("lets the inline rename field handle editing keys without opening the note", () => {
  render();
  act(() => { item("Readme.md").dispatchEvent(new MouseEvent("contextmenu", { bubbles: true })); });
  click(Array.from(host.querySelectorAll("button")).find(entry => entry.textContent?.trim() === "Rename")!);
  const input = button("Rename");
  expect(document.activeElement).toBe(input);
  expect(key("ArrowLeft")).toBe(false);
  act(() => {
    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")!.set!.call(input, "Revised");
    input.dispatchEvent(new Event("input", { bubbles: true }));
  });
  act(() => { input.closest("form")!.dispatchEvent(new Event("submit", { bubbles: true, cancelable: true })); });
  expect(props.onRenameFile).toHaveBeenCalledExactlyOnceWith("Readme.md", "Revised");
  expect(props.onFileSelect).not.toHaveBeenCalled();
});

it("keeps in-app move data and hands a file leaving the window to native export once", () => {
  render();
  const dataTransfer = { setData: vi.fn(), effectAllowed: "" };
  const drag = new Event("dragstart", { bubbles: true });
  Object.defineProperty(drag, "dataTransfer", { value: dataTransfer });
  act(() => { item("Readme.md").dispatchEvent(drag); });
  expect(dataTransfer.setData).toHaveBeenCalledWith("text/plain", "Readme.md");
  expect(dataTransfer.effectAllowed).toBe("move");
  const leave = (x: number) => act(() => {
    document.dispatchEvent(new MouseEvent("dragleave", { clientX: x, clientY: 10 }));
  });
  leave(10);
  expect(api.startFileDrag).not.toHaveBeenCalled();
  leave(0);
  leave(0);
  expect(api.startFileDrag).toHaveBeenCalledExactlyOnceWith("Readme.md");
});

it("identifies starred notes, Canvas and PDF without changing ordinary file labels", () => {
  render({ starredNotes: ["Readme.md"], fileTree: [...entries,
    { ...note("Board.canvas"), extension: ".canvas" }, { ...note("Paper.PDF"), extension: ".pdf" },
  ] });
  expect(item("Readme.md").getAttribute("aria-label")).toBe("Readme, Starred");
  expect(item("Readme.md").querySelector('[role="img"][aria-label="Starred"]')).toBeTruthy();
  expect(item("Board.canvas").querySelector('[role="img"][aria-label="Canvas"]')).toBeTruthy();
  expect(item("Paper.PDF").querySelector('[role="img"][aria-label="PDF"]')).toBeTruthy();
  render({ starredNotes: [] });
  expect(item("Readme.md").getAttribute("aria-label")).toBe("Readme");
  expect(item("Readme.md").querySelectorAll("svg")).toHaveLength(1);
});

it("keeps filtered destinations until renamed or removed, then uses a valid parent or root", () => {
  render({ activeFilePath: deep });
  click(item("Empty"));
  filter("Index");
  expect(item("Empty")).toBeNull();
  render({ fileTree: [...entries] });
  click(button("New note"));
  expect(props.onNewNote).toHaveBeenLastCalledWith("Empty");
  expect(button("New folder").title).toContain("Empty");

  const renamed = entries.map(entry => entry.path === "Empty" ? folder("Inbox", []) : entry);
  render({ fileTree: renamed });
  click(button("Upload files"));
  expect(props.onUploadFiles).toHaveBeenLastCalledWith("Archive/Plans");
  expect(find(".library-destination")).toBeNull();
  click(find('[title="Clear"]'));
  click(item("Inbox"));
  render({ fileTree: [note("Readme.md")] });
  click(button("New folder"));
  expect(props.onNewFolder).toHaveBeenLastCalledWith("");
  expect(button("New note").title).toContain("Vault root");
  render({ fileTree: renamed });
  click(button("New note"));
  expect(props.onNewNote).toHaveBeenLastCalledWith("");
});

it("defers destination validation while hidden and checks the replacement tree on return", () => {
  render({ activeFilePath: deep });
  click(item("Empty"));
  filter("Index");
  const children = vi.fn(() => entries[2].children);
  render({ visible: false, fileTree: [{ ...entries[2], get children() { return children(); } }] });
  expect(children).not.toHaveBeenCalled();
  render({ visible: true });
  click(button("New note"));
  expect(props.onNewNote).toHaveBeenCalledExactlyOnceWith("Archive/Plans");
});

it("navigates note actions with the keyboard and returns to the exact tree item", () => {
  render();
  const entry = item("Readme.md");
  act(() => entry.focus());
  expect(key("ContextMenu")).toBe(true);
  expect(document.activeElement?.textContent).toBe("Open");
  key("End");
  expect(document.activeElement?.textContent).toBe("Delete");
  key("Escape");
  expect(document.activeElement).toBe(entry);
  expect(props.onDeleteFile).not.toHaveBeenCalled();
  key("ContextMenu");
  key("F2");
  expect(document.activeElement).toBe(button("Rename"));
});

it("reveals only the requested attachment without reading or editing it as Markdown", () => {
  const photo = { ...note("Fieldwork/Harbour.png"), extension: ".png" };
  const other = { ...note("Fieldwork/Island.jpg"), extension: ".jpg" };
  const onOpenAsset = vi.fn();
  render({
    fileTree: [folder("Fieldwork", [photo, other])],
    revealFolderRequest: { path: "Fieldwork", filePath: photo.path, nonce: 2 },
    onOpenAsset,
  });
  render({ revealFolderRequest: null });
  expect(paths()).toEqual(["Fieldwork", photo.path]);
  click(item(photo.path));
  expect(onOpenAsset).toHaveBeenCalledWith(photo.path);
  expect(props.onFileSelect).not.toHaveBeenCalled();
  expect(api.readFile).not.toHaveBeenCalled();
  render({ isOpen: false });
  render({ isOpen: true });
  expect(paths()).toEqual(["Fieldwork"]);
});
