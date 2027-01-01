import { it, expect } from "vitest";
import { readingStyle } from "../src/components/editor/ReadingAppearance";
it("keeps reading choices in range and lets a reset inherit app settings", () => {
  expect(readingStyle({face:"Serif",paper:"Warm",size:22,width:600,spacing:1.75})).toEqual({face:"Serif",paper:"Warm",size:22,width:600,spacing:1.75});
  expect(readingStyle({face:"injected",paper:0,width:-5,size:42,spacing:NaN})).toEqual(readingStyle({}));
  expect(readingStyle({}).size).toBeUndefined();
});
