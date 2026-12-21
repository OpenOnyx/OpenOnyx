import { expect, it } from "vitest";
import { marked } from "marked";
import { separateTableParagraphs } from "../src/utils/markdown-table-boundaries";

it("renders a paragraph immediately after a pipe table outside the table", () => {
  const markdown = "| A | B |\n| :---: | :---: |\n| one | two |\n......";
  const html = marked.parse(separateTableParagraphs(markdown), { async: false });
  expect(html).toMatch(/<\/table>\s*<p>\.{6}<\/p>/);
  expect(html).toContain('align="center"');
});

it("keeps existing blank lines and consecutive table rows intact", () => {
  const markdown = "| A | B |\n| --- | --- |\n| one | two |\n| three | four |\n\nText";
  expect(separateTableParagraphs(markdown)).toBe(markdown);
});
