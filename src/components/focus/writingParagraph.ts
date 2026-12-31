import { syntaxTree } from "@codemirror/language";
import { Decoration, EditorView, ViewPlugin, type ViewUpdate } from "@codemirror/view";

const highlight = Decoration.line({ class: "cm-writing-paragraph" });

function paragraph(view: EditorView) {
  const { state, viewport } = view;
  const { head, empty } = state.selection.main;
  if (!empty || head < viewport.from || head > viewport.to) return Decoration.none;
  const line = state.doc.lineAt(head);
  let range = syntaxTree(state).resolveInner(head, head === line.from ? 1 : -1);
  while (range.parent && range.name !== "Paragraph") range = range.parent;
  if (range.name !== "Paragraph" || range.from > head || range.to < head) {
    return Decoration.set(highlight.range(line.from));
  }
  // Even a pasted document without empty lines only decorates the viewport.
  const first = state.doc.lineAt(Math.max(range.from, viewport.from)).number;
  const last = state.doc.lineAt(Math.min(range.to, viewport.to)).number;
  const marks = [];
  for (let n = first; n <= last; n++) marks.push(highlight.range(state.doc.line(n).from));
  return Decoration.set(marks);
}

export const writingParagraph = ViewPlugin.fromClass(class {
  decorations;
  constructor(view: EditorView) { this.decorations = paragraph(view); }
  update(update: ViewUpdate) {
    if (update.docChanged || update.selectionSet || update.viewportChanged) this.decorations = paragraph(update.view);
  }
}, { decorations: plugin => plugin.decorations });
