import type { EditorView } from '@codemirror/view';

interface Alignment { previous: number; padding: number }

/** Keep the writing column centered without layout reads after style writes. */
export function observeEditorGutterAlignment(view: EditorView, host: HTMLElement): () => void {
  const scroller = view.scrollDOM;
  const gutters = view.dom.querySelector<HTMLElement>('.cm-gutters');
  let disposed = false;
  const request = {
    key: {},
    read(): Alignment | null {
      if (disposed || view.dom.parentElement !== host) return null;

      const style = getComputedStyle(scroller);
      const previous = parseFloat(style.paddingInlineEnd) || 0;
      // Live Preview intentionally shifts its column within the pane. Balance
      // only the real gutter, never feed that shift back into the padding.
      if (host.dataset.studioNote === "edit") {
        const inset = parseFloat(style.paddingInlineStart) || 0;
        return { previous, padding: inset + (gutters?.offsetWidth ?? 0) };
      }
      const hostRect = host.getBoundingClientRect();
      const contentRect = view.contentDOM.getBoundingClientRect();
      if (!hostRect.width || !contentRect.width) {
        return { previous, padding: gutters?.getBoundingClientRect().width || 0 };
      }
      const offset = (contentRect.left + contentRect.width / 2) - (hostRect.left + hostRect.width / 2);
      const direction = style.direction === 'rtl' ? -1 : 1;
      return { previous, padding: Math.max(0, previous + direction * offset * 2) };
    },
    write(alignment: Alignment | null) {
      if (disposed || alignment === null || view.dom.parentElement !== host) return;
      if (Math.abs(alignment.previous - alignment.padding) <= 0.5) return;
      scroller.style.paddingInlineEnd = `${alignment.padding}px`;
      // Match the location line to the same gutter, including line numbers.
      scroller.style.setProperty("--studio-gutter", `${alignment.padding}px`);
      // Padding can change wrapping; let CodeMirror update its position map.
      view.requestMeasure();
    },
  };
  const schedule = () => { if (!disposed) view.requestMeasure(request); };
  // CodeMirror changes gutter height as it measures newly visible lines.
  // Only changes in width can affect horizontal alignment.
  const widths = new WeakMap<Element, number>();
  const observer = typeof ResizeObserver === 'undefined' ? null : new ResizeObserver(entries => {
    let changed = false;
    for (const entry of entries) {
      const width = entry.borderBoxSize?.[0]?.inlineSize ?? entry.contentRect.width;
      if (widths.get(entry.target) === width) continue;
      widths.set(entry.target, width);
      changed = true;
    }
    if (changed) schedule();
  });
  observer?.observe(host);
  if (gutters) observer?.observe(gutters);
  schedule();
  return () => { disposed = true; observer?.disconnect(); };
}
