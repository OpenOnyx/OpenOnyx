// @vitest-environment jsdom
import { readFileSync } from "node:fs";
import { it, expect } from "vitest";

function luminance(hex: string) {
  expect(hex).toMatch(/^#[a-f\d]{6}$/i);
  return [0.2126, 0.7152, 0.0722].reduce((sum, weight, i) => {
    const channel = parseInt(hex.slice(1 + i * 2, 3 + i * 2), 16) / 255;
    return sum + weight * (channel <= .04045 ? channel / 12.92 : ((channel + .055) / 1.055) ** 2.4);
  }, 0);
}

it.each(["Warm", "Night"])("keeps block controls and code legible on %s paper", paper => {
  const style = document.createElement("style");
  style.textContent = readFileSync("src/components/editor/readingAppearance.css", "utf8");
  document.head.append(style);
  const panes = document.createElement("div");
  panes.className = "studio-app";
  panes.innerHTML = '<div class="leaf-editor-host"><div class="editor-container">' +
    '<div class="editor-preview-scroller"></div><div class="editor-preview-scroller"></div></div></div>';
  document.body.append(panes);
  try {
    const [reader, other] = Array.from(panes.querySelectorAll<HTMLElement>(".editor-preview-scroller"));
    reader.dataset.readPaper = paper;
    const css = getComputedStyle(reader);
    for (const [text, surface] of [
      ["--text-secondary", "--bg-tertiary"],
      ["--text-primary", "--bg-tertiary"],
      ["--editor-code", "--bg-secondary"],
      ["--text-muted", "--bg-secondary"],
      ["--accent-primary", "--bg-secondary"],
    ]) {
      const a = luminance(css.getPropertyValue(text).trim());
      const b = luminance(css.getPropertyValue(surface).trim());
      expect((Math.max(a, b) + .05) / (Math.min(a, b) + .05)).toBeGreaterThanOrEqual(4.5);
    }
    expect(getComputedStyle(other).getPropertyValue("--bg-tertiary")).toBe("");
  } finally {
    panes.remove();
    style.remove();
  }
});
