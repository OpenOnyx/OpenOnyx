import { EditorView } from "@codemirror/view";
import { extractMarkdownHeadings } from "../../utils/markdownHeadings";

const lines = new WeakMap<object, number[]>();

// Interpolate between the same headings in both surfaces. Tables, images
// and wrapped lines can make the two documents very different heights.
function anchors(surface: HTMLElement, docLines?: number[]) {
  const top = surface.getBoundingClientRect().top;
  const editor = surface.matches(".cm-scroller") && EditorView.findFromDOM(surface);
  if (editor && docLines) {
    const offset = editor.documentTop - top + surface.scrollTop;
    return docLines.map(line => offset + editor.lineBlockAt(editor.state.doc.line(line).from).top);
  }
  return Array.from(surface.querySelectorAll<HTMLElement>(".markdown-preview :is(h1,h2,h3,h4,h5,h6)"),
    h => h.getBoundingClientRect().top - top + surface.scrollTop);
}

export function matchScroll(from: number[], to: number[], position: number) {
  let start = 0;
  let dest = 0;
  for (let i = 0; i < from.length; i++) {
    if (from[i] <= start || to[i] < dest) continue;
    if (from[i] >= position) return dest + (position - start) / (from[i] - start) * (to[i] - dest);
    start = from[i];
    dest = to[i];
  }
  return dest;
}

export function linkScroll(root: HTMLElement) {
  let frame = 0;
  let expected: { el: HTMLElement; top: number } | undefined;
  const scroll = (event: Event) => {
    const source = event.target;
    if (!(source instanceof HTMLElement) || !source.matches(".cm-scroller, .editor-preview-scroller")) return;
    if (expected?.el === source && Math.abs(expected.top - source.scrollTop) < 1) return;
    expected = undefined;
    cancelAnimationFrame(frame);
    frame = requestAnimationFrame(() => {
      const other = Array.from(root.querySelectorAll<HTMLElement>(".cm-scroller,.editor-preview-scroller"))
        .find(el => el !== source && el.clientHeight && !el.closest("[hidden]"));
      if (!other || !source.clientHeight) return;
      const max = (el: HTMLElement) => el.scrollHeight - el.clientHeight;
      if (!max(source) || !max(other)) return;
      const view = EditorView.findFromDOM(source) ?? EditorView.findFromDOM(other);
      let headings: number[] | undefined;
      if (view) {
        const doc = view.state.doc;
        headings = lines.get(doc);
        if (!headings) {
          headings = extractMarkdownHeadings(doc.toString()).map(h => h.line);
          lines.set(doc, headings);
        }
      }
      const a = anchors(source, headings), b = anchors(other, headings);
      let next = source.scrollTop / max(source) * max(other);
      if (a.length && a.length === b.length) {
        const inside = a.map((y,i) => y < max(source) && b[i] < max(other));
        const keep = (_: number, i: number) => inside[i];
        next = matchScroll([...a.filter(keep),max(source)], [...b.filter(keep),max(other)], source.scrollTop);
      }
      other.scrollTop = next;
      expected = { el: other, top: other.scrollTop };
    });
  };
  root.addEventListener("scroll", scroll, true);
  return () => {
    root.removeEventListener("scroll", scroll, true);
    cancelAnimationFrame(frame);
  };
}
