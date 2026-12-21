/** Stable preferences retain missing plugin IDs so reinstalling restores their position. */
export function normalizePinnedTools(value: unknown): string[] {
  if (!Array.isArray(value))
    return ["library", "search", "graph", "canvas", "ai"];
  return [
    ...new Set(
      value.filter(
        (id): id is string => typeof id === "string" && id.length > 0,
      ),
    ),
  ];
}

export function fitDockTools<T extends { label: string }>(
  tools: T[],
  width: number,
): T[] {
  // Each icon occupies 48px. Account for 6px padding, a 1px border on
  // either side, and the always-visible More button before fitting pins.
  const slots = Math.floor(Math.max(0, width - 14) / 48);
  return tools.slice(0, Math.max(0, slots - 1));
}

/** UI preferences are device-local and remain available before a vault opens. */
export function readStudioPreference<T>(key: string, fallback: T): T {
  try {
    const value = localStorage.getItem(`openonyx.studio.${key}`);
    return value ? (JSON.parse(value) as T) : fallback;
  } catch {
    return fallback;
  }
}
export function writeStudioPreference(key: string, value: unknown): void {
  try {
    localStorage.setItem(`openonyx.studio.${key}`, JSON.stringify(value));
  } catch {
    /* Storage can be disabled. Keep this session usable. */
  }
}
