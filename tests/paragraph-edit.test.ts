import { expect, it } from "vitest";
import { plainRunStart, plainTailStart } from "../src/utils/paragraphEdit";

it("keeps closed formatting and the separator out of the reusable text range", () => {
  for (const prefix of ["Text with **bold** ", "Text with [[Note]] "]) {
    for (const tail of ["", "word", "words and spaces!"]) {
      expect(plainTailStart(prefix + tail)).toBe(prefix.length);
    }
  }
});

it.each(["Text **bold**next", "Text [[Note]] #tag", "Text **bold** [[Link",
  "Text **bold** https://site", "A | [[Note]] cell", "# Title **bold** text",
  "Text **bold** *italic*", "Text [[Note]] text\n"])("rebuilds decorations for %s", text => {
  expect(plainTailStart(text)).toBe(-1);
});


it.each(["Text **bold** and [[Note]]", "- [ ] and more", "## and more", "1. and more"])(
  "reuses decorations when typing in an ordinary word in %s", text => {
    const pos = text.indexOf("and") + 1;
    expect(plainRunStart(text, pos, pos + 1)).toBeGreaterThan(0);
  },
);

it.each(["Text [[bold and italic]]", "Text **bold and italic**", "- [and](url)", "- #and", "-  and", "- | and |", "1. https://and.link"])(
  "reparses edits inside markup in %s", text => {
    const pos = text.indexOf("and") + 1;
    expect(plainRunStart(text, pos, pos + 1)).toBe(-1);
  },
);
