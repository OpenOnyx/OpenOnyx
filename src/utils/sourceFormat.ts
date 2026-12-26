import { invertedEffects } from "@codemirror/commands";
import { StateEffect, StateField, Text, Transaction, type EditorState } from "@codemirror/state";

const breaks = { l: "\n", c: "\r\n", r: "\r" };
type Kind = keyof typeof breaks;
const kind = (s: string): Kind => s === "\r\n" ? "c" : s === "\r" ? "r" : "l";

// Uniform documents only need a default. Mixed documents store one code per
// separator as immutable Text lines, plus a final empty sentinel. Each code
// occupies two logical offsets, so we can splice by line number in O(log n).
interface Format {
  readonly preferred: Kind;
  readonly bom: boolean;
  readonly codes?: Text;
  readonly origin: object;
}

const load = StateEffect.define<Format>();
const restore = StateEffect.define<Format>();

function parse(source: string) {
  const bom = source.startsWith("\uFEFF");
  const body = bom ? source.slice(1) : source;
  const doc = Text.of(body.split(/\r\n?|\n/));
  const preferred = kind(body.match(/\r\n?|\n/)?.[0] ?? "\n");
  let codes: string[] | undefined;
  if (body.includes("\r")) {
    let index = 0;
    for (const match of body.matchAll(/\r\n?|\n/g)) {
      const k = kind(match[0]);
      if (k !== preferred) codes ??= Array(index).fill(preferred);
      codes?.push(k);
      index++;
    }
  }
  codes?.push("");
  const format: Format = { preferred, bom, codes: codes && Text.of(codes), origin: {} };
  return { doc, format };
}

const formatField = StateField.define<Format>({
  create: () => ({ preferred: "l", bom: false, origin: {} }),
  update(value, tr) {
    for (const effect of tr.effects) if (effect.is(load)) return effect.value;
    if (!value.codes || !tr.docChanged) return value;
    // History concatenates inverses in reverse edit order. The last one
    // belongs to the oldest edit in a joined event. Never cross a reload.
    for (let i = tr.effects.length - 1; i >= 0; i--) {
      const effect = tr.effects[i];
      if (effect.is(restore) && effect.value.origin === value.origin &&
          effect.value.codes?.lines === tr.newDoc.lines) return effect.value;
    }
    let codes = value.codes;
    const doc = tr.startState.doc;
    tr.changes.iterChanges((from, to, fromB, _toB, inserted) => {
      const removed = doc.lineAt(to).number - doc.lineAt(from).number;
      if (!removed && inserted.lines === 1) return;
      const offset = (tr.newDoc.lineAt(fromB).number - 1) * 2;
      const add = inserted.lines === 1 ? Text.empty :
        Text.of([...Array(inserted.lines - 1).fill(value.preferred), ""]);
      codes = codes.replace(offset, offset + removed * 2, add);
    });
    return codes === value.codes ? value : { ...value, codes };
  },
});

const historyFormat = invertedEffects.of(tr => {
  const before = tr.startState.field(formatField);
  if (!before.codes || !tr.docChanged || tr.effects.some(effect => effect.is(load))) return [];
  let changed = false;
  tr.changes.iterChanges((from, to, _fromB, _toB, inserted) => {
    changed ||= inserted.lines > 1 || tr.startState.doc.lineAt(from).number !== tr.startState.doc.lineAt(to).number;
  });
  return changed ? [restore.of(before)] : [];
});

export function sourceDocument(source: string) {
  const { doc, format } = parse(source);
  return { doc, extension: [formatField.init(() => format), historyFormat] };
}

// File loads and whole-source replacements bring their own separators.
// Plugin transactions using ordinary CM offsets follow the local edit policy.
export function replaceSource(state: EditorState, source: string) {
  const { doc, format } = parse(source);
  const { anchor, head } = state.selection.main;
  return {
    changes: { from: 0, to: state.doc.length, insert: doc },
    selection: { anchor: Math.min(anchor, doc.length), head: Math.min(head, doc.length) },
    effects: load.of(format),
    annotations: [Transaction.remote.of(true), Transaction.userEvent.of("setContent"), Transaction.addToHistory.of(false)],
  };
}

export function sourceValue(state: EditorState) {
  return state.field(formatField, false);
}

export function serializeSource(doc: Text, format?: Format): string {
  if (!format) return doc.toString();
  const prefix = format.bom ? "\uFEFF" : "";
  if (!format.codes) return prefix + doc.sliceString(0, doc.length, breaks[format.preferred]);
  if (format.codes.lines !== doc.lines) throw new Error("Separator metadata does not match this note revision");
  const codes = format.codes.iterLines();
  const parts = [prefix];
  for (const line of doc.iterLines()) {
    parts.push(line);
    const code = codes.next().value as Kind | "";
    if (code) parts.push(breaks[code]);
  }
  return parts.join("");
}

export function sourceString(state: EditorState): string {
  return serializeSource(state.doc, sourceValue(state));
}
