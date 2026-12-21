import { Compartment } from "@codemirror/state";
import type { EditorView } from "@codemirror/view";

export const vimCompartment = new Compartment();
const revisions = new WeakMap<EditorView, number>();
let runtime: Promise<typeof import("./vimRuntime")> | undefined;

export async function toggleVimMode(view: EditorView, enabled: boolean): Promise<void> {
  const revision = (revisions.get(view) || 0) + 1;
  revisions.set(view, revision);
  if (!enabled) {
    view.dispatch({ effects: vimCompartment.reconfigure([]) });
    window.dispatchEvent(new CustomEvent("oo:vim-mode-change", { detail: { mode: "INSERT" } }));
    return;
  }
  runtime ||= import("./vimRuntime").catch(error => { runtime = undefined; throw error; });
  const loaded = await runtime;
  // A newer preference wins, and a detached/cached view is configured again
  // when activated. Do not enable a mode after its editor has been disposed.
  if (revisions.get(view) !== revision || !view.dom.isConnected) return;
  loaded.toggleVimMode(view, true);
}
