// @vitest-environment jsdom
import { EditorState } from "@codemirror/state";
import { drawSelection, EditorView, type MeasureRequest } from "@codemirror/view";
import { afterEach, expect, it, vi } from "vitest";
import { caretMotion } from "../src/editor/caretMotion";

afterEach(() => {
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

function fixture() {
  const media = Object.assign(new EventTarget(), { matches: false });
  vi.stubGlobal("matchMedia", () => media);
  const view = new EditorView({
    parent: document.body,
    state: EditorState.create({ doc: "note", extensions: [drawSelection(), caretMotion] }),
  });
  vi.spyOn(view, "hasFocus", "get").mockReturnValue(true);
  const cursor = document.createElement("div");
  cursor.style.left = "10px";
  cursor.style.top = "20px";
  const cancel = vi.fn();
  const animate = vi.fn(() => ({ cancel } as unknown as Animation));
  cursor.animate = animate;
  view.scrollDOM.querySelector(".cm-cursorLayer")!.replaceChildren(cursor);
  const requests: MeasureRequest<unknown>[] = [];
  vi.spyOn(view, "requestMeasure").mockImplementation(request => {
    if (request?.key) requests.push(request);
  });
  function type() {
    view.dispatch({ ...view.state.replaceSelection("x"), userEvent: "input.type" });
  }
  function draw(left: string, top = "20px") {
    const request = requests.shift()!;
    const old = request.read(view);
    cursor.style.left = left;
    cursor.style.top = top;
    request.write!(old, view);
  }
  return { view, media, animate, cancel, requests, type, draw };
}

it("moves the text and selection immediately and eases only a short same-line caret step", () => {
  const f = fixture();
  try {
    f.type();
    expect(f.view.state.doc.toString()).toBe("xnote");
    expect(f.view.state.selection.main.head).toBe(1);
    expect(f.animate).not.toHaveBeenCalled();
    f.draw("22px");
    expect(f.animate.mock.calls[0]).toEqual([
      [{ transform: "translateX(-5px)" }, { transform: "translateX(0)" }],
      expect.objectContaining({ duration: 48 }),
    ]);
    f.view.dispatch({ changes: { from: 0, to: 1 }, selection: { anchor: 0 }, userEvent: "delete.backward" });
    expect(f.cancel).toHaveBeenCalledOnce();
    f.draw("10px");
    expect(f.animate).toHaveBeenCalledTimes(2);
    f.type();
    f.draw("2px", "42px");
    expect(f.animate).toHaveBeenCalledTimes(2);
    f.view.dispatch({ selection: { anchor: 0 } });
    expect(f.requests).toHaveLength(0);
  } finally { f.view.destroy(); }
});

it("cancels motion when reduced motion is enabled and skips subsequent edits", () => {
  const f = fixture();
  try {
    f.type();
    f.draw("19px");
    f.media.dispatchEvent(Object.assign(new Event("change"), { matches: true }));
    expect(f.cancel).toHaveBeenCalledOnce();
    f.type();
    expect(f.requests).toHaveLength(0);
  } finally { f.view.destroy(); }
});
