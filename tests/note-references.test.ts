// @vitest-environment jsdom
import React, { act } from "react";
import { createRoot } from "react-dom/client";
import { createPortal } from "react-dom";
import { EditorView } from "@codemirror/view";
import { expect, it, vi } from "vitest";
import { NoteReferences, linkedContext, noteReferencesField } from "../src/components/editor/NoteReferences";

const api = vi.hoisted(() => ({ getBacklinks: vi.fn(), readFile: vi.fn() }));
vi.mock("../src/utils/api", () => ({ getAPI: () => api }));
Range.prototype.getClientRects = () => [] as unknown as DOMRectList;
Range.prototype.getBoundingClientRect = () => new DOMRect();
(globalThis as any).IS_REACT_ACT_ENVIRONMENT = true;

it("quotes the mention in its own line, including heading aliases and folders", () => {
  const text = "Unrelated [[Old]]\nSee [[Bay/Sea#North|chart]] tomorrow.\nElsewhere";
  expect(linkedContext(text, "Bay/Sea.md")).toEqual({ before: "See ", link: "chart", after: " tomorrow." });
  expect(linkedContext(text, "Map.md")).toBeNull();
});

it("shows a paged footer without touching the source or reading anything until expanded", async () => {
  const app = document.createElement("div");
  document.body.append(app);
  const root = createRoot(document.createElement("div"));
  const doc = "# Sea\n\nAn entry.";
  const view = new EditorView({ doc, parent: app, extensions: [noteReferencesField] });
  const slot = view.state.field(noteReferencesField).slot;
  const open = vi.fn();
  const reactivateSource = vi.fn();
  const paths = Array.from({ length: 6 }, (_, i) => "Bay/Day " + (i + 1) + ".md");
  api.getBacklinks.mockResolvedValue(paths);
  api.readFile.mockResolvedValue("See [[Sea|chart]] tomorrow.");
  try {
    await act(async () => root.render(React.createElement("div", { onClick: reactivateSource },
      createPortal(React.createElement(NoteReferences, {
        path: "Sea.md", onOpen: open, view,
      }), slot.host))));
    const toggle = slot.host.querySelector<HTMLButtonElement>(".note-references-toggle")!;
    expect(toggle.getAttribute("aria-expanded")).toBe("false");
    expect(api.getBacklinks).not.toHaveBeenCalled();
    expect(api.readFile).not.toHaveBeenCalled();
    await act(async () => toggle.click());
    expect(api.getBacklinks).toHaveBeenCalledWith("Sea.md");
    expect(api.readFile).toHaveBeenCalledTimes(5);
    expect(slot.host.querySelector("mark")?.textContent).toBe("chart");
    expect(view.state.doc.toString()).toBe(doc);
    const next = slot.host.querySelector<HTMLButtonElement>(".note-references-pages button:last-child")!;
    await act(async () => next.click());
    expect(api.readFile).toHaveBeenCalledTimes(6);
    reactivateSource.mockClear();
    slot.host.querySelector<HTMLButtonElement>(".note-reference-row")!.click();
    expect(open).toHaveBeenCalledWith(paths[5]);
    expect(reactivateSource).not.toHaveBeenCalled();
    await act(async () => view.dispatch({ changes: { from: doc.length, insert: " More" } }));
    expect(view.state.doc.toString()).toBe(doc + " More");
    expect(view.state.field(noteReferencesField).slot).toBe(slot);
    expect(view.contentDOM.contains(slot.host)).toBe(true);
  } finally {
    await act(async () => root.unmount());
    view.destroy();
    app.remove();
  }
});
