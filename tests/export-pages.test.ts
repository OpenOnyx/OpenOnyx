import { expect, it } from "vitest";
import { initialStyle, sheetGeometry, stylePages } from "../src/utils/exportPages";

it("uses the same sheet, typesetting and breaks in the preview and print styles", () => {
  const options = {...initialStyle, paper:"A4" as const, chapters:true, margin:25, size:14};
  const html="<head></head><body><main>Hello</main></body>";
  expect(sheetGeometry(options)).toMatchObject({width:794,height:1123,margin:94});
  const preview = stylePages(html,options,true), print = stylePages(html,options,false);
  for (const text of [preview,print]) {
    expect(text).toContain("size: A4; margin: 25mm");
    expect(text).toContain("font-size:14pt");
  }
  expect(preview).toContain("break-before:column");
  expect(preview).toContain("default-src 'none'");
  expect(print).toContain("break-before:page");
  expect(print).not.toContain("column-width");
  expect(sheetGeometry(initialStyle)).toMatchObject({width:816,height:1056});
});
