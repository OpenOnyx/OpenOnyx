import { syntaxTree } from "@codemirror/language";
import type { EditorState } from "@codemirror/state";
import type { EditorView } from "@codemirror/view";
import { indentLess, indentMore } from "@codemirror/commands";

// This suffix is invisible in other Markdown viewers and leaves heading syntax intact.
export const headingAlignment = /[ \t]+<!-- align:(center|right|justify) -->[ \t]*$/;
export function alignHeading(line: string, alignment: string) {
  return line.replace(headingAlignment, "") + (alignment === "left" ? "" : " <!-- align:" + alignment + " -->");
}

export function formatLines(lines: string[], command: string) {
  if (command === "callout") return ["> [!note]", ...lines.map(line => line ? "> " + line : ">")];
  const marker = command === "numbered-list" ? /^\s*\d+[.)]\s/ :
    command === "blockquote" ? /^\s*> ?/ : command === "task-list" ? /^\s*[-*+] \[[ xX]\] / : /^\s*[-*+] (?!\[[ xX]\] )/;
  const remove = lines.every(line => !line.trim() || marker.test(line));
  let count = 0;
  return lines.map(line => {
    if (!line.trim()) return command === "blockquote" && !remove ? ">" : line;
    const indent = line.match(/^\s*/)?.[0] ?? "";
    const body = line.slice(indent.length);
    if (command === "blockquote") return indent + (remove ? body.replace(/^> ?/, "") : "> " + body);
    const plain = body.replace(/^(?:[-*+] (?:\[[ xX]\] )?|\d+[.)]\s)/, "");
    const prefix = command === "numbered-list" ? ++count + ". " :
      command === "task-list" ? (/^[-*+] \[[xX]\] /.test(body) ? "- [x] " : "- [ ] ") : "- ";
    return indent + (remove ? "" : prefix) + plain;
  });
}

export function atxLevel(state: EditorState, position: number) {
  const line = state.doc.lineAt(position);
  const match = /^ {0,3}(#{1,6})\s/.exec(line.text);
  if (!match) return null;
  for (let node = syntaxTree(state).resolve(line.from + line.text.indexOf("#"), 1); node.parent; node = node.parent) {
    if (node.name === "ATXHeading" + match[1].length) return match[1].length;
  }
  return null;
}

export function headingLabel(text: string) {
  return text.replace(headingAlignment, "").replace(/^ {0,3}#{1,6}\s+/, "").replace(/\s+#+\s*$/, "")
    .replace(/<\/?[a-zA-Z][^>]*>/g, "").replace(/\[([^\]]+)\]\([^)]+\)/g, "$1")
    .replace(/(\*\*|~~|==|\x60|\*)(.+?)\1/g, "$2").replace(/(^|\s)(_{1,2})(.+?)\2(?=\W|$)/g, "$1$3").trim();
}

export function formatSelectionBlock(view: EditorView, command: string) {
  if (command === "indent" || command === "outdent") {
    (command === "indent" ? indentMore : indentLess)(view);
    view.focus();
    return true;
  }
  const list = ["bullet-list", "numbered-list", "blockquote", "task-list", "callout"].includes(command);
  const aligning = /^align-(left|center|right|justify)$/.test(command);
  if (!list && !aligning && !command.startsWith("heading-")) return false;
  const { doc, selection } = view.state;
  const { from, to, empty } = selection.main;
  const first = doc.lineAt(from);
  const last = doc.lineAt(empty ? to : to - 1);
  let code = false;
  syntaxTree(view.state).iterate({ from: first.from, to: last.to, enter(node) {
    if (node.name === "FencedCode" || node.name === "CodeBlock") code = true;
  }});
  if (code) return true;
  if (aligning && first.number === last.number && atxLevel(view.state, from)) {
    const base = first.text.replace(headingAlignment, "");
    view.dispatch({ changes: { from: first.from + base.length, to: first.to, insert: alignHeading(base, command.slice(6)).slice(base.length) } });
  } else if (list && !empty) {
    const lines = Array.from({ length: last.number - first.number + 1 }, (_, i) => doc.line(first.number + i));
    const result = formatLines(lines.map(line => line.text), command);
    const edits = lines.map((line, i) => ({
      from: line.from, to: line.to, insert: result[i + Number(command === "callout")],
    }));
    if (command === "callout") edits[0].insert = result[0] + "\n" + edits[0].insert;
    // Retain each existing line break, including mixed LF / CRLF notes.
    const changes = view.state.changes(edits);
    view.dispatch({ changes, selection: { anchor: first.from, head: changes.mapPos(last.to, 1) } });
  } else return false;
  view.focus();
  return true;
}
