import { markdownLanguage } from "@codemirror/lang-markdown";
import { MapMode, StateEffect, StateField, type Text } from "@codemirror/state";

export interface CodeDisplay {
  wrap: boolean;
  numbers: boolean;
}

export const setCodeDisplay = StateEffect.define<{ at: number; value: CodeDisplay }>();

// Keep presentation out of Markdown, undo history and other fences. A block's
// settings follow its opening line through edits and are reset on file loads.
export const codeDisplays = StateField.define<ReadonlyMap<number, CodeDisplay>>({
  create: () => new Map(),
  update(value, tr) {
    let next: Map<number, CodeDisplay> | undefined;
    if (tr.docChanged && value.size) {
      next = new Map();
      if (!tr.isUserEvent("setContent")) {
        for (const [at, display] of value) {
          const mapped = tr.changes.mapPos(at, 1, MapMode.TrackAfter);
          if (mapped === null) continue;
          const line = tr.newDoc.lineAt(mapped);
          if (line.from < line.to && /^\s*(?:`{3,}|~{3,})/.test(line.text)) next.set(line.from, display);
        }
      }
    }
    for (const effect of tr.effects) {
      if (effect.is(setCodeDisplay)) (next ??= new Map(value)).set(effect.value.at, effect.value.value);
    }
    return next ?? value;
  },
});

export interface CodeRequest extends CodeDisplay {
  action: "language" | "expand";
  opener: HTMLButtonElement;
  info: string;
  text: string;
  line?: number;
}

// Resolve Markdown only when a user opens the picker. Ignore raw HTML, unclosed
// fences, mismatched previews and embedded notes. Change the language token alone.
export function languageRange(doc: Text, request: CodeRequest) {
  const { opener, info, text, line } = request;
  const fences: { first: number; last: number }[] = [];
  markdownLanguage.parser.parse(doc.toString()).iterate({
    enter(node) {
      if (node.name !== "FencedCode") return;
      const end = node.node.lastChild;
      const first = doc.lineAt(node.from);
      if (end?.name !== "CodeMark" || end.from <= first.to) return false;
      if (line === undefined && /^\s*(?:`{3,}|~{3,})\s*mermaid(?:\s|$)/i.test(first.text)) return false;
      fences.push({ first: first.number, last: doc.lineAt(end.from).number });
      return false;
    },
  });
  let target;
  if (line !== undefined) {
    target = fences.find(block => block.first === line);
  } else {
    const root = opener.closest(".markdown-preview");
    const rendered = Array.from(root?.querySelectorAll(".reading-block > .note-code-tools") ?? []);
    if (rendered.length !== fences.length) return null;
    target = fences[rendered.indexOf(opener.closest(".note-code-tools")!)];
  }
  if (!target) return null;
  const start = doc.line(target.first);
  const match = /^([ \t]*(?:`{3,}|~{3,})[ \t]*)(\S*)/.exec(start.text);
  if (!match || match[2] !== info) return null;
  const body = doc.sliceString(start.to + 1, doc.line(target.last).from);
  if (body !== text && !(line === undefined && !body && text === "\n")) return null;
  const from = start.from + match[1].length;
  return { from, to: from + match[2].length };
}
