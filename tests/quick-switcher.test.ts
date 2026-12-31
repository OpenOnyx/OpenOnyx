// @vitest-environment jsdom
import "fake-indexeddb/auto";
import React, { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import App from "../src/App";
import { getAPI } from "../src/utils/api";
import { pickDocumentFiles } from "../src/utils/documentImport";
import { DEFAULT_SETTINGS } from "../src/types/settings";

vi.mock("../src/utils/api", async () => {
  const { createMockAPI } = await import("../src/utils/mockAPI");
  const api = createMockAPI();
  api.getVaultPath = async () => "/fixture";
  api.dataRead = async () => null;
  api.getFileTree = async () => [{
    name: "Plan.md", path: "Plan.md", absolutePath: "/fixture/Plan.md",
    isDirectory: false, extension: ".md", size: 4, modifiedAt: 0,
  }];
  return { getAPI: () => api };
});
vi.mock("../src/utils/documentImport", async importOriginal => ({
  ...await importOriginal<typeof import("../src/utils/documentImport")>(),
  pickDocumentFiles: vi.fn(async () => []),
}));
vi.mock("../src/utils/background-queue", async importOriginal => ({
  ...await importOriginal<typeof import("../src/utils/background-queue")>(),
  initializeVault: async () => ({ enqueued: 0, alreadyIndexed: 0 }),
}));
(globalThis as typeof globalThis & { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

// CodeMirror measures the opened match during the second search debounce.
Range.prototype.getClientRects = () => [] as unknown as DOMRectList;
Range.prototype.getBoundingClientRect = () => new DOMRect();
let host: HTMLDivElement;
let root: Root;
const fuzzy = vi.fn();
const find = (selector: string) => host.querySelector<HTMLElement>(selector);
const switcher = () => find('input[placeholder="Quick switch..."]');
const palette = '[aria-label="Command palette"]';

beforeEach(() => {
  localStorage.clear();
  localStorage.setItem("openonyx.studio.dock", JSON.stringify(["library", "search", "bookmarks"]));
  vi.stubGlobal("__TAURI_INTERNALS__", {});
  vi.stubGlobal("matchMedia", () => ({ matches: false, addEventListener() {}, removeEventListener() {} }));
  vi.stubGlobal("ResizeObserver", class { observe() {} unobserve() {} disconnect() {} });
  window.addEventListener("oo:fuzzy-search", fuzzy);
  host = document.createElement("div");
  document.body.append(host);
  root = createRoot(host);
});

afterEach(async () => {
  await act(async () => root.unmount());
  host.remove();
  window.removeEventListener("oo:fuzzy-search", fuzzy);
  Reflect.deleteProperty(window, "__oo_vault_path");
  vi.clearAllMocks();
  vi.unstubAllGlobals();
  localStorage.clear();
});

async function mount(enabled?: boolean) {
  localStorage.setItem("openonyx-settings", JSON.stringify({ coreQuickSwitcher: enabled }));
  await act(async () => root.render(React.createElement(App)));
}

async function press(key: string, options: KeyboardEventInit, target: EventTarget = window) {
  const event = new KeyboardEvent("keydown", { key, bubbles: true, cancelable: true, ...options });
  await act(async () => { target.dispatchEvent(event); });
  await act(async () => vi.dynamicImportSettled());
  return event;
}

function type(input: HTMLElement, value: string) {
  act(() => {
    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")!.set!.call(input, value);
    input.dispatchEvent(new Event("input", { bubbles: true }));
  });
}

it("offers one searchable command and switches a live vault search to focused filename results", async () => {
  await mount();
  await press("F", { ctrlKey: true, shiftKey: true });
  expect(find('input[placeholder="Search vault..."]')).toBeTruthy();
  await press("p", { ctrlKey: true });
  const input = find(palette + " input")!;
  type(input, "quick switcher");
  const matches = host.querySelectorAll(palette + " button");
  expect(matches).toHaveLength(1);
  expect(matches[0].textContent).toContain("Open Quick Switcher");
  expect(matches[0].textContent).toContain("Ctrl+Shift+O");
  await press("Enter", {}, input);
  expect(find(palette)).toBeNull();
  expect(fuzzy).toHaveBeenCalledTimes(1);
  expect(switcher()).toBeTruthy();
  expect(document.activeElement).toBe(switcher());
  type(switcher()!, "Pla");
  expect(find('[data-search-selected="true"]')?.textContent).toContain("Plan");
  expect(pickDocumentFiles).not.toHaveBeenCalled();
});

it.each(["ctrlKey", "metaKey"])("dismisses the palette before focusing an already mounted search with %s+Shift+O", async modifier => {
  await mount();
  const keys = { [modifier]: true };
  await press("F", { ...keys, shiftKey: true });
  type(find('input[placeholder="Search vault..."]')!, "Plan");
  await press("p", keys);
  const input = find(palette + " input")!;
  expect(document.activeElement).toBe(input);
  await press("O", { ...keys, shiftKey: true }, input);
  const target = switcher() as HTMLInputElement;
  expect(target.value).toBe("Plan");
  expect(document.activeElement).toBe(target);
  expect(find(palette)).toBeNull();
  expect(fuzzy).toHaveBeenCalledTimes(1);
  expect(pickDocumentFiles).not.toHaveBeenCalled();
});

it("keeps the palette open and focused when Quick Switcher is disabled", async () => {
  await mount(false);
  await press("F", { ctrlKey: true, shiftKey: true });
  const search = find('input[placeholder="Search vault..."]')!;
  await press("p", { ctrlKey: true });
  const input = find(palette + " input")!;
  expect(document.activeElement).toBe(input);
  await press("O", { ctrlKey: true, shiftKey: true }, input);
  expect(fuzzy).not.toHaveBeenCalled();
  expect(document.activeElement).toBe(input);
  await act(async () => { window.dispatchEvent(new CustomEvent("oo:fuzzy-search")); });
  expect(find(palette + " input")).toBe(input);
  expect(document.activeElement).toBe(input);
  expect(find('input[placeholder="Search vault..."]')).toBe(search);
  expect(switcher()).toBeNull();
});

it.each(["ctrlKey", "metaKey"])("distinguishes Open Files and Quick Switcher with %s", async modifier => {
  await mount(true);
  const keys = { [modifier]: true };
  expect((await press("o", keys)).defaultPrevented).toBe(true);
  expect(pickDocumentFiles).toHaveBeenCalledTimes(1);
  expect(fuzzy).not.toHaveBeenCalled();
  expect((await press("O", { ...keys, shiftKey: true })).defaultPrevented).toBe(true);
  expect(fuzzy).toHaveBeenCalledTimes(1);
  expect(switcher()).toBeTruthy();
  await press("o", { ...keys, altKey: true });
  expect(pickDocumentFiles).toHaveBeenCalledTimes(1);
  expect(fuzzy).toHaveBeenCalledTimes(1);
});

it("switches out of full-text mode and preserves the query when the shortcut is used", async () => {
  await mount();
  await press("F", { ctrlKey: true, shiftKey: true });
  type(find('input[placeholder="Search vault..."]')!, "Plan");
  await press("O", { ctrlKey: true, shiftKey: true });
  expect(switcher()).toBeTruthy();
  expect((switcher() as HTMLInputElement).value).toBe("Plan");
  expect(find('[data-search-selected="true"]')?.textContent).toContain("Plan");
  await press("F", { ctrlKey: true, shiftKey: true });
  expect(find('input[placeholder="Search vault..."]')).toBeTruthy();
});

it("opens Quick Switcher from a new tab even when Bookmarks was selected", async () => {
  await mount();
  act(() => document.querySelector<HTMLButtonElement>('.studio-dock-button[aria-label="Bookmarks"]')!.click());
  expect(find(".left-sidebar-shell .studio-panel-header")?.textContent).toContain("Bookmarks");
  const button = find('.onyx-new-tab-view button[aria-label="Open Quick Switcher"]')!;
  expect(button.textContent?.replace(/\s/g, "")).toContain("Ctrl+Shift+O");
  await act(async () => button.click());
  await act(async () => vi.dynamicImportSettled());
  expect(fuzzy).toHaveBeenCalledTimes(1);
  expect(switcher()).toBeTruthy();
  expect(pickDocumentFiles).not.toHaveBeenCalled();
});

it("saves a search and restores its scope, query and focus from Bookmarks", async () => {
  Object.assign(HTMLDialogElement.prototype, {
    showModal(this: HTMLDialogElement) { this.open = true; },
    close(this: HTMLDialogElement) { this.open = false; },
  });
  try {
    await mount();
    await press("F", { ctrlKey: true, shiftKey: true });
    type(find('input[placeholder="Search vault..."]')!, "Crossing");
    await act(async () => find('[aria-label="Save search"]')!.click());
    await act(async () => vi.dynamicImportSettled());
    const save = [...host.querySelectorAll<HTMLButtonElement>("dialog.studio-bookmark button")]
      .find(element => element.textContent === "Save")!;
    await act(async () => save.click());
    expect(JSON.parse(localStorage.getItem("openonyx-bookmarks:/fixture")!)).toEqual([
      expect.objectContaining({ kind: "search", query: "Crossing", searchMode: "search" }),
    ]);
    await press("O", { ctrlKey: true, shiftKey: true });
    type(switcher()!, "Plan");
    act(() => document.querySelector<HTMLButtonElement>('.studio-dock-button[aria-label="Bookmarks"]')!.click());
    await act(async () => find(".saved-open")!.click());
    const input = find('input[placeholder="Search vault..."]') as HTMLInputElement;
    expect(input.value).toBe("Crossing");
    expect(document.activeElement).toBe(input);
  } finally {
    Reflect.deleteProperty(HTMLDialogElement.prototype, "showModal");
    Reflect.deleteProperty(HTMLDialogElement.prototype, "close");
  }
});

it("opens a saved heading in the intended tab and in a new split without editing the source", async () => {
  const api = getAPI();
  Range.prototype.getClientRects ??= () => [] as unknown as DOMRectList;
  Range.prototype.getBoundingClientRect ??= () => new DOMRect();
  const body = "# Plan\n\n## Work\n\nFirst\n\n## Work\n\nSecond";
  await api.writeFile("Plan.md", body);
  localStorage.setItem("openonyx-bookmarks:/fixture", JSON.stringify([{
    id: "two", path: "Plan.md", title: "Afternoon", group: "Notes", createdAt: 0, heading: "Work", occurrence: 1,
  }]));
  await mount();
  act(() => document.querySelector<HTMLButtonElement>('.studio-dock-button[aria-label="Bookmarks"]')!.click());
  const lines = () => [...host.querySelectorAll('.cm-editor[data-note-path="Plan.md"] .cm-content')].map(node => {
    const state = (node as any).cmView.rootView.view.state;
    return state.doc.lineAt(state.selection.main.head).number;
  });
  await act(async () => find(".saved-open")!.click());
  await act(async () => vi.dynamicImportSettled());
  expect(lines()).toEqual([7]);
  await act(async () => find('[aria-label="Open Afternoon beside"]')!.click());
  await act(async () => vi.dynamicImportSettled());
  expect(lines()).toHaveLength(2);
  expect(lines()[1]).toBe(7);
  expect(await api.readFile("Plan.md")).toBe(body);
});

it("hides the disabled action and rejects direct events without blocking imports or vault search", async () => {
  await mount(false);
  expect(find('.onyx-new-tab-view button[aria-label="Open Quick Switcher"]')).toBeNull();
  await press("O", { ctrlKey: true, shiftKey: true });
  expect(fuzzy).not.toHaveBeenCalled();
  await act(async () => { window.dispatchEvent(new CustomEvent("oo:fuzzy-search")); });
  await act(async () => vi.dynamicImportSettled());
  expect(switcher()).toBeNull();
  await press("p", { ctrlKey: true });
  expect(find(palette)?.textContent).not.toContain("Open Quick Switcher");
  const openFiles = Array.from(host.querySelectorAll<HTMLButtonElement>(palette + " button"))
    .find(button => button.textContent?.includes("Open Files"))!;
  expect(openFiles.textContent).toContain("Ctrl+O");
  await act(async () => openFiles.click());
  expect(pickDocumentFiles).toHaveBeenCalledTimes(1);
  await press("F", { ctrlKey: true, shiftKey: true });
  expect(find('input[placeholder="Search vault..."]')).toBeTruthy();
});

it.each([true, false])("keeps actual and fallback shortcut registries consistent when enabled=%s", async enabled => {
  await mount(enabled);
  await act(async () => {
    window.dispatchEvent(new CustomEvent("open-settings", { detail: { section: "hotkeys" } }));
  });
  await act(async () => vi.dynamicImportSettled());
  const check = () => {
    const bindings = Array.from(host.querySelectorAll("kbd"), key => key.parentElement?.parentElement?.textContent);
    expect(bindings.filter(row => row?.startsWith("Open Quick Switcher")))
      .toEqual(enabled ? ["Open Quick SwitcherCtrl+Shift+O"] : []);
    expect(bindings.filter(row => row?.startsWith("Open Files"))).toEqual(["Open FilesCtrl+O"]);
  };
  check();
  const { SettingsPage } = await import("../src/components/settings/SettingsPage");
  await act(async () => root.render(React.createElement(SettingsPage, {
    settings: { ...DEFAULT_SETTINGS, coreQuickSwitcher: enabled },
    initialSection: "hotkeys", onClose: vi.fn(), onSettingsChange: vi.fn(),
  })));
  check();
});

it.each(["quick switcher", "keyboard shortcuts"])("finds the Shortcuts Registry from settings search for %s", async term => {
  await mount();
  await act(async () => { window.dispatchEvent(new CustomEvent("open-settings")); });
  await act(async () => vi.dynamicImportSettled());
  type(find('input[placeholder="Search settings..."]')!, term);
  const registry = Array.from(host.querySelectorAll("main")).find(main => main.querySelector("kbd"));
  expect(registry?.textContent).toContain("Open Quick Switcher");
  expect(registry?.previousElementSibling?.textContent).toContain("Shortcuts Registry");
});

it("reopens a closed file once and never recreates a deleted note from tab history", async () => {
  const api = getAPI();
  await api.writeFile("Plan.md", "# Plan");
  await mount();
  await press("O", { ctrlKey: true, shiftKey: true });
  type(switcher()!, "Plan");
  await press("Enter", {}, switcher()!);
  const plan = () => find('[role="tab"][data-tooltip="Plan.md"]');
  expect(plan()).toBeTruthy();
  for (let index = 0; index < 2; index++) {
    await act(async () => find('.titlebar button[aria-label="New tab"]')!.click());
  }
  expect(host.querySelectorAll('.titlebar [role="tab"]')).toHaveLength(3);
  act(() => { plan()!.dispatchEvent(new MouseEvent("contextmenu", { bubbles: true, cancelable: true })); });
  const closeRight = [...host.querySelectorAll<HTMLButtonElement>(".studio-tab-menu button")]
    .find(button => button.textContent?.includes("Close to the right"))!;
  await act(async () => closeRight.click());
  expect(host.querySelectorAll('.titlebar [role="tab"]')).toHaveLength(1);
  expect(plan()?.getAttribute("aria-selected")).toBe("true");
  await press("w", { ctrlKey: true });
  expect(plan()).toBeNull();
  await press("T", { ctrlKey: true, shiftKey: true });
  expect(plan()?.getAttribute("aria-selected")).toBe("true");
  await press("T", { metaKey: true, shiftKey: true });
  expect(host.querySelectorAll('[role="tab"][data-tooltip="Plan.md"]')).toHaveLength(1);
  await press("w", { ctrlKey: true });
  await api.deleteFile("Plan.md");
  await press("T", { metaKey: true, shiftKey: true });
  expect(plan()).toBeNull();
  expect(await api.fileExists("Plan.md")).toBe(false);
});

it("opens a content match at its actual source line, including a new split", async () => {
  const api = getAPI();
  const text = "# Plan\n\n" + "Tide notes\n\n".repeat(21) + "Watch the harbour lights.";
  await api.writeFile("Plan.md", text);
  await mount();
  const open = async (beside: boolean) => {
    await press("F", { ctrlKey: true, shiftKey: true });
    const input = find('input[placeholder="Search vault..."]')!;
    type(input, "harbour");
    await act(async () => { await new Promise(resolve => setTimeout(resolve, 250)); });
    expect(find('[data-search-selected="true"]')?.textContent).toContain("Plan");
    await press("Enter", { ctrlKey: beside }, input);
  };
  const matches = () => Array.from(host.querySelectorAll('.cm-editor[data-note-path="Plan.md"] .cm-content')).map(node => {
    const view = (node as any).cmView.rootView.view;
    return view.state.doc.lineAt(view.state.selection.main.head).number;
  });
  await open(false);
  expect(matches()).toEqual([45]);
  await open(true);
  expect(matches()).toHaveLength(2);
  expect(matches()[1]).toBe(45);
  expect(await api.readFile("Plan.md")).toBe(text);
});
it("captures from the palette into the unsaved editor once, then reopens from More tools without changing tabs", async () => {
  Range.prototype.getClientRects ??= () => [] as unknown as DOMRectList;
  Range.prototype.getBoundingClientRect ??= () => new DOMRect();
  const { EditorView } = await import("@codemirror/view");
  const { undo } = await import("@codemirror/commands");
  await getAPI().writeFile("Plan.md", "# Plan");
  await mount();
  await press("O", { ctrlKey: true, shiftKey: true });
  type(switcher()!, "Plan");
  await press("Enter", {}, switcher()!);
  const editor = EditorView.findFromDOM(find(".cm-editor")!)!;
  act(() => {
    editor.focus();
    editor.dispatch({ changes: { from: 6, insert: " local" }, selection: { anchor: 2, head: 5 } });
  });
  await press("p", { ctrlKey: true });
  const input = find(palette + " input")!;
  type(input, "quick capture");
  await press("Enter", {}, input);
  const capture = () => find('dialog[aria-label="Quick capture"]');
  const body = capture()!.querySelector("textarea")!;
  expect(document.activeElement).toBe(body);
  act(() => {
    Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, "value")!.set!.call(body, "A second thought");
    body.dispatchEvent(new Event("input", { bubbles: true }));
    capture()!.querySelectorAll<HTMLButtonElement>('[role="group"] button')[1].click();
  });
  expect(capture()!.querySelector("select")?.value).toBe("Plan.md");
  await press("Enter", { ctrlKey: true, isComposing: true }, body);
  expect(capture()).toBeTruthy();
  await act(async () => {
    for (let i = 0; i < 2; i++) body.dispatchEvent(new KeyboardEvent("keydown", { key: "Enter", ctrlKey: true, bubbles: true }));
  });
  expect(capture()?.textContent).toBeUndefined();
  expect(editor.state.doc.toString()).toBe("# Plan local\n\nA second thought\n");
  expect(editor.state.selection.main).toMatchObject({ anchor: 2, head: 5 });
  expect(editor.hasFocus).toBe(true);
  act(() => { undo(editor); });
  expect(editor.state.doc.toString()).toBe("# Plan local");
  await act(async () => document.querySelector<HTMLButtonElement>('button[aria-label="More tools"]')!.click());
  const tool = document.querySelector<HTMLButtonElement>('.studio-tool-action[title="Quick capture"]')!;
  await act(async () => tool.click());
  expect(capture()).toBeTruthy();
  await press("Escape", {}, capture()!.querySelector("textarea")!);
  expect(editor.hasFocus).toBe(true);
  expect(editor.state.selection.main).toMatchObject({ anchor: 2, head: 5 });
  expect(find('[role="tab"][data-tooltip="Plan.md"]')?.getAttribute("aria-selected")).toBe("true");
});
