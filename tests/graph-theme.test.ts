// @vitest-environment jsdom
import React, { act } from "react";
import { createRoot } from "react-dom/client";
import { readFileSync } from "node:fs";
import { expect, it, vi } from "vitest";
import { GraphView } from "../src/components/graph/GraphView";

(globalThis as typeof globalThis & { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

it("passes the active theme to both graph views", () => {
  const app = readFileSync("src/App.tsx", "utf8");
  const shell = app.slice(app.indexOf("const renderGraphShell"), app.indexOf("// Render content for a single leaf"));
  expect(shell.match(/theme=\{theme\}/g)).toHaveLength(2);
  expect(shell).not.toContain('theme="dark"');
});

it("loads the new theme's graph settings without overwriting them with the old theme", async () => {
  localStorage.clear();
  const host = document.createElement("div");
  document.body.append(host);
  const root = createRoot(host);
  const props = { onNodeClick: vi.fn(), onClose: vi.fn(), vaultPath: null };
  try {
    await act(async () => root.render(React.createElement(GraphView, { ...props, theme: "light" })));
    const lightKey = Object.keys(localStorage).find(key => key.startsWith("openonyx-graph-settings-v8-light-"))!;
    expect(JSON.parse(localStorage.getItem(lightKey)!).backgroundColor).toBe("#ffffff");
    await act(async () => root.render(React.createElement(GraphView, { ...props, theme: "dark" })));
    const darkKey = Object.keys(localStorage).find(key => key.startsWith("openonyx-graph-settings-v8-dark-"))!;
    expect(JSON.parse(localStorage.getItem(darkKey)!).backgroundColor).toBe("#121212");
    expect(JSON.parse(localStorage.getItem(lightKey)!).backgroundColor).toBe("#ffffff");
  } finally {
    await act(async () => root.unmount());
    host.remove();
    localStorage.clear();
  }
});
