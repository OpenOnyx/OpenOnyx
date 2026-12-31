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
