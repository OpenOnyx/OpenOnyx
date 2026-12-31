// Focus is local to this window. Only numeric changes from the local editor
// enter the timer, never note paths, text, or programmatic mirror updates.
let recorder: ((delta: number) => void) | undefined;

export function recordFocusEdit(delta: number) {
  recorder?.(delta);
}

export function watchFocusEdits(record: (delta: number) => void) {
  recorder = record;
  return () => { if (recorder === record) recorder = undefined; };
}
