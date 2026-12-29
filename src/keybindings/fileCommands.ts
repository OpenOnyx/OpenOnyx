import type { Command } from "../types";
import { getPrimaryModifierLabel } from "../utils/commandFilter";

const modifier = getPrimaryModifierLabel(typeof navigator === "undefined" ? "" : navigator.platform);

export const openFilesCommand: Command = {
  id: "open-files",
  label: "Open Files",
  shortcut: `${modifier}+O`,
  action: () => window.dispatchEvent(new Event("oo:import-files")),
  category: "File",
};

export const quickSwitcherCommand: Command = {
  id: "quick-switcher",
  label: "Open Quick Switcher",
  shortcut: `${modifier}+Shift+O`,
  action: () => window.dispatchEvent(new CustomEvent("oo:fuzzy-search")),
  category: "Search",
};
