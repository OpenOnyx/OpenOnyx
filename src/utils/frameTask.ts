/** Coalesce visual work onto the display's next animation frame. */
export function createFrameTask<T>(apply: (value: T) => void) {
  let frame: number | null = null;
  let pending: { value: T } | null = null;
  const run = () => {
    frame = null;
    const next = pending;
    pending = null;
    if (next) apply(next.value);
  };
  const cancelFrame = () => {
    if (frame !== null) window.cancelAnimationFrame(frame);
    frame = null;
  };
  return {
    schedule(value: T) {
      pending = { value };
      if (frame === null) frame = window.requestAnimationFrame(run);
    },
    flush() { cancelFrame(); run(); },
    cancel() { cancelFrame(); pending = null; },
  };
}
