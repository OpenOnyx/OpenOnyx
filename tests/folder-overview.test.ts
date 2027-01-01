import { expect, it } from "vitest";
import { folderEntries } from "../src/components/layout/FolderOverview";
import type { FileEntry } from "../src/types";
it("keeps subfolders separate and sorts direct Markdown notes by activity", () => {
  const entries = [{ name:"Bay", path:"Bay", isDirectory:true, children:[
    {name:"Inner",path:"Bay/Inner",isDirectory:true}, {name:"One.md",modifiedAt:1},
    {name:"Two.md",modifiedAt:2}, {name:"Three.pdf"}, {name:"Four.excalidraw.md"},
  ]}] as FileEntry[];
  const data = folderEntries(entries,"Bay");
  expect(data?.notes.map(n => n.name)).toEqual(["Two.md","One.md"]);
  expect(data?.folders.map(n => n.name)).toEqual(["Inner"]);
  expect(folderEntries(entries,"Bay/Gone")).toBeNull();
});
