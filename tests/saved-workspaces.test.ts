import { expect, it } from "vitest";
import type { PaneLeaf, PaneNode, Tab } from "../src/types";
import { captureWorkspace, layoutNotes, restoreWorkspace, resumeHeading } from "../src/utils/savedWorkspaces";

const panels = { showSidebar: true, libraryPinned: true, showRightSidebar: false, toolsPinned: false, rightSidebarTab: "outgoing" };
const tab = (path: string, id = path): Tab => ({ id, path, name: "Local name", isModified: false });
const leaf = (id: string, ...tabs: Tab[]): PaneLeaf => ({ type: "leaf", id, tabs, activeTabId: tabs[tabs.length - 1].id });
const tree: PaneNode = { type: "split", direction: "vertical", ratio: .42, id: "split", children: [
  leaf("one", tab("A.md", "original"), tab("B.md"), tab("__new_tab__")),
  leaf("two", tab("A.md", "duplicate")),
] };
const available = new Map([["A.md", true], ["B.md", true]]);
const snapshot = captureWorkspace("Tides", tree, "one", panels, "B.md");

it("restores split ratios, active notes, duplicate paths and both panels without serializing live IDs", () => {
  expect(JSON.stringify(snapshot)).not.toContain("original");
  expect(layoutNotes(snapshot.layout)).toEqual(["A.md", "B.md", "A.md"]);
  const existing = tab("A.md", "current");
  const other = tab("Extra.md");
  const restored = restoreWorkspace(snapshot, available, [existing, other, tab("__new_tab__")], () => false);
  expect(restored.tree).toMatchObject({ type: "split", direction: "vertical", ratio: .42 });
  expect(restored.panels).toEqual(panels);
  expect(restored.focused.tabs[0]).toBe(existing);
  expect(restored.focused.tabs[1].id).toBe(restored.focused.activeTabId);
  expect(restored.focused.tabs[2]).toBe(other);
  expect(restored.tabs).toHaveLength(4);
  expect(new Set(restored.tabs.map(item => item.id)).size).toBe(4);
});

it("prunes empty and non-note panes, falls back from plugin panels and refuses an empty snapshot", () => {
  const empty = leaf("empty", tab("__new_tab__"), tab("Diagram.canvas"));
  const mixed = captureWorkspace("Desk", { ...tree, children: [empty, tree.children[1]] }, "empty",
    { ...panels, rightSidebarTab: "custom-plugin" });
  expect(mixed.panels.rightSidebarTab).toBe("outline");
  expect(mixed.layout).toMatchObject({ notes: ["A.md"] });
  expect(() => captureWorkspace("Desk", empty, "empty", panels)).toThrow(/Open a Markdown/);
});

it("refuses stale notes, invalid layouts and unsaved edits without mutating open tabs", () => {
  const open = [tab("Untouched.md")];
  expect(() => restoreWorkspace(snapshot, new Map(), open, () => false)).toThrow(/no longer/);
  expect(() => restoreWorkspace(snapshot, available, open, () => true)).toThrow(/Save your edits/);
  expect(() => restoreWorkspace(snapshot, available, [{ ...open[0], isModified: true }], () => false)).toThrow(/Save your edits/);
  expect(() => restoreWorkspace({ ...snapshot, panels: { ...panels, showSidebar: "true" as never } },
    available, open, () => false)).toThrow(/unavailable/);
  expect(() => layoutNotes({ ...snapshot.layout, ratio: Infinity } as never)).toThrow(/unavailable/);
  expect(open).toEqual([tab("Untouched.md")]);
});

it.each(["/outside.md", "../x.md", "A/../B.md", "C:\\x.md", "__plugin__.md", "A.canvas", "A.excalidraw.md"])(
  "rejects forged workspace path %s even when present in the note map", path => {
    const forged = { ...snapshot, layout: { notes: [path], focused: true, active: 0 } };
    expect(() => restoreWorkspace(forged, new Map([[path, true]]), [], () => false)).toThrow(/unavailable/);
  });

it("resumes the section at the cached cursor, skipping fenced headings", () => {
  const note = "# A\n## Tide pools\n **\n\`\`\`\n# Example\n\`\`\`\nbody\n## Next";
  expect(resumeHeading(note, note.indexOf("body"))).toBe("Tide pools");
  expect(resumeHeading(note, note.length + 1)).toBeUndefined();
  expect(resumeHeading(undefined, 8)).toBeUndefined();
});

it("keeps the PDF alongside a Markdown pane and validates both paths on restore", () => {
  const pair = captureWorkspace("Study", { ...tree, children:[leaf("a",tab("Guide.pdf")),leaf("b",tab("B.md"))] }, "b", panels);
  expect(layoutNotes(pair.layout)).toEqual(["Guide.pdf","B.md"]);
  expect(() => restoreWorkspace(pair, available, [], () => false)).toThrow(/no longer/);
  const docs = new Map(available).set("Guide.pdf", true);
  expect(restoreWorkspace(pair, docs, [], () => false).tabs.map(tab => tab.path)).toEqual(["Guide.pdf","B.md"]);
});
