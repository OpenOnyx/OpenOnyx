/**
 * Heading Fold Extension for CodeMirror 6
 *
 * Allows folding/collapsing content under markdown headings.
 * Click the fold gutter to toggle, or use keyboard shortcuts.
 */

import {
  EditorView,
  Decoration,
  DecorationSet,
  gutter,
  GutterMarker,
  WidgetType,
} from "@codemirror/view";
import {
  StateField,
  StateEffect,
  RangeSetBuilder,
  EditorState,
} from "@codemirror/state";

// Effect to toggle fold at a position
const toggleFold = StateEffect.define<{ from: number; to: number }>();

// Track folded ranges
const foldedRanges = StateField.define<Set<string>>({
  create() {
    return new Set();
  },
  update(folded, tr) {
    let newFolded = folded;
    if (tr.docChanged && folded.size > 0) {
      newFolded = new Set();
      for (const key of folded) {
        const [from, to] = key.split("-").map(Number);
        const nextFrom = tr.changes.mapPos(from, 1);
        const nextTo = tr.changes.mapPos(to, -1);
        if (nextFrom < nextTo && nextTo <= tr.newDoc.length) newFolded.add(`${nextFrom}-${nextTo}`);
      }
    }
    for (const effect of tr.effects) {
      if (effect.is(toggleFold)) {
        const key = `${effect.value.from}-${effect.value.to}`;
        newFolded = new Set(newFolded);
        if (newFolded.has(key)) {
          newFolded.delete(key);
        } else {
          newFolded.add(key);
        }
      }
    }
    return newFolded;
  },
});

interface HeadingRange {
  level: number; from: number; to: number; foldFrom: number; lineFrom: number; lineTo: number;
}
const headingRangesByDocument = new WeakMap<EditorState['doc'], HeadingRange[]>();

