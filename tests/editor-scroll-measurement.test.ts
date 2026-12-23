// @vitest-environment jsdom
import type { EditorView, MeasureRequest } from '@codemirror/view';
import { expect, it, vi } from 'vitest';
import { createEditorScrollTracker, type EditorScrollPosition } from '../src/utils/editorScroll';

function fixture(trackNearEnd = () => true) {
  const scroller = document.createElement('div');
  let pending: MeasureRequest<EditorScrollPosition | null> | undefined;
  const lineBlockAtHeight = vi.fn(() => ({ from: 20 }));
  const lineAt = vi.fn(() => ({ number: 4 }));
  const view = {
    scrollDOM: scroller, lineBlockAtHeight, state: { doc: { lineAt } },
    requestMeasure: vi.fn((request: MeasureRequest<EditorScrollPosition | null>) => { pending = request; }),
  } as unknown as EditorView;
  const publish = vi.fn();
  const otherNearEnd = vi.fn(() => false);
  const tracker = createEditorScrollTracker(view, publish, otherNearEnd, trackNearEnd);
  Object.defineProperties(scroller, { scrollHeight: { value: 2000 }, clientHeight: { value: 500 } });
  return { scroller, view, lineBlockAtHeight, publish, otherNearEnd, stop: tracker.dispose, onScroll: tracker.schedule,
    flush: () => { const value = pending!.read(view); pending!.write!(value, view); },
  };
}

it('reads scroll geometry only during the editor measurement cycle and reuses one request for a burst', () => {
  const f = fixture();
  try {
    f.scroller.scrollTop = 300;
    for (let i = 0; i < 12; i++) f.onScroll();
    expect(f.lineBlockAtHeight).not.toHaveBeenCalled();
    expect(f.publish).not.toHaveBeenCalled();
    const requests = vi.mocked(f.view.requestMeasure).mock.calls.map(([request]) => request);
    expect(new Set(requests).size).toBe(1);
    f.flush();
    expect(f.lineBlockAtHeight).toHaveBeenCalledExactlyOnceWith(400);
    expect(f.publish).toHaveBeenCalledExactlyOnceWith({ scroll: 300, line: 4, nearEnd: false });
    f.scroller.scrollTop = 1400;
    f.onScroll();
    f.flush();
    expect(f.publish).toHaveBeenLastCalledWith({ scroll: 1400, line: 4, nearEnd: true });
  } finally { f.stop(); }
});

it('preserves split-view end proximity and ignores measurements queued before a note is detached', () => {
  const f = fixture();
  f.otherNearEnd.mockReturnValue(true);
  f.onScroll();
  f.flush();
  expect(f.publish).toHaveBeenLastCalledWith({ scroll: 0, line: 4, nearEnd: true });
  f.publish.mockClear(); f.lineBlockAtHeight.mockClear();
  f.stop();
  f.flush();
  f.onScroll();
  expect(f.publish).not.toHaveBeenCalled();
  expect(f.lineBlockAtHeight).not.toHaveBeenCalled();
  expect(f.view.requestMeasure).toHaveBeenCalledTimes(1);
});

it('skips split pane geometry when no suggestions need end tracking', () => {
  const f = fixture(() => false);
  f.onScroll();
  f.flush();
  expect(f.otherNearEnd).not.toHaveBeenCalled();
  expect(f.publish).toHaveBeenCalledWith({ scroll: 0, line: 4, nearEnd: false });
  f.stop();
});
