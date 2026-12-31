import { expect, it } from "vitest";
import { findPreferences } from "../src/components/settings/preferenceSearch";

it("finds controls by their label or by a combination of aliases and section names", () => {
  expect(findPreferences("  Vim  ", true)[0].slice(0, 2)).toEqual(["editor", "Vim Key Bindings"]);
  expect(findPreferences("folder new", true)[0][1]).toBe("Default New Note Path");
  expect(findPreferences("font size", true)[0][1]).toBe("Font size");
  expect(findPreferences("editor numbers", true)[0][1]).toBe("Line Numbers");
  expect(findPreferences("missing title", true)).toEqual([]);
});
it("respects disabled Quick Switcher", () => {
  expect(findPreferences("quick switcher", false)).toEqual([]);
  expect(findPreferences("quick switcher", true)[0][0]).toBe("hotkeys");
});
