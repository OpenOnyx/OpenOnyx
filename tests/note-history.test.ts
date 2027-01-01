import { expect, it, vi } from "vitest";
import { historyKey, nextRevisions, diffIsSmall, recordRevision } from "../src/utils/noteHistory";

it("scopes local versions to a vault and path and requires opting in", () => {
  expect(historyKey("/a","a.md")).not.toBe(historyKey("/b","a.md"));
  const open = vi.fn();
  vi.stubGlobal("indexedDB", {open}); vi.stubGlobal("localStorage",{getItem:()=>null});
  try { recordRevision("/a","a.md","value"); expect(open).not.toHaveBeenCalled(); }
  finally { vi.unstubAllGlobals(); }
});
it("keeps distinct saves, caps storage and preserves the exact source", () => {
  let rows = nextRevisions([], "one");
  for (let i=0;i<35;i++) rows = nextRevisions(rows, "row "+i+"\r\n");
  expect(rows.length).toBe(25);
  expect(rows[0].text).toBe("row 34\r\n");
  expect(nextRevisions(rows,rows[0].text)).toBe(rows);
  expect(() => nextRevisions(rows,"x".repeat(2500001))).toThrow();
  expect(diffIsSmall("a\n".repeat(600),"b\n".repeat(600))).toBe(false);
});
