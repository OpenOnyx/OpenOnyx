import type { CompletionSource } from "@codemirror/autocomplete";
import { syntaxTree } from "@codemirror/language";

const blocks = [
  ["Heading 1", "heading-1", "Title", "h1"],
  ["Heading 2", "heading-2", "Section", "h2"],
  ["Heading 3", "heading-3", "Subsection", "h3"],
  ["Bullet list", "bullet-list", "Unordered", "ul"],
  ["Numbered list", "numbered-list", "Ordered", "ol"],
  ["Task list", "task-list", "Checkbox", "todo checklist"],
  ["Quote", "blockquote", "Passage", "citation"],
  ["Callout", "callout", "Note", "admonition alert"],
  ["Table", "table", "Rows and columns", "grid"],
  ["Image", "image", "From device", "picture photo"],
  ["Code block", "code-block", "Fenced code", "snippet"],
  ["Equation", "equation", "LaTeX", "math formula"],
  ["Diagram", "diagram", "Mermaid", "flowchart graph"],
] as const;

/** Reuse the active editor's formatting dispatcher and native insertion dialogs. */
export const formatSlashCompletion: CompletionSource = (context) => {
  if (context.state.readOnly) return null;
  const match = context.matchBefore(/^\s*\/[\w -]*$/);
  if (!match) return null;
  // matchBefore limits its lookbehind. A slash after long prose isn't a command.
  if (match.from !== context.state.doc.lineAt(context.pos).from) return null;
  for (
    let node = syntaxTree(context.state).resolveInner(context.pos, -1);
    node;
    node = node.parent!
  ) {
    if (["FencedCode", "CodeBlock", "InlineCode"].includes(node.name))
      return null;
  }
  const from = match.from + match.text.indexOf("/");
  const query = match.text.slice(match.text.indexOf("/") + 1).trim().toLowerCase();
  return {
    from,
    filter: false,
    options: blocks
      .filter(([label, command, detail, aliases]) =>
        [label, command, detail, aliases].some(value => value.toLowerCase().includes(query)))
      .map(([label, command, detail]) => ({
        label,
        detail,
        section: "Insert",
        type: "insert-" + command,
        apply: (view, _completion, start, to) => {
          view.dispatch({
            changes: { from: start, to, insert: "" },
            selection: { anchor: start },
          });
          view.focus();
          document.dispatchEvent(
            new CustomEvent("editor:format", { detail: { command } }),
          );
        },
      })),
  };
};
