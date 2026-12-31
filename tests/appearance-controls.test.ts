// @vitest-environment jsdom
import React, { act } from "react";
import { createRoot } from "react-dom/client";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { AppearanceControls } from "../src/components/settings/components/AppearanceControls";
import { findPreferences } from "../src/components/settings/preferenceSearch";
import { ACCENT_PRESETS, resolveStudioAccent } from "../src/styles/themePresets";
import { DEFAULT_SETTINGS, FONT_FAMILY_PRESETS, type AppSettings } from "../src/types/settings";

let host: HTMLDivElement;
let root: ReturnType<typeof createRoot>;
let settings: AppSettings;
function render() {
  function update<K extends keyof AppSettings>(key: K | Partial<AppSettings>, value?: AppSettings[K]) {
    settings = typeof key === "object" ? { ...settings, ...key } : { ...settings, [key]: value };
    render();
  }
  root.render(React.createElement(AppearanceControls, { settings, onUpdateSetting: update }));
}

beforeEach(() => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  host = document.createElement("div");
  document.body.appendChild(host);
  root = createRoot(host);
  settings = { ...DEFAULT_SETTINGS };
  act(render);
});

afterEach(() => {
  act(() => root.unmount());
  host.remove();
  vi.unstubAllGlobals();
});

function click(label: string) {
  act(() => host.querySelector<HTMLButtonElement>('button[aria-label="' + label + '"]')!.click());
}

function slide(label: string, value: number) {
  const control = Array.from(host.querySelectorAll("label")).find(item => item.textContent === label)!.control!;
  const setter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")!.set!;
  act(() => {
    setter.call(control, String(value));
    control.dispatchEvent(new Event("input", { bubbles: true }));
  });
}

it("previews each adjustment and resets the corresponding note preference independently", () => {
  const sample = host.querySelector("article")!;
  expect(sample.querySelector("h2")).toBeTruthy();
  expect(sample.querySelector("h3")).toBeTruthy();
  expect(sample.querySelector("table tbody")).toBeTruthy();
  expect(sample.querySelector("code")).toBeTruthy();
  const select = host.querySelector("select")!;
  act(() => {
    select.value = FONT_FAMILY_PRESETS[4].value;
    select.dispatchEvent(new Event("change", { bubbles: true }));
  });
  slide("Font size", 21);
  slide("Line height", 1.8);
  slide("Paragraph spacing", 1.15);
  expect(settings).toMatchObject({ fontSize: 21, editorFontSize: 21, previewFontSize: 21, lineHeight: 1.8, paragraphSpacing: 1.15 });
  expect(sample.style.fontFamily).toContain("Georgia");
  expect(sample.style.fontSize).toBe("21px");
  expect(sample.style.lineHeight).toBe("1.8");
  expect(sample.querySelector("p")!.style.marginBottom).toBe("1.15em");
  click("Reset line height");
  expect(settings.lineHeight).toBe(DEFAULT_SETTINGS.lineHeight);
  expect(settings.paragraphSpacing).toBe(1.15);
  for (const label of ["font family", "font size", "paragraph spacing"]) click("Reset " + label);
  expect(settings).toEqual(DEFAULT_SETTINGS);
});

it("maps the last width stop to full width and can restore the default column", () => {
  const sample = host.querySelector("article")!;
  const initial = parseFloat(sample.style.width);
  slide("Note width", 980);
  expect(parseFloat(sample.style.width)).toBeGreaterThan(initial);
  expect(settings.readingViewWidth).toBe(980);
  slide("Note width", 1200);
  expect(settings.readableLineLength).toBe(false);
  expect(sample.style.width).toBe("100%");
  expect(host.querySelector('[aria-valuetext="Full width"]')).toBeTruthy();
  slide("Note width", 640);
  expect(settings).toMatchObject({ readableLineLength: true, readingViewWidth: 640 });
  click("Reset note width");
  expect(settings).toEqual(DEFAULT_SETTINGS);
});

it("keeps accents legible across palettes and preserves existing custom colors", () => {
  for (const preset of ACCENT_PRESETS) {
    click(preset.label);
    expect(resolveStudioAccent(settings.accentColor, false)).toBe(preset.light);
    expect(resolveStudioAccent(settings.accentColor, true)).toBe(preset.dark);
  }
  click("Reset accent color");
  expect(resolveStudioAccent(settings.accentColor, true)).toEqual("");
  expect(resolveStudioAccent("#ccbbaa", false)).toBe("#ccbbaa");
  expect(findPreferences("paragraph spacing", true)[0].slice(0, 2)).toEqual(["appearance", "Paragraph spacing"]);
});
