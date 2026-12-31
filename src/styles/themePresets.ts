import { DEFAULT_SETTINGS, type ThemeSetting } from "../types/settings";

export const THEME_PRESETS: ReadonlyArray<{
  id: ThemeSetting;
  label: string;
  bg: string;
  text: string;
  accent?: string;
}> = [
  { id: "onyx", label: "Onyx", bg: "#1a1c1b", text: "#ecefec", accent: "#7bd9b1" },
  { id: "openonyx", label: "Dark", bg: "#0d0d0d", text: "#e8e8e5" },
  { id: "dark", label: "Grey", bg: "#121212", text: "#d8d8e4" },
  { id: "dark-plus", label: "Dark+", bg: "#070707", text: "#eeeeee" },
  { id: "light", label: "Light", bg: "#ffffff", text: "#111827" },
];

// Retired profiles retain their previous migration target, even as the fresh default changes.
export function resolveThemeSetting(value: unknown): ThemeSetting {
  if (value === "peach-white" || value === "parchment") return "light";
  if (typeof value === "string" && [
    "system", "oceanic", "blue-night", "ember-night", "aurora-grove", "paper-sage", "rose-quartz", "custom",
  ].includes(value)) return "openonyx";
  return THEME_PRESETS.find(({ id }) => id === value)?.id ?? DEFAULT_SETTINGS.theme;
}

// Store one stable color per preset so an accent stays readable across theme changes.
export const ACCENT_PRESETS = [
  { label: "Mint", dark: "#70dab4", light: "#087455" },
  { label: "Blue", dark: "#87bbff", light: "#125cc4" },
  { label: "Violet", dark: "#c1a5ff", light: "#7141bf" },
  { label: "Rose", dark: "#ff9fba", light: "#b02e5b" },
  { label: "Amber", dark: "#f6be73", light: "#965609" },
];

export function resolveStudioAccent(value: string, isDark: boolean) {
  if (value === DEFAULT_SETTINGS.accentColor) return "";
  const preset = ACCENT_PRESETS.find(({ dark }) => dark === value);
  return preset ? (isDark ? preset.dark : preset.light) : value;
}
