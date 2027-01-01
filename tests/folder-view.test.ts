// @vitest-environment jsdom
import React, { act } from "react";
import { createRoot } from "react-dom/client";
import { afterEach, expect, it, vi } from "vitest";
import { FolderOverview } from "../src/components/layout/FolderOverview";

const readFile = vi.hoisted(() => vi.fn(async () => "An excerpt"));
vi.mock("../src/utils/api", () => ({ getAPI: () => ({ readFile }) }));

const container = document.createElement("div");
let view: ReturnType<typeof createRoot>;

function mount() {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  document.body.append(container);
  view = createRoot(container);
  act(() => view.render(React.createElement(FolderOverview, {
    entries: [{ name: "Log.md", path: "Log.md", absolutePath: "/test/Log.md", extension: "md",
      isDirectory: false, modifiedAt: 123, size: 10 }],
    path: "", vault: "test", navigate: vi.fn(), open: vi.fn(), create: vi.fn(), createFolder: vi.fn(),
  })));
}

function button(name: string) {
  return container.querySelector<HTMLButtonElement>(`button[aria-label="${name}"]`)!;
}

afterEach(() => {
  act(() => view.unmount());
  container.remove();
  vi.unstubAllGlobals();
  readFile.mockClear();
  localStorage.clear();
});

it("opens a list without fetching note contents, then remembers an explicit preview grid", async () => {
  mount();
  expect(button("List view").getAttribute("aria-pressed")).toBe("true");
  expect(button("Log").querySelector("time")?.textContent).toBeTruthy();
  expect(readFile).not.toHaveBeenCalled();
  await act(async () => button("Grid view").click());
  expect(button("Log").textContent).toContain("An excerpt");
  act(() => view.unmount());
  await act(async () => mount());
  expect(button("Grid view").getAttribute("aria-pressed")).toBe("true");
});

it("retains a legacy grid preference until a folder chooses its own layout", async () => {
  localStorage.setItem("openonyx.folder-view", "grid");
  await act(async () => mount());
  expect(button("Grid view").getAttribute("aria-pressed")).toBe("true");
  act(() => button("List view").click());
  act(() => view.unmount());
  mount();
  expect(button("List view").getAttribute("aria-pressed")).toBe("true");
});

it("focuses folder search on demand and returns focus to its trigger on Escape", () => {
  mount();
  const trigger = button("Find in this folder");
  act(() => trigger.click());
  const input = container.querySelector<HTMLInputElement>('input[type="search"]')!;
  expect(document.activeElement).toBe(input);
  act(() => { input.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true })); });
  expect(document.activeElement).toBe(trigger);
  expect(container.contains(input)).toBe(false);
});
