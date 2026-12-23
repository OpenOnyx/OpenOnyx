// @vitest-environment jsdom
import { afterEach, expect, it, vi } from 'vitest';
import { attachNoteWheel } from '../src/utils/noteWheel';

afterEach(() => {
  vi.unstubAllGlobals();
  vi.useRealTimers();
  document.body.replaceChildren();
});

function fixture(reduced = false) {
  vi.useFakeTimers();
  vi.stubGlobal('matchMedia', () => Object.assign(new EventTarget(), { matches: reduced }));
  const scroller = document.createElement('div');
  const line = document.createElement('div');
  scroller.append(line);
  document.body.append(scroller);
  Object.defineProperties(scroller, { scrollHeight: { value: 2000 }, clientHeight: { value: 500 } });
  scroller.scrollTop = 500;
  const stop = attachNoteWheel(scroller);
  const wheel = (deltaY: number, extra: WheelEventInit = {}, ticks = -120 * Math.sign(deltaY)) => {
    const event = new WheelEvent('wheel', { deltaY, bubbles: true, cancelable: true, ...extra });
    Object.defineProperty(event, 'wheelDeltaY', { value: ticks });
    line.dispatchEvent(event);
    return event.defaultPrevented;
  };
  return { scroller, line, wheel, stop };
}

it('blends wheel steps into a single frame loop and preserves travel', () => {
  const { scroller, wheel, stop } = fixture();
  expect(wheel(102)).toBe(true);
  vi.advanceTimersByTime(32);
  expect(scroller.scrollTop).toBeGreaterThan(500);
  expect(scroller.scrollTop).toBeLessThan(602);
  wheel(102);
  expect(vi.getTimerCount()).toBe(1);
  vi.advanceTimersByTime(500);
  expect(scroller.scrollTop).toBe(704);
  expect(vi.getTimerCount()).toBe(0);
  stop();
});

it('reverses from the visible position and clamps at the note boundary', () => {
  const { scroller, wheel, stop } = fixture();
  wheel(102);
  vi.advanceTimersByTime(32);
  const top = scroller.scrollTop;
  wheel(-102);
  vi.advanceTimersByTime(500);
  expect(scroller.scrollTop).toBe(top - 102);
  scroller.scrollTop = 1498;
  wheel(102);
  vi.advanceTimersByTime(500);
  expect(scroller.scrollTop).toBe(1500);
  expect(wheel(102)).toBe(false);
  stop();
});

it.each(['keydown', 'pointerdown', 'switch', 'navigation'])('stops on %s', action => {
  const { scroller, wheel, stop } = fixture();
  wheel(102);
  vi.advanceTimersByTime(32);
  if (action === 'switch') stop();
  else if (action === 'navigation') scroller.scrollTop = 20;
  else scroller.dispatchEvent(new Event(action));
  const top = scroller.scrollTop;
  vi.advanceTimersByTime(500);
  expect(scroller.scrollTop).toBe(top);
  stop();
  expect(wheel(102)).toBe(false);
});

it('leaves zoom, nested content and continuous gestures to WebKit', () => {
  const { line, wheel, stop } = fixture();
  expect(wheel(102, { ctrlKey: true })).toBe(false);
  expect(wheel(102, { cancelable: false })).toBe(false);
  line.style.overflowY = 'auto';
  Object.defineProperty(line, 'scrollHeight', { value: 400 });
  expect(wheel(102)).toBe(false);
  line.style.overflowY = 'visible';
  expect(wheel(25.5, {}, -30)).toBe(false);
  expect(wheel(102)).toBe(false);
  vi.advanceTimersByTime(300);
  expect(wheel(102)).toBe(true);
  expect(wheel(102, { deltaX: 1 })).toBe(false);
  stop();
  expect(vi.getTimerCount()).toBe(0);
});

it('respects reduced motion', () => {
  const { wheel, stop } = fixture(true);
  expect(wheel(102)).toBe(false);
  stop();
});

it('switches to passive input until momentum stops without a timer per event', () => {
  const { scroller, wheel, stop } = fixture();
  const listen = vi.spyOn(scroller, 'addEventListener');
  expect(wheel(12.75, {}, -15)).toBe(false);
  expect(listen).toHaveBeenCalledWith('wheel', expect.any(Function), { passive: true });
  for (let i = 0; i < 12; i++) {
    vi.advanceTimersByTime(50);
    expect(wheel(102)).toBe(false);
    expect(vi.getTimerCount()).toBe(1);
  }
  vi.advanceTimersByTime(260);
  expect(wheel(102)).toBe(true);
  stop();
  expect(vi.getTimerCount()).toBe(0);
});

it('moves immediately on the first notch and reversal without waiting a frame', () => {
  const { scroller, wheel, stop } = fixture();
  wheel(102);
  const first = scroller.scrollTop;
  expect(first).toBeGreaterThan(500);
  expect(first).toBeLessThan(602);
  wheel(-102);
  expect(scroller.scrollTop).toBeLessThan(first);
  expect(vi.getTimerCount()).toBe(1);
  stop();
});
