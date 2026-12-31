// @vitest-environment jsdom
import React, { act, createElement as h } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { NoteToolsMenu } from "../src/components/layout/NoteToolsMenu";
import { RightSidebar } from "../src/components/layout/RightSidebar";
import { LibraryResizer } from "../src/components/layout/LibraryResizer";
import { isNoteTool } from "../src/utils/noteTools";

const api = vi.hoisted(() => ({
  getAllTags: vi.fn(async () => ({ coast: ["Map.md"] })),
  search: vi.fn(async () => [{ path: "Map.md" }]),
  readFile: vi.fn(async () => "Find Bay at low tide."),
}));
vi.mock("../src/utils/api", () => ({ getAPI: () => api }));

let host: HTMLElement;
let root: Root;
beforeEach(() => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  host = document.createElement("div");
  host.className = "studio-app";
  document.body.append(host);
  root = createRoot(host);
});
afterEach(() => {
  act(() => root.unmount());
  host.remove();
  vi.clearAllMocks();
  vi.unstubAllGlobals();
});
const query = (selector: string) => host.querySelector<HTMLElement>(selector)!;
const press = (el: HTMLElement, key: string) => act(() => {
  el.dispatchEvent(new KeyboardEvent("keydown", { bubbles: true, cancelable: true, key }));
});
const click = (selector: string) => act(() => query(selector).click());

it("switches from the header by keyboard and returns focus on Escape, including plugin entries", () => {
  const select = vi.fn();
  act(() => root.render(h(NoteToolsMenu, { active: "outline", select, showUnlinked: false,
    plugins: [{ viewType: "calendar", displayText: "Calendar" }] })));
  const trigger = query("button");
  press(trigger, "ArrowDown");
  expect(document.activeElement?.textContent).toBe("Outline");
  expect(host.textContent).not.toContain("Unlinked mentions");
  press(document.activeElement as HTMLElement, "ArrowUp");
  expect(document.activeElement?.textContent).toBe("Calendar");
  press(document.activeElement as HTMLElement, "Escape");
  expect(document.activeElement).toBe(trigger);
  expect(select).not.toHaveBeenCalled();
  click(".note-tools-trigger");
  click('[role="menuitemradio"]:last-child');
  expect(select).toHaveBeenCalledWith("calendar");
  expect(trigger.getAttribute("aria-expanded")).toBe("false");
  expect(isNoteTool("tags") && isNoteTool("properties") && isNoteTool("unlinked")).toBe(true);
  expect(isNoteTool("constructor") || isNoteTool("calendar") || isNoteTool(null)).toBe(false);
});

it("uses mirrored keyboard steps and bounds on the right grip", () => {
  const onWidth = vi.fn();
  Object.defineProperty(host, "clientWidth", { value: 1400 });
  Object.defineProperty(host, "offsetWidth", { value: 300 });
  act(() => root.render(h(LibraryResizer, { right: true, bothPinned: true, onWidth, onDrag: vi.fn() })));
  const grip = query('[aria-label="Resize note tools"]');
  for (const key of ["ArrowLeft", "ArrowRight", "End", "Home"]) press(grip, key);
  expect(onWidth.mock.calls.flat()).toEqual([308, 292, 392, 216]);
});

const openFile = vi.fn();
const handleLinkClick = vi.fn();
async function show(activeTab: string, visible = true, activeFilePath = "Bay.md") {
  await act(async () => root.render(h(RightSidebar, { activeTab, visible, vaultGeneration: 1,
    activeFilePath, activeFileName: "Bay", currentContent: "---\nseason: Autumn\ntags: [coast, tides]\n---\n# Bay\n## Pier\n[[Map]]",
    allNoteNames: [{ name: "Map", path: "Map.md" }], openFile, handleLinkClick, backlinks: ["Map.md"], width: 300 })));
}

it("gates expensive tools while hidden and separates backlinks from unlinked mentions", async () => {
  await show("unlinked", false);
  await show("tags", false);
  expect(api.search).not.toHaveBeenCalled();
  expect(api.getAllTags).not.toHaveBeenCalled();
  await show("backlinks");
  expect(api.search).not.toHaveBeenCalled();
  expect(host.textContent).toContain("Map");
  await show("unlinked");
  expect(api.search).toHaveBeenCalledWith("Bay");
  expect(query("mark").textContent).toBe("Bay");
  await show("tags");
  click("summary");
  click(".note-tools-link");
  expect(openFile).toHaveBeenCalledWith("Map.md");
  await show("outgoing");
  click(".note-tools-link");
  expect(handleLinkClick).toHaveBeenCalledWith("Map");
});

it("navigates headings, shows live properties and clears note sections on New Tab", async () => {
  const onLine = vi.fn();
  document.addEventListener("editor:goto-line", onLine, { once: true });
  await show("outline");
  click('[title="Pier"]');
  expect(onLine.mock.calls[0][0].detail).toBe(6);
  await show("properties");
  expect(query("dd").textContent).toBe("Autumn");
  act(() => { window.dispatchEvent(new CustomEvent("openonyx:note-content-changed",
    { detail: { path: "Bay.md", content: "---\nseason: Spring\n---\n" } })); });
  expect(query("dd").textContent).toBe("Spring");
  await show("properties", true, "__new_tab__");
  expect(host.textContent).toContain("Open a Markdown note");
});
