import { expect, it } from "vitest";
import { folderNameError, moveTargets } from "../src/components/modals/MovePicker";
import type { FileEntry } from "../src/types";

const folder = (path: string, children: FileEntry[] = []) => ({ path, children, isDirectory: true } as FileEntry);
it("omits a moved folder and its subtree and keeps valid namesakes", () => {
  const entries = [folder("A", [folder("A/Sub")]), folder("AB"), folder("Other", [folder("Other/A")])];
  const { folders, occupied } = moveTargets(entries, "A", ["New"]);
  expect([...folders]).toEqual(["", "AB", "Other", "Other/A", "New"]);
  expect(occupied.has("other/a")).toBe(true);
});
it.each(["", "..", ".","a/b","a\\b","name.", "CON", "bad:path", "x\nx"])("rejects %j as a folder name", name => {
  expect(folderNameError(name)).toBeTruthy();
});
it("keeps Unicode and spaces", () => expect(folderNameError("Café 海")).toBe(""));
