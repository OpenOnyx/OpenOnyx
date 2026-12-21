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
) {
  let disposed = false;
  const measure = {
    key: {},
    read: (current: EditorView): EditorScrollPosition | null => disposed ? null : ({
      scroll: current.scrollDOM.scrollTop,
      line: current.state.doc.lineAt(current.lineBlockAtHeight(current.scrollDOM.scrollTop + 100).from).number,
      nearEnd: current.scrollDOM.scrollHeight - current.scrollDOM.scrollTop - current.scrollDOM.clientHeight <= 220
        || readOtherNearEnd(),
    }),
    write: (position: EditorScrollPosition | null) => { if (!disposed && position) publish(position); },
  };
  return {
    // Called by EditorView.domEventHandlers, before CodeMirror measures the
    // scroll itself. A separate bubbling listener would queue a second pass.
    schedule: () => { if (!disposed) view.requestMeasure(measure); },
    dispose: () => { disposed = true; },
  };
}
