import { it, expect } from "vitest";
import { folderFromTab, folderTabName, folderTabPath, replaceFolderTab } from "../src/utils/folderTabs";
import { getTabLabels } from "../src/utils/tab-labels";
import { captureWorkspace, restoreWorkspace, layoutNotes } from "../src/utils/savedWorkspaces";
import { folderEntries, noteExcerpt } from "../src/components/layout/FolderOverview";
import type { PaneNode, Tab, FileEntry } from "../src/types";

const tab = (path: string, id = "folder"): Tab => ({ id, name: folderTabName(path), path: folderTabPath(path), isModified: false });
const tree: PaneNode = { type: "leaf", id: "a", tabs: [tab("Coast")], activeTabId: "folder" };

it("gives folders their own safe tab identity and descriptive tab labels", () => {
  for (const path of ["", "100% ✔/Books & PDF", "A/B#C", "Time/2026-09-18.md"]) {
    expect(folderFromTab(folderTabPath(path))).toBe(path);
    expect(folderTabPath(path)).not.toMatch(/\.md$/);
  }
  const labels = getTabLabels([tab("A/Log"), tab("B/Log", "b"), tab("", "root")]);
  expect(labels.get("folder")).toMatchObject({ short: "A / Log", path: "Library/A/Log" });
  expect(labels.get("root")?.active).toBe("Library");
  expect(labels.get("b")?.search).not.toContain("__folder__");
});

it("retains the tab ID and leaves sibling splits untouched during navigation", () => {
  const second = { ...tree, id: "b", tabs: [tab("Other", "sibling")], activeTabId: "sibling" };
  const next = replaceFolderTab({ type:"split", id:"ab", children:[tree, second], direction:"horizontal", ratio:.4 }, tab("Coast/Bay"));
  expect(next.type === "split" && next.children[1]).toBe(second);
  expect(next.type === "split" && next.children[0]).toEqual({ ...tree, tabs: [tab("Coast/Bay")] });
});

it("restores folder workspaces only when present and rejects malformed paths", () => {
  const saved = captureWorkspace("Desk", tree, "a", { showSidebar:true, libraryPinned:true, showRightSidebar:false, toolsPinned:false, rightSidebarTab:"outline" });
  expect(() => restoreWorkspace(saved, new Map(), [], () => false)).toThrow();
  expect(restoreWorkspace(saved, new Map([[folderTabPath("Coast"), true]]), [], () => false).tabs[0].name).toBe("Coast");
  for (const path of ["__folder__.%XX.view", folderTabPath("../escape"), folderTabPath("/etc"), folderTabPath("A//B"), folderTabPath("C:\\data")]) {
    expect(() => layoutNotes({ notes:[path], active:0, focused:true })).toThrow();
  }
});

it("filters folders and notes without mutating library order or showing Markdown metadata", () => {
  const children = ["Map 12.md","Bay.md","map 2.md"].map((name, i) => ({name, path:name, modifiedAt:i+1})) as FileEntry[];
  expect(folderEntries(children,"","mAp","name")?.notes.map(f => f.name)).toEqual(["map 2.md", "Map 12.md"]);
  expect(folderEntries(children,"","","oldest")?.notes).toEqual(children);
  expect(children[0].name).toBe("Map 12.md");
  expect(noteExcerpt("---\nprivate: yes\n---\n# Map\nSee [[Island|the shore]].")).toBe("See the shore.");
});
