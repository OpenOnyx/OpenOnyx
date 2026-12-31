// @vitest-environment jsdom
import React, { act } from "react";
import { createRoot } from "react-dom/client";
import { expect, it, vi } from "vitest";
import { GraphExcerpt, GraphNavigator, OpenGraphNote } from "../src/components/graph/GraphNavigator";

const readFile = vi.hoisted(() => vi.fn());
vi.mock("../src/utils/api", () => ({ getAPI: () => ({ readFile }) }));
(globalThis as any).IS_REACT_ACT_ENVIRONMENT = true;

it("finds a visible node by folder or title without loading notes until selection", () => {
  const host = document.createElement("div");
  document.body.append(host);
  const root = createRoot(host);
  const onPick = vi.fn();
  const nodes = ["Studio", "Fieldwork"].map(id => ({ id, name: "Logbook", path: id + "/Logbook.md" }));
  try {
    act(() => root.render(React.createElement(GraphNavigator, { nodes, onPick })));
    const input = host.querySelector("input")!;
    const type = (text: string) => act(() => {
      Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")!.set!.call(input, text);
      input.dispatchEvent(new Event("input", { bubbles: true }));
    });
    const key = (value: string) => act(() => { input.dispatchEvent(new KeyboardEvent("keydown", { key: value, bubbles: true })); });
    type("studio");
    expect(host.querySelectorAll('[role="option"]')).toHaveLength(1);
    key("Escape");
    expect(input.value).toBe("");
    type("book");
    key("ArrowDown");
    expect(host.querySelector('[aria-selected="true"]')?.textContent).toContain("Fieldwork");
    key("Enter");
    expect(onPick).toHaveBeenCalledWith("Fieldwork");
    expect(readFile).not.toHaveBeenCalled();
    expect(input.getAttribute("aria-expanded")).toBe("false");
  } finally { act(() => root.unmount()); host.remove(); }
});

it("discards stale graph excerpts and safely displays note markup", async () => {
  const host = document.createElement("div");
  const root = createRoot(host);
  let finish!: (text: string) => void;
  readFile.mockImplementationOnce(() => new Promise(resolve => { finish = resolve; }))
    .mockResolvedValueOnce("# Two\nA new <b>note</b>");
  const show = async (path: string) => act(async () => root.render(React.createElement(GraphExcerpt, { path })));
  try {
    await show("one.md");
    await show("two.md");
    await act(async () => finish("Stale"));
    expect(host.textContent).toBe("A new <b>note</b>");
    expect(host.querySelector("b")).toBeNull();
    await show("image.png");
    expect(readFile).toHaveBeenCalledTimes(2);
    expect(host.textContent).toBe("");
  } finally { act(() => root.unmount()); }
});

it("opens an existing note without the containing pane reselecting the graph", () => {
  const host = document.createElement("div");
  const root = createRoot(host);
  const onOpen = vi.fn();
  const focusGraph = vi.fn();
  try {
    act(() => root.render(React.createElement("div", { onClick: focusGraph },
      React.createElement(OpenGraphNote, { onOpen }))));
    act(() => host.querySelector("button")!.click());
    expect(onOpen).toHaveBeenCalledTimes(1);
    expect(focusGraph).not.toHaveBeenCalled();
  } finally { act(() => root.unmount()); }
});
