// @vitest-environment jsdom
import { EditorView } from "@codemirror/view";
import { markdown } from "@codemirror/lang-markdown";
import { it, expect } from "vitest";
import { writingParagraph } from "../src/components/focus/writingParagraph";

it("highlights only the current Markdown paragraph and leaves the document and selections alone", () => {
  const doc = "A first line\nanother line\n\nSecond paragraph";
  const view = new EditorView({ doc, parent: document.body, extensions: [markdown(), writingParagraph] });
  const lines = () => Array.from(view.dom.querySelectorAll(".cm-writing-paragraph"), line => line.textContent);
  try {
    view.dispatch({ selection: { anchor: 6 } });
    expect(lines()).toEqual(["A first line", "another line"]);
    view.dispatch({ selection: { anchor: doc.length } });
    expect(lines()).toEqual(["Second paragraph"]);
    view.dispatch({ selection: { anchor: 5, head: 11 } });
    expect(lines()).toEqual([]);
    expect(view.state.doc.toString()).toBe(doc);
  } finally { view.destroy(); }
});
