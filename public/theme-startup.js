// Parser-blocking, before the module graph and the first painted surface.
// Only fixed preset IDs reach the document. App owns migration and persistence.
(() => {
  let theme = "onyx";
  try {
    const saved = JSON.parse(localStorage.getItem("openonyx-settings") || "{}")?.theme;
    if (["onyx", "openonyx", "dark", "dark-plus", "light"].includes(saved)) {
      theme = saved;
    } else if (saved === "peach-white" || saved === "parchment") {
      theme = "light";
    } else if (["system", "oceanic", "blue-night", "ember-night", "aurora-grove", "paper-sage", "rose-quartz", "custom"].includes(saved)) {
      theme = "openonyx";
    }
  } catch {
    // Storage can be unavailable or malformed. Use the fresh profile surface.
  }
  document.documentElement.dataset.theme = theme;
  document.documentElement.dataset.themeMode = theme === "light" ? "light" : "dark";
})();
