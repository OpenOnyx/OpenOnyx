// @vitest-environment jsdom
import "fake-indexeddb/auto";
import React, { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { runScopeHandlers, type EditorView } from "@codemirror/view";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import App from "../src/App";
import { Editor } from "../src/components/editor/Editor";
import { DEFAULT_SETTINGS, type AppSettings } from "../src/types/settings";

vi.mock("../src/utils/api", async () => {
  const { createMockAPI } = await import("../src/utils/mockAPI");
  const api = createMockAPI();
  api.getVaultPath = async () => null;
  return { getAPI: () => api };
});
vi.mock("../src/components/settings/WelcomeScreen", () => ({ WelcomeScreen: () => null }));

(globalThis as typeof globalThis & { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
Range.prototype.getClientRects = () => [] as unknown as DOMRectList;
Range.prototype.getBoundingClientRect = () => new DOMRect();

const key = "openonyx-settings";
const saved = (): AppSettings => JSON.parse(localStorage.getItem(key)!);
let host: HTMLDivElement;
let root: Root;

beforeEach(() => {
  localStorage.clear();
  vi.stubGlobal("__TAURI_INTERNALS__", {});
  vi.stubGlobal("matchMedia", () => ({ matches: false, addEventListener() {}, removeEventListener() {} }));
  vi.stubGlobal("ResizeObserver", class { observe() {} unobserve() {} disconnect() {} });
  host = document.createElement("div");
  document.body.append(host);
  root = createRoot(host);
});

afterEach(async () => {
  await act(async () => root.unmount());
  host.remove();
  localStorage.clear();
  vi.unstubAllGlobals();
});

it.each([
  { profile: "fresh defaults", stored: null, expected: false },
  { profile: "a missing key", stored: { tabSize: 4 }, expected: false },
  { profile: "guides explicitly on", stored: { indentationGuides: true }, expected: true },
  { profile: "guides explicitly off", stored: { indentationGuides: false }, expected: false },
])("resolves indentation guides for settings with $profile", async ({ stored, expected }) => {
  if (stored) localStorage.setItem(key, JSON.stringify(stored));
  await act(async () => root.render(React.createElement(App)));
  expect(saved().indentationGuides).toBe(expected);
  expect(saved().tabSize).toBe(stored?.tabSize ?? DEFAULT_SETTINGS.tabSize);
});

it("persists the typography switch on restart and turns guides off on Reset Defaults", async () => {
  const openEditorSettings = async (session: string) => {
    await act(async () => root.render(React.createElement(App, { key: session })));
    await act(async () => {
      window.dispatchEvent(new CustomEvent("open-settings", { detail: { section: "editor" } }));
    });
    await act(async () => vi.dynamicImportSettled());
  };
  const guides = () => Array.from(host.querySelectorAll<HTMLButtonElement>('[role="switch"]'))
    .find(button => button.parentElement?.parentElement?.textContent?.includes("Indentation Relationship Guides"))!;

  await openEditorSettings("first");
  expect(guides().getAttribute("aria-checked")).toBe("false");
  act(() => guides().click());
  expect(saved().indentationGuides).toBe(true);
  await openEditorSettings("second");
  expect(guides().getAttribute("aria-checked")).toBe("true");
  act(() => guides().click());
  expect(saved().indentationGuides).toBe(false);
  act(() => guides().click());
  act(() => host.querySelector<HTMLButtonElement>('[data-tab-id="system"]')!.click());
  const reset = Array.from(host.querySelectorAll("button")).find(button => button.textContent === "Reset Defaults")!;
  act(() => reset.click());
  expect(saved().indentationGuides).toBe(false);
  act(() => host.querySelector<HTMLButtonElement>('[data-tab-id="editor"]')!.click());
  expect(guides().getAttribute("aria-checked")).toBe("false");
});

it("only draws guides for true and keeps Tab indentation and Markdown formatting independent", async () => {
  let view!: EditorView;
  const props = {
    tabs: [{ id: "note", name: "Note", path: "Note.md", isModified: false }],
    activeTabId: "note", content: "alpha", viewMode: "editor" as const,
    onAdjustFontSize: vi.fn(), onTabSelect: vi.fn(), onTabClose: vi.fn(),
    onContentChange: vi.fn(), onViewModeChange: vi.fn(), onLinkClick: vi.fn(),
    onEditorViewReady: (editor: EditorView | null) => { if (editor) view = editor; },
  };
  const render = async (settings?: AppSettings) => {
    await act(async () => root.render(React.createElement(Editor, { ...props, settings })));
    return getComputedStyle(host.querySelector(".cm-line")!).borderInlineStart;
  };
  expect(await render()).toBe("none");
  expect(await render({ ...DEFAULT_SETTINGS, indentationGuides: true })).toContain("1px solid");
  expect(await render(DEFAULT_SETTINGS)).toBe("none");
  expect(view.state.doc.toString()).toBe("alpha");
  expect(view.state.tabSize).toBe(2);
  const press = (key: string, options: KeyboardEventInit = {}) => act(() => {
    expect(runScopeHandlers(view, new KeyboardEvent("keydown", { key, ...options }), "editor")).toBe(true);
  });
  press("Tab");
  expect(view.state.doc.toString()).toBe("  alpha");
  press("Tab", { shiftKey: true });
  expect(view.state.doc.toString()).toBe("alpha");
  act(() => view.dispatch({ selection: { anchor: 0, head: 5 } }));
  press("b", { ctrlKey: true });
  expect(view.state.doc.toString()).toBe("**alpha**");
});
