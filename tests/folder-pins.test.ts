import { it, expect } from "vitest";
import { moveItem, readPins } from "../src/components/layout/FolderPins";

it("rejects broken pin lists and deduplicates without changing the user order", () => {
  expect(readPins({ paths: [] })).toEqual([]);
  expect(readPins([null, 4, "Lab", "B.md", false, "Lab", ""])).toEqual(["Lab", "B.md"]);
});

it("reorders a copy, moving one pin in either direction within the list", () => {
  const items = ["Folder", "A.md", "B.md"];
  expect(moveItem(items, 0, 2)).toEqual(["A.md", "B.md", "Folder"]);
  expect(moveItem(items, 2, 0)).toEqual(["B.md", "Folder", "A.md"]);
  expect(moveItem(items, 1, -1)).toBe(items);
  expect(moveItem(items, 0, 3)).toBe(items);
  expect(items).toEqual(["Folder", "A.md", "B.md"]);
});
