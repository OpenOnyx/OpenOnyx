import type { BookmarkEntry, BookmarkTarget, FileEntry } from "../types";

export function sameBookmark(a: BookmarkTarget, b: BookmarkTarget) {
  return (a.kind ?? "note") === (b.kind ?? "note") && a.path === b.path
    && a.heading === b.heading && (a.occurrence ?? 0) === (b.occurrence ?? 0)
    && a.query === b.query && a.searchMode === b.searchMode;
}

// Stored bookmarks can outlive their files. Never treat a stale path as a
// link to create, a URL to follow, or a path outside the selected vault.
export function bookmarkFile(tree: FileEntry[], path: string): FileEntry | undefined {
  if (!path || /^(?:[a-z][\w+.-]*:|[\\/])|[\\\0]/i.test(path)
      || path.split("/").some(part => !part || part === "." || part === "..")) return;
  let entries = tree;
  for (const part of path.split("/")) {
    const node = entries.find(entry => entry.name === part);
    if (!node) return;
    if (node.path === path) return node;
    entries = node.children ?? [];
  }
}

export function saveBookmarkEntry(items: BookmarkEntry[], incoming: BookmarkEntry) {
  const existing = items.find(item => sameBookmark(item, incoming));
  return existing
    ? items.map(item => item === existing ? { ...incoming, id: item.id, createdAt: item.createdAt } : item)
    : [...items, incoming];
}

export function moveBookmark(items: BookmarkEntry[], id: string, targetId: string, after: boolean) {
  const source = items.find(item => item.id === id);
  if (!source || id === targetId) return items;
  const next = items.filter(item => item !== source);
  const index = next.findIndex(item => item.id === targetId);
  if (index < 0) return items;
  next.splice(index + Number(after), 0, { ...source, group: next[index].group });
  return next;
}
