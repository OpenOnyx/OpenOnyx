import type { PaneNode, Tab } from "../types";

// One virtual path per folder. The suffix keeps even folders named "*.md"
// out of file previews and note persistence.
export function folderTabPath(folder: string): string {
  return "__folder__." + encodeURIComponent(folder) + ".view";
}

export function folderFromTab(path: string): string | null {
  if (!path.startsWith("__folder__.") || !path.endsWith(".view")) return null;
  try {
    const folder = decodeURIComponent(path.slice("__folder__.".length, -5));
    if (folderTabPath(folder) !== path || /[\\:\u0000-\u001f]/.test(folder)) return null;
    if (folder && folder.split("/").some(part => !part || part === "." || part === "..")) return null;
    return folder;
  } catch { return null; }
}

export function folderTabName(folder: string) {
  return folder.split("/").pop() || "Library";
}

// Breadcrumb navigation retains tab identity, position and split membership.
export function replaceFolderTab(tree: PaneNode, next: Tab): PaneNode {
  if (tree.type === "leaf") {
    if (!tree.tabs.some(tab => tab.id === next.id)) return tree;
    return { ...tree, tabs: tree.tabs.map(tab => tab.id === next.id ? next : tab), activeTabId: next.id };
  }
  const a = replaceFolderTab(tree.children[0], next);
  const b = replaceFolderTab(tree.children[1], next);
  return a === tree.children[0] && b === tree.children[1] ? tree : { ...tree, children: [a, b] };
}
