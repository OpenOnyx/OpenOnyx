// @vitest-environment jsdom
import type { EditorView } from '@codemirror/view';
import { afterEach, expect, it, vi } from 'vitest';
import { observeEditorGutterAlignment } from '../src/utils/editorGutterAlignment';

afterEach(() => vi.unstubAllGlobals());
type MeasureRequest = NonNullable<Parameters<EditorView['requestMeasure']>[0]>;

function fixture(direction: 'ltr' | 'rtl' = 'ltr') {
  const host = document.createElement('div');
  const dom = document.createElement('div');
  const scroller = document.createElement('div');
  const content = document.createElement('div');
  scroller.style.direction = direction;
  dom.innerHTML = '<div class="cm-gutters"></div>';
  dom.append(scroller); scroller.append(content); host.append(dom); document.body.append(host);
  let gutterWidth = 28;
  let notify!: (entries: Partial<ResizeObserverEntry>[]) => void;
  const disconnect = vi.fn();
  vi.stubGlobal('ResizeObserver', class {
    constructor(callback: typeof notify) { notify = callback; }
    observe() {}
    disconnect = disconnect;
  });
  const reads: string[] = [];
  host.getBoundingClientRect = vi.fn(() => { reads.push('host'); return new DOMRect(0, 0, 800, 600); });
  content.getBoundingClientRect = vi.fn(() => {
    reads.push('content');
    const padding = parseFloat(getComputedStyle(scroller).paddingInlineEnd) || 0;
    return new DOMRect(200 + (direction === 'rtl' ? -1 : 1) * (gutterWidth - padding) / 2, 0, 400, 500);
  });
  let request: MeasureRequest | undefined;
  const view = { dom, scrollDOM: scroller, contentDOM: content,
    requestMeasure: vi.fn((next?: MeasureRequest) => { if (next) request = next; }),
  } as unknown as EditorView;
  const stop = observeEditorGutterAlignment(view, host);
  return { host, dom, scroller, reads, view, notify: (height = 500) => notify([{ target: dom.firstElementChild!, contentRect: new DOMRect(0, 0, gutterWidth, height) }]), disconnect,
    growGutter: () => { gutterWidth = 44; },
    flush: () => { const padding = request!.read(view); request!.write!(padding, view); },
    stop: () => { stop(); host.remove(); },
  };
}

it.each(['ltr', 'rtl'] as const)('centers %s content in the editor measure cycle without synchronous layout or feedback', direction => {
  const f = fixture(direction);
  try {
    for (let i = 0; i < 12; i++) f.notify();
    expect(f.reads).toEqual([]);
    expect(f.scroller.style.paddingInlineEnd).toBe('');
    const requests = vi.mocked(f.view.requestMeasure).mock.calls.map(([request]) => request);
    expect(new Set(requests).size).toBe(1);
    f.flush();
    expect(f.reads).toEqual(['host', 'content']);
    expect(f.scroller.style.paddingInlineEnd).toBe('28px');
    // A second pass must retain the correction and avoid another layout cycle.
    vi.mocked(f.view.requestMeasure).mockClear();
    f.flush();
    expect(f.scroller.style.paddingInlineEnd).toBe('28px');
    expect(f.view.requestMeasure).not.toHaveBeenCalled();
    f.growGutter(); f.notify(); f.flush();
    expect(f.scroller.style.paddingInlineEnd).toBe('44px');
  } finally { f.stop(); }
});

it('ignores queued measurements after a note is detached or its observer disposed', () => {
  const f = fixture();
  f.dom.remove();
  f.flush();
  expect(f.reads).toEqual([]);
  f.host.append(f.dom);
  f.stop();
  const calls = vi.mocked(f.view.requestMeasure).mock.calls.length;
  f.notify(); f.flush();
  expect(f.disconnect).toHaveBeenCalledOnce();
  expect(f.view.requestMeasure).toHaveBeenCalledTimes(calls);
  expect(f.reads).toEqual([]);
});

it('accounts for padding from a theme stylesheet on the first alignment pass', () => {
  const f = fixture();
  const style = document.createElement('style');
  style.textContent = '.preset-gutter { padding-inline-end: 12px; }';
  f.scroller.className = 'preset-gutter';
  document.head.append(style);
  try {
    f.flush();
    expect(f.scroller.style.paddingInlineEnd).toBe('28px');
  } finally { f.stop(); style.remove(); }
});

it('ignores gutter height changes while scrolling through a long note', () => {
  const f = fixture();
  try {
    f.notify();
    vi.mocked(f.view.requestMeasure).mockClear();
    for (let i = 0; i < 100; i++) f.notify(5000 + i);
    expect(f.view.requestMeasure).not.toHaveBeenCalled();
    f.growGutter();
    f.notify();
    expect(f.view.requestMeasure).toHaveBeenCalledTimes(1);
  } finally { f.stop(); }
});
