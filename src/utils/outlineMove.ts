import { isolateHistory } from "@codemirror/commands";
import { EditorView } from "@codemirror/view";
import type { DraftStatus } from "../context/DraftStatus";
import { extractMarkdownHeadings } from "./markdownHeadings";
import { sourceString, sourceValue } from "./sourceFormat";

// Lines are one-based, including the first line of a Setext heading. Move
// between peers without rewriting heading levels or their Markdown syntax.
export function sectionMove(doc: string, from: number, target: number, after: boolean) {
  const headings = extractMarkdownHeadings(doc);
  const a = headings.findIndex(h => h.line === from);
  const b = headings.findIndex(h => h.line === target);
  if (a < 0 || b < 0 || a === b || headings[a].level !== headings[b].level) return null;

  const lines = doc.split("\n");
  function end(index: number) {
    const next = headings.find((h, i) => i > index && h.level <= headings[index].level);
    return next ? next.line - 1 : lines.length;
  }
  const start = from - 1;
  const stop = end(a);
  const dest = after ? end(b) : target - 1;
  if (dest >= start && dest <= stop) return null;

  // Exchange two complete adjacent ranges. Preserve the gap at each join,
  // including the original presence or absence of a final newline.
  const first = Math.min(start, dest);
  const middle = dest < start ? start : stop;
  const last = Math.max(stop, dest);
  function bodyEnd(bound: number) {
    while (bound > first && lines[bound - 1] === "") bound--;
    return bound;
  }
  const leftEnd = bodyEnd(middle);
  const rightEnd = bodyEnd(last);
  const replacement = [
    ...lines.slice(middle, rightEnd), ...lines.slice(leftEnd, middle),
    ...lines.slice(first, leftEnd),
  ];
  const next = [...lines.slice(0, first), ...replacement, ...lines.slice(rightEnd)];
  const line = first + 1 + (dest < start ? 0 : rightEnd - middle + middle - leftEnd);

  // An unterminated fence, for example, must not swallow another section.
  const mapped = headings.map(h => ({
    ...h, line: h.line <= first || h.line > last ? h.line :
      h.line <= middle ? h.line + rightEnd - leftEnd : h.line - (middle - first),
  })).sort((x, y) => x.line - y.line);
  const resulting = extractMarkdownHeadings(next.join("\n"));
  if (mapped.length !== resulting.length || mapped.some((h, i) => h.line !== resulting[i].line ||
    h.level !== resulting[i].level || h.text !== resulting[i].text)) return null;
  return { first: first + 1, last: rightEnd, line, replacement };
}

export function moveOutlineSection(
  drafts: DraftStatus, path: string, snapshot: string, from: number, target: number, after: boolean,
) {
  const pane = drafts.focusedPane();
  const view = pane?.view();
  if (!pane || !pane.editing || pane.path !== path || pane.busy() || !view ||
      view.composing || view.state.readOnly || !view.state.facet(EditorView.editable) ||
      drafts.panesAt(path).filter(p => p.editing).length !== 1) return null;
  const state = view.state;
  if (sourceString(state) !== snapshot) return null;
  const move = sectionMove(state.doc.toString(), from, target, after);
  if (!move) return null;
  const { first, last, line, replacement } = move;
  const start = state.doc.line(first).from;
  // A multiline replacement would normalize mixed endings. In those files
  // leave every separator in place and only exchange the lines' text.
  const changes = sourceValue(state)?.codes
    ? replacement.flatMap((insert, i) => {
        const old = state.doc.line(first + i);
        return old.text === insert ? [] : [{ from: old.from, to: old.to, insert }];
      })
    : { from: start, to: state.doc.line(last).to, insert: replacement.join("\n") };
  const anchor = replacement.slice(0, line - first).reduce((n, text) => n + text.length + 1, start);
  view.dispatch({
    changes, selection: { anchor }, scrollIntoView: true,
    annotations: isolateHistory.of("full"), userEvent: "move.outline",
  });
  return line;
}
