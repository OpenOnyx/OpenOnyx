// @vitest-environment jsdom
import { afterEach, expect, it, vi } from 'vitest';
import { GraphRenderer } from '../src/components/graph/GraphRenderer';

afterEach(() => { vi.restoreAllMocks(); });
async function fixture() {
  const canvas = document.createElement('canvas'); document.body.append(canvas);
  canvas.getBoundingClientRect = () => new DOMRect(0, 0, 800, 600);
  vi.spyOn(canvas, 'getContext').mockReturnValue({} as CanvasRenderingContext2D);
  vi.spyOn(window, 'requestAnimationFrame').mockReturnValue(1);
  vi.spyOn(window, 'cancelAnimationFrame').mockImplementation(() => {});
  const renderer = new GraphRenderer(canvas, { width: 800, height: 600 });
  await renderer.init();
  renderer.setData([{ id: 'one', name: 'One', path: 'one.md', x: 0, y: 0 }], []);
  const drag = vi.fn(); const click = vi.fn(); const edge = vi.fn();
  renderer.setCallbacks({ onNodeDrag: drag, onNodeClick: click, onEdgeClick: edge });
  return { canvas, renderer, drag, click, edge, close: () => { renderer.destroy(); canvas.remove(); } };
}
function pointer(canvas: HTMLCanvasElement, type: string, x = 400, y = 300, button = 0) {
  canvas.dispatchEvent(new MouseEvent(type, { clientX: x, clientY: y, button, bubbles: true }));
}

it('releases the physics pin on pointer cancellation and ignores a later stray pointerup', async () => {
  const f = await fixture();
  try {
    pointer(f.canvas, 'pointerdown');
    expect(f.drag).toHaveBeenLastCalledWith('one', 0, 0, true);
    pointer(f.canvas, 'pointercancel');
    expect(f.drag).toHaveBeenLastCalledWith('one', 0, 0, false);
    pointer(f.canvas, 'pointerup');
    expect(f.click).not.toHaveBeenCalled();
  } finally { f.close(); }
});

it('does not turn a long pan into a selection-clearing click', async () => {
  const f = await fixture();
  try {
    pointer(f.canvas, 'pointerdown'); pointer(f.canvas, 'pointerup');
    expect(f.click).toHaveBeenCalledWith('one');
    pointer(f.canvas, 'pointerdown', 0, 0);
    pointer(f.canvas, 'pointermove', 100, 100);
    pointer(f.canvas, 'pointerup', 100, 100);
    expect(f.edge).not.toHaveBeenCalled();
  } finally { f.close(); }
});

it('ignores secondary-button dragging and removes leave/cancel listeners on destruction', async () => {
  const f = await fixture();
  const remove = vi.spyOn(f.canvas, 'removeEventListener');
  try {
    pointer(f.canvas, 'pointerdown', 400, 300, 2);
    expect(f.drag).not.toHaveBeenCalled();
    f.renderer.destroy();
    expect(remove.mock.calls.some(([name]) => name === 'pointerleave')).toBe(true);
    expect(remove.mock.calls.some(([name]) => name === 'pointercancel')).toBe(true);
  } finally { f.canvas.remove(); }
});

it('sleeps when settled and coalesces redraws after waking', async () => {
  const f = await fixture();
  try {
    const frame = vi.mocked(window.requestAnimationFrame);
    const draw = vi.spyOn(f.renderer as any, 'actualRender').mockImplementation(() => {});
    vi.spyOn(performance, 'now').mockReturnValue(performance.now() + 1000);
    frame.mock.calls.at(-1)![0](performance.now());
    expect(frame).toHaveBeenCalledTimes(1);
    expect(draw).toHaveBeenCalledTimes(1);
    f.renderer.render();
    f.renderer.render();
    expect(frame).toHaveBeenCalledTimes(2);
    frame.mock.calls.at(-1)![0](performance.now());
    expect(frame).toHaveBeenCalledTimes(2);
  } finally { f.close(); }
});
