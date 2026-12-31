// @vitest-environment jsdom
import { readFileSync } from "node:fs";
import React, { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { NewTabView } from "../src/components/layout/NewTabView";

(globalThis as typeof globalThis & { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
let root: Root;
let host: HTMLElement;
const paths = ["Fieldwork/Logbook.md", "Studio/Logbook.md", "Bay.md", "Rocks.md", "Tide.md", "Maps.md"];
const props = {
  notes: paths.map(path => ({ path, name: path.split("/").pop()!.slice(0, -3) })),
  vaultName: "Tides", isFocused: true, quickSwitcherEnabled: true,
  onOpen: vi.fn(async (_path: string) => {}), onNewNote: vi.fn(async (_title?: string) => {}),
  recentFiles: ["missing.md", ...paths], starredNotes: ["Studio/Logbook.md", "missing.md"], onFocusPane: vi.fn(),
};

beforeEach(() => {
  host = document.createElement("div");
  document.body.append(host);
  root = createRoot(host);
  act(() => root.render(React.createElement(NewTabView, props)));
});
afterEach(() => {
  act(() => root.unmount());
  host.remove();
  vi.clearAllMocks();
});
const field = () => host.querySelector("input")!;
const rows = () => Array.from(host.querySelectorAll<HTMLElement>('[role="option"]'));
function type(value: string) {
  act(() => {
    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")!.set!.call(field(), value);
    field().dispatchEvent(new Event("input", { bubbles: true }));
  });
}
async function press(key: string, isComposing = false) {
  await act(async () => { field().dispatchEvent(new KeyboardEvent("keydown", { key, bubbles: true, isComposing })); });
}

it("shows five current notes and distinguishes duplicate titles by path without opening anything", async () => {
  expect(document.activeElement).toBe(field());
  expect(rows().map(row => row.title)).toEqual(paths.slice(0, 5));
  type("logbook");
  expect(rows().map(row => row.title)).toEqual(paths.slice(0, 2));
  expect(props.onOpen).not.toHaveBeenCalled();
  await press("ArrowDown");
  expect(field().getAttribute("aria-activedescendant")).toBe(rows()[1].id);
  await press("Enter");
  expect(props.onOpen).toHaveBeenCalledWith(paths[1]);
  expect(props.onNewNote).not.toHaveBeenCalled();
});

it("matches folder words, clears with Escape and filters stale stars", async () => {
  type("studio log");
  expect(rows()[0].title).toBe(paths[1]);
  await press("Escape");
  act(() => host.querySelector<HTMLButtonElement>('[aria-pressed=false]')!.click());
  expect(rows().map(row => row.title)).toEqual([paths[1]]);
  expect(document.activeElement).toBe(field());
});

it("requires explicit creation, rejects paths and existing names, and ignores composition", async () => {
  for (const title of ["../lost", "a/b", "a\\b", " Bay.md ", "NUL", ".secret", "test.canvas"]) {
    type(title);
    expect(rows().some(row => row.title === "Create in Tides")).toBe(false);
  }
  type("Tidal pools");
  await press("Enter");
  expect(props.onNewNote).not.toHaveBeenCalled();
  await press("ArrowDown");
  await press("Enter", true);
  expect(props.onNewNote).not.toHaveBeenCalled();
  await press("Enter");
  expect(props.onNewNote).toHaveBeenCalledExactlyOnceWith("Tidal pools");
});

it("keeps blank creation independent from typed text and reports a failed open", async () => {
  type("Bay");
  props.onOpen.mockRejectedValueOnce(new Error("Unavailable"));
  await press("Enter");
  expect(host.querySelector('[role="alert"]')?.textContent).toBe("Unavailable");
  await act(async () => host.querySelector<HTMLButtonElement>(".nt-header button")!.click());
  expect(props.onNewNote).toHaveBeenCalledExactlyOnceWith(undefined);
});

it("does not pull focus into an inactive split", () => {
  field().blur();
  act(() => root.render(React.createElement(NewTabView, { ...props, isFocused: false, notes: [] })));
  expect(document.activeElement).not.toBe(field());
  expect(rows()).toHaveLength(0);
  expect(host.textContent).toContain("No recent notes");
});

it("starts a blank note with the advertised shortcut, never the search string", async () => {
  type("Draft");
  await act(async () => {
    field().dispatchEvent(new KeyboardEvent("keydown", { key: "n", bubbles: true, ctrlKey: true }));
  });
  expect(props.onNewNote).toHaveBeenCalledExactlyOnceWith(undefined);
});

it("uses the measured panel balance to center New Tab within its safe margins", () => {
  const css = readFileSync("src/components/layout/NewTabView.css", "utf8");
  expect(css).toContain("--nt-spare: calc(100% - var(--nt-width))");
  expect(css).toContain("margin-left: clamp(var(--nt-inset), (var(--nt-spare) + var(--note-balance, 0px)) / 2, var(--nt-spare) - var(--nt-inset))");
});

it("offers resume context, saves vault-local workspaces and keeps search independent", async () => {
  const restore = vi.fn();
  const capture = vi.fn((name: string) => ({
    name, layout: { notes: [paths[0]], active: 0, focused: true },
    panels: { showSidebar: true, showRightSidebar: false, toolsPinned: false, libraryPinned: true, rightSidebarTab: "outline" },
  }));
  const render = (vault: string) => act(() => root.render(React.createElement(NewTabView, {
    ...props, workspaces: { vault, capture, restore }, getResumeHeading: () => "Low water",
  })));
  render("Tides");
  expect(rows()[0].textContent).toContain("Continue where you left off");
  expect(rows()[0].textContent).toContain("Low water");
  act(() => host.querySelectorAll<HTMLButtonElement>(".nt-filter button")[2].click());
  expect(rows()).toHaveLength(0);
  await press("Enter");
  expect(props.onOpen).not.toHaveBeenCalled();
  const name = host.querySelector<HTMLInputElement>('[aria-label="Workspace name"]')!;
  act(() => {
    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")!.set!.call(name, " Navigation ");
    name.dispatchEvent(new Event("input", { bubbles: true }));
  });
  act(() => host.querySelector("form")!.dispatchEvent(new Event("submit", { bubbles: true, cancelable: true })));
  expect(capture).toHaveBeenCalledExactlyOnceWith("Navigation");
  act(() => host.querySelector<HTMLButtonElement>(".nt-workspace .nt-row")!.click());
  expect(restore.mock.calls[0][0].name).toBe("Navigation");
  render("Another");
  expect(host.querySelector(".nt-workspace")).toBeNull();
  render("Tides");
  act(() => host.querySelector<HTMLButtonElement>('[aria-label="Remove workspace Navigation"]')!.click());
  expect(host.textContent).toContain("Navigation");
  act(() => host.querySelector<HTMLButtonElement>('[aria-label="Confirm removal of Navigation"]')!.click());
  expect(host.querySelector(".nt-workspace")).toBeNull();
  type("Bay");
  expect(rows()[0].title).toBe("Bay.md");
  localStorage.removeItem("openonyx.studio.workspaces.Tides");
});
