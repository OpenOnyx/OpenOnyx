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
