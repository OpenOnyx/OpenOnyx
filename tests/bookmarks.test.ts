// @vitest-environment jsdom
import React, { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { BookmarkModal } from "../src/components/modals/BookmarkModal";
import { BookmarksPanel } from "../src/components/layout/BookmarksPanel";
import { bookmarkFile, moveBookmark, saveBookmarkEntry } from "../src/utils/bookmarks";
import { requestAdjacentHeading, takeAdjacentHeading } from "../src/utils/adjacentHeading";
import type { BookmarkEntry, FileEntry } from "../src/types";

(globalThis as any).IS_REACT_ACT_ENVIRONMENT = true;
const note = { id: "one", path: "Fieldwork/Logbook.md", title: "Logbook", group: "Tides", createdAt: 1 };
const heading = { ...note, id: "two", heading: "High water", title: "High water", icon: "Flag" };
const folder: BookmarkEntry = { ...note, id: "dir", path: "Fieldwork", title: "Fieldwork", kind: "folder", group: "Archive" };
const saved: BookmarkEntry = { ...note, id: "find", path: "", title: "Wind", kind: "search", query: "wind", searchMode: "search" };
const items = [note, heading, folder, saved];
let host: HTMLDivElement, root: Root;
beforeEach(() => {
  host = document.createElement("div");
  document.body.append(host);
  root = createRoot(host);
  vi.useFakeTimers();
});
afterEach(() => {
  act(() => root.unmount());
  host.remove();
  vi.useRealTimers();
  vi.restoreAllMocks();
});
const find = (selector: string) => host.querySelector<HTMLElement>(selector)!;

it("keeps legacy notes independent of headings, folders and saved queries", () => {
  expect(saveBookmarkEntry([note], heading)).toEqual([note, heading]);
  const changed = saveBookmarkEntry(items, { ...note, id: "new", kind: "note", title: "Log", group: "New" });
  expect(changed).toEqual([{ ...note, kind: "note", title: "Log", group: "New" }, heading, folder, saved]);
  expect(saveBookmarkEntry(items, { ...saved, id: "new", query: "rain" })).toHaveLength(5);
  expect(saveBookmarkEntry(items, { ...heading, id: "new", occurrence: 1 })).toHaveLength(5);
});

it("inserts before or after a drop target, updates its group and ignores foreign ids", () => {
  const result = moveBookmark(items, "one", "dir", true);
  expect(result).toEqual([heading, folder, { ...note, group: "Archive" }, saved]);
  expect(moveBookmark(result, "one", "two", false)).toEqual(items);
  expect(moveBookmark(items, "outside", "dir", false)).toBe(items);
  expect(moveBookmark(items, "one", "missing", false)).toBe(items);
});

it("resolves only exact entries in the current vault", () => {
  const tree = [{ name: "Fieldwork", path: folder.path, isDirectory: true, children: [
    { name: "Logbook.md", path: note.path, isDirectory: false },
  ] }] as FileEntry[];
  expect(bookmarkFile(tree, note.path)?.path).toBe(note.path);
  expect(bookmarkFile(tree, folder.path)?.isDirectory).toBe(true);
  for (const path of ["../Fieldwork/Logbook.md", "Logbook.md", "https://outside.invalid/x.md", "/missing.md"]) {
    expect(bookmarkFile(tree, path)).toBeUndefined();
  }
});

function render(readNote = vi.fn(async (_path: string) => "## High water\nRain at noon")) {
  const actions = { onMove: vi.fn(), onUnstar: vi.fn(), onEdit: vi.fn(), onOpen: vi.fn(), onAdd: vi.fn(),
    onRenameGroup: vi.fn(), onRemove: vi.fn() };
  act(() => root.render(React.createElement(BookmarksPanel, {
    ...actions, readNote, bookmarks: items, activeFilePath: note.path, starred: ["North Sound.md"],
  })));
  return actions;
}

it("groups the panel, preserves independent stars and offers keyboard sorting, editing and open beside", () => {
  const { onMove, onUnstar, onEdit, onOpen } = render();
  expect(host.querySelectorAll(".saved-group")).toHaveLength(3);
  act(() => find('[aria-label="Unstar North Sound"]').click());
  expect(onUnstar).toHaveBeenCalledWith("North Sound.md");
  act(() => find('[data-saved-id="two"] .saved-open').dispatchEvent(
    new KeyboardEvent("keydown", { key: "ArrowUp", altKey: true, bubbles: true })));
  expect(onMove).toHaveBeenCalledWith("two", "one", false);
  act(() => find('[aria-label="Open High water beside"]').click());
  expect(onOpen).toHaveBeenCalledWith(heading, true);
  act(() => find('[aria-label="Actions for High water"]').click());
  act(() => find(".saved-actions button").click());
  expect(onEdit).toHaveBeenCalledWith(heading);
  act(() => find('[aria-label="Tides"] .saved-group-heading button').click());
  expect(find('[data-saved-id="two"]')).toBeNull();
});

it("reads only a hovered note and discards stale excerpts without executing markup", async () => {
  let finish!: (text: string) => void;
  const read = vi.fn((_path: string) => new Promise<string>(resolve => { finish = resolve; }));
  render(read);
  expect(read).not.toHaveBeenCalled();
  const hover = (id: string) => act(() => find('[data-saved-id="' + id + '"] .saved-open')
    .dispatchEvent(new MouseEvent("mouseover", { bubbles: true })));
  hover("one");
  await act(async () => { await vi.advanceTimersByTimeAsync(320); });
  expect(read).toHaveBeenCalledWith(note.path);
  hover("two");
  await act(async () => finish("Old text"));
  expect(document.querySelector(".saved-note-peek")).toBeNull();
  await act(async () => { await vi.advanceTimersByTimeAsync(320); });
  await act(async () => finish("## High water\nWind <img src=x>"));
  expect(document.querySelector(".saved-note-peek")?.textContent).toContain("Wind");
  expect(document.querySelector(".saved-note-peek img")).toBeNull();
});

it("saves a specific repeated heading and custom icon without discarding the group", async () => {
  const onClose = vi.fn();
  Object.assign(HTMLDialogElement.prototype, {
    showModal(this: HTMLDialogElement) { this.open = true; },
    close(this: HTMLDialogElement) { this.open = false; },
  });
  try {
    await act(async () => root.render(React.createElement(BookmarkModal, {
      path: note.path, initialTitle: note.title, groups: ["Tides"], existing: note,
      readNote: async () => "## High water\nFirst\n## High water\nSecond", onClose,
    })));
    const picker = find("select") as HTMLSelectElement;
    act(() => { picker.value = "1"; picker.dispatchEvent(new Event("change", { bubbles: true })); });
    act(() => find('[aria-label="Compass"]').click());
    act(() => [...host.querySelectorAll("button")].find(b => b.textContent === "Save")!.click());
    expect(onClose).toHaveBeenCalledWith(expect.objectContaining({
      path: note.path, heading: "High water", occurrence: 1, icon: "Compass", group: "Tides",
    }));
    requestAdjacentHeading("destination", "High water", 1);
    expect(takeAdjacentHeading("other")).toBeUndefined();
    expect(takeAdjacentHeading("destination")).toEqual({ text: "high water", occurrence: 1 });
    expect(takeAdjacentHeading("destination")).toBeUndefined();
  } finally {
    act(() => root.render(null));
    Reflect.deleteProperty(HTMLDialogElement.prototype, "showModal");
    Reflect.deleteProperty(HTMLDialogElement.prototype, "close");
  }
});
