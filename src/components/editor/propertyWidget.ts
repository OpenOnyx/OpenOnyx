import { EditorState, StateField, Transaction, type Text } from "@codemirror/state";
import { Decoration, EditorView, WidgetType } from "@codemirror/view";
import { propertyLayout } from "./notePropertySource";

class PropertySlot extends WidgetType {
  readonly host = document.createElement("div");
  constructor() { super(); this.host.className = "cm-property-slot"; }
  toDOM() { return this.host; }
}

function decorations(doc: Text, widget: PropertySlot) {
  const layout = propertyLayout(doc);
  if (!layout) return { widget, layout, ranges: Decoration.none };
  const end = layout.from - (doc.sliceString(layout.from - 1, layout.from) === "\n" ? 1 : 0);
  // CodeMirror inserts a blank editable line at each non-inclusive block edge.
  // The body begins after the line break, so both edges of the header can be
  // covered. Leave a caret at EOF for a header with no trailing newline.
  const ranges = [Decoration.replace({
    block: true, inclusiveStart: true, inclusiveEnd: end < doc.length,
  }).range(0, end)];
  const afterTitle = layout.anchor > layout.from;
  ranges.push(Decoration.widget({ widget, block: true, side: afterTitle ? 1 : -1 }).range(layout.anchor));
  return { widget, layout, ranges: Decoration.set(ranges, true) };
}

// Keep a stable portal host across note edits. Body typing after the first
// heading doesn't require rebuilding or even reparsing the YAML.
export const propertyWidget = StateField.define<ReturnType<typeof decorations>>({
  create: state => decorations(state.doc, new PropertySlot()),
  update(value, tr) {
    if (!tr.docChanged) return value;
    const end = value.layout?.inspectTo;
    if (end !== undefined && !tr.changes.touchesRange(0, end)) return value;
    return decorations(tr.newDoc, value.widget);
  },
  provide: field => EditorView.decorations.from(field, value => value.ranges),
});

// Keep native typing, Home, and deletion out of the hidden prefix. Explicit
// property transactions use logical source offsets, as do undo and redo.
export const propertyExtension = [
  propertyWidget,
  EditorView.updateListener.of(update => {
    const from = update.startState.field(propertyWidget, false)?.layout?.from;
    if (from && update.docChanged && update.changes.touchesRange(0, from - 1)) {
      update.view.dom.dispatchEvent(new Event("studio:properties-changed"));
    }
  }),
  EditorState.transactionFilter.of(tr => {
    const layout = tr.startState.field(propertyWidget, false)?.layout;
    const from = layout?.from;
    if (from && tr.docChanged && (tr.isUserEvent("delete") || tr.isUserEvent("input"))
      && !tr.isUserEvent("input.property") && !tr.annotation(Transaction.remote)
      && tr.changes.touchesRange(0, from - 1)) return [];
    if (!tr.selection || tr.selection.ranges.length !== 1) return tr;
    const boundary = tr.docChanged && (!layout || tr.changes.touchesRange(0, layout.inspectTo))
      ? propertyLayout(tr.newDoc)?.from : from;
    const { anchor, head } = tr.selection.main;
    if (!boundary || Math.min(anchor, head) >= boundary) return tr;
    return [tr, { sequential: true, selection: {
      anchor: Math.max(anchor, boundary), head: Math.max(head, boundary),
    } }];
  }),
];
