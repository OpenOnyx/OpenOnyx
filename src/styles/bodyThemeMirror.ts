/**
 * Excalidraw copies inline body tokens into its iframe. Track only declarations
 * we wrote, so a preset can retire its own variables without clearing a
 * plugin's override or a preference owned by the app.
 */
export function createBodyThemeMirror(body: HTMLElement) {
  const style = body.style;
  let owned = new Map<string, string>();
  return (computed: CSSStyleDeclaration) => {
    const next = new Map<string, string>();
    for (let i = 0; i < computed.length; i++) {
      const key = computed[i];
      if (!key.startsWith("--")) continue;
      const value = computed.getPropertyValue(key);
      if (!value) continue;
      const previous = owned.get(key);
      if (style.getPropertyPriority(key) || style.getPropertyValue(key) !== (previous ?? "")) continue;
      if (value !== previous) style.setProperty(key, value);
      next.set(key, style.getPropertyValue(key));
    }
    for (const [key, value] of owned) {
      if (!next.has(key) && !style.getPropertyPriority(key) && style.getPropertyValue(key) === value) {
        style.removeProperty(key);
      }
    }
    owned = next;
  };
}
