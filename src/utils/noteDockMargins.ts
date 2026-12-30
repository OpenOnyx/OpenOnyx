import type { EditorView } from "@codemirror/view";

// CodeMirror scrolls the caret using viewport coordinates, independently
// of native scroll-padding. Read the same CSS clearance only on demand.
export function noteDockMargins(view: Pick<EditorView, "dom" | "scrollDOM" | "scaleY">) {
  if (view.dom.parentElement?.dataset.studioNote !== "edit") return null;
  const style = getComputedStyle(view.scrollDOM);
  if (!style.getPropertyValue("--note-dock-clearance")) return null;
  const clearance = parseFloat(style.scrollPaddingBottom);
  return clearance > 0 ? { bottom: clearance * view.scaleY } : null;
}
