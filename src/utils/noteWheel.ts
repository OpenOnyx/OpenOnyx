// WebKitGTK reports a mouse notch as 120 legacy units and converts its
// distance to CSS pixels. Leave continuous and horizontal input to WebKit.
type WebKitWheelEvent = WheelEvent & { wheelDeltaY?: number };

function hasNestedScroller(event: WheelEvent, root: HTMLElement): boolean {
  for (let node = event.target as Element | null; node && node !== root; node = node.parentElement) {
    if (node.scrollHeight > node.clientHeight && /^(auto|scroll)$/.test(getComputedStyle(node).overflowY)) {
      return true;
    }
  }
  return false;
}

export function attachNoteWheel(scroller: HTMLElement): () => void {
  const reduced = window.matchMedia('(prefers-reduced-motion: reduce)');
  let frame: number | null = null;
  let lastTime = 0;
  let remaining = 0;
  let position = 0;
  let gestureEnd: number | null = null;
  let lastGesture = 0;

  const cancel = () => {
    if (frame !== null) window.cancelAnimationFrame(frame);
    frame = null;
    remaining = 0;
  };

  const advance = (time: number, actual = scroller.scrollTop) => {
    frame = null;
    // Use elapsed time so the scroll speed is independent of refresh rate.
    // Keep fractional pixels here since WebKit rounds scrollTop to integers.
    const elapsed = Math.max(1, time - lastTime);
    lastTime = time;
    if (Math.abs(actual - position) > 1) {
      // A caret reveal, scrollbar drag or navigation has taken over.
      cancel();
      return;
    }
    const step = Math.abs(remaining) <= 1 ? remaining : remaining * (1 - Math.exp(-elapsed / 38));
    position += step;
    remaining -= step;
    scroller.scrollTop = Math.round(position);
    if (remaining) frame = window.requestAnimationFrame(advance);
  };

  // A non-passive listener makes WebKit wait for the main thread on every
  // delta, even if the callback returns immediately. After identifying a
  // continuous gesture, stay passive through its momentum phase.
  const trackGesture = () => { lastGesture = performance.now(); };
  const finishGesture = () => {
    const left = 250 - (performance.now() - lastGesture);
    if (left > 0) {
      gestureEnd = window.setTimeout(finishGesture, Math.ceil(left));
      return;
    }
    gestureEnd = null;
    scroller.removeEventListener('wheel', trackGesture);
    if (!reduced.matches) scroller.addEventListener('wheel', wheel, { passive: false });
  };

  const wheel = (event: WebKitWheelEvent) => {
    if (event.defaultPrevented || event.ctrlKey || event.metaKey ||
        event.shiftKey || event.altKey || reduced.matches) {
      cancel();
      return;
    }
    if (event.deltaX || (event.deltaY && (event.deltaMode !== WheelEvent.DOM_DELTA_PIXEL ||
        !event.wheelDeltaY || event.wheelDeltaY % 120 !== 0))) {
      cancel();
      trackGesture();
      scroller.removeEventListener('wheel', wheel);
      scroller.addEventListener('wheel', trackGesture, { passive: true });
      gestureEnd = window.setTimeout(finishGesture, 250);
      return;
    }
    if (!event.cancelable || !event.deltaY || hasNestedScroller(event, scroller)) {
      cancel();
      return;
    }
    const top = scroller.scrollTop;
    const max = scroller.scrollHeight - scroller.clientHeight;
    if (max <= 0 || (event.deltaY < 0 ? top <= 0 : top >= max)) {
      cancel();
      return;
    }
    event.preventDefault();
    if (frame === null || Math.sign(remaining) !== Math.sign(event.deltaY) || Math.abs(position - top) > 1) {
      cancel();
      position = top;
    }
    const target = Math.min(max, Math.max(0, position + remaining + event.deltaY));
    remaining = target - position;
    if (frame === null) {
      // Give the first notch and direction reversals an immediate response.
      // Further notches feed this same animation without extra style writes.
      const now = performance.now();
      lastTime = now - 6;
      advance(now, top);
    }
  };

  const reset = () => {
    cancel();
    if (gestureEnd !== null) window.clearTimeout(gestureEnd);
    gestureEnd = null;
    scroller.removeEventListener('wheel', trackGesture);
    scroller.removeEventListener('wheel', wheel);
  };
  const setup = () => {
    reset();
    if (!reduced.matches) scroller.addEventListener('wheel', wheel, { passive: false });
  };
  setup();
  scroller.addEventListener('pointerdown', cancel, true);
  scroller.addEventListener('keydown', cancel, true);
  reduced.addEventListener('change', setup);
  return () => {
    reset();
    scroller.removeEventListener('pointerdown', cancel, true);
    scroller.removeEventListener('keydown', cancel, true);
    reduced.removeEventListener('change', setup);
  };
}
