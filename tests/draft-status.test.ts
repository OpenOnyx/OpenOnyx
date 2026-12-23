// @vitest-environment jsdom
import React, { act } from "react";
import { createRoot } from "react-dom/client";
import { expect, it, vi } from "vitest";
import { DraftContext, DraftStatus, useDraftModified } from "../src/context/DraftStatus";
import { NoteSnapshot } from "../src/utils/boundedTextCache";

(globalThis as typeof globalThis & { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

it("updates just the edited tab indicator and ignores stale saves during typing", () => {
  const drafts = new DraftStatus();
  vi.useFakeTimers();
  const rendered = vi.fn();
  const root = createRoot(document.createElement("div"));
  function Indicator({ id }: { id: string }) {
    const modified = useDraftModified(id);
    rendered(id, modified);
    return null;
  }
  const Workspace = vi.fn(() => React.createElement(DraftContext.Provider, { value: drafts },
    React.createElement(Indicator, { id: "one" }), React.createElement(Indicator, { id: "two" })));
  const first = new NoteSnapshot("hello");
  const latest = new NoteSnapshot("hello again");
  try {
    act(() => root.render(React.createElement(Workspace)));
    rendered.mockClear();
    act(() => drafts.edit("one", first));
    act(() => {
      for (let i = 0; i < 100; i++) drafts.edit("one", new NoteSnapshot(String(i)));
      drafts.edit("one", latest);
      drafts.saved("one", first);
    });
    expect(rendered).not.toHaveBeenCalled();
    act(() => vi.advanceTimersToNextFrame());
    expect(rendered.mock.calls).toEqual([["one", true]]);
    expect(drafts.get("one")).toBe(latest);
    act(() => drafts.saved("one", latest));
    act(() => vi.advanceTimersToNextFrame());
    expect(rendered.mock.calls).toEqual([["one", true], ["one", false]]);
    expect(Workspace).toHaveBeenCalledTimes(1);
  } finally {
    act(() => root.unmount());
    vi.useRealTimers();
  }
});

it("releases closed tabs without clearing the other tabs", () => {
  const drafts = new DraftStatus();
  const snapshot = new NoteSnapshot("x");
  drafts.edit("one", snapshot);
  drafts.edit("two", snapshot);
  drafts.retain([{ id: "two" }]);
  expect(drafts.get("one")).toBeUndefined();
  expect(drafts.get("two")).toBe(snapshot);
});
