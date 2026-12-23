import { ViewPlugin, type EditorView, type ViewUpdate } from "@codemirror/view";

// CodeMirror draws the selection in its measurement cycle. Read the old
// inline coordinates before its write, then ease just the last few pixels.
// The actual selection and text always move immediately.
export const caretMotion = ViewPlugin.fromClass(class {
  private readonly layer: HTMLElement | null;
  private readonly reduced = window.matchMedia?.("(prefers-reduced-motion: reduce)");
  private reduceMotion = this.reduced?.matches ?? false;
  private readonly preferenceChanged = (event: MediaQueryListEvent) => {
    this.reduceMotion = event.matches;
    if (event.matches) this.reset();
  };
  private animation?: Animation;
  private pending = false;
  private readonly measure = {
    key: {},
    read: () => {
      const cursor = this.layer?.firstElementChild as HTMLElement | null;
      return this.pending && cursor && typeof cursor.animate === "function"
        ? { cursor, left: parseFloat(cursor.style.left), top: cursor.style.top }
        : null;
    },
    write: (previous: { cursor: HTMLElement; left: number; top: string } | null) => {
      if (!this.pending || !previous) return;
      this.pending = false;
      const { cursor, left, top } = previous;
      if (cursor !== this.layer?.firstElementChild || top !== cursor.style.top) return;
      const delta = left - parseFloat(cursor.style.left);
      if (!Number.isFinite(delta) || Math.abs(delta) < 2 || Math.abs(delta) > 24) return;
      const offset = Math.sign(delta) * Math.min(5, Math.abs(delta) * 0.55);
      this.animation = cursor.animate([
        { transform: `translateX(${offset}px)` },
        { transform: "translateX(0)" },
      ], { duration: 48, easing: "ease-out" });
    },
  };

  constructor(view: EditorView) {
    this.layer = view.scrollDOM.querySelector(".cm-cursorLayer");
    this.reduced?.addEventListener?.("change", this.preferenceChanged);
  }

  update(update: ViewUpdate) {
    if (!update.docChanged && !update.selectionSet && !update.focusChanged) return;
    this.reset();
    const { startState, state, transactions, view } = update;
    if (!this.layer || this.reduceMotion || !update.docChanged || view.composing ||
        transactions.length !== 1 || !view.hasFocus ||
        startState.selection.ranges.length !== 1 || state.selection.ranges.length !== 1 ||
        !startState.selection.main.empty || !state.selection.main.empty) return;
    const tr = transactions[0];
    const step = state.selection.main.head - startState.selection.main.head;
    if (!(step === 1 && tr.isUserEvent("input.type") || step === -1 && tr.isUserEvent("delete.backward"))) return;
    this.pending = true;
    view.requestMeasure(this.measure);
  }

  destroy() {
    this.reduced?.removeEventListener?.("change", this.preferenceChanged);
    this.reset();
  }

  private reset() {
    this.pending = false;
    this.animation?.cancel();
    this.animation = undefined;
  }
});
