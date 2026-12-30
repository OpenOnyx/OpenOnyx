// @vitest-environment jsdom
import "fake-indexeddb/auto";
import { readFileSync } from "node:fs";
import { runInNewContext } from "node:vm";
import React, { act } from "react";
import { createRoot } from "react-dom/client";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import App from "../src/App";
import { LiveThemeStudio } from "../src/components/settings/components/LiveThemeStudio";
import { SettingsHome } from "../src/components/settings/components/SettingsHome";
import { themeClasses } from "../src/styles/themeClasses";
import { resolveThemeSetting, THEME_PRESETS } from "../src/styles/themePresets";
import { DEFAULT_SETTINGS } from "../src/types/settings";
import { isDarkTheme } from "../src/utils/helpers";

vi.hoisted(() => {
  Object.defineProperty(window, "matchMedia", {
    configurable: true,
    value: () => ({ matches: false, addEventListener() {}, removeEventListener() {} }),
  });
});
vi.mock("../src/utils/api", async () => {
  const { createMockAPI } = await import("../src/utils/mockAPI");
  const api = createMockAPI();
  api.getVaultPath = async () => null;
  api.dataRead = async () => null;
  return { getAPI: () => api };
});
vi.mock("../src/components/settings/WelcomeScreen", () => ({ WelcomeScreen: () => null }));

const key = "openonyx-settings";
const startup = readFileSync("public/theme-startup.js", "utf8");
const ids = ["onyx", "openonyx", "dark", "dark-plus", "light"];
let host: HTMLDivElement;
let root: ReturnType<typeof createRoot>;

beforeEach(() => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  // Avoid starting the browser plugin manager in this vaultless fixture.
  vi.stubGlobal("__TAURI_INTERNALS__", {});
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

it("registers Onyx as a separate dark palette with the studio surfaces", () => {
  expect(DEFAULT_SETTINGS.theme).toBe("onyx");
  expect(isDarkTheme("onyx")).toBe(true);
  expect(THEME_PRESETS.map(p => p.id)).toEqual(ids);
  const colors = {
    "bg-primary": "#1a1c1b", "bg-tree": "#1a1c1b", "text-primary": "#ecefec",
    "text-muted": "#a6afa9", "accent-primary": "#7bd9b1", "link-color": "#7bd9b1",
    "bg-active": "#222f29", "bg-hover": "#242725", "bg-input": "#242725",
    "border-medium": "#353b37", "shadow-md": "0_12px_38px_#0002",
  };
  for (const [name, value] of Object.entries(colors)) {
    expect(themeClasses).toContain(`[&[data-theme=onyx][data-theme=onyx]]:[--${name}:${value}]`);
  }
});

it("paints only known palettes before React and agrees with the saved settings migration", () => {
  const html = readFileSync("index.html", "utf8");
  const head = new DOMParser().parseFromString(html, "text/html").head;
  expect(head.querySelector('script[src="/theme-startup.js"]:not([async]):not([defer])')).toBeTruthy();
  for (const value of [...ids, "system", "custom", "oceanic", "blue-night", "ember-night",
    "aurora-grove", "paper-sage", "rose-quartz", "peach-white", "parchment", "unknown"]) {
    const raw = JSON.stringify({ theme: value });
    localStorage.setItem(key, raw);
    runInNewContext(startup, { document, localStorage });
    const expected = resolveThemeSetting(value);
    expect(document.documentElement.dataset.theme).toBe(expected);
    expect(document.documentElement.dataset.themeMode).toBe(isDarkTheme(expected) ? "dark" : "light");
    expect(localStorage.getItem(key)).toBe(raw);
    const surface = html.match(new RegExp(`html\\[data-theme="${expected}"\\] { --opening-surface: (#[a-f0-9]+);`))?.[1];
    expect(themeClasses).toContain(`[&[data-theme=${expected}][data-theme=${expected}]]:[--bg-primary:${surface}]`);
  }
  localStorage.setItem(key, "{");
  runInNewContext(startup, { document, localStorage });
  expect(document.documentElement.dataset.theme).toBe("onyx");
});

it.each([
  [undefined, "onyx"], ...ids.map(id => [id, id]),
  ["system", "openonyx"], ["custom", "openonyx"], ["parchment", "light"],
])("loads and persists %s as %s through App", async (saved, expected) => {
  if (saved) localStorage.setItem(key, JSON.stringify({ theme: saved, accentColor: "#dd8855" }));
  await act(async () => root.render(React.createElement(App)));
  expect(document.documentElement.dataset.theme).toBe(expected);
  expect(JSON.parse(localStorage.getItem(key)!).theme).toBe(expected);
  expect(document.body.style.getPropertyValue("--studio-user-accent")).toBe(saved ? "#dd8855" : "");
  expect(document.body.hasAttribute("data-studio-accent")).toBe(Boolean(saved));
});

it("offers the same five distinct settings actions in Quick Tweaks and Appearance", () => {
  const onUpdateSetting = vi.fn();
  const props = { settings: DEFAULT_SETTINGS, onUpdateSetting, onNavigate: vi.fn() };
  for (const picker of [React.createElement(SettingsHome, props), React.createElement(LiveThemeStudio, props)]) {
    act(() => root.render(picker));
    const buttons = Array.from(host.querySelectorAll("button[aria-pressed]"))
      .filter(button => THEME_PRESETS.some(p => p.label === button.textContent));
    expect(buttons.map(button => button.textContent)).toEqual(["Onyx", "Dark", "Grey", "Dark+", "Light"]);
    onUpdateSetting.mockClear();
    for (const button of buttons) {
      expect(button.getAttribute("aria-pressed")).toBe(String(button.textContent === "Onyx"));
      act(() => (button as HTMLButtonElement).click());
    }
    expect(onUpdateSetting.mock.calls).toEqual(ids.map(id => ["theme", id]));
  }
});
