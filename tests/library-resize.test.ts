// @vitest-environment jsdom
import React, { act } from "react";
import { createRoot } from "react-dom/client";
import { afterEach, expect, it, vi } from "vitest";
import { LibraryResizer } from "../src/components/layout/LibraryResizer";
import { observeWritingColumn } from "../src/utils/writingColumn";

afterEach(() => {
  document.body.replaceChildren();
  vi.unstubAllGlobals();
});

function layout() {
  const workspace = document.createElement("div");
  workspace.className = "studio-app";
  const panel = document.createElement("div");
  const column = document.createElement("div");
  workspace.append(panel, column);
  document.body.append(workspace);
  let resize!: () => void;
  const disconnect = vi.fn();
  vi.stubGlobal("ResizeObserver", class {
    constructor(callback: () => void) { resize = callback; }
    observe() {}
    disconnect = disconnect;
  });
  return { workspace, panel, column, notify: () => resize(), disconnect };
}

it("tracks real pane edges during a drag, including zoom, opposing and floating panels", () => {
  const { column, workspace, panel, notify, disconnect } = layout();
  Object.defineProperty(workspace, "offsetWidth", { value: 1600 });
  workspace.getBoundingClientRect = () => new DOMRect(2, 0, 2000, 900);
  const stop = observeWritingColumn(column, [panel, null]);
  for (const [left, right, difference] of [[300, 0, -300], [454, 0, -454], [510, 310, -200], [0, 310, 310], [0, 0, 0]]) {
    column.getBoundingClientRect = () => new DOMRect(2 + left * 1.25, 0, (1600 - left - right) * 1.25, 900);
    notify();
    expect(column.style.getPropertyValue("--note-balance")).toBe(difference + "px");
  }
  stop?.();
  expect(disconnect).toHaveBeenCalledOnce();
  expect(column.style.getPropertyValue("--note-balance")).toBe("");
});

it("exposes the current width, bounded keyboard steps and responsive reset", () => {
  const { workspace, panel, notify } = layout();
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  let width = 1440, current = 286;
  Object.defineProperty(workspace, "clientWidth", { get: () => width });
  Object.defineProperty(panel, "offsetWidth", { get: () => current });
  const root = createRoot(panel);
  const onWidth = vi.fn();
  const mount = (bothPinned: boolean) => act(() => root.render(React.createElement(
    React.StrictMode, null, React.createElement(LibraryResizer, { bothPinned, onWidth, onDrag: vi.fn() }),
  )));
  mount(false);
  try {
    const handle = panel.querySelector<HTMLElement>('[role="separator"]')!;
    expect(handle.getAttribute("aria-orientation")).toBe("vertical");
    expect(handle.getAttribute("aria-label")).toBe("Resize Library");
    expect(handle.tabIndex).toBe(0);
    expect(panel.style.minWidth).toBe("216px");
    expect(panel.style.maxWidth).toBe("691px");
    expect(handle.getAttribute("aria-valuenow")).toBe("286");
    for (const [key, shiftKey, expected] of [
      ["ArrowRight", false, 294], ["ArrowLeft", false, 278],
      ["ArrowLeft", true, 254], ["ArrowRight", true, 318], ["Home", false, 216], ["End", false, 691],
    ] as const) {
      const event = new KeyboardEvent("keydown", { key, shiftKey, bubbles: true, cancelable: true });
      handle.dispatchEvent(event);
      expect(event.defaultPrevented).toBe(true);
      expect(onWidth).toHaveBeenLastCalledWith(expected);
    }
    current = 382;
    width = 800;
    notify();
    expect(handle.getAttribute("aria-valuemax")).toBe("384");
    expect(handle.getAttribute("aria-valuenow")).toBe("382");
    handle.dispatchEvent(new KeyboardEvent("keydown", { key: "ArrowRight", bubbles: true }));
    expect(onWidth).toHaveBeenLastCalledWith(384);
    handle.dispatchEvent(new MouseEvent("dblclick", { bubbles: true }));
    expect(onWidth).toHaveBeenLastCalledWith(null);
    expect(panel.style.maxWidth).toBe("384px");
    mount(true);
    expect(panel.style.maxWidth).toBe("224px");
    mount(false);
    expect(panel.style.minWidth).toBe("216px");
    expect(panel.style.maxWidth).toBe("384px");
  } finally {
    act(() => root.unmount());
    expect(panel.style.minWidth).toBe("");
    expect(panel.style.maxWidth).toBe("");
  }
});
