import type { StudioTab } from "./SettingsCenter";

type Preference = [tab: StudioTab, label: string, keywords?: string];

// Match card titles exactly so a result can take focus at the right control.
// Section entries also cover settings with custom or dynamically mounted content.
const entries: Preference[] = [
  ["home", "Theme", "Onyx dark light grey colors"],
  ["home", "Font size", "larger text reading"],
  ["workspace", "Startup Document Location", "open file folder"],
  ["workspace", "Default New Note Path", "folder"],
  ["workspace", "Auto-Focus New Tabs"],
  ["workspace", "Auto-Update Internal Links", "rename"],
  ["workspace", "File Trash Disposal", "delete"],
  ["workspace", "Delete File Confirmation"],
  ["workspace", "Vault Health Report", "scan"],
  ["editor", "Primary Font", "typeface family typography"],
  ["editor", "Font Scale", "text size"],
  ["editor", "Constrain Line Width"],
  ["editor", "Line Width Limit", "reading"],
  ["editor", "[[Wikilinks]] Format", "markdown"],
  ["editor", "Note Link Previews", "hover wikilinks"],
  ["editor", "Default View", "reading split"],
  ["editor", "Default Editing Mode", "source live preview"],
  ["editor", "YAML Properties", "frontmatter"],
  ["editor", "Indentation Relationship Guides"],
  ["editor", "Line Numbers"],
  ["editor", "Strict Line Breaks"],
  ["editor", "Vim Key Bindings", "keybindings"],
  ["focus", "Focus timer", "mode F8 deep writing paragraph reading outline headings layout workspace session summary distraction free work Pomodoro short long breaks forest grow tree countdown stopwatch rounds"],
  ["appearance", "Themes and colors", "wallpaper blur opacity background"],
  ["appearance", "Accent color", "palette presets"],
  ["appearance", "Font family", "typeface typography"],
  ["appearance", "Font size", "scale"],
  ["appearance", "Line height", "spacing leading"],
  ["appearance", "Paragraph spacing", "text gap"],
  ["appearance", "Note width", "reading full line length"],
  ["appearance", "Display Vertical Ribbon"],
  ["appearance", "Application Zoom Scale"],
  ["appearance", "Quick Scroll Font Adjust"],
  ["appearance", "Window Frame Style"],
  ["hotkeys", "Keyboard shortcuts", "hotkey command palette registry"],
  ["ai", "AI providers and models", "API keys indexer OpenAI OpenRouter Ollama Claude"],
  ["sync", "Cloud sync", "database SQL storage Supabase"],
  ["collaboration", "Cloud workspaces", "shared space"],
  ["extensions", "Core and community plugins", "extensions canvas"],
  ["system", "Account and updates", "about version login sign out reset"],
];

export function findPreferences(query: string, quickSwitcherEnabled: boolean) {
  const q = query.toLowerCase().trim();
  const words = q.split(/\s+/);
  const candidates = entries.slice();
  if (quickSwitcherEnabled) candidates.push(["hotkeys", "Open Quick Switcher"]);
  return candidates.filter(([tab, label, synonyms = ""]) => {
    const text = [tab, label, synonyms].join(" ").toLowerCase();
    return words.every(word => text.includes(word));
  }).sort((a, b) => Number(b[1].toLowerCase().startsWith(q)) - Number(a[1].toLowerCase().startsWith(q)));
}
