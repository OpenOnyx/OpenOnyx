import type { EditorView } from '@codemirror/view';

export interface EditorScrollPosition {
  scroll: number;
  line: number;
  nearEnd: boolean;
}

/** Keep outline and position tracking in CodeMirror's existing layout cycle. */
export function createEditorScrollTracker(
  view: EditorView,
  publish: (position: EditorScrollPosition) => void,
  readOtherNearEnd: () => boolean = () => false,
  trackNearEnd: () => boolean = () => true,
) {
  let disposed = false;
  const measure = {
    key: {},
    read: (current: EditorView): EditorScrollPosition | null => {
      if (disposed) return null;
      const { scrollDOM } = current;
      const scroll = scrollDOM.scrollTop;
      return {
        scroll,
        line: current.state.doc.lineAt(current.lineBlockAtHeight(scroll + 100).from).number,
        nearEnd: trackNearEnd() && (scrollDOM.scrollHeight - scroll - scrollDOM.clientHeight <= 220
          || readOtherNearEnd()),
      };
    },
    write: (position: EditorScrollPosition | null) => { if (!disposed && position) publish(position); },
  };
  return {
    // Called by EditorView.domEventHandlers, before CodeMirror measures the
    // scroll itself. A separate bubbling listener would queue a second pass.
    schedule: () => { if (!disposed) view.requestMeasure(measure); },
    dispose: () => { disposed = true; },
  };
}

// A delayed restore belongs to the document and selection that scheduled it.
// Native input, Backspace or a pointer selection can arrive before the frame.
export function restoreEditorScroll(view: EditorView, scroll?: number) {
  if (!scroll || scroll < 0) return;
  const { doc, selection } = view.state;
  return window.requestAnimationFrame(() => {
    if (view.dom.isConnected && view.state.doc === doc && view.state.selection.eq(selection)) {
      view.scrollDOM.scrollTop = scroll;
    }
  });
}
