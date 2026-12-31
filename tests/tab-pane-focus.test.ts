// @vitest-environment jsdom
import "fake-indexeddb/auto";
import React, { act } from "react";
import { createRoot } from "react-dom/client";
import { expect, it, vi } from "vitest";
import App from "../src/App";

vi.mock("../src/utils/api", async () => {
  const { createMockAPI } = await import("../src/utils/mockAPI");
  const api = createMockAPI();
  const tabs = ["Pier", "Tide"].map(id => ({ id, name: id, path: id + ".md", isModified: false }));
  api.getVaultPath = async () => "/fixture";
  api.dataRead = async name => name === "workspace.json" ? JSON.stringify({
    paneTree: { type: "leaf", id: "leaf", tabs, activeTabId: "Pier" },
    focusedLeafId: "leaf", activeTabId: "Pier",
  }) : null;
  api.readFile = async path => path;
  api.getFileTree = async () => tabs.map(({ path }) => ({
    name: path, path, absolutePath: "/fixture/" + path, isDirectory: false, extension: ".md", size: 8, modifiedAt: 0,
  }));
  return { getAPI: () => api };
});
// Keep the real split container, focus event, title bar and close path.
vi.mock("../src/components/layout/LeafPaneEditor", () => ({
  LeafPaneEditor: ({ leaf }: { leaf: { activeTabId: string } }) =>
    React.createElement("div", { id: "pane-content" }, leaf.activeTabId),
}));

it("keeps the remaining tab selected after clicking inside the pane and closing its note", async () => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  vi.stubGlobal("__TAURI_INTERNALS__", {});
  vi.stubGlobal("matchMedia", () => ({ matches: false, addEventListener() {}, removeEventListener() {} }));
  vi.stubGlobal("ResizeObserver", class { observe() {} unobserve() {} disconnect() {} });
  const host = document.createElement("div");
  document.body.append(host);
  const root = createRoot(host);
  const selected = () => host.querySelector<HTMLElement>('[role="tab"][aria-selected="true"]');
  try {
    await act(async () => root.render(React.createElement(React.StrictMode, null, React.createElement(App))));
    act(() => host.querySelector<HTMLElement>('[data-tab-id="Tide"]')!.click());
    act(() => host.querySelector<HTMLElement>('[data-tab-id="Pier"]')!.click());
    const pane = host.querySelector<HTMLElement>("#pane-content")!;
    expect(selected()?.dataset.tabId).toBe("Pier");
    await act(async () => { await new Promise(resolve => setTimeout(resolve, 100)); });
    act(() => pane.click());
    act(() => pane.click());
    act(() => selected()!.querySelector("button")!.click());
    await act(async () => { await new Promise(resolve => setTimeout(resolve, 210)); });
    expect(host.querySelector("#pane-content")?.textContent).toBe("Tide");
    expect(selected()?.dataset.tabId).toBe("Tide");
  } finally {
    await act(async () => root.unmount());
    host.remove();
    Reflect.deleteProperty(window, "__oo_vault_path");
    vi.unstubAllGlobals();
    localStorage.clear();
  }
});
