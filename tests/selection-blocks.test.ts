import { expect, it } from "vitest";
import { formatLines, alignHeading } from "../src/editor/selectionBlocks";
import { extractMarkdownHeadings } from "../src/utils/markdownHeadings";
import { editTable } from "../src/editor/tableCommands";

it("converts the selected lines together and preserves blank lines and indentation", () => {
  const lines = ["One", "", "  Two", "Three"];
  const numbered = formatLines(lines, "numbered-list");
  expect(numbered).toEqual(["1. One", "", "  2. Two", "3. Three"]);
  expect(formatLines(numbered, "numbered-list")).toEqual(lines);
  expect(formatLines(numbered, "bullet-list")).toEqual(["- One", "", "  - Two", "- Three"]);
  expect(formatLines(lines, "callout")).toEqual(["> [!note]", "> One", ">", ">   Two", "> Three"]);
});
it("keeps aligned heading names usable in the outline and removes redundant markers", () => {
  const source = "## **Ebb** tide";
  const line = alignHeading(alignHeading(source, "right"), "center");
  expect(line).toBe(source + " <!-- align:center -->");
  expect(extractMarkdownHeadings(line)[0].text).toBe("Ebb tide");
  expect(alignHeading(line, "left")).toBe(source);
});
it("toggles Markdown on exactly the current cell without rewriting its neighbors", () => {
  const source = ["| A | B |", "|---|---|", "| untouched |  $&  |"];
  const next = editTable(source, 1, 1, "cell-bold")!;
  expect(next.lines[2]).toBe("| untouched |  **$&**  |");
  expect(editTable(next.lines, 1, 1, "cell-bold")!.lines).toEqual(source);
  expect(editTable(source, 0, 0, "cell-italic")!.lines[0]).toBe("| _A_ | B |");
});

import { EditorState } from "@codemirror/state";
import type { EditorView } from "@codemirror/view";
import { markdown } from "@codemirror/lang-markdown";
import { atxLevel, formatSelectionBlock, headingLabel } from "../src/editor/selectionBlocks";
import { sourceDocument, sourceString } from "../src/utils/sourceFormat";

it("distinguishes headings from code and preserves literal underscores in links", () => {
  const state = EditorState.create({ doc: "# <u>foo_bar</u>\n\n~~~py\n# comment\n~~~", extensions: [markdown()] });
  expect(atxLevel(state, 2)).toBe(1);
  expect(headingLabel(state.doc.line(1).text)).toBe("foo_bar");
  expect(atxLevel(state, state.doc.line(4).from)).toBeNull();
});
it("retains original line endings on a mixed source and toggles a checked task", () => {
  const { doc, extension } = sourceDocument("One\r\nTwo\nThree\r\nFour");
  const state = EditorState.create({ doc, selection: { anchor: 0, head: doc.length }, extensions: [extension, markdown()] });
  let result = "";
  const view = { state, dispatch: (spec: Parameters<typeof state.update>[0]) => { result = sourceString(state.update(spec).state); }, focus: () => {} };
  formatSelectionBlock(view as unknown as EditorView, "numbered-list");
  expect(result).toBe("1. One\r\n2. Two\n3. Three\r\n4. Four");
  expect(formatLines(["- [x] Done"], "task-list")).toEqual(["Done"]);
});
