// @vitest-environment jsdom
import { expect, it } from "vitest";
import { editTable } from "../src/editor/tableCommands";

const table = ["| A | B | C |", "| :---: | --- | ---: |", "| a\\|b | c | __d__ |", "| e | f | g |", "| h | i | j |"];

it("deletes exactly the addressed row or column and preserves neighboring source", () => {
  expect(editTable(table, 2, 1, "row-delete")?.lines).toEqual(table.filter((_, i) => i !== 3));
  expect(editTable(table, 1, 1, "column-delete")?.lines).toEqual([
    "| A | C |", "| :---: | ---: |", "| a\\|b | __d__ |", "| e | g |", "| h | j |",
  ]);
  expect(editTable(table, 0, 0, "row-delete")?.lines).toEqual([table[2], table[1], ...table.slice(3)]);
  expect(editTable(table, 3, 1, "row-delete")?.row).toBe(2);
  expect(editTable(["A|B", "---|---", "1|2"], 1, 0, "column-delete")?.lines).toEqual(["|B|", "|---|", "|2|"]);
  expect(editTable(["|A|","|---|"], 0, 0, "column-delete")).toBeUndefined();
  expect(editTable(["|A|","|---|"], 0, 0, "row-delete")).toBeUndefined();
});

it("inserts between cells, duplicates raw Markdown, and aligns only the selected column", () => {
  expect(editTable(table, 1, 1, "row-copy")?.lines[3]).toBe(table[2]);
  expect(editTable(table, 1, 1, "column-copy")?.lines[2]).toBe("| a\\|b | c | c | __d__ |");
  expect(editTable(table, 1, 1, "column-before")?.lines[2]).toBe("| a\\|b |  | c | __d__ |");
  expect(editTable(table, 2, 1, "row-before")?.lines[3]).toBe("|  |  |  |");
  expect(editTable(table, 2, 1, "align-center")?.lines[1]).toBe("| :---: | :---: | ---: |");
  expect(table[1]).toBe("| :---: | --- | ---: |");
});

it("keeps the header and separator in sync when promoting an uneven row", () => {
  const head = ["| A | B |", "| :--- | ---: |"];
  const last = "| second | keep |";
  expect(editTable([...head, "| first |", last], 0, 0, "row-delete")?.lines)
    .toEqual(["| first |  |", head[1], last]);
  const long = "| first | second | extra |";
  expect(editTable([...head, long, last], 0, 0, "row-delete")?.lines)
    .toEqual([long, "| :--- | ---: | --- |", last]);
  expect(editTable([], 0, 0, "row-delete")).toBeUndefined();
});

it.each([
  ["cell-bold", "**left** and **right**", "__**left** and **right**__"],
  ["cell-italic", "__bold__", "*__bold__*"],
  ["cell-italic", "_first_ and _second_", "*_first_ and _second_*"],
  ["cell-highlight", "==low== and ==high==", "<mark>==low== and ==high==</mark>"],
  ["cell-highlight", "x = 2", "<mark>x = 2</mark>"],
  ["cell-highlight", "**Tide**", "==**Tide**=="],
] as const)("toggles %s without stripping nested or separate spans in %s", (command, text, expected) => {
  const source = ["| Name | Notes |", "| --- | --- |", "| Bay |  " + text + "  |"];
  const next = editTable(source, 1, 1, command)!;
  expect(next.lines[2]).toBe("| Bay |  " + expected + "  |");
  expect(editTable(next.lines, 1, 1, command)?.lines).toEqual(source);
});

it("renders highlighted cells and keeps highlight markers through nested comment edits", async () => {
  const React = await import("react");
  const { createRoot } = await import("react-dom/client");
  const { EditorView } = await import("@codemirror/view");
  const { Editor } = await import("../src/components/editor/Editor");
  const host = document.createElement("div");
  document.body.append(host);
  const root = createRoot(host);
  const content = "| Name | Notes |\n| --- | --- |\n| **Coast** | ==**Tide**== |";
  const { act } = React;
  try {
    await act(async () => root.render(React.createElement(Editor, {
      tabs: [{ id: "one", path: "Tides.md", name: "Tides", isModified: false }],
      activeTabId: "one", content, viewMode: "editor",
      onAdjustFontSize: () => {}, onTabSelect: () => {}, onTabClose: () => {},
      onContentChange: () => {}, onViewModeChange: () => {}, onLinkClick: () => {},
    })));
    const view = EditorView.findFromDOM(host.querySelector(".cm-editor")!)!;
    const cell = host.querySelector<HTMLTableCellElement>(".cm-live-table tbody td:last-child")!;
    const strong = cell.querySelector("mark[data-cell-highlight] strong")!;
    expect(strong.textContent).toBe("Tide");
    strong.innerHTML = '<mark class="cm-comment-highlight">Low</mark> tide';
    act(() => { cell.dispatchEvent(new Event("input", { bubbles: true })); });
    expect(view.state.doc.toString()).toBe(content.replace("Tide", "Low tide"));
  } finally {
    await act(async () => root.unmount());
    host.remove();
  }
});
