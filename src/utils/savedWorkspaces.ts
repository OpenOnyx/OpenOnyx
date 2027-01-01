import { folderFromTab, folderTabName } from "./folderTabs";
import type { PaneLeaf, PaneNode, Tab } from "../types";
import { isNoteTool } from "./noteTools";
import { generateId, getNoteName } from "./helpers";
import { extractMarkdownHeadings, headingAtLine } from "./markdownHeadings";

type Layout =
  | { notes: string[]; active: number; focused: boolean }
  | { direction: "horizontal" | "vertical"; ratio: number; children: [Layout, Layout] };

export type WorkspacePanels = {
  showSidebar: boolean;
  libraryPinned: boolean;
  showRightSidebar: boolean;
  toolsPinned: boolean;
  rightSidebarTab: string;
};

export type SavedWorkspace = { name: string; layout: Layout; panels: WorkspacePanels };

const safeTab = (path: string) => typeof path === "string" && (folderFromTab(path) !== null || (/\.(md|pdf)$/i.test(path)
  && !path.startsWith("__") && !/\.excalidraw\.md$/i.test(path)
  && !/[\\:\u0000-\u001f]/.test(path) && path.split("/").every(part => part && part !== "." && part !== "..")));

// Layout groups track live tab IDs and autosave changes. Named workspaces are
// snapshots of the same split tree, without IDs, editor content or drafts.
export function captureWorkspace(
  name: string, tree: PaneNode, focused: string, panels: WorkspacePanels, recent?: string,
): SavedWorkspace {
  function capture(node: PaneNode): Layout | null {
    if (node.type === "leaf") {
      const tabs = node.tabs.filter(tab => safeTab(tab.path));
      if (!tabs.length) return null;
      const active = tabs.findIndex(tab => tab.id === node.activeTabId);
      const previous = tabs.findIndex(tab => tab.path === recent);
      return { notes: tabs.map(tab => tab.path), active: active >= 0 ? active : Math.max(0, previous), focused: node.id === focused };
    }
    const a = capture(node.children[0]);
    const b = capture(node.children[1]);
    if (!a || !b) return a || b;
    return { direction: node.direction, ratio: node.ratio, children: [a, b] };
  }
  const layout = capture(tree);
  if (!layout) throw new Error("Open a Markdown note, PDF or folder before saving a workspace.");
  return { name, layout, panels: {
    ...panels, rightSidebarTab: isNoteTool(panels.rightSidebarTab) ? panels.rightSidebarTab : "outline",
  } };
}

export function layoutNotes(layout: Layout, depth = 0): string[] {
  const invalid = new Error("This workspace is unavailable.");
  if (!layout || typeof layout !== "object" || depth > 32) throw invalid;
  if ("notes" in layout) {
    if (!Array.isArray(layout.notes) || !layout.notes.length || !layout.notes.every(safeTab)
      || !Number.isInteger(layout.active) || !layout.notes[layout.active]) throw invalid;
    return layout.notes;
  }
  if (!Array.isArray(layout.children) || layout.children.length !== 2
    || (layout.direction !== "horizontal" && layout.direction !== "vertical")
    || !Number.isFinite(layout.ratio) || layout.ratio <= 0 || layout.ratio >= 1) throw invalid;
  return layout.children.flatMap(child => layoutNotes(child, depth + 1));
}

export function restoreWorkspace(
  workspace: SavedWorkspace, available: ReadonlyMap<string, unknown>, openTabs: Tab[], hasDraft: (id: string) => boolean,
) {
  if (openTabs.some(tab => tab.isModified || hasDraft(tab.id))) {
    throw new Error("Save your edits before opening a workspace.");
  }
  const paths = layoutNotes(workspace.layout);
  if (paths.some(path => !available.has(path))) throw new Error("Some notes are no longer in this vault.");
  const panels = workspace.panels;
  if (!panels || !isNoteTool(panels.rightSidebarTab)
    || ![panels.showSidebar, panels.libraryPinned, panels.showRightSidebar, panels.toolsPinned]
      .every(flag => typeof flag === "boolean")) throw new Error("This workspace is unavailable.");

  const remaining = openTabs.filter(tab => tab.path !== "__new_tab__");
  const leaves: PaneLeaf[] = [];
  let focus: PaneLeaf | undefined;
  function restore(layout: Layout): PaneNode {
    if ("notes" in layout) {
      const tabs = layout.notes.map(path => {
        const folder = folderFromTab(path);
        const existing = remaining.findIndex(tab => tab.path === path && !tab.groupId);
        return existing >= 0 ? remaining.splice(existing, 1)[0]
          : { id: generateId(), path, name: folder === null ? getNoteName(path) : folderTabName(folder), isModified: false };
      });
      const leaf: PaneLeaf = { type: "leaf", id: generateId(), tabs, activeTabId: tabs[layout.active].id };
      leaves.push(leaf);
      if (layout.focused) focus = leaf;
      return leaf;
    }
    return { type: "split", id: generateId(), direction: layout.direction, ratio: layout.ratio,
      children: [restore(layout.children[0]), restore(layout.children[1])] };
  }
  const tree = restore(workspace.layout);
  const selected = focus ?? leaves[0];
  // Keep unrelated tabs available without adding panes to the saved arrangement.
  selected.tabs.push(...remaining);
  return { tree, tabs: leaves.flatMap(leaf => leaf.tabs), focused: selected, panels };
}

export function resumeHeading(content?: string, cursor?: number) {
  if (!content || !cursor || cursor > content.length || content.length > 256_000) return;
  return headingAtLine(extractMarkdownHeadings(content), content.slice(0, cursor).split("\n").length)?.text;
}
