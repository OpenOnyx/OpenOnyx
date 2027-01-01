import { it, expect } from "vitest";
import { accentStyle, parseDesign } from "../src/components/layout/FolderDesign";

it("keeps a complete, ordered and deduplicated set of dashboard sections", () => {
  const custom = parseDesign({ sections:["Notes", "Other", "Notes", "Pinned"], hidden:["Pinned", "Other"], compact:true });
  expect(custom.sections).toEqual(["Notes","Pinned","Folders"]);
  expect(custom.hidden).toEqual(["Pinned"]);
  expect(custom.compact).toBe(true);
  expect(parseDesign({})).toEqual(parseDesign(null));
});

it("only renders built-in folder artwork and palette colors from local settings", () => {
  const restored = parseDesign({icon:"constructor", accent:"var(--bad)", cover:"bad", description:"a".repeat(220)});
  expect(restored.icon).toBe("Folder");
  expect(restored.cover).toBe("Plain");
  expect(restored.description.length).toBe(180);
  expect(accentStyle(restored.accent)).toEqual({});
  expect(accentStyle("Violet")).toHaveProperty("--folder-light");
  expect(accentStyle("Violet")).toHaveProperty("--folder-dark");
});