// CodeMirror Text is immutable. Scan once per document version, never once per
// selection/gutter refresh, and close nested headings in one linear pass.
function findHeadingRanges(
  state: EditorState,
): HeadingRange[] {
  const doc = state.doc;
  const cached = headingRangesByDocument.get(doc);
  if (cached) return cached;
  const headings: HeadingRange[] = [];
  const open: HeadingRange[] = [];

  for (let i = 1; i <= doc.lines; i++) {
    const line = doc.line(i);
    const text = line.text;
    const match = text.match(/^(#{1,6})\s/);

    if (match) {
      const level = match[1].length;
      const previousEnd = i > 1 ? doc.line(i - 1).to : 0;
      while (open.length && open[open.length - 1].level >= level) open.pop()!.to = previousEnd;
      const heading = { level, from: line.from, to: doc.length,
        foldFrom: Math.min(line.to + 1, doc.length), lineFrom: line.to, lineTo: line.to };
      headings.push(heading);
      open.push(heading);
    }
  }

  const result = headings.filter(heading => heading.to > heading.lineTo && heading.to >= heading.foldFrom);
  headingRangesByDocument.set(doc, result);
  return result;
}

// Gutter marker for fold indicator
class FoldMarker extends GutterMarker {
  constructor(readonly folded: boolean) {
    super();
  }

  eq(other: FoldMarker): boolean { return this.folded === other.folded; }

  toDOM() {
    const span = document.createElement("span");
    span.className = `fold-marker ${this.folded ? "folded" : "open"}`;
    span.title = this.folded ? "Unfold" : "Fold";
    span.setAttribute("aria-label", this.folded ? "Unfold heading" : "Fold heading");
    span.innerHTML = [
      '<svg class="fold-marker-icon" viewBox="0 0 24 24" aria-hidden="true">',
      '<path d="m9 18 6-6-6-6" fill="none" stroke="currentColor" stroke-width="2.25" stroke-linecap="round" stroke-linejoin="round"></path>',
      "</svg>",
    ].join("");
    return span;
  }
}

const openMarker = new FoldMarker(false);
const closedMarker = new FoldMarker(true);

// CodeMirror asks for visible lines only. Resolve the full section boundary
// on a fold command instead of rebuilding every heading range per keystroke.
const foldGutter = gutter({
  class: "cm-foldGutter",
  lineMarkerChange: update => update.docChanged ||
    update.startState.field(foldedRanges) !== update.state.field(foldedRanges),
  lineMarker(view, block) {
    const { doc } = view.state;
    const line = doc.lineAt(block.from);
    if (line.to === doc.length || !line.text.startsWith("#")) return null;
    const match = /^(#{1,6})\s/.exec(line.text);
    if (!match) return null;
    const next = doc.line(line.number + 1);
    const following = /^(#{1,6})\s/.exec(next.text);
    if (following && following[1].length <= match[1].length) return null;
    const prefix = `${next.from}-`;
    for (const key of view.state.field(foldedRanges)) {
      if (key.startsWith(prefix)) return closedMarker;
    }
    return openMarker;
  },
  domEventHandlers: {
    mousedown: (view, line, event) => {
      const target = event.target as HTMLElement | null;
      if (!target?.closest(".fold-marker")) return false;
      event.preventDefault();
      event.stopPropagation();
      const headings = findHeadingRanges(view.state);
      const heading = headings.find((h) => {
        const headingLine = view.state.doc.lineAt(h.from);
        return headingLine.from === line.from;
      });

      if (heading) {
        view.dispatch({
          effects: toggleFold.of({ from: heading.foldFrom, to: heading.to }),
        });
        view.focus();
        return true;
      }
      return false;
    },
  },
});

// Decoration for folded content
class FoldWidget extends WidgetType {
  constructor(private readonly from: number, private readonly to: number) { super(); }
  eq(other: FoldWidget): boolean { return this.from === other.from && this.to === other.to; }
  toDOM(view: EditorView) {
    const span = document.createElement("span");
    span.className = "fold-placeholder";
    span.textContent = "...";
    span.title = "Click to expand";
    span.setAttribute("role", "button");
    span.setAttribute("aria-label", "Expand folded section");
    span.tabIndex = 0;
    const expand = (event: Event) => {
      event.preventDefault(); event.stopPropagation();
      view.dispatch({ effects: toggleFold.of({ from: this.from, to: this.to }) });
      view.focus();
    };
    span.addEventListener("click", expand);
    span.addEventListener("keydown", event => { if (event.key === "Enter" || event.key === " ") expand(event); });
    return span;
  }
}

function buildFoldDecorations(state: EditorState): DecorationSet {
  const builder = new RangeSetBuilder<Decoration>();
  const folded = state.field(foldedRanges);

  const sortedFolds = Array.from(folded)
    .map((key) => {
      const [from, to] = key.split("-").map(Number);
      return { from, to };
    })
    .sort((a, b) => a.from - b.from);

  for (const { from, to } of sortedFolds) {
    if (from < to && from < state.doc.length) {
      builder.add(from, to, Decoration.replace({ widget: new FoldWidget(from, to) }));
    }
  }

  return builder.finish();
}

const foldDecorations = StateField.define<DecorationSet>({
  create(state) {
    return buildFoldDecorations(state);
  },
  update(decorations, tr) {
    if (
      tr.docChanged ||
      tr.state.field(foldedRanges) !== tr.startState.field(foldedRanges)
    ) {
      return buildFoldDecorations(tr.state);
    }
    return decorations.map(tr.changes);
  },
  provide: (field) => EditorView.decorations.from(field),
});

// Theme for fold gutter and markers
export const foldTheme = EditorView.theme({
  ".cm-foldGutter": {
    width: "18px",
    cursor: "pointer",
    backgroundColor: "transparent",
    border: "none",
  },
  ".fold-marker": {
    color: "var(--text-muted)",
    display: "inline-flex",
    alignItems: "center",
    justifyContent: "center",
    width: "16px",
    height: "1.4em",
    borderRadius: "var(--radius-sm)",
    lineHeight: "1",
    opacity: "0",
    userSelect: "none",
    transition: "opacity 120ms ease, color 120ms ease, background-color 120ms ease",
  },
  ".fold-marker-icon": {
    width: "14px",
    height: "14px",
    flex: "0 0 auto",
    transform: "rotate(0deg)",
    transition: "transform 120ms ease",
  },
  ".fold-marker.open .fold-marker-icon": {
    transform: "rotate(90deg)",
  },
  ".fold-marker:hover": {
    color: "var(--text-primary)",
    backgroundColor: "var(--bg-hover)",
  },
  ".fold-marker.folded": {
    color: "var(--accent-primary)",
    opacity: "1",
  },
  ".cm-editor:hover .fold-marker, .cm-editor.cm-focused .fold-marker": {
    opacity: "1",
  },
  ".fold-placeholder": {
    background: "var(--bg-tertiary)",
    color: "var(--text-muted)",
    padding: "0 4px",
    borderRadius: "3px",
    fontSize: "12px",
    cursor: "pointer",
  },
  ".fold-placeholder:hover": {
    background: "var(--bg-hover)",
  },
});

// Keyboard shortcut to fold/unfold at cursor
export function foldAtCursor(view: EditorView): boolean {
  const pos = view.state.selection.main.head;
  const line = view.state.doc.lineAt(pos);
  const headings = findHeadingRanges(view.state);

  // Find heading that contains cursor
  const heading = headings.find((h) => {
    const headingLine = view.state.doc.lineAt(h.from);
    return line.from >= headingLine.from && line.from <= h.to;
  });

  if (heading) {
    view.dispatch({
      effects: toggleFold.of({ from: heading.foldFrom, to: heading.to }),
    });
    return true;
  }

  return false;
}

// Export the complete extension
export function headingFold() {
  return [foldedRanges, foldGutter, foldDecorations, foldTheme];
}
