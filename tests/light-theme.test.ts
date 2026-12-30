import { readFileSync } from "node:fs";
import { expect, it } from "vitest";
import { themeClasses } from "../src/styles/themeClasses";

function lightColor(token: string): string {
  const match = themeClasses.match(new RegExp(`data-theme=light\\]\\[data-theme=light\\]\\]:\\[--${token}:(#[0-9a-f]{6})\\]`, "i"));
  if (!match) throw new Error(`Missing light theme token: ${token}`);
  return match[1];
}

function luminance(hex: string): number {
  const channels = [1, 3, 5].map(index => parseInt(hex.slice(index, index + 2), 16) / 255)
    .map(value => value <= 0.04045 ? value / 12.92 : ((value + 0.055) / 1.055) ** 2.4);
  return channels[0] * 0.2126 + channels[1] * 0.7152 + channels[2] * 0.0722;
}

it("keeps light theme text and accents readable on their surfaces", () => {
  for (const [foreground, background] of [["text-primary", "bg-primary"], ["text-secondary", "bg-secondary"], ["text-on-accent", "accent-primary"]]) {
    const values = [luminance(lightColor(foreground)), luminance(lightColor(background))].sort((a, b) => b - a);
    expect((values[0] + 0.05) / (values[1] + 0.05)).toBeGreaterThanOrEqual(4.5);
  }
});

it("uses the active theme shadow for the dock and keeps its surrounding fade", () => {
  const css = readFileSync("src/styles/studio.css", "utf8");
  expect(css).toMatch(/\.studio-dock-items\s*\{[^}]*box-shadow:\s*var\(--shadow-md\)/s);
  expect(css).toMatch(/\.studio-bottom-veil\s*\{[^}]*linear-gradient\([^}]*color-mix\(in srgb, var\(--bg-primary\)/s);
});

it("provides distinct dock surface colors for light, grey, and dark themes", () => {
  const getSurface = (theme: string) => {
    const match = themeClasses.match(new RegExp(`data-theme=${theme}\\]\\[data-theme=${theme}\\]\\]:\\[--bg-elevated:(#[0-9a-f]{6})\\]`, "i"));
    if (!match) throw new Error(`Missing ${theme} surface`);
    return match[1];
  };
  expect(new Set([getSurface("light"), getSurface("dark"), getSurface("dark-plus")]).size).toBe(3);
});
